/* ============================================================
   ADVANCE PAYMENTS — Personal Advance / Adjustment Register
   Completely standalone: no links to bills, cash, reports,
   balance sheet, vendors, or any other app module.

   Storage:
   - localStorage cache: noor_advance_payments_v1
   - Supabase table: public.advance_payments
   - pending queue: noor_advance_payments_queue_v1
   ============================================================ */

(function () {
  'use strict';

  var TABLE = 'advance_payments';
  var LOCAL_KEY = 'noor_advance_payments_v1';
  var QUEUE_KEY = 'noor_advance_payments_queue_v1';
  var SYNC_THROTTLE_MS = 15000;

  var state = {
    records: [],
    search: '',
    status: 'all',
    sort: 'date_desc',
    adjustingId: null,
    busy: false,
    lastAttempt: 0,
    lastSync: null,
    syncKind: 'idle',
    syncText: 'Local records loaded',
    initialized: false
  };

  /* ---------- helpers ---------- */

  function num(value) {
    var n = parseFloat(value);
    return isFinite(n) ? n : 0;
  }

  function round2(value) {
    return Math.round((num(value) + Number.EPSILON) * 100) / 100;
  }

  function money(value) {
    return '\u20B9' + round2(value).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function fmtDate(value) {
    if (!value) return '\u2014';
    var d = new Date(String(value) + 'T00:00:00');
    if (isNaN(d.getTime())) return String(value);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function nowISO() {
    return new Date().toISOString();
  }

  function uid(prefix) {
    var rand = Math.random().toString(36).slice(2, 8);
    return prefix + Date.now().toString(36) + rand;
  }

  function normalize(rec) {
    rec = (rec && typeof rec === 'object') ? rec : {};

    var adjustments = rec.adjustments;
    if (typeof adjustments === 'string') {
      try { adjustments = JSON.parse(adjustments); } catch (_) { adjustments = []; }
    }
    if (!Array.isArray(adjustments)) adjustments = [];

    adjustments = adjustments.filter(function (a) {
      return a && num(a.amount) > 0;
    }).map(function (a) {
      return {
        id: a.id || uid('adj_'),
        date: a.date || a.adjustment_date || rec.entry_date || todayISO(),
        amount: round2(a.amount),
        remarks: a.remarks == null ? '' : String(a.remarks),
        created_at: a.created_at || nowISO()
      };
    });

    var adjusted = round2(adjustments.reduce(function (sum, a) { return sum + a.amount; }, 0));

    return {
      id: String(rec.id || uid('ap_')),
      entry_date: rec.entry_date || rec.date || todayISO(),
      party_name: rec.party_name == null ? (rec.party == null ? '' : String(rec.party)) : String(rec.party_name),
      bill_ref: rec.bill_ref == null ? '' : String(rec.bill_ref),
      advance_amount: round2(rec.advance_amount == null ? rec.amount : rec.advance_amount),
      adjusted_amount: adjusted,
      adjustments: adjustments,
      remarks: rec.remarks == null ? '' : String(rec.remarks),
      device_id: rec.device_id || (window.app && app.getDeviceId ? app.getDeviceId() : ''),
      created_at: rec.created_at || nowISO(),
      updated_at: rec.updated_at || nowISO()
    };
  }

  function balanceOf(rec) {
    return Math.max(0, round2(rec.advance_amount - rec.adjusted_amount));
  }

  function statusOf(rec) {
    var balance = balanceOf(rec);
    if (balance <= 0.004) return { key: 'settled', label: 'Settled' };
    if (rec.adjusted_amount > 0.004) return { key: 'partial', label: 'Partially Adjusted' };
    return { key: 'open', label: 'Open' };
  }

  /* ---------- local storage ---------- */

  function loadLocal() {
    try {
      var raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.map(normalize);
    } catch (_) {
      return [];
    }
  }

  function saveLocal() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(state.records));
    } catch (err) {
      console.warn('Advance payments: could not save locally', err);
    }
  }

  function readQueue() {
    try {
      var q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '{}');
      return (q && typeof q === 'object' && !Array.isArray(q)) ? q : {};
    } catch (_) {
      return {};
    }
  }

  function writeQueue(queue) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch (err) {
      console.warn('Advance payments: could not save pending queue', err);
    }
  }

  function queueUpsert(rec) {
    var q = readQueue();
    q[rec.id] = { op: 'upsert', record: rec };
    writeQueue(q);
  }

  function queueDelete(id) {
    var q = readQueue();
    q[id] = { op: 'delete', id: id };
    writeQueue(q);
  }

  /* ---------- Supabase connection ---------- */

  function cloudConfig() {
    if (window.app && app.supabase && app.supabase.url && app.supabase.key) {
      return { url: app.supabase.url.replace(/\/$/, ''), key: app.supabase.key };
    }
    var url = (localStorage.getItem('noor_supabase_url') || '').replace(/\/$/, '');
    var key = localStorage.getItem('noor_supabase_key') || '';
    return { url: url, key: key };
  }

  async function ensureCloud() {
    var cfg = cloudConfig();
    if (cfg.url && cfg.key) return cfg;

    if (window.app && app.supabase && app.supabase.init) {
      try { await app.supabase.init(); } catch (_) {}
      cfg = cloudConfig();
    }
    return cfg;
  }

  async function cloudRequest(path, options) {
    var cfg = await ensureCloud();
    if (!cfg.url || !cfg.key) {
      var noCloud = new Error('Supabase is not configured');
      noCloud.code = 'NO_CLOUD';
      throw noCloud;
    }

    options = options || {};
    var headers = {
      'apikey': cfg.key,
      'Authorization': 'Bearer ' + cfg.key,
      'Content-Type': 'application/json'
    };
    if (options.headers) {
      Object.keys(options.headers).forEach(function (k) { headers[k] = options.headers[k]; });
    }

    var response = await fetch(cfg.url + '/rest/v1/' + TABLE + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body
    });

    var text = await response.text();
    var data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (_) { data = text; }
    }

    if (!response.ok) {
      var message = (data && (data.message || data.details || data.hint)) || text || response.statusText;
      var err = new Error(message || ('HTTP ' + response.status));
      err.status = response.status;
      err.body = data;
      throw err;
    }

    return data;
  }

  function isMissingTable(err) {
    if (!err) return false;
    if (err.status === 404) return true;
    var text = String(err.message || '') + ' ' + JSON.stringify(err.body || '');
    return /42P01|PGRST205|relation .* does not exist|Could not find the table|table .* not found/i.test(text);
  }

  async function flushQueue() {
    var queue = readQueue();
    var ids = Object.keys(queue);
    if (!ids.length) return { ok: true, pending: 0 };

    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var item = queue[id];

      try {
        if (item.op === 'delete') {
          await cloudRequest('?id=eq.' + encodeURIComponent(id), {
            method: 'DELETE',
            headers: { 'Prefer': 'return=minimal' }
          });
        } else {
          await cloudRequest('?on_conflict=id', {
            method: 'POST',
            headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
            body: JSON.stringify(item.record)
          });
        }
        delete queue[id];
        writeQueue(queue);
      } catch (err) {
        return {
          ok: false,
          pending: Object.keys(queue).length,
          error: err,
          missing: isMissingTable(err),
          noCloud: err.code === 'NO_CLOUD'
        };
      }
    }

    return { ok: true, pending: 0 };
  }

  async function flushAndReport(successMessage) {
    try {
      var result = await flushQueue();

      if (result.missing) {
        setSync('missing', 'Cloud table not set up \u2014 records saved on this device');
      } else if (result.noCloud) {
        setSync('nocloud', 'Supabase not configured \u2014 records saved locally');
      } else if (result.ok) {
        if (result.pending === 0) state.lastSync = new Date();
        setSync('ok', successMessage || 'Saved to Supabase');
      } else {
        setSync('warn', 'Saved locally \u2014 will sync when online');
      }
    } catch (err) {
      if (isMissingTable(err)) {
        setSync('missing', 'Cloud table not set up \u2014 records saved on this device');
      } else {
        setSync('warn', 'Saved locally \u2014 will sync when online');
      }
    }
    renderSyncOnly();
  }

  async function syncNow(force) {
    if (state.busy) return;
    if (!force && state.lastAttempt && Date.now() - state.lastAttempt < SYNC_THROTTLE_MS) return;

    state.lastAttempt = Date.now();

    if (!navigator.onLine) {
      setSync('warn', 'Offline \u2014 changes are saved on this device');
      renderSyncOnly();
      return;
    }

    state.busy = true;
    setSync('syncing', 'Syncing with Supabase\u2026');
    renderSyncOnly();

    try {
      var flushed = await flushQueue();

      if (flushed.missing) throw flushed.error;
      if (flushed.noCloud) {
        setSync('nocloud', 'Supabase not configured \u2014 records saved locally');
        return;
      }
      if (!flushed.ok) throw flushed.error;

      var remote = await cloudRequest('?select=*&order=entry_date.desc,created_at.desc', { method: 'GET' });
      var list = (Array.isArray(remote) ? remote : []).map(normalize);

      // Keep any still-pending offline writes on top of the cloud snapshot,
      // and hide records that still have a pending delete.
      var queue = readQueue();
      var pending = Object.keys(queue).map(function (k) { return queue[k]; });
      var pendingDeletes = new Set(pending.filter(function (item) {
        return item.op === 'delete';
      }).map(function (item) { return item.id; }));

      if (pendingDeletes.size) {
        list = list.filter(function (rec) { return !pendingDeletes.has(rec.id); });
      }

      var pendingUpserts = pending.filter(function (item) { return item.op === 'upsert'; });
      if (pendingUpserts.length) {
        var map = new Map();
        list.forEach(function (rec) { map.set(rec.id, rec); });
        pendingUpserts.forEach(function (item) {
          var rec = normalize(item.record);
          map.set(rec.id, rec);
        });
        list = Array.from(map.values());
      }

      state.records = list;
      saveLocal();
      state.lastSync = new Date();
      setSync('ok', 'Synced ' + list.length + ' record' + (list.length === 1 ? '' : 's') + ' with Supabase');
    } catch (err) {
      if (isMissingTable(err)) {
        setSync('missing', 'Cloud table not set up \u2014 records saved on this device');
      } else if (err.code === 'NO_CLOUD') {
        setSync('nocloud', 'Supabase not configured \u2014 records saved locally');
      } else {
        console.warn('Advance payments sync failed:', err);
        setSync('warn', 'Cloud sync failed \u2014 records saved locally');
      }
    } finally {
      state.busy = false;
      render();
    }
  }

  /* ---------- rendering ---------- */

  function setSync(kind, text) {
    state.syncKind = kind || 'idle';
    state.syncText = text || '';
  }

  function renderSyncOnly() {
    var strip = document.getElementById('ap-sync-strip');
    var warning = document.getElementById('ap-cloud-warning');
    if (strip) {
      strip.className = 'ap-sync-strip is-' + state.syncKind;
      var text = document.getElementById('ap-sync-text');
      var time = document.getElementById('ap-sync-time');
      if (text) text.textContent = state.syncText;
      if (time) {
        time.textContent = state.lastSync
          ? 'Last sync: ' + state.lastSync.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
          : '';
      }
    }

    if (warning) {
      var needsSetup = state.syncKind === 'missing' || state.syncKind === 'nocloud';
      warning.style.display = needsSetup ? 'flex' : 'none';
      var warningText = document.getElementById('ap-cloud-warning-text');
      if (warningText) {
        warningText.textContent = state.syncKind === 'nocloud'
          ? 'Supabase credentials are not configured. Records are saved on this device only.'
          : 'The Supabase table is not created yet. Records are saved on this device only. Run the SQL supplied with this feature, then click Sync.';
      }
    }
  }

  function filteredRecords() {
    var list = state.records.slice();

    if (state.search) {
      var q = state.search.toLowerCase();
      list = list.filter(function (rec) {
        return (rec.party_name || '').toLowerCase().indexOf(q) !== -1 ||
          (rec.bill_ref || '').toLowerCase().indexOf(q) !== -1 ||
          (rec.remarks || '').toLowerCase().indexOf(q) !== -1 ||
          (rec.entry_date || '').toLowerCase().indexOf(q) !== -1 ||
          String(rec.advance_amount).indexOf(q) !== -1;
      });
    }

    if (state.status !== 'all') {
      list = list.filter(function (rec) { return statusOf(rec).key === state.status; });
    }

    list.sort(function (a, b) {
      if (state.sort === 'date_asc') {
        return String(a.entry_date).localeCompare(String(b.entry_date)) ||
          String(a.created_at).localeCompare(String(b.created_at));
      }
      if (state.sort === 'party_asc') {
        return String(a.party_name).localeCompare(String(b.party_name)) ||
          String(b.entry_date).localeCompare(String(a.entry_date));
      }
      if (state.sort === 'balance_desc') {
        return balanceOf(b) - balanceOf(a);
      }
      if (state.sort === 'amount_desc') {
        return b.advance_amount - a.advance_amount;
      }
      return String(b.entry_date).localeCompare(String(a.entry_date)) ||
        String(b.created_at).localeCompare(String(a.created_at));
    });

    return list;
  }

  function badgeHtml(rec) {
    var st = statusOf(rec);
    return '<span class="ap-status ap-status-' + st.key + '">' + st.label + '</span>';
  }

  function actionButtons(rec) {
    var id = esc(rec.id);
    return '' +
      '<div class="ap-actions">' +
        '<button type="button" class="ap-icon-btn is-primary" data-ap-action="adjust" data-id="' + id + '" title="Adjust / history">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' +
        '</button>' +
        '<button type="button" class="ap-icon-btn" data-ap-action="edit" data-id="' + id + '" title="Edit advance">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/></svg>' +
        '</button>' +
        '<button type="button" class="ap-icon-btn is-danger" data-ap-action="delete" data-id="' + id + '" title="Delete advance">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6"/></svg>' +
        '</button>' +
      '</div>';
  }

  function render() {
    if (!state.initialized && !document.getElementById('panel-advance-payments')) return;

    var list = filteredRecords();
    var all = state.records;

    var totalAdvance = all.reduce(function (s, r) { return s + r.advance_amount; }, 0);
    var totalAdjusted = all.reduce(function (s, r) { return s + r.adjusted_amount; }, 0);
    var totalBalance = all.reduce(function (s, r) { return s + balanceOf(r); }, 0);
    var openCount = all.filter(function (r) { return balanceOf(r) > 0.004; }).length;

    var setText = function (id, value) {
      var el = document.getElementById(id);
      if (el) el.textContent = value;
    };

    setText('ap-kpi-advance', money(totalAdvance));
    setText('ap-kpi-adjusted', money(totalAdjusted));
    setText('ap-kpi-balance', money(totalBalance));
    setText('ap-kpi-count', String(all.length));
    setText('ap-kpi-count-sub', openCount + ' open');
    setText('ap-total-badge', 'Showing ' + list.length + ' of ' + all.length);

    var empty = document.getElementById('ap-empty');
    var table = document.querySelector('.ap-table');
    var emptyTitle = document.getElementById('ap-empty-title');
    var emptyDesc = document.getElementById('ap-empty-desc');

    if (!list.length) {
      if (table) table.style.display = 'none';
      if (empty) empty.style.display = 'flex';
      if (emptyTitle) emptyTitle.textContent = all.length ? 'No Matching Records' : 'No Advance Records';
      if (emptyDesc) {
        emptyDesc.textContent = all.length
          ? 'Try a different search term or status filter.'
          : 'Click "Add Advance" to record an advance payment. Later, use "Adjust" to record how much was adjusted against the bill.';
      }
    } else {
      if (table) table.style.display = '';
      if (empty) empty.style.display = 'none';
    }

    var tbody = document.getElementById('ap-tbody');
    if (tbody) {
      tbody.innerHTML = list.map(function (rec) {
        var balance = balanceOf(rec);
        return '' +
          '<tr>' +
            '<td class="ap-date-cell">' + esc(fmtDate(rec.entry_date)) + '</td>' +
            '<td>' +
              '<div class="ap-party">' + esc(rec.party_name || '\u2014') + '</div>' +
              (rec.bill_ref ? '<div class="ap-subref">Bill / Ref: ' + esc(rec.bill_ref) + '</div>' : '') +
            '</td>' +
            '<td class="text-right ap-num">' + money(rec.advance_amount) + '</td>' +
            '<td class="text-right ap-num">' + money(rec.adjusted_amount) + '</td>' +
            '<td class="text-right ap-num ' + (balance <= 0.004 ? 'ap-balance-zero' : 'ap-balance-due') + '">' + money(balance) + '</td>' +
            '<td>' + badgeHtml(rec) + '</td>' +
            '<td><div class="ap-remarks" title="' + esc(rec.remarks) + '">' + (rec.remarks ? esc(rec.remarks) : '<span class="ap-muted">\u2014</span>') + '</div></td>' +
            '<td class="text-center">' + actionButtons(rec) + '</td>' +
          '</tr>';
      }).join('');
    }

    var mobile = document.getElementById('ap-mobile-list');
    if (mobile) {
      mobile.innerHTML = list.map(function (rec) {
        var balance = balanceOf(rec);
        return '' +
          '<div class="ap-mobile-card">' +
            '<div class="ap-mobile-top">' +
              '<div>' +
                '<div class="ap-party">' + esc(rec.party_name || '\u2014') + '</div>' +
                '<div class="ap-mobile-meta">' + esc(fmtDate(rec.entry_date)) + (rec.bill_ref ? ' \u2022 ' + esc(rec.bill_ref) : '') + '</div>' +
              '</div>' +
              badgeHtml(rec) +
            '</div>' +
            '<div class="ap-mobile-amounts">' +
              '<div><span>Advance</span><strong>' + money(rec.advance_amount) + '</strong></div>' +
              '<div><span>Adjusted</span><strong>' + money(rec.adjusted_amount) + '</strong></div>' +
              '<div><span>Balance</span><strong class="' + (balance <= 0.004 ? 'ap-balance-zero' : 'ap-balance-due') + '">' + money(balance) + '</strong></div>' +
            '</div>' +
            (rec.remarks ? '<div class="ap-mobile-remarks">' + esc(rec.remarks) + '</div>' : '') +
            actionButtons(rec) +
          '</div>';
      }).join('');
    }

    updateBadges(openCount);
    renderSyncOnly();
  }

  function updateBadges(openCount) {
    ['sidebar-advance-payments-badge', 'submenu-advance-payments-badge'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.textContent = openCount > 99 ? '99+' : String(openCount);
        el.style.display = openCount > 0 ? '' : 'none';
      }
    });
  }

  /* ---------- add / edit advance ---------- */

  function showFormError(message) {
    var el = document.getElementById('ap-form-error');
    if (!el) return;
    el.textContent = message;
    el.style.display = message ? 'block' : 'none';
  }

  function openForm(id) {
    var dialog = document.getElementById('dialog-ap-add');
    var form = document.getElementById('ap-form');
    if (!dialog || !form) return;

    var rec = id ? state.records.find(function (r) { return r.id === id; }) : null;

    form.reset();
    showFormError('');

    document.getElementById('ap-edit-id').value = rec ? rec.id : '';
    document.getElementById('ap-date').value = rec ? rec.entry_date : todayISO();
    document.getElementById('ap-party').value = rec ? rec.party_name : '';
    document.getElementById('ap-bill').value = rec ? rec.bill_ref : '';
    document.getElementById('ap-amount').value = rec ? round2(rec.advance_amount).toFixed(2) : '';
    document.getElementById('ap-remarks').value = rec ? rec.remarks : '';

    document.getElementById('ap-dialog-title').textContent = rec ? 'Edit Advance' : 'Add Advance';
    document.getElementById('ap-save-btn').textContent = rec ? 'Update Advance' : 'Save Advance';

    var hint = document.getElementById('ap-edit-hint');
    if (rec && rec.adjusted_amount > 0) {
      hint.style.display = 'block';
      hint.textContent = money(rec.adjusted_amount) + ' is already adjusted against this advance. The advance amount cannot be lower than this.';
    } else {
      hint.style.display = 'none';
      hint.textContent = '';
    }

    var amountInput = document.getElementById('ap-amount');
    if (rec && rec.adjusted_amount > 0) {
      amountInput.min = round2(rec.adjusted_amount).toFixed(2);
    } else {
      amountInput.min = '0.01';
    }

    dialog.showModal();
    setTimeout(function () {
      var party = document.getElementById('ap-party');
      if (party) party.focus();
    }, 80);
  }

  function onSaveAdvance(event) {
    event.preventDefault();
    showFormError('');

    var id = document.getElementById('ap-edit-id').value;
    var date = document.getElementById('ap-date').value;
    var party = document.getElementById('ap-party').value.trim();
    var billRef = document.getElementById('ap-bill').value.trim();
    var amount = round2(document.getElementById('ap-amount').value);
    var remarks = document.getElementById('ap-remarks').value.trim();

    if (!party) {
      showFormError('Party / Vendor name is required.');
      document.getElementById('ap-party').focus();
      return;
    }
    if (!date) {
      showFormError('Date is required.');
      return;
    }
    if (!(amount > 0)) {
      showFormError('Advance amount must be greater than zero.');
      document.getElementById('ap-amount').focus();
      return;
    }

    var rec;
    if (id) {
      rec = state.records.find(function (r) { return r.id === id; });
      if (!rec) {
        showFormError('This record no longer exists. Please close and refresh.');
        return;
      }
      if (amount + 0.004 < rec.adjusted_amount) {
        showFormError('Advance amount cannot be lower than the already adjusted amount (' + money(rec.adjusted_amount) + ').');
        return;
      }
      rec.entry_date = date;
      rec.party_name = party;
      rec.bill_ref = billRef;
      rec.advance_amount = amount;
      rec.remarks = remarks;
      rec.updated_at = nowISO();
    } else {
      rec = normalize({
        id: uid('ap_'),
        entry_date: date,
        party_name: party,
        bill_ref: billRef,
        advance_amount: amount,
        adjustments: [],
        remarks: remarks,
        created_at: nowISO(),
        updated_at: nowISO()
      });
      state.records.unshift(rec);
    }

    saveLocal();
    render();
    queueUpsert(rec);

    var dialog = document.getElementById('dialog-ap-add');
    if (dialog && dialog.open) dialog.close();

    toast(id ? 'Advance updated.' : 'Advance saved.');
    flushAndReport('Advance saved to Supabase');
  }

  /* ---------- adjustment modal ---------- */

  function currentAdjustingRecord() {
    if (!state.adjustingId) return null;
    return state.records.find(function (r) { return r.id === state.adjustingId; }) || null;
  }

  function refreshAdjustView(rec) {
    rec = rec || currentAdjustingRecord();
    if (!rec) return;

    var balance = balanceOf(rec);
    var setText = function (id, value) {
      var el = document.getElementById(id);
      if (el) el.textContent = value;
    };

    setText('ap-adj-subtitle', rec.party_name + (rec.bill_ref ? ' \u2022 ' + rec.bill_ref : ''));
    setText('ap-adj-total', money(rec.advance_amount));
    setText('ap-adj-done', money(rec.adjusted_amount));
    setText('ap-adj-remaining', money(balance));

    var amountInput = document.getElementById('ap-adj-amount');
    var saveBtn = document.getElementById('ap-adj-save');
    if (amountInput) {
      amountInput.max = Math.max(0, balance).toFixed(2);
      amountInput.disabled = balance <= 0.004;
    }
    if (saveBtn) {
      saveBtn.disabled = balance <= 0.004;
      saveBtn.textContent = balance <= 0.004 ? 'Fully Adjusted' : 'Save Adjustment';
    }

    var history = document.getElementById('ap-history-list');
    var count = document.getElementById('ap-history-count');
    if (!history) return;

    var items = rec.adjustments.slice().sort(function (a, b) {
      return String(b.date).localeCompare(String(a.date)) ||
        String(b.created_at).localeCompare(String(a.created_at));
    });

    if (count) count.textContent = items.length + (items.length === 1 ? ' entry' : ' entries');

    if (!items.length) {
      history.innerHTML = '<div class="ap-history-empty">No adjustments recorded yet. Enter an amount above when the payment is adjusted against the bill.</div>';
      return;
    }

    history.innerHTML = items.map(function (adj) {
      return '' +
        '<div class="ap-history-item">' +
          '<div class="ap-history-main">' +
            '<div class="ap-history-line">' +
              '<span class="ap-history-date">' + esc(fmtDate(adj.date)) + '</span>' +
              '<span class="ap-history-amount">' + money(adj.amount) + '</span>' +
            '</div>' +
            (adj.remarks ? '<div class="ap-history-remarks">' + esc(adj.remarks) + '</div>' : '') +
          '</div>' +
          '<button type="button" class="ap-icon-btn is-danger" data-adj-delete="1" data-advance-id="' + esc(rec.id) + '" data-adj-id="' + esc(adj.id) + '" title="Delete adjustment">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6"/></svg>' +
          '</button>' +
        '</div>';
    }).join('');
  }

  function openAdjust(id) {
    var rec = state.records.find(function (r) { return r.id === id; });
    var dialog = document.getElementById('dialog-ap-adjust');
    if (!rec || !dialog) return;

    state.adjustingId = id;

    var form = document.getElementById('ap-adjust-form');
    if (form) form.reset();
    document.getElementById('ap-adj-error').style.display = 'none';
    document.getElementById('ap-adj-date').value = todayISO();
    document.getElementById('ap-adj-amount').value = '';
    document.getElementById('ap-adj-remarks').value = '';

    refreshAdjustView(rec);
    dialog.showModal();

    setTimeout(function () {
      var input = document.getElementById('ap-adj-amount');
      if (input && !input.disabled) input.focus();
    }, 80);
  }

  function onSaveAdjustment(event) {
    event.preventDefault();
    var errorEl = document.getElementById('ap-adj-error');
    errorEl.style.display = 'none';

    var rec = currentAdjustingRecord();
    if (!rec) return;

    var date = document.getElementById('ap-adj-date').value;
    var amount = round2(document.getElementById('ap-adj-amount').value);
    var remarks = document.getElementById('ap-adj-remarks').value.trim();
    var remaining = balanceOf(rec);

    if (!date) {
      errorEl.textContent = 'Adjustment date is required.';
      errorEl.style.display = 'block';
      return;
    }
    if (!(amount > 0)) {
      errorEl.textContent = 'Adjustment amount must be greater than zero.';
      errorEl.style.display = 'block';
      document.getElementById('ap-adj-amount').focus();
      return;
    }
    if (amount > remaining + 0.004) {
      errorEl.textContent = 'Amount cannot exceed the remaining balance of ' + money(remaining) + '.';
      errorEl.style.display = 'block';
      document.getElementById('ap-adj-amount').focus();
      return;
    }

    rec.adjustments.push({
      id: uid('adj_'),
      date: date,
      amount: amount,
      remarks: remarks,
      created_at: nowISO()
    });
    rec.adjusted_amount = round2(rec.adjustments.reduce(function (s, a) { return s + a.amount; }, 0));
    rec.updated_at = nowISO();

    saveLocal();
    render();
    queueUpsert(rec);

    document.getElementById('ap-adj-amount').value = '';
    document.getElementById('ap-adj-remarks').value = '';
    document.getElementById('ap-adj-date').value = todayISO();
    refreshAdjustView(rec);

    toast('Adjustment saved.');
    flushAndReport('Adjustment saved to Supabase');
  }

  function deleteAdjustment(advanceId, adjustmentId) {
    var rec = state.records.find(function (r) { return r.id === advanceId; });
    if (!rec) return;

    var adj = rec.adjustments.find(function (a) { return a.id === adjustmentId; });
    if (!adj) return;

    var run = function () {
      rec.adjustments = rec.adjustments.filter(function (a) { return a.id !== adjustmentId; });
      rec.adjusted_amount = round2(rec.adjustments.reduce(function (s, a) { return s + a.amount; }, 0));
      rec.updated_at = nowISO();

      saveLocal();
      render();
      queueUpsert(rec);
      refreshAdjustView(rec);

      toast('Adjustment deleted.');
      flushAndReport('Adjustment deleted from Supabase');
    };

    var message = 'Delete the adjustment of ' + money(adj.amount) + ' dated ' + fmtDate(adj.date) + '? The advance balance will increase again.';
    if (window.app && app.ui && app.ui.showConfirm) {
      app.ui.showConfirm('Delete Adjustment', message, run);
    } else if (confirm(message)) {
      run();
    }
  }

  /* ---------- delete advance ---------- */

  function confirmDeleteAdvance(id) {
    var rec = state.records.find(function (r) { return r.id === id; });
    if (!rec) return;

    var run = function () {
      state.records = state.records.filter(function (r) { return r.id !== id; });
      saveLocal();
      render();
      queueDelete(id);

      if (state.adjustingId === id) {
        state.adjustingId = null;
        var dialog = document.getElementById('dialog-ap-adjust');
        if (dialog && dialog.open) dialog.close();
      }

      toast('Advance record deleted.');
      flushAndReport('Deletion synced to Supabase');
    };

    var message = 'Delete the advance of ' + money(rec.advance_amount) + ' for "' + rec.party_name + '"?';
    if (rec.adjusted_amount > 0) {
      message += ' Its ' + rec.adjustments.length + ' adjustment entr' + (rec.adjustments.length === 1 ? 'y' : 'ies') + ' will also be removed.';
    }
    message += ' This cannot be undone.';

    if (window.app && app.ui && app.ui.showConfirm) {
      app.ui.showConfirm('Delete Advance', message, run);
    } else if (confirm(message)) {
      run();
    }
  }

  /* ---------- small UI helpers ---------- */

  function toast(message) {
    if (window.app && app.ui && app.ui.showToast) app.ui.showToast(message);
  }

  function bindEvents() {
    var addBtn = document.getElementById('ap-add-btn');
    if (addBtn) addBtn.addEventListener('click', function () { openForm(); });

    var syncBtn = document.getElementById('ap-sync-btn');
    if (syncBtn) syncBtn.addEventListener('click', function () { syncNow(true); });

    var search = document.getElementById('ap-search');
    if (search) {
      search.addEventListener('input', function () {
        state.search = this.value.trim();
        render();
      });
    }

    var status = document.getElementById('ap-status-filter');
    if (status) {
      status.addEventListener('change', function () {
        state.status = this.value;
        render();
      });
    }

    var sort = document.getElementById('ap-sort');
    if (sort) {
      sort.addEventListener('change', function () {
        state.sort = this.value;
        render();
      });
    }

    var clear = document.getElementById('ap-clear-btn');
    if (clear) {
      clear.addEventListener('click', function () {
        state.search = '';
        state.status = 'all';
        state.sort = 'date_desc';
        if (search) search.value = '';
        if (status) status.value = 'all';
        if (sort) sort.value = 'date_desc';
        render();
      });
    }

    var form = document.getElementById('ap-form');
    if (form) form.addEventListener('submit', onSaveAdvance);

    var adjustForm = document.getElementById('ap-adjust-form');
    if (adjustForm) adjustForm.addEventListener('submit', onSaveAdjustment);

    var tbody = document.getElementById('ap-tbody');
    if (tbody) tbody.addEventListener('click', onActionClick);

    var mobile = document.getElementById('ap-mobile-list');
    if (mobile) mobile.addEventListener('click', onActionClick);

    var history = document.getElementById('ap-history-list');
    if (history) {
      history.addEventListener('click', function (event) {
        var btn = event.target.closest('[data-adj-delete]');
        if (!btn) return;
        deleteAdjustment(btn.getAttribute('data-advance-id'), btn.getAttribute('data-adj-id'));
      });
    }

    window.addEventListener('online', function () {
      if (state.initialized) {
        state.lastAttempt = 0;
        syncNow(true);
      }
    });
  }

  function onActionClick(event) {
    var btn = event.target.closest('[data-ap-action]');
    if (!btn) return;
    var id = btn.getAttribute('data-id');
    var action = btn.getAttribute('data-ap-action');

    if (action === 'adjust') openAdjust(id);
    else if (action === 'edit') openForm(id);
    else if (action === 'delete') confirmDeleteAdvance(id);
  }

  function openPanel() {
    render();
    syncNow(false);
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;

    state.records = loadLocal();
    bindEvents();
    render();

    // Seed the sync status without hammering Supabase on every page load.
    if (!navigator.onLine) {
      setSync('warn', 'Offline \u2014 records loaded from this device');
    } else if (state.records.length) {
      setSync('idle', 'Loaded ' + state.records.length + ' local record' + (state.records.length === 1 ? '' : 's'));
    } else {
      setSync('idle', 'No advance records yet');
    }
    renderSyncOnly();
  }

  window.advancePayments = {
    init: init,
    render: render,
    openPanel: openPanel,
    openForm: openForm,
    openAdjust: openAdjust,
    deleteAdjustment: deleteAdjustment,
    confirmDelete: confirmDeleteAdvance,
    syncNow: syncNow,
    getState: function () { return state; }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
