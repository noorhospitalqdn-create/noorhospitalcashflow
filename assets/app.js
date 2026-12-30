/**
 * Noor Hospital Cash Management System
 * Core Client-Side Logic
 */

// Application Namespace
const app = {
  // Database Configuration
  dbConfig: {
    name: 'NoorHospitalCashDB',
    version: 9,
    stores: ['settings', 'advance_cash', 'hospital_cash', 'temporary_slips', 'bills', 'transfers', 'sync_queue', 'hospital_deposits', 'accounts_register', 'vendors', 'heads', 'upi_reconciliations']
  },

  // Chart.js instances tracking
  charts: {
    position: null,
    donut: null,
    currentMode: 'solvency'
  },

  // Local Timezone-accurate ISO Date (YYYY-MM-DD)
  getTodayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  // Central Application State
  state: {
    theme: 'dark',
    openingAdvanceCash: 0,
    openingHospitalCash: 0,
    
    advanceCashEntries: [],
    hospitalCashEntries: [],
    temporarySlips: [],
    bills: [],
    transfers: [],
    hospitalDeposits: [],
    accountsRegister: [],
    vendors: [],
    heads: [],
    upiReconciliations: [],
    
    // Calculated aggregates
    advanceCashAvailable: 0,
    hospitalCashAvailable: 0,
    totalCashWithMe: 0,
    totalAdvanceCashReceived: 0,
    totalHospitalCashCollected: 0,
    totalHospitalDeposited: 0,
    advanceBillsPending: 0,
    hospitalBillsPending: 0,
    totalPendingBills: 0,
    advanceAvailableToSend: 0,
    hospitalAvailableToSend: 0,
    totalAdvanceSentToAccounts: 0,
    totalHospitalSentToAccounts: 0,
    totalSentToAccounts: 0,
    advanceAwaitingTransfer: 0,
    hospitalAwaitingTransfer: 0,
    totalAwaitingTransfer: 0,
    amanatReceived: 0,
    imprestReceived: 0,
    totalTransferred: 0,
    temporarySlipsPending: 0,
    temporarySlipsPendingAmount: 0
  },

  DEFAULT_HEADS: ["ADVIYAAT","AKHBARAT RASALAJAT","AMLA SHARES","DAK","DENTAL","DHULAI PARCHAT","ECG","FEES OPERATION","IKHRAJAT ELAJ MOALJA KARKUNAN SADR ANJUMAN AHMADIY","IKHRAJAT ELAJ MOALJA KARKUNAN WAQFE JADID","INSURANCE MOTORCAR","ISHTIHARAT TIBAT","KHAREED MURAMMAT SAMAN","LABROTARY","MEDICAL INSURANCE","MUTAFARIQ GAIR MAMOOLI","MUTAFARRIQ","OZAR JIRAHI","PANI BIJLI GAS","PHONE","RAFA GAREEB MUFLIS MAREEZ","SAFAR KHARCH DAFTER","SAFAR KHARCH DOCTOR","SAFAR KHATCH FEES CONSULTATION","STATIONARY","TAMIR MARMAT NOOR HOSPITAL","TAWAZOO","ULTRASOUND","WAPSI QARZA MARQAZI FUND","WARDI AMLA","X-RAY"],

  // Get/generate unique device ID
  getDeviceId() {
    let deviceId = localStorage.getItem('noor_device_id');
    if (!deviceId) {
      deviceId = 'device_' + Math.random().toString(36).substring(2, 15) + '_' + Date.now();
      localStorage.setItem('noor_device_id', deviceId);
    }
    return deviceId;
  },

  /**
   * Generate a unique sequential token number for entries.
   * @param {'slip'|'advance_bill'|'hospital_bill'} type
   * @returns {string} e.g. TS-1001, MB-1001, HB-1001
   */
  generateToken(type) {
    const prefixMap = {
      hospital_bill: 'HB',
      advance_bill: 'MB',
      hospital_slip: 'HS',
      advance_slip: 'MS',
      slip: 'TS'
    };
    let resolvedType = type;
    if (resolvedType === 'slip') {
      const expEl = document.getElementById('slip-exp-type');
      resolvedType = (expEl?.value === 'hospital') ? 'hospital_slip' : 'advance_slip';
    }
    const prefix = prefixMap[resolvedType] || prefixMap[type] || 'TK';
    let maxNum = 1000;

    const extractNum = (token, pfx) => {
      if (!token) return 0;
      const str = String(token).trim();
      const match = str.match(new RegExp('^' + pfx + '-(\\d+)$', 'i')) || str.match(/-(\d+)$/);
      return match ? parseInt(match[1], 10) : 0;
    };

    if (resolvedType === 'hospital_bill' || resolvedType === 'advance_bill') {
      const expType = resolvedType === 'advance_bill' ? 'advance' : 'hospital';
      (app.state.bills || []).forEach(b => {
        if (String(b.expenseType || '').toLowerCase().trim() === expType) {
          const n = extractNum(b.tokenNumber, prefix);
          if (n > maxNum) maxNum = n;
        }
      });
    } else if (resolvedType === 'hospital_slip' || resolvedType === 'advance_slip') {
      const expType = resolvedType === 'advance_slip' ? 'advance' : 'hospital';
      (app.state.temporarySlips || []).forEach(s => {
        if (String(s.expenseType || '').toLowerCase().trim() === expType) {
          const n = extractNum(s.tokenNumber, prefix);
          if (n > maxNum) maxNum = n;
        }
      });
    } else {
      (app.state.temporarySlips || []).forEach(s => {
        const n = extractNum(s.tokenNumber, prefix);
        if (n > maxNum) maxNum = n;
      });
    }

    return `${prefix}-${maxNum + 1}`;
  },

  /** Default prefix for every bill Label ID (Noor Hospital). */
  LABEL_ID_PREFIX: '73-',

  /**
   * Normalises a hand-typed Label ID so it always carries a pressing prefix.
   * "123" -> "73-123", "73" -> "73-", "73-" -> "" (prefix alone means no label).
   * A bare prefix is treated as empty so untouched defaults never collide.
   */
  normalizeLabelId(value) {
    let v = String(value == null ? '' : value).trim();
    if (!v) return '';
    const m = v.match(/^(73|54)[-]?(\d*)$/);
    if (m) v = `${m[1]}-${m[2]}`;
    else if (!/^(73|54)-/.test(v)) v = `${app.LABEL_ID_PREFIX}${v.replace(/^[-]+/, '')}`;
    if (v === '73-' || v === '54-') return '';
    return v;
  },

  /**
   * Returns only true active, pending temporary slips.
   * Explicitly filters out:
   * 1) status === 'converted'
   * 2) Any slip whose ID is already referenced by a final bill (b.slipId) in the bills store.
   */
  getActiveTemporarySlips() {
    const convertedSlipIds = new Set(
      (app.state.bills || [])
        .filter(b => b.slipId !== null && b.slipId !== undefined && b.slipId !== '')
        .map(b => String(b.slipId))
    );
    return (app.state.temporarySlips || []).filter(s => 
      s.status !== 'converted' && !convertedSlipIds.has(String(s.id))
    );
  },

  // Simple Authentication Module
  auth: {
    credentials: {
      username: 'MUBASHAR',
      password: '6006212045'
    },

    isLoggedIn() {
      return localStorage.getItem('noor_user_logged_in') === 'true';
    },

    getUsername() {
      return localStorage.getItem('noor_username') || 'Guest';
    },

    login(username, password) {
      const errBanner = document.getElementById('login-error-banner');
      const errText = document.getElementById('login-error-text');
      const card = document.getElementById('login-card');
      const submitBtn = document.getElementById('btn-login-submit');

      const u = (username || '').toUpperCase().trim();
      const p = (password || '').trim();

      if (!u || !p) {
        if (errBanner && errText) {
          errText.textContent = 'Please enter both username and password';
          errBanner.classList.add('show');
        }
        if (card) {
          card.classList.remove('shake');
          void card.offsetWidth;
          card.classList.add('shake');
        }
        app.ui.showToast('Please enter username and password!', 'warning');
        return false;
      }

      if (u === app.auth.credentials.username && p === app.auth.credentials.password) {
        if (submitBtn) submitBtn.classList.add('loading');
        if (errBanner) errBanner.classList.remove('show');

        localStorage.setItem('noor_user_logged_in', 'true');
        localStorage.setItem('noor_username', u);
        
        // Populate Supabase credentials in localStorage automatically
        app.auth.embedSupabaseCredentials();

        app.ui.showToast('Logged in successfully!');
        app.auth.showApp();
        
        // Reload all data from Supabase to IndexedDB since it's a new device/session
        app.sync.pullAllData(true).then(() => {
          app.syncState();
        }).catch(err => {
          console.error('Initial pull on login failed:', err);
        }).finally(() => {
          if (submitBtn) submitBtn.classList.remove('loading');
        });
        
        return true;
      } else {
        if (errBanner && errText) {
          errText.textContent = 'Invalid username or password! Please check credentials.';
          errBanner.classList.add('show');
        }
        if (card) {
          card.classList.remove('shake');
          void card.offsetWidth;
          card.classList.add('shake');
        }
        const pwInput = document.getElementById('login-password');
        if (pwInput) {
          pwInput.focus();
          pwInput.select();
        }
        app.ui.showToast('Invalid username or password!', 'error');
        return false;
      }
    },

    logout() {
      localStorage.removeItem('noor_user_logged_in');
      localStorage.removeItem('noor_username');
      localStorage.removeItem('noor_active_panel');
      try { history.replaceState(null, '', window.location.pathname); } catch (_) {}
      app.ui.showToast('Logged out successfully.');
      app.auth.showLogin();
      setTimeout(() => location.reload(), 300);
    },

    showApp() {
      const loginScreen = document.getElementById('login-screen');
      const appLayout = document.querySelector('.app-layout');
      const submitBtn = document.getElementById('btn-login-submit');
      const errBanner = document.getElementById('login-error-banner');

      if (submitBtn) submitBtn.classList.remove('loading');
      if (errBanner) errBanner.classList.remove('show');
      if (loginScreen) {
        loginScreen.style.display = 'none';
        loginScreen.classList.remove('active');
      }
      if (appLayout) {
        appLayout.style.display = ''; // Preserve CSS flex/grid rules across desktop and mobile!
      }
      
      const userDisplay = document.getElementById('user-display-name');
      if (userDisplay) userDisplay.textContent = app.auth.getUsername();
    },

    showLogin() {
      const loginScreen = document.getElementById('login-screen');
      const appLayout = document.querySelector('.app-layout');
      const submitBtn = document.getElementById('btn-login-submit');
      const errBanner = document.getElementById('login-error-banner');
      const pwInput = document.getElementById('login-password');
      const userInput = document.getElementById('login-username');

      if (submitBtn) submitBtn.classList.remove('loading');
      if (errBanner) errBanner.classList.remove('show');
      if (pwInput) pwInput.value = '';

      // Close any open mobile submenus
      document.querySelectorAll('.mobile-submenu-overlay.active').forEach(el => el.classList.remove('active'));

      if (loginScreen) {
        loginScreen.style.display = 'flex';
        loginScreen.classList.add('active');
      }
      if (appLayout) appLayout.style.display = 'none';

      // Auto focus username field
      setTimeout(() => {
        if (userInput) userInput.focus();
      }, 100);
    },

    embedSupabaseCredentials() {
      const embeddedUrl = 'https://lwnowxuqsqffhttfudxd.supabase.co';
      const embeddedKey = 'sb_publishable_nLS45eVXGjhh2N_GF_l2mQ_c5TGpqWm';
      const embeddedBucket = 'bills';

      localStorage.setItem('noor_supabase_url', embeddedUrl);
      localStorage.setItem('noor_supabase_key', embeddedKey);
      localStorage.setItem('noor_supabase_bucket', embeddedBucket);

      app.db.setSetting('supabaseUrl', embeddedUrl);
      app.db.setSetting('supabaseKey', embeddedKey);
      app.db.setSetting('supabaseBucket', embeddedBucket);
    }
  },

  // Supabase Database CRUD client module
  supabase: {
    url: '',
    key: '',
    bucket: '',

    isConfigured() {
      return !!((localStorage.getItem('noor_supabase_url') && localStorage.getItem('noor_supabase_key')) || 
             (app.supabase.url && app.supabase.key));
    },

    async init() {
      let url = localStorage.getItem('noor_supabase_url');
      let key = localStorage.getItem('noor_supabase_key');
      let bucket = localStorage.getItem('noor_supabase_bucket');
      
      if (!url || !key || !bucket) {
        url = await app.db.getSetting('supabaseUrl', url || '');
        key = await app.db.getSetting('supabaseKey', key || '');
        bucket = await app.db.getSetting('supabaseBucket', bucket || '');
        if (url) localStorage.setItem('noor_supabase_url', url);
        if (key) localStorage.setItem('noor_supabase_key', key);
        if (bucket) localStorage.setItem('noor_supabase_bucket', bucket);
      }
      
      app.supabase.url = url;
      app.supabase.key = key;
      app.supabase.bucket = bucket;
    },

    async request(table, method = 'GET', body = null, queryParams = {}) {
      if (!app.supabase.url || !app.supabase.key) {
        await app.supabase.init();
      }
      if (!app.supabase.url || !app.supabase.key) {
        throw new Error('Supabase credentials not configured');
      }

      const cleanUrl = app.supabase.url.replace(/\/$/, '');
      let requestUrl = `${cleanUrl}/rest/v1/${table}`;
      
      const query = new URLSearchParams(queryParams);
      if (query.toString()) {
        requestUrl += `?${query.toString()}`;
      }

      const headers = {
        'Authorization': `Bearer ${app.supabase.key}`,
        'apikey': app.supabase.key,
        'Content-Type': 'application/json',
        'Prefer': method === 'POST' ? 'return=representation' : 'return=minimal'
      };

      const options = {
        method,
        headers
      };

      if (body) {
        options.body = JSON.stringify(body);
      }

      const response = await fetch(requestUrl, options);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Supabase request failed: ${response.statusText} (${response.status}) - ${errorText}`);
      }

      if (response.status === 204) {
        return null;
      }
      
      return await response.json();
    },

    async getAll(table) {
      return await app.supabase.request(table, 'GET');
    },

    /**
     * POST/PATCH with automatic recovery when the remote Supabase table is
     * missing a newer column (e.g. tokenNumber, head, vendorCode, attachment
     * fields). Retries without the unknown column so old remote schemas keep
     * working; the dropped field simply stays local-only.
     */
    async requestWithColumnFallback(table, method, payload, queryParams = {}) {
      const body = { ...payload };
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          return await app.supabase.request(table, method, body, queryParams);
        } catch (err) {
          const msg = String((err && err.message) || err || '');
          const colMatch = msg.match(/Could not find the '([^']+)' column/i) || msg.match(/column "?([A-Za-z0-9_]+)"? does not exist/i);
          if (colMatch && colMatch[1] && (colMatch[1] in body)) {
            console.warn(`Supabase table "${table}" lacks column "${colMatch[1]}" — retrying without it (field stays local-only).`);
            delete body[colMatch[1]];
            continue;
          }
          throw err;
        }
      }
    },

    async insert(table, record) {
      // Exclude id for auto-increment columns if it is a temporary local id
      const clone = { ...record };
      delete clone.id;
      // localAttachmentData is a local-only (often huge base64) blob — never upload it.
      // The file itself syncs separately through the storage upload queue.
      delete clone.localAttachmentData;

      const results = await app.supabase.requestWithColumnFallback(table, 'POST', clone);
      return results && results.length > 0 ? results[0] : null;
    },

    async update(table, id, record) {
      const clone = { ...record };
      delete clone.id; // Id should not be in the patch payload body
      delete clone.localAttachmentData;
      const results = await app.supabase.requestWithColumnFallback(table, 'PATCH', clone, { id: `eq.${id}` });
      return results && results.length > 0 ? results[0] : null;
    },

    async delete(table, id) {
      await app.supabase.request(table, 'DELETE', null, { id: `eq.${id}` });
      return true;
    },

    async upsertSetting(key, value) {
      const record = {
        key,
        value: typeof value === 'object' ? JSON.stringify(value) : String(value),
        updated_at: new Date().toISOString(),
        device_id: app.getDeviceId()
      };

      const cleanUrl = app.supabase.url.replace(/\/$/, '');
      const requestUrl = `${cleanUrl}/rest/v1/settings`;
      const headers = {
        'Authorization': `Bearer ${app.supabase.key}`,
        'apikey': app.supabase.key,
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=representation'
      };

      const response = await fetch(requestUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(record)
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Supabase settings upsert failed: ${errorText}`);
      }
      return true;
    }
  },

  // Sync state engine
  sync: {
    status: 'offline',
    isProcessingQueue: false,
    lastError: null,
    _lastFullSyncTime: 0,   // timestamp of last full (non-incremental) pull
    _FULL_SYNC_INTERVAL: 600000, // 10 minutes between full syncs for orphan cleanup

    init() {
      app.sync.checkConnection();

      // Tap the status pill to see the exact sync problem and force a retry
      try {
        const indicator = document.getElementById('sync-status-indicator');
        if (indicator && !indicator._syncDiagBound) {
          indicator._syncDiagBound = true;
          indicator.style.cursor = 'pointer';
          indicator.title = 'Tap to view sync details / retry';
          indicator.addEventListener('click', () => {
            const err = app.sync.lastError;
            if (app.sync.status === 'error' && err && err.message) {
              app.ui.showToast(`Sync blocked (${err.table || 'connection'}): ${String(err.message).slice(0, 160)}`, 'error');
            } else if (app.sync.status === 'synced') {
              app.ui.showToast('Online & synced — checking again...', 'success');
            } else {
              app.ui.showToast(`Status: ${app.sync.status} — checking connection...`, 'info');
            }
            app.sync.checkConnection().then(online => {
              if (online) app.sync.processQueue();
            });
          });
        }
      } catch (e) { console.error(e); }
            
      window.addEventListener('online', () => {
        app.ui.showToast('Network restored. Syncing database & files...', 'info');
        app.sync.checkConnection().then(online => {
          if (online) {
            app.sync.processQueue();
          }
        });
      });
      
      window.addEventListener('offline', () => {
        app.sync.setStatus('offline', 'Offline Mode');
      });

      // Periodic check every 2 minutes (was 20s — reduced to cut egress)
      setInterval(() => {
        if (navigator.onLine && app.supabase.isConfigured() && !app.sync.isProcessingQueue) {
          app.sync.processQueue();
        }
      }, 120000);
    },

    setStatus(status, message) {
      app.sync.status = status;
      const indicator = document.getElementById('sync-status-indicator');
      const dot = document.getElementById('sync-status-dot');
      const text = document.getElementById('sync-status-text');
      
      if (!indicator || !dot || !text) return;
      
      indicator.className = 'sync-status-indicator ' + status;
      text.textContent = message || (status === 'synced' ? 'Online & Synced' : 
                                      status === 'syncing' ? 'Syncing...' : 
                                      status === 'offline' ? 'Offline Mode' : 'Sync Error');
    },

    async checkConnection() {
      if (!navigator.onLine) {
        app.sync.setStatus('offline', 'Offline Mode');
        return false;
      }
      
      if (!app.supabase.isConfigured()) {
        app.sync.setStatus('offline', 'Not Configured');
        return false;
      }

      try {
        const cleanUrl = app.supabase.url.replace(/\/$/, '');
        const response = await fetch(`${cleanUrl}/rest/v1/settings?select=key&limit=1`, {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${app.supabase.key}`,
            'apikey': app.supabase.key
          }
        });
        
        if (response.ok) {
          app.sync.setStatus('synced', 'Online & Synced');
          return true;
        } else {
          app.sync.lastError = { message: `Supabase rejected the connection check (HTTP ${response.status}) — API key or table permissions may be wrong`, table: 'settings', time: new Date().toISOString() };
          app.sync.setStatus('error', 'Sync Error — tap for details');
          return false;
        }
      } catch (err) {
        console.error('Connection check failed:', err);
        app.sync.setStatus('offline', 'Offline (No Connection)');
        return false;
      }
    },

    async queueOperation(table, method, recordId, record) {
      // Never queue an UPDATE/DELETE without a real id — 'id=eq.undefined'
      // would fail on Supabase forever (22P02) and wedge the whole queue.
      if ((method === 'UPDATE' || method === 'DELETE') && (recordId === undefined || recordId === null || recordId === '')) {
        console.warn(`Skipped queueing ${method} on ${table}: missing record id.`);
        return;
      }
      const operation = {
        table,
        method,
        recordId,
        record: record ? JSON.parse(JSON.stringify(record)) : null,
        timestamp: new Date().toISOString()
      };
      
      await app.db.add('sync_queue', operation);
      
      // If online and configured, immediately process the queue instead of showing offline
      if (navigator.onLine && app.supabase.isConfigured()) {
        app.sync.setStatus('syncing', 'Syncing...');
        // Trigger queue processing without blocking
        app.sync.processQueue();
      } else {
        app.sync.setStatus('offline', 'Offline (Queue Pending)');
      }
    },

    async processQueue() {
      if (app.sync.isProcessingQueue) return;
      if (!navigator.onLine || !app.supabase.isConfigured()) return;
      
      app.sync.isProcessingQueue = true;
      try {
        const queue = await app.db.getAll('sync_queue');
        let hadQueueItems = false;
        if (queue.length > 0) {
          hadQueueItems = true;
          app.sync.setStatus('syncing', 'Syncing...');
          
          for (const item of queue) {
            try {
              // Drop stale items that can never succeed (e.g. created before a
              // fix with recordId undefined) so one bad entry cannot wedge sync.
              if ((item.method === 'UPDATE' || item.method === 'DELETE') && (item.recordId === undefined || item.recordId === null || item.recordId === '')) {
                console.warn('Dropping queue item with missing record id:', item);
                await app.db.delete('sync_queue', item.id);
                continue;
              }
              if (item.method === 'INSERT') {
                const result = await app.supabase.insert(item.table, item.record);
                if (result && result.id) {
                  // Delete temporary local record, write actual record (localOnly = true)
                  await app.db.delete(item.table, item.recordId, true);
                  await app.db.put(item.table, null, result, true);
                  
                  // Propagate the real ID down the queue
                  app.sync.updateQueueReferences(queue, item.table, item.recordId, result.id);
                }
              } else if (item.method === 'UPDATE') {
                await app.supabase.update(item.table, item.recordId, item.record);
              } else if (item.method === 'DELETE') {
                await app.supabase.delete(item.table, item.recordId);
              } else if (item.method === 'SET_SETTING') {
                await app.supabase.upsertSetting(item.recordId, item.record.value);
              }
              
              await app.db.delete('sync_queue', item.id);
            } catch (itemErr) {
              const msg = String((itemErr && itemErr.message) || itemErr || '');
              const isMissingTable = msg.includes('PGRST205') || msg.includes('schema cache') || msg.includes('Could not find the table');
              const isBadValue = msg.includes('22P02') || msg.includes('invalid input syntax');
              const isVendorConflict = (item.table === 'vendors' || item.table === 'heads' || item.table === 'upi_reconciliations') && (msg.includes('duplicate') || msg.includes('already exists') || msg.includes('23505') || msg.includes('unique'));
              if (isMissingTable || isVendorConflict || isBadValue) {
                console.warn('Dropping non-blocking queue item (missing table, duplicate, or invalid value):', item, itemErr);
                if (isVendorConflict && (item.table === 'vendors' || item.table === 'heads') && item.recordId) {
                  try { await app.db.delete(item.table, item.recordId, true); } catch (_) {}
                }
                try { await app.db.delete('sync_queue', item.id); } catch (_) {}
                continue;
              }
              console.error('Failed to sync queue item:', item, itemErr);
              app.sync.lastError = { message: msg || 'Unknown sync error', table: item.table, time: new Date().toISOString() };
              app.sync.setStatus('error', 'Sync Error — tap for details');
              return;
            }
          }
        }
        
        // Pull data from remote: incremental (only changes) or full (periodic orphan cleanup)
        // Skip pull entirely when queue was empty AND no full sync is due — nothing has changed.
        const now = Date.now();
        const needsFullSync = (now - app.sync._lastFullSyncTime) >= app.sync._FULL_SYNC_INTERVAL;
        if (hadQueueItems || needsFullSync) {
          await app.sync.pullAllData(needsFullSync);
          if (needsFullSync) app.sync._lastFullSyncTime = now;
        }
        app.sync.lastError = null;
        app.sync.setStatus('synced', 'Online & Synced');
        await app.syncState();
        if (window.app && app.receipts && app.receipts.syncNow) {
          app.receipts.syncNow(false).catch(() => {});
        }
      } catch (err) {
        console.error('Sync queue processing error:', err);
        app.sync.lastError = { message: String((err && err.message) || err || 'Unknown sync error'), table: 'sync', time: new Date().toISOString() };
        app.sync.setStatus('error', 'Sync Error — tap for details');
      } finally {
        app.sync.isProcessingQueue = false;
      }
    },

    updateQueueReferences(queue, table, oldId, newId) {
      if (newId === undefined || newId === null) return;
      for (const item of queue) {
        if (!item.record) continue;
        if (item.table === 'bills' && table === 'temporary_slips' && item.record.slipId === oldId) {
          item.record.slipId = newId;
          app.db.put('sync_queue', null, item);
        }
        if (item.table === table && item.recordId === oldId) {
          item.recordId = newId;
          if (item.record) item.record.id = newId;
          app.db.put('sync_queue', null, item);
        }
      }
    },

    /**
     * Pull data from Supabase tables.
     * @param {boolean} fullSync - If true, pulls ALL rows (for orphan cleanup / first sync).
     *                             If false/undefined, performs incremental delta sync (only rows
     *                             updated since last pull) to minimize egress.
     */
    async pullAllData(fullSync = false) {
      if (!app.supabase.isConfigured()) return;

      // If a reset was deferred while offline, execute it on Supabase now before pulling.
      if (localStorage.getItem('noor_database_reset_pending') === 'true') {
        await app.sync.wipeRemoteTables();
        localStorage.removeItem('noor_database_reset_pending');
        // After a wipe, clear all sync timestamps so next pull is full
        app.sync._clearSyncTimestamps();
        fullSync = true;
      }
      
      const tables = ['advance_cash', 'hospital_cash', 'temporary_slips', 'bills', 'transfers', 'hospital_deposits', 'accounts_register', 'vendors', 'heads', 'upi_reconciliations'];
      
      for (const table of tables) {
        try {
          // Determine if this is an incremental or full pull
          const lastSyncKey = `noor_sync_ts_${table}`;
          const lastSyncTS = fullSync ? '' : (localStorage.getItem(lastSyncKey) || '');
          const isIncremental = !!lastSyncTS;
          
          // Fetch: either delta (updated since lastSyncTS) or full table
          let remoteRecords;
          if (isIncremental) {
            remoteRecords = await app.supabase.request(table, 'GET', null, {
              'updated_at': `gte.${lastSyncTS}`,
              'order': 'updated_at.asc'
            });
          } else {
            remoteRecords = await app.supabase.getAll(table);
          }
          
          const localRecords = await app.db.getAll(table);
          const localMap = new Map(localRecords.map(r => [r.id, r]));

          // Build sets of pending queue operations so we never overwrite local intent
          const syncQueue = await app.db.getAll('sync_queue');
          const queuedInserts = new Set(syncQueue.filter(q => q.table === table && q.method === 'INSERT').map(q => String(q.recordId)));
          const queuedDeletes = new Set(syncQueue.filter(q => q.table === table && q.method === 'DELETE').map(q => String(q.recordId)));
          
          // Track the latest updated_at we see so we can narrow the next incremental pull
          let latestUpdatedAt = lastSyncTS;
          
          for (const remote of remoteRecords) {
            if (remote.amount !== undefined) remote.amount = parseFloat(remote.amount);
            if (remote.slipId !== undefined && remote.slipId !== null) remote.slipId = parseInt(remote.slipId);
            if (remote.transferId !== undefined && remote.transferId !== null) remote.transferId = parseInt(remote.transferId);

            // Track latest timestamp for next incremental sync
            if (remote.updated_at && remote.updated_at > latestUpdatedAt) {
              latestUpdatedAt = remote.updated_at;
            }

            // Skip any record that is queued for local deletion – do not restore it.
            if (queuedDeletes.has(String(remote.id))) continue;
            
            const local = localMap.get(remote.id);
            if (!remote.tokenNumber && local && local.tokenNumber) {
              remote.tokenNumber = local.tokenNumber;
            }
            // Keep a locally typed Label ID if the remote row does not have one yet
            if (!remote.labelId && local && local.labelId) {
              remote.labelId = local.labelId;
            }
            if (!local) {
              if (table === 'vendors' && remote.name) {
                const normRemote = String(remote.name).trim().toLowerCase();
                if (app.vendors && app.vendors.isVendorDeleted && app.vendors.isVendorDeleted(normRemote)) {
                  continue;
                }
                const localSameName = localRecords.find(l => l && l.name && String(l.name).trim().toLowerCase() === normRemote);
                if (localSameName && String(localSameName.id) !== String(remote.id)) {
                  await app.db.delete('vendors', localSameName.id, true);
                  localMap.delete(localSameName.id);
                }
              } else if (table === 'heads' && remote.name) {
                const normRemote = String(remote.name).trim().toUpperCase();
                if (app.heads && app.heads.isHeadDeleted && app.heads.isHeadDeleted(normRemote)) {
                  continue;
                }
                const localSameName = localRecords.find(l => l && l.name && String(l.name).trim().toUpperCase() === normRemote);
                if (localSameName && String(localSameName.id) !== String(remote.id)) {
                  await app.db.delete('heads', localSameName.id, true);
                  localMap.delete(localSameName.id);
                }
              }
              await app.db.put(table, null, remote, true); // localOnly = true
            } else {
              const localUpdatedAt = new Date(local.updated_at || 0).getTime();
              const remoteUpdatedAt = new Date(remote.updated_at || 0).getTime();
              
              if (remoteUpdatedAt >= localUpdatedAt) {
                await app.db.put(table, null, remote, true); // localOnly = true
              }
            }
          }
          
          // Orphan cleanup: only possible during a full sync (we have the complete remote picture)
          if (!isIncremental) {
            const remoteIds = new Set(remoteRecords.map(r => String(r.id)));
            
            for (const local of localRecords) {
              if (!remoteIds.has(String(local.id)) && !queuedInserts.has(String(local.id))) {
                await app.db.delete(table, local.id, true); // localOnly = true
              }
            }
          }

          // Defensive cleanup: Ensure no duplicate vendor or head names linger in IndexedDB
          if (table === 'vendors') {
            const allDbVendors = await app.db.getAll('vendors');
            const seenVendorNames = new Set();
            for (const v of allDbVendors) {
              if (!v || !v.name) continue;
              const n = String(v.name).trim().toLowerCase();
              if ((app.vendors && app.vendors.isVendorDeleted && app.vendors.isVendorDeleted(n)) || seenVendorNames.has(n)) {
                await app.db.delete('vendors', v.id, true);
              } else {
                seenVendorNames.add(n);
              }
            }
          } else if (table === 'heads') {
            const allDbHeads = await app.db.getAll('heads');
            const seenHeadNames = new Set();
            for (const h of allDbHeads) {
              if (!h || !h.name) continue;
              const n = String(h.name).trim().toUpperCase();
              if ((app.heads && app.heads.isHeadDeleted && app.heads.isHeadDeleted(n)) || seenHeadNames.has(n)) {
                await app.db.delete('heads', h.id, true);
              } else {
                seenHeadNames.add(n);
              }
            }
          }
          
          // Save the sync timestamp for this table so next pull is incremental
          if (latestUpdatedAt) {
            localStorage.setItem(lastSyncKey, latestUpdatedAt);
          }
        } catch (err) {
          console.error(`Failed to pull table ${table}:`, err);
          const pullMsg = String((err && err.message) || err || '');
          const isMissingTable = pullMsg.includes('PGRST205') || pullMsg.includes('schema cache') || pullMsg.includes('Could not find the table');
          if (table === 'vendors' || table === 'heads' || table === 'upi_reconciliations' || isMissingTable) {
            console.warn(`Supabase ${table} table not configured yet or inaccessible. Preserving local data.`);
            continue;
          }
          app.sync.lastError = { message: pullMsg || 'Unknown pull error', table, time: new Date().toISOString() };
          throw err;
        }
      }
      
      try {
        // Settings: incremental pull
        const settingsSyncKey = 'noor_sync_ts_settings';
        const lastSettingsSync = fullSync ? '' : (localStorage.getItem(settingsSyncKey) || '');
        let remoteSettings;
        if (lastSettingsSync) {
          remoteSettings = await app.supabase.request('settings', 'GET', null, {
            'updated_at': `gte.${lastSettingsSync}`
          });
        } else {
          remoteSettings = await app.supabase.getAll('settings');
        }
        let latestSettingsTs = lastSettingsSync;
        for (const remote of remoteSettings) {
          // Never let a remote setting overwrite local Supabase credentials
          if (remote.key === 'supabaseUrl' || remote.key === 'supabaseKey' || remote.key === 'supabaseBucket') continue;
          await app.db.setSetting(remote.key, remote.value, true); // localOnly = true
          if (remote.updated_at && remote.updated_at > latestSettingsTs) {
            latestSettingsTs = remote.updated_at;
          }
        }
        if (latestSettingsTs) {
          localStorage.setItem(settingsSyncKey, latestSettingsTs);
        }
      } catch (err) {
        console.error('Failed to pull settings:', err);
      }

      // Let local-only modules (e.g. Notepad) refresh from the newly pulled copy
      try { window.dispatchEvent(new CustomEvent('noor:data-pulled')); } catch (_) {}
    },

    /**
     * Clear all sync timestamps (used after database reset / wipe).
     */
    _clearSyncTimestamps() {
      const tables = ['advance_cash', 'hospital_cash', 'temporary_slips', 'bills', 'transfers', 'hospital_deposits', 'accounts_register', 'vendors', 'heads', 'upi_reconciliations', 'settings'];
      for (const t of tables) {
        localStorage.removeItem(`noor_sync_ts_${t}`);
      }
      localStorage.removeItem('noor_receipts_last_sync');
      app.sync._lastFullSyncTime = 0;
    },

    /**
     * Delete all rows from every Supabase data table (used by Reset Database).
     */
    async wipeRemoteTables() {
      const tables = ['advance_cash', 'hospital_cash', 'temporary_slips', 'bills', 'transfers', 'hospital_deposits', 'accounts_register', 'vendors', 'heads', 'upi_reconciliations'];
      for (const table of tables) {
        try {
          // Delete all rows by using a filter that matches every row (id > 0)
          const cleanUrl = app.supabase.url.replace(/\/$/, '');
          const requestUrl = `${cleanUrl}/rest/v1/${table}?id=gt.0`;
          const headers = {
            'Authorization': `Bearer ${app.supabase.key}`,
            'apikey': app.supabase.key,
            'Content-Type': 'application/json'
          };
          await fetch(requestUrl, { method: 'DELETE', headers });
        } catch (err) {
          console.error(`Failed to wipe remote table ${table}:`, err);
        }
      }
    }
  },

  // ==========================================
  // INDEXEDDB ENGINE
  // ==========================================
  db: {
    /**
     * Initializes the IndexedDB database structure.
     */
    init() {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(app.dbConfig.name, app.dbConfig.version);
        
        request.onerror = () => {
          app.ui.showToast('Database connection failed!', 'error');
          reject(request.error);
        };
        
        request.onsuccess = () => {
          resolve(request.result);
        };
        
        request.onupgradeneeded = (event) => {
          const db = request.result;
          
          if (!db.objectStoreNames.contains('settings')) {
            db.createObjectStore('settings');
          }
          if (!db.objectStoreNames.contains('advance_cash')) {
            db.createObjectStore('advance_cash', { keyPath: 'id', autoIncrement: true });
          }
          if (!db.objectStoreNames.contains('hospital_cash')) {
            db.createObjectStore('hospital_cash', { keyPath: 'id', autoIncrement: true });
          }
          if (!db.objectStoreNames.contains('temporary_slips')) {
            db.createObjectStore('temporary_slips', { keyPath: 'id', autoIncrement: true });
          }
          if (!db.objectStoreNames.contains('bills')) {
            db.createObjectStore('bills', { keyPath: 'id', autoIncrement: true });
          }
          if (!db.objectStoreNames.contains('transfers')) {
            db.createObjectStore('transfers', { keyPath: 'id', autoIncrement: true });
          }
          if (!db.objectStoreNames.contains('sync_queue')) {
            const queueStore = db.createObjectStore('sync_queue', { keyPath: 'id', autoIncrement: true });
            queueStore.createIndex('status', 'status', { unique: false });
          }
          if (!db.objectStoreNames.contains('hospital_deposits')) {
            db.createObjectStore('hospital_deposits', { keyPath: 'id', autoIncrement: true });
          }
          if (!db.objectStoreNames.contains('accounts_register')) {
            db.createObjectStore('accounts_register', { keyPath: 'id', autoIncrement: true });
          }
          if (!db.objectStoreNames.contains('vendors')) {
            db.createObjectStore('vendors', { keyPath: 'id', autoIncrement: true });
          }
          if (!db.objectStoreNames.contains('heads')) {
            db.createObjectStore('heads', { keyPath: 'id', autoIncrement: true });
          }
          if (!db.objectStoreNames.contains('upi_reconciliations')) {
            db.createObjectStore('upi_reconciliations', { keyPath: 'id', autoIncrement: true });
          }
        };
      });
    },

    /**
     * Helper to perform database transaction.
     */
    getTransaction(storeName, mode = 'readonly') {
      return app.db.init().then(db => {
        const transaction = db.transaction(storeName, mode);
        return transaction.objectStore(storeName);
      });
    },

    /**
     * Retrieve all items from a store.
     */
    getAll(storeName) {
      return new Promise((resolve, reject) => {
        app.db.getTransaction(storeName, 'readonly')
          .then(store => {
            const request = store.getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          })
          .catch(reject);
      });
    },

    /**
     * Add a record to a store. Intercepts write to sync to Supabase first when online.
     */
    async add(storeName, record, localOnly = false) {
      if (storeName === 'settings' || storeName === 'sync_queue') {
        return new Promise((resolve, reject) => {
          app.db.getTransaction(storeName, 'readwrite')
            .then(store => {
              const request = store.add(record);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            })
            .catch(reject);
        });
      }

      if (!localOnly) {
        record.device_id = app.getDeviceId();
        const now = new Date().toISOString();
        if (!record.created_at) record.created_at = now;
        record.updated_at = now;
      }

      // Always save instantly to local IndexedDB
      const tempId = await new Promise((resolve, reject) => {
        app.db.getTransaction(storeName, 'readwrite')
          .then(store => {
            const request = store.add(record);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          })
          .catch(reject);
      });

      record.id = tempId;

      if (!localOnly) {
        // Queue the sync operation
        await app.sync.queueOperation(storeName, 'INSERT', tempId, record);
        // Trigger background sync in non-blocking manner
        app.sync.processQueue();
      }

      return tempId;
    },

    /**
     * Put (update) a record in a store. Intercepts write to sync to Supabase first when online.
     */
    async put(storeName, key, record, localOnly = false) {
      if (storeName === 'settings' || storeName === 'sync_queue') {
        return new Promise((resolve, reject) => {
          app.db.getTransaction(storeName, 'readwrite')
            .then(store => {
              let request;
              if (store.keyPath) {
                request = store.put(record);
              } else {
                request = store.put(record, key);
              }
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            })
            .catch(reject);
        });
      }

      // Only stamp device metadata when this is a user-initiated write, not a remote pull
      if (!localOnly) {
        record.device_id = app.getDeviceId();
        record.updated_at = new Date().toISOString();
      }

      const recordId = record.id;

      // Always save instantly to local IndexedDB
      await new Promise((resolve, reject) => {
        app.db.getTransaction(storeName, 'readwrite')
          .then(store => {
            const request = store.put(record);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          })
          .catch(reject);
      });

      if (!localOnly) {
        // Queue sync and trigger background sync asynchronously
        await app.sync.queueOperation(storeName, 'UPDATE', recordId, record);
        app.sync.processQueue();
      }

      return recordId;
    },

    /**
     * Delete a record by ID. Intercepts delete to sync to Supabase first when online.
     */
    async delete(storeName, id, localOnly = false) {
      if (storeName === 'settings' || storeName === 'sync_queue') {
        return new Promise((resolve, reject) => {
          app.db.getTransaction(storeName, 'readwrite')
            .then(store => {
              const request = store.delete(id);
              request.onsuccess = () => resolve();
              request.onerror = () => reject(request.error);
            })
            .catch(reject);
        });
      }

      // Always save instantly to local IndexedDB
      await new Promise((resolve, reject) => {
        app.db.getTransaction(storeName, 'readwrite')
          .then(store => {
            store.delete(id);
            if (typeof id === 'string' && !isNaN(parseInt(id, 10))) {
              try { store.delete(parseInt(id, 10)); } catch (_) {}
            } else if (typeof id === 'number') {
              try { store.delete(String(id)); } catch (_) {}
            }
            resolve();
          })
          .catch(reject);
      });

      if (!localOnly) {
        // Queue delete operation and trigger background sync asynchronously
        await app.sync.queueOperation(storeName, 'DELETE', id, null);
        app.sync.processQueue();
      }
    },

    /**
     * Retrieve settings keys.
     */
    getSetting(key, defaultValue) {
      return new Promise((resolve, reject) => {
        app.db.getTransaction('settings', 'readonly')
          .then(store => {
            const request = store.get(key);
            request.onsuccess = () => resolve(request.result !== undefined ? request.result : defaultValue);
            request.onerror = () => reject(request.error);
          })
          .catch(reject);
      });
    },

    /**
     * Save settings key. Intercepts settings changes to sync to Supabase settings when appropriate.
     */
    async setSetting(key, value, localOnly = false) {
      const shouldSync = key !== 'supabaseUrl' && key !== 'supabaseKey' && key !== 'supabaseBucket';

      // Always save instantly to local settings cache
      await new Promise((resolve, reject) => {
        app.db.getTransaction('settings', 'readwrite')
          .then(store => {
            const request = store.put(value, key);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
          })
          .catch(reject);
      });

      if (shouldSync && !localOnly) {
        await app.sync.queueOperation('settings', 'SET_SETTING', key, { value });
        app.sync.processQueue();
      }
    },

    /**
     * Export all data as a backup JSON file.
     */
    async exportBackup() {
      try {
        const receiptsData = (window.app && app.receipts && app.receipts.getAllReceipts)
          ? app.receipts.getAllReceipts()
          : JSON.parse(localStorage.getItem('noor_staff_receipts_v1') || '[]');

        const backup = {
          openingAdvanceCash: app.state.openingAdvanceCash,
          openingHospitalCash: app.state.openingHospitalCash,
          theme: app.state.theme,
          advance_cash: await app.db.getAll('advance_cash'),
          hospital_cash: await app.db.getAll('hospital_cash'),
          temporary_slips: await app.db.getAll('temporary_slips'),
          bills: await app.db.getAll('bills'),
          transfers: await app.db.getAll('transfers'),
          hospital_deposits: await app.db.getAll('hospital_deposits'),
          accounts_register: await app.db.getAll('accounts_register'),
          upi_reconciliations: await app.db.getAll('upi_reconciliations'),
          vendors: await app.db.getAll('vendors'),
          heads: await app.db.getAll('heads'),
          staff_receipts: receiptsData
        };
        
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `NoorHospital_Backup_${app.getTodayISO()}.json`;
        link.click();
        URL.revokeObjectURL(url);
        app.ui.showToast('Backup JSON file exported successfully!');
      } catch (err) {
        console.error(err);
        app.ui.showToast('Failed to export backup data.', 'error');
      }
    },

    /**
     * Wipes and restores the database using a backup file.
     */
    async importBackup(file) {
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        
        // Simple verification
        if (data.openingAdvanceCash === undefined || data.openingHospitalCash === undefined) {
          throw new Error('Invalid backup file headers.');
        }

        const db = await app.db.init();

        // Preserve Supabase credentials
        const savedUrl = await app.db.getSetting('supabaseUrl', '');
        const savedKey = await app.db.getSetting('supabaseKey', '');
        const savedBucket = await app.db.getSetting('supabaseBucket', '');
        
        // Wipe all stores first
        for (const storeName of app.dbConfig.stores) {
          await new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const req = store.clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
          });
        }

        // Restore Settings
        await app.db.setSetting('openingAdvanceCash', parseFloat(data.openingAdvanceCash) || 0);
        await app.db.setSetting('openingHospitalCash', parseFloat(data.openingHospitalCash) || 0);
        await app.db.setSetting('theme', data.theme || 'dark');

        // Restore Supabase credentials
        if (savedUrl) await app.db.setSetting('supabaseUrl', savedUrl);
        if (savedKey) await app.db.setSetting('supabaseKey', savedKey);
        if (savedBucket) await app.db.setSetting('supabaseBucket', savedBucket);

        // Restore Ledgers & Registers
        const restoreStore = async (storeName, records) => {
          if (!records || !records.length) return;
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          for (const item of records) {
            store.add(item);
          }
          return new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        };

        await restoreStore('advance_cash', data.advance_cash);
        await restoreStore('hospital_cash', data.hospital_cash);
        await restoreStore('temporary_slips', data.temporary_slips);
        await restoreStore('bills', data.bills);
        await restoreStore('transfers', data.transfers);
        await restoreStore('hospital_deposits', data.hospital_deposits);
        await restoreStore('accounts_register', data.accounts_register);
        await restoreStore('upi_reconciliations', data.upi_reconciliations);
        await restoreStore('vendors', data.vendors);
        await restoreStore('heads', data.heads);

        if (Array.isArray(data.staff_receipts)) {
          localStorage.setItem('noor_staff_receipts_v1', JSON.stringify(data.staff_receipts));
        }

        app.ui.showToast('Database successfully restored from JSON!');
        setTimeout(() => location.reload(), 1500);
      } catch (err) {
        console.error(err);
        app.ui.showToast(`Import failed: ${err.message}`, 'error');
      }
    },

    /**
     * Prompts the user to reset the database.
     */
    promptResetDatabase() {
      app.ui.showConfirm(
        'Reset Database',
        'Warning: This will permanently erase ALL ledger records on this device AND the cloud database. You should export a backup file first. This action cannot be undone.',
        async () => {
          try {
            const db = await app.db.init();
            
            // Preserve Supabase credentials
            const savedUrl = await app.db.getSetting('supabaseUrl', '');
            const savedKey = await app.db.getSetting('supabaseKey', '');
            const savedBucket = await app.db.getSetting('supabaseBucket', '');

            // 1. Wipe ALL local IndexedDB stores
            for (const storeName of app.dbConfig.stores) {
              await new Promise((resolve, reject) => {
                const tx = db.transaction(storeName, 'readwrite');
                const store = tx.objectStore(storeName);
                const req = store.clear();
                req.onsuccess = () => resolve();
                req.onerror = () => reject(req.error);
              });
            }

            // 2. Restore Supabase credentials so connectivity is preserved
            if (savedUrl) await app.db.setSetting('supabaseUrl', savedUrl);
            if (savedKey) await app.db.setSetting('supabaseKey', savedKey);
            if (savedBucket) await app.db.setSetting('supabaseBucket', savedBucket);

            // 3. Also wipe remote Supabase tables to prevent auto-restore on next sync
            if (navigator.onLine && app.supabase.isConfigured()) {
              app.ui.showToast('Clearing cloud database...', 'info');
              await app.sync.wipeRemoteTables();
            } else {
              // Offline: mark a pending reset flag so it runs on next online sync
              localStorage.setItem('noor_database_reset_pending', 'true');
            }

            app.ui.showToast('Database wiped successfully. All cloud records cleared.');
            setTimeout(() => location.reload(), 1800);
          } catch (err) {
            console.error('Reset failed:', err);
            app.ui.showToast('Reset failed: ' + err.message, 'error');
          }
        }
      );
    },

    /**
     * Prompts the user to delete a record and handles dependencies.
     */
    promptDelete(storeName, id) {
      // Locked batches: bills inside them cannot be deleted (removed)
      if (storeName === 'bills') {
        const lockedBill = app.state.bills.find(b => b.id === id);
        if (lockedBill && app.ui.isBillLocked(lockedBill)) {
          app.ui.batchLockedToast(app.ui.batchTypeOfBill(lockedBill), lockedBill.clearBatch);
          return;
        }
      }
      if (storeName === 'temporary_slips') {
        // Deleting a converted slip also deletes its bill
        const linkedBill = app.state.bills.find(b => b.slipId === id);
        if (linkedBill && app.ui.isBillLocked(linkedBill)) {
          app.ui.batchLockedToast(app.ui.batchTypeOfBill(linkedBill), linkedBill.clearBatch);
          return;
        }
      }
      let message = 'Are you sure you want to delete this record?';
      if (storeName === 'temporary_slips') {
        const slip = app.state.temporarySlips.find(s => s.id === id);
        if (slip && slip.status === 'converted') {
          message = 'This temporary slip was converted to a final bill. Deleting it will also delete the associated final bill. Are you sure you want to proceed?';
        } else {
          message = 'Are you sure you want to delete this temporary slip?';
        }
      } else if (storeName === 'bills') {
        const bill = app.state.bills.find(b => b.id === id);
        if (bill && bill.slipId) {
          message = 'This bill was converted from a temporary slip. Deleting it will revert the temporary slip status back to pending. Are you sure?';
        } else {
          message = 'Are you sure you want to delete this bill?';
        }
      } else if (storeName === 'transfers') {
        message = 'Are you sure you want to delete this transfer?';
      } else if (storeName === 'accounts_register') {
        message = 'Are you sure you want to delete this Accounts Department entry?';
      }

      app.ui.showConfirm('Confirm Delete', message, async () => {
        try {
          if (storeName === 'temporary_slips') {
            const slip = app.state.temporarySlips.find(s => s.id === id);
            if (slip) {
              await app.attachments.deleteRecordAttachment(slip);
            }
            const associatedBill = app.state.bills.find(b => b.slipId === id);
            if (associatedBill) {
              await app.attachments.deleteRecordAttachment(associatedBill);
              await app.db.delete('bills', associatedBill.id);
            }
            await app.db.delete('temporary_slips', id);
          } else if (storeName === 'bills') {
            const bill = app.state.bills.find(b => b.id === id);
            if (bill) {
              await app.attachments.deleteRecordAttachment(bill);
              if (bill.slipId) {
                const slip = app.state.temporarySlips.find(s => s.id === bill.slipId);
                if (slip) {
                  slip.status = 'pending';
                  await app.db.put('temporary_slips', slip.id, slip);
                }
              }
            }
            await app.db.delete('bills', id);
          } else if (storeName === 'transfers') {
            await app.db.delete('transfers', id);
          } else if (storeName === 'accounts_register') {
            await app.db.delete('accounts_register', id);
          } else if (storeName === 'hospital_deposits') {
            const deposit = app.state.hospitalDeposits.find(d => d.id === id);
            if (deposit) {
              await app.attachments.deleteRecordAttachment(deposit);
            }
            await app.db.delete('hospital_deposits', id);
          } else {
            await app.db.delete(storeName, id);
          }
          app.ui.showToast('Record deleted successfully.');
          app.syncState();
        } catch (err) {
          app.ui.showToast('Failed to delete: ' + err.message, 'error');
        }
      });
    }
  },

  // ==========================================
  // STATE CALCULATIONS & DATA PIPELINE
  // ==========================================
  // Instantaneous in-memory balance calculation reflecting physical cash movement (Hospital ⇄ Muhasib)
  recalculateCashBorrowingBalances() {
    let cbH2MPending = 0; // Drawn from Hospital Cash, in Muhasib hand
    let cbM2HPending = 0; // Drawn from Muhasib Cash, in Hospital counter
    try {
      if (window.CashBorrow && typeof window.CashBorrow.getTotals === 'function') {
        const cbTotals = window.CashBorrow.getTotals();
        cbH2MPending = Number(cbTotals.h2mPending) || 0;
        cbM2HPending = Number(cbTotals.m2hPending) || 0;
      } else {
        const rawCb = JSON.parse(localStorage.getItem('noor_cash_borrow_v1') || '[]');
        (rawCb || []).forEach(item => {
          if (item && item.status === 'pending') {
            const remaining = Math.max(0, (Number(item.amount) || 0) - (Number(item.settledAmount) || 0));
            if (item.direction === 'hospital_to_muhasib') cbH2MPending += remaining;
            else if (item.direction === 'muhasib_to_hospital') cbM2HPending += remaining;
          }
        });
      }
    } catch (_) {}

    const netBorrowToMuhasib = cbH2MPending - cbM2HPending;
    app.state.cbNetBorrowToMuhasib = netBorrowToMuhasib;
    app.state.cbH2MPending = cbH2MPending;
    app.state.cbM2HPending = cbM2HPending;

    // Determine baseline cash balances
    const curNet = Number(app.state.lastAppliedNetBorrow) || 0;
    const baseAdv = typeof app.state.baseAdvanceCashAvailable === 'number'
      ? app.state.baseAdvanceCashAvailable
      : ((Number(app.state.advanceCashAvailable) || 0) - curNet);
    const baseHosp = typeof app.state.baseHospitalCashAvailable === 'number'
      ? app.state.baseHospitalCashAvailable
      : ((Number(app.state.hospitalCashAvailable) || 0) + curNet);

    app.state.advanceCashAvailable = baseAdv + netBorrowToMuhasib;
    app.state.hospitalCashAvailable = baseHosp - netBorrowToMuhasib;
    app.state.totalCashWithMe = app.state.advanceCashAvailable + app.state.hospitalCashAvailable;
    app.state.lastAppliedNetBorrow = netBorrowToMuhasib;

    // Immediately update DOM elements directly with zero latency
    const setSafeText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.innerText = text;
    };
    if (app.ui && typeof app.ui.formatCurrency === 'function') {
      const advFmt = app.ui.formatCurrency(app.state.advanceCashAvailable);
      const hospFmt = app.ui.formatCurrency(app.state.hospitalCashAvailable);
      const totalFmt = app.ui.formatCurrency(app.state.totalCashWithMe);

      setSafeText('dash-advance-cash', advFmt);
      setSafeText('hero-adv-cash', advFmt);
      setSafeText('dash-hospital-cash', hospFmt);
      setSafeText('hero-hosp-cash', hospFmt);
      setSafeText('dash-total-cash-me', totalFmt);
      setSafeText('math-adv-cash', advFmt);
      setSafeText('math-hosp-cash', hospFmt);
      setSafeText('bs-advance-cash', advFmt);
      setSafeText('bs-hospital-cash', hospFmt);

      const advSub = document.getElementById('dash-advance-cash-sub');
      const hospSub = document.getElementById('dash-hospital-cash-sub');
      if (advSub) {
        if (netBorrowToMuhasib > 0) {
          advSub.innerHTML = `Active float in hand <span style="color:#a855f7; font-weight:700;">(+${app.ui.formatCurrency(netBorrowToMuhasib)} from Hospital)</span>`;
        } else if (netBorrowToMuhasib < 0) {
          advSub.innerHTML = `Active float in hand <span style="color:#0284c7; font-weight:700;">(-${app.ui.formatCurrency(Math.abs(netBorrowToMuhasib))} lent to Hospital)</span>`;
        } else {
          advSub.textContent = 'Active float balance available in hand';
        }
      }
      if (hospSub) {
        if (netBorrowToMuhasib > 0) {
          hospSub.innerHTML = `Counter cash sitting <span style="color:#a855f7; font-weight:700;">(-${app.ui.formatCurrency(netBorrowToMuhasib)} lent to Muhasib)</span>`;
        } else if (netBorrowToMuhasib < 0) {
          hospSub.innerHTML = `Counter cash sitting <span style="color:#0284c7; font-weight:700;">(+${app.ui.formatCurrency(Math.abs(netBorrowToMuhasib))} from Muhasib)</span>`;
        } else {
          hospSub.textContent = 'Current cash collections sitting in counter';
        }
      }
    }
  },

  _isSyncingState: false,
  _pendingSyncState: false,
  async syncState() {
    if (app._isSyncingState) {
      app._pendingSyncState = true;
      return;
    }
    app._isSyncingState = true;
    try {
      // 1. Fetch opening balances & settings
      app.state.openingAdvanceCash = parseFloat(await app.db.getSetting('openingAdvanceCash', 0)) || 0;
      app.state.openingHospitalCash = parseFloat(await app.db.getSetting('openingHospitalCash', 0)) || 0;
      app.state.theme = await app.db.getSetting('theme', 'dark');
      app.state.gdriveHospitalBills = await app.db.getSetting('gdriveHospitalBills', '');
      app.state.gdriveAdvanceBills = await app.db.getSetting('gdriveAdvanceBills', '');
      app.state.gdriveTempSlips = await app.db.getSetting('gdriveTempSlips', '');
      app.state.gdriveMuhasibDeposits = await app.db.getSetting('gdriveMuhasibDeposits', '');

      // 2. Fetch all raw items
      app.state.advanceCashEntries = await app.db.getAll('advance_cash');
      app.state.hospitalCashEntries = await app.db.getAll('hospital_cash');
      for (const e of app.state.hospitalCashEntries) { if (e.source === 'Other') { e.source = 'Reception Cash'; try { await app.db.put('hospital_cash', e.id, e); } catch(_){} } }
      app.state.bills = await app.db.getAll('bills');
      app.state.transfers = await app.db.getAll('transfers');
      app.state.hospitalDeposits = await app.db.getAll('hospital_deposits');
      app.state.accountsRegister = await app.db.getAll('accounts_register');

      app.state.temporarySlips = await app.db.getAll('temporary_slips');
      // Auto-purge any converted slips so they are totally removed from temporary slips:
      // 1) explicitly status === 'converted'
      // 2) any slip whose id is already converted into a bill (b.slipId in bills store)
      const convertedSlipIds = new Set(
        (app.state.bills || [])
          .filter(b => b.slipId !== null && b.slipId !== undefined && b.slipId !== '')
          .map(b => String(b.slipId))
      );
      const slipsToPurge = (app.state.temporarySlips || []).filter(s => 
        s.status === 'converted' || convertedSlipIds.has(String(s.id))
      );
      if (slipsToPurge.length > 0) {
        for (const cs of slipsToPurge) {
          try { 
            await app.db.delete('temporary_slips', cs.id);
            if (typeof cs.id === 'string' && !isNaN(parseInt(cs.id, 10))) {
              try { await app.db.delete('temporary_slips', parseInt(cs.id, 10)); } catch (_) {}
            } else if (typeof cs.id === 'number') {
              try { await app.db.delete('temporary_slips', String(cs.id)); } catch (_) {}
            }
          } catch (_) {}
        }
        app.state.temporarySlips = (app.state.temporarySlips || []).filter(s => 
          s.status !== 'converted' && !convertedSlipIds.has(String(s.id))
        );
      }

      // Token numbers are no longer generated for bills (Label ID replaced them).
      // Existing bills keep whatever tokenNumber they already had.

      // Auto-assign token numbers to any existing slips lacking one
      const sortedSlips = (app.state.temporarySlips || []).slice().sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0) || (a.id || 0) - (b.id || 0));
      for (const slip of sortedSlips) {
        if (!slip.tokenNumber || slip.tokenNumber === '-' || !String(slip.tokenNumber).match(/^[A-Z]{2}-\d+$/i)) {
          const isAdv = String(slip.expenseType || '').toLowerCase().trim() === 'advance';
          slip.tokenNumber = app.generateToken(isAdv ? 'advance_slip' : 'hospital_slip');
          try { await app.db.put('temporary_slips', slip.id, slip); } catch (_) {}
        }
      }

      // 2b. Fetch Heads & seed defaults (Strictly deduplicated)
      try {
        const rawHeads = await app.db.getAll('heads') || [];
        const uniqueHeadMap = new Map();
        const duplicateHeadIds = [];
        for (const h of rawHeads) {
          if (!h || !h.name) continue;
          const norm = String(h.name).trim().toUpperCase();
          if (!norm || norm === 'TOTAL') {
            if (h.id) duplicateHeadIds.push(h.id);
            continue;
          }
          if (app.heads && app.heads.isHeadDeleted && app.heads.isHeadDeleted(norm)) {
            if (h.id) duplicateHeadIds.push(h.id);
            continue;
          }
          if (!uniqueHeadMap.has(norm)) {
            uniqueHeadMap.set(norm, { ...h, name: h.name.trim() });
          } else if (h.id) {
            duplicateHeadIds.push(h.id);
          }
        }
        for (const dupId of duplicateHeadIds) {
          try { await app.db.delete('heads', dupId, true); } catch (_) {}
        }
        app.state.heads = Array.from(uniqueHeadMap.values());
      } catch (err) {
        console.warn('Could not read heads from DB, initializing empty:', err);
        app.state.heads = [];
      }

      // One-time initial seed of default heads only when store has never been initialized
      const hasHeadsSeeded = localStorage.getItem('noor_heads_initial_seeded') === 'true';
      if (!hasHeadsSeeded) {
        if (app.state.heads && app.state.heads.length > 0) {
          try { localStorage.setItem('noor_heads_initial_seeded', 'true'); } catch (_) {}
        } else {
          for (const hName of (app.DEFAULT_HEADS || [])) {
            if (app.heads && app.heads.isHeadDeleted && app.heads.isHeadDeleted(hName)) continue;
            const rec = { name: hName, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
            try { const id = await app.db.add('heads', rec); rec.id = id; app.state.heads.push(rec); } catch (_) {}
          }
          try { localStorage.setItem('noor_heads_initial_seeded', 'true'); } catch (_) {}
        }
      }
      // Normalize old bills: head stored in category; copy to head field for display
      for (const b of (app.state.bills || [])) {
        const h = (b.head || b.category || '').trim();
        if (h && !b.head) { b.head = h; }
        if (b.head && !b.category) { b.category = b.head; }
      }

      // 2c. Fetch Vendors & Auto-Migrate from historical bills / slips (Strictly deduplicated)
      try {
        const rawVendors = await app.db.getAll('vendors') || [];
        const uniqueVendorMap = new Map();
        const duplicateVendorIds = [];

        for (const v of rawVendors) {
          if (!v || !v.name) continue;
          const norm = String(v.name).trim().toLowerCase();
          if (!norm) continue;
          if (app.vendors && app.vendors.isVendorDeleted && app.vendors.isVendorDeleted(norm)) {
            if (v.id) duplicateVendorIds.push(v.id);
            continue;
          }
          if (!uniqueVendorMap.has(norm)) {
            uniqueVendorMap.set(norm, { ...v, name: v.name.trim() });
          } else {
            // Found duplicate vendor record in DB: merge any richer fields
            const existing = uniqueVendorMap.get(norm);
            if (!existing.phone && v.phone) existing.phone = v.phone;
            if ((!existing.category || existing.category === 'General') && v.category && v.category !== 'General') existing.category = v.category;
            if ((!existing.remarks || existing.remarks.includes('Auto-migrated')) && v.remarks && !v.remarks.includes('Auto-migrated')) existing.remarks = v.remarks;
            if (v.id) duplicateVendorIds.push(v.id);
          }
        }

        // Clean up duplicate vendor IDs from IndexedDB
        for (const dupId of duplicateVendorIds) {
          try { await app.db.delete('vendors', dupId, true); } catch (_) {}
        }

        app.state.vendors = Array.from(uniqueVendorMap.values());
      } catch (err) {
        console.warn('Could not read vendors from DB, initializing empty:', err);
        app.state.vendors = [];
      }

      // 2d. Fetch UPI Reconciliations
      try {
        app.state.upiReconciliations = await app.db.getAll('upi_reconciliations') || [];
      } catch (err) {
        console.warn('Could not read upi_reconciliations from DB, initializing empty:', err);
        app.state.upiReconciliations = [];
      }

      // One-time initial migration from legacy transaction records (only if vendors store has never been initialized)
      const hasVendorsMigrated = localStorage.getItem('noor_vendors_initial_migrated') === 'true';
      if (!hasVendorsMigrated) {
        if (app.state.vendors && app.state.vendors.length > 0) {
          try { localStorage.setItem('noor_vendors_initial_migrated', 'true'); } catch (_) {}
        } else {
          const existingVendorMap = new Map();
          (app.state.vendors || []).forEach(v => {
            if (v && v.name && v.name.trim()) existingVendorMap.set(v.name.trim().toLowerCase(), v);
          });

          const discoveredVendors = new Set();
          (app.state.bills || []).forEach(b => {
            const v = (b.vendor || '').trim();
            if (v) discoveredVendors.add(v);
          });
          (app.state.temporarySlips || []).forEach(s => {
            const v = (s.vendor || '').trim();
            if (v) discoveredVendors.add(v);
          });
          try {
            const rcpts = (window.app && app.receipts && app.receipts.getAllReceipts)
              ? app.receipts.getAllReceipts()
              : JSON.parse(localStorage.getItem('noor_staff_receipts_v1') || '[]');
            (rcpts || []).forEach(r => {
              const v = (r.name || '').trim();
              if (v) discoveredVendors.add(v);
            });
          } catch (_) {}

          for (const vName of discoveredVendors) {
            const norm = vName.trim().toLowerCase();
            if (app.vendors && app.vendors.isVendorDeleted && app.vendors.isVendorDeleted(norm)) continue;
            if (!existingVendorMap.has(norm)) {
              const newVendor = {
                name: vName,
                phone: '',
                category: 'General',
                remarks: 'Auto-migrated from existing transaction records',
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
              };
              try {
                const id = await app.db.add('vendors', newVendor);
                newVendor.id = id;
                app.state.vendors.push(newVendor);
                existingVendorMap.set(norm, newVendor);
              } catch (vErr) {
                console.warn('Error auto-migrating vendor:', vName, vErr);
              }
            }
          }
          try { localStorage.setItem('noor_vendors_initial_migrated', 'true'); } catch (_) {}
        }
      }

      // 3. Mathematical Aggregates
      
      // Totals of inflows
      const advanceCashInflows = app.state.advanceCashEntries.reduce((sum, e) => sum + e.amount, 0);
      const hospitalCashInflows = app.state.hospitalCashEntries.reduce((sum, e) => sum + e.amount, 0);

      // Total Inflows including opening balances
      app.state.totalAdvanceCashReceived = app.state.openingAdvanceCash + advanceCashInflows;
      app.state.totalHospitalCashCollected = app.state.openingHospitalCash + hospitalCashInflows;

      // Totals of active pending temporary slips (cash given out on pending vouchers)
      const activeSlipsList = app.getActiveTemporarySlips();
      const allAdvanceSlipsAmount = activeSlipsList
        .filter(s => s.expenseType === 'advance')
        .reduce((sum, s) => sum + s.amount, 0);

      const allHospitalSlipsAmount = activeSlipsList
        .filter(s => s.expenseType === 'hospital')
        .reduce((sum, s) => sum + s.amount, 0);

      // Totals of all final bills in bills store
      const allAdvanceBillsAmount = app.state.bills
        .filter(b => b.expenseType === 'advance')
        .reduce((sum, b) => sum + b.amount, 0);

      const allHospitalBillsAmount = app.state.bills
        .filter(b => b.expenseType === 'hospital')
        .reduce((sum, b) => sum + b.amount, 0);

      // Total Expenses: Pending Slips + Final Bills
      const advanceExpenses = allAdvanceSlipsAmount + allAdvanceBillsAmount;
      const hospitalExpenses = allHospitalSlipsAmount + allHospitalBillsAmount;

      // Sent To Accounts = total historically sent to accounts (must be computed BEFORE available cash so dashboard matches ledger)
      app.state.totalAdvanceSentToAccounts = app.state.accountsRegister
        .filter(a => a.billType === 'advance')
        .reduce((sum, a) => sum + a.amount, 0);
      app.state.totalHospitalSentToAccounts = app.state.accountsRegister
        .filter(a => a.billType === 'hospital')
        .reduce((sum, a) => sum + a.amount, 0);
      app.state.totalSentToAccounts = app.state.totalAdvanceSentToAccounts + app.state.totalHospitalSentToAccounts;

      // Base Available Cash Calculations (before inter-cash borrowings)
      app.state.baseAdvanceCashAvailable = app.state.openingAdvanceCash + advanceCashInflows - advanceExpenses;
      
      const hospitalDepositsSum = app.state.hospitalDeposits.reduce((sum, d) => sum + d.amount, 0);
      app.state.totalHospitalDeposited = hospitalDepositsSum;
      
      app.state.baseHospitalCashAvailable = app.state.openingHospitalCash + hospitalCashInflows - hospitalExpenses - hospitalDepositsSum - app.state.totalHospitalSentToAccounts;

      // 3b. Cash Borrowing / Inter-Cash Movement Impact (Hospital ⇄ Muhasib)
      app.recalculateCashBorrowingBalances();

      // Transfers & Settlements
      const imprestTransfersAmount = app.state.transfers
        .filter(t => t.type === 'imprest')
        .reduce((sum, t) => sum + t.amount, 0);

      const amanatTransfersAmount = app.state.transfers
        .filter(t => t.type === 'amanat')
        .reduce((sum, t) => sum + t.amount, 0);

      // Pending Bills = Non-cleared Bills only (verification transfers discontinued; accounts flow only).
      // Advance slips are NOT part of pending bills — they are tracked separately.
      const pendingAdvanceBillsAmount = app.state.bills
        .filter(b => b.expenseType === 'advance' && b.status !== 'adv_cleared')
        .reduce((sum, b) => sum + b.amount, 0);
      app.state.advanceClearedAmount = allAdvanceBillsAmount - pendingAdvanceBillsAmount;
      app.state.advanceBillsPending = pendingAdvanceBillsAmount;
      const pendingHospitalBillsAmount = app.state.bills
        .filter(b => String(b.expenseType||'').toLowerCase().trim() === 'hospital' && b.status !== 'hosp_cleared')
        .reduce((sum, b) => sum + b.amount, 0);
      app.state.hospitalClearedAmount = allHospitalBillsAmount - pendingHospitalBillsAmount;
      app.state.hospitalBillsPending = pendingHospitalBillsAmount;
      app.state.totalPendingBills = app.state.advanceBillsPending + app.state.hospitalBillsPending;

      // Available to send to accounts = Total Bills - Already Sent to Accounts
      app.state.advanceAvailableToSend = allAdvanceBillsAmount - app.state.totalAdvanceSentToAccounts;
      app.state.hospitalAvailableToSend = allHospitalBillsAmount - app.state.totalHospitalSentToAccounts;

      // Awaiting Transfer = Sent to Accounts - Transferred
      app.state.advanceAwaitingTransfer = app.state.totalAdvanceSentToAccounts - imprestTransfersAmount;
      app.state.hospitalAwaitingTransfer = app.state.totalHospitalSentToAccounts - amanatTransfersAmount;
      app.state.totalAwaitingTransfer = app.state.advanceAwaitingTransfer + app.state.hospitalAwaitingTransfer;

      app.state.amanatReceived = amanatTransfersAmount;
      app.state.imprestReceived = imprestTransfersAmount;
      app.state.totalTransferred = app.state.amanatReceived + app.state.imprestReceived;

      // Temporary Slips Pending Indicators
      app.state.advanceSlipsPending = activeSlipsList.filter(s => s.expenseType === 'advance').length;
      app.state.advanceSlipsPendingAmount = allAdvanceSlipsAmount;
      app.state.hospitalSlipsPending = activeSlipsList.filter(s => s.expenseType === 'hospital').length;
      app.state.hospitalSlipsPendingAmount = allHospitalSlipsAmount;
      app.state.temporarySlipsPending = activeSlipsList.length;
      app.state.temporarySlipsPendingAmount = allAdvanceSlipsAmount + allHospitalSlipsAmount;

      // Trigger Render and Refresh Viewports
      app.ui.renderAll();

      // Populate settings inputs and update folder link hrefs
      app.ui.updateDriveFolderUI();
    } catch (err) {
      console.error(err);
      app.ui.showToast(`Error synchronizing database calculations: ${err.message || err}`, 'error');
    } finally {
      app._isSyncingState = false;
      if (app._pendingSyncState) {
        app._pendingSyncState = false;
        app.syncState();
      }
    }
  },

  // ==========================================
  // USER INTERFACE & NAVIGATION
  // ==========================================
  ui: {
    filters:{
      advance:{search:'',from:'',to:'',sort:'date_desc'},
      hospital:{search:'',from:'',to:'',sort:'date_desc'},
      deposits:{search:'',from:'',to:'',sort:'date_desc'},
      slips:{search:'',from:'',to:'',sort:'date_desc'},
      'advance-slips':{search:'',from:'',to:'',sort:'date_desc'},
      bills:{search:'',from:'',to:'',sort:'head_asc',head:''},
      'advance-bills':{search:'',from:'',to:'',sort:'head_asc',head:''},
      'advance-cleared':{search:'',from:'',to:'',sort:'head_asc',head:'',batch:''},
      'hospital-cleared':{search:'',from:'',to:'',sort:'head_asc',head:'',batch:''},
      accounts:{search:'',from:'',to:'',sort:'date_desc'},
      transfers:{search:'',from:'',to:'',sort:'date_desc'}
    },
    selectedAdvanceBills:new Set(),
    selectedHospitalBills:new Set(),
    selectedAdvanceCleared:new Set(),
    selectedHospitalCleared:new Set(),
    /** Pages whose lists are grouped by Head (A→Z) by default. */
    headFirstPages:['bills','advance-bills','advance-cleared','hospital-cleared'],
    defaultSort(page){
      return app.ui.headFirstPages.indexOf(page) !== -1 ? 'head_asc' : 'date_desc';
    },
    applyFilter(page, patch){
      Object.assign(app.ui.filters[page], patch);
      // Any filter/sort change starts the list from page 1
      if (app.ui.pagination && app.ui.pagination[page]) app.ui.pagination[page].page = 1;
      const map={advance:'renderAdvanceTable',hospital:'renderHospitalTable',deposits:'renderDepositsTable',slips:'renderSlipsTable','advance-slips':'renderAdvanceSlipsTable',bills:'renderBillsTable','advance-bills':'renderAdvanceBillsTable','advance-cleared':'renderAdvanceClearedTable','hospital-cleared':'renderHospitalClearedTable',accounts:'renderAccountsTable',transfers:'renderTransfersTable'};
      if(map[page]) app.ui[map[page]]();
      const mmap={advance:'renderAdvanceCards',hospital:'renderHospitalCards',deposits:'renderDepositsCards',slips:'renderSlipsCards','advance-slips':'renderAdvanceSlipsCards',bills:'renderBillsCards','advance-bills':'renderAdvanceBillsCards','advance-cleared':'renderAdvanceClearedCards','hospital-cleared':'renderHospitalClearedCards',accounts:'renderAccountsCards',transfers:'renderTransfersCards'};
      if(app.mobile.isMobile() && app.mobile[mmap[page]]) app.mobile[mmap[page]]();
    },
    clearFilters(page){
      const defSort=app.ui.defaultSort(page);
      app.ui.filters[page]={search:'',from:'',to:'',sort:defSort,head:'',batch:''};
      const s=document.getElementById('search-'+page); if(s) s.value='';
      const f=document.getElementById('filter-'+page+'-from'); if(f) f.value='';
      const t=document.getElementById('filter-'+page+'-to'); if(t) t.value='';
      const so=document.getElementById('sort-'+page); if(so) so.value=defSort;
      const hf=document.getElementById('filter-'+page+'-head'); if(hf) hf.value='';
      const bf=document.getElementById('filter-'+page+'-batch'); if(bf) bf.value='';
      const oldBf=document.getElementById('filter-advance-cleared-batch'); if(oldBf && page==='advance-cleared') oldBf.value='';
      const oldHbf=document.getElementById('filter-hospital-cleared-batch'); if(oldHbf && page==='hospital-cleared') oldHbf.value='';
      app.ui.applyFilter(page,{});
    },
    refreshHeadFilter(page, items){
      const sel=document.getElementById('filter-'+page+'-head');
      if(!sel) return;
      const heads=[...new Set((items||[]).map(b=>String(b&&b.head!=null&&b.head!==''?b.head:(b&&b.category!=null?b.category:'')).trim()).filter(Boolean))]
        .sort((a,b)=>a.localeCompare(b));
      const cur=(app.ui.filters[page] && app.ui.filters[page].head !== undefined) ? app.ui.filters[page].head : sel.value;
      const optionsHash = heads.join('||');
      if(sel._lastOptionsHash !== optionsHash){
        sel._lastOptionsHash = optionsHash;
        sel.innerHTML='<option value="">All Heads</option>'+heads.map(h=>`<option value="${app.ui.escapeHTML(h)}">${app.ui.escapeHTML(h)}</option>`).join('');
      }
      if(cur && heads.includes(cur)) sel.value=cur;
      else {
        sel.value='';
        if(app.ui.filters[page]) app.ui.filters[page].head='';
      }
    },
    refreshBatchFilter(page, items){
      const sel=document.getElementById('filter-'+page+'-batch');
      if(!sel) return;
      const batches=[...new Set((items||[]).map(b=>String(b&&b.clearBatch?b.clearBatch:'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
      const hasUnassigned = (items||[]).some(b=>!b || !b.clearBatch || !String(b.clearBatch).trim());
      const cur=(app.ui.filters[page] && app.ui.filters[page].batch !== undefined) ? app.ui.filters[page].batch : sel.value;
      const lockType = page === 'hospital-cleared' ? 'hospital' : 'advance';
      const optionsHash = batches.join('||') + '||' + (hasUnassigned ? 'none' : '') + '||' + batches.map(b => app.ui.isBatchLocked(lockType, b) ? 'L' : 'u').join('');
      if(sel._lastOptionsHash !== optionsHash){
        sel._lastOptionsHash = optionsHash;
        let html='<option value="">All Batches</option>';
        if(hasUnassigned) html+='<option value="__none__">Without Batch</option>';
        html+=batches.map(b=>`<option value="${app.ui.escapeHTML(b)}">${app.ui.isBatchLocked(lockType, b) ? '🔒 ' : ''}${app.ui.escapeHTML(b)}</option>`).join('');
        sel.innerHTML=html;
      }
      if(cur && (batches.includes(cur) || (cur==='__none__' && hasUnassigned))) {
        sel.value=cur;
      } else {
        sel.value='';
        if(app.ui.filters[page]) app.ui.filters[page].batch='';
      }
      const dl=document.getElementById(page==='advance-cleared'?'advance-batch-list':'hospital-batch-list');
      if(dl) dl.innerHTML=batches.map(b=>`<option value="${app.ui.escapeHTML(b)}">`).join('');
    },
    undoCurrentAdvanceBatch(){
      const b=app.ui.filters['advance-cleared']?.batch || document.getElementById('filter-advance-cleared-batch')?.value;
      if(!b || b==='__none__'){ app.ui.showToast('Please select a specific batch to undo.','warning'); return; }
      app.ui.undoAdvanceClearBatch(b);
    },
    undoCurrentHospitalBatch(){
      const b=app.ui.filters['hospital-cleared']?.batch || document.getElementById('filter-hospital-cleared-batch')?.value;
      if(!b || b==='__none__'){ app.ui.showToast('Please select a specific batch to undo.','warning'); return; }
      app.ui.undoHospitalClearBatch(b);
    },
    promptRenameAdvanceBatch(){
      const b=app.ui.filters['advance-cleared']?.batch || document.getElementById('filter-advance-cleared-batch')?.value;
      if(!b){ app.ui.showToast('Please select a batch from the dropdown or click a batch badge.','warning'); return; }
      app.ui.openRenameBatchModal('advance', b==='__none__' ? '' : b);
    },
    promptRenameHospitalBatch(){
      const b=app.ui.filters['hospital-cleared']?.batch || document.getElementById('filter-hospital-cleared-batch')?.value;
      app.ui.openRenameBatchModal('hospital', b==='__none__' ? '' : b);
    },

    // ===== Batch lock =====
    // A created batch is locked automatically: no bill can be added to it or
    // removed from it until someone explicitly unlocks it. The lock list is
    // stored locally and mirrored into the synced settings table.
    BATCH_LOCK_KEY: 'noor_batch_locks_v1',
    _batchLocks: null,

    getBatchLocks() {
      if (app.ui._batchLocks) return app.ui._batchLocks;
      let data = {};
      try { data = JSON.parse(localStorage.getItem(app.ui.BATCH_LOCK_KEY) || '{}') || {}; } catch (_) { data = {}; }
      if (!Array.isArray(data.advance)) data.advance = [];
      if (!Array.isArray(data.hospital)) data.hospital = [];
      app.ui._batchLocks = data;
      return data;
    },

    saveBatchLocks() {
      const data = app.ui.getBatchLocks();
      try { localStorage.setItem(app.ui.BATCH_LOCK_KEY, JSON.stringify(data)); } catch (_) {}
      try {
        const p = app.db.setSetting('batchLocks', JSON.stringify(data));
        if (p && p.catch) p.catch(() => {});
      } catch (_) {}
      app.ui.refreshBatchLockUi();
    },

    isBatchLocked(type, name) {
      const n = String(name || '').trim();
      if (!n) return false;
      const data = app.ui.getBatchLocks();
      const list = String(type || 'advance').toLowerCase() === 'hospital' ? data.hospital : data.advance;
      return list.some(x => String(x || '').trim().toLowerCase() === n.toLowerCase());
    },

    setBatchLocked(type, name, locked) {
      const n = String(name || '').trim();
      if (!n) return;
      const key = String(type || 'advance').toLowerCase() === 'hospital' ? 'hospital' : 'advance';
      const data = app.ui.getBatchLocks();
      const list = data[key].filter(x => String(x || '').trim().toLowerCase() !== n.toLowerCase());
      if (locked) list.push(n);
      data[key] = list;
      app.ui.saveBatchLocks();
    },

    batchTypeOfBill(bill) {
      return String((bill && bill.expenseType) || '').toLowerCase().trim() === 'hospital' ? 'hospital' : 'advance';
    },

    isBillLocked(bill) {
      if (!bill) return false;
      const b = String(bill.clearBatch || '').trim();
      if (!b) return false;
      return app.ui.isBatchLocked(app.ui.batchTypeOfBill(bill), b);
    },

    // True when the batch name belongs to a locked batch of either type
    isBatchNameLockedAnywhere(name) {
      return app.ui.isBatchLocked('advance', name) || app.ui.isBatchLocked('hospital', name);
    },

    // Shows the unlock notification for a blocked action
    batchLockedToast(type, name) {
      app.ui.showToast(
        `Batch "${String(name || '').trim()}" is LOCKED. Unlock it first — bills cannot be added to or removed from a locked batch.`,
        'error'
      );
    },

    toggleCurrentBatchLock(type) {
      const isAdv = String(type || 'advance').toLowerCase() === 'advance';
      const page = isAdv ? 'advance-cleared' : 'hospital-cleared';
      const name = String(app.ui.filters[page]?.batch || document.getElementById(isAdv ? 'filter-advance-cleared-batch' : 'filter-hospital-cleared-batch')?.value || '').trim();
      if (!name || name === '__none__') {
        app.ui.showToast('Select a specific batch first (from the batch filter).', 'warning');
        return;
      }
      const locked = app.ui.isBatchLocked(type, name);
      app.ui.setBatchLocked(type, name, !locked);
      app.ui.showToast(
        locked
          ? `Batch "${name}" UNLOCKED — bills can be added or removed again.`
          : `Batch "${name}" LOCKED — no bills can be added or removed until it is unlocked.`,
        locked ? 'info' : 'success'
      );
      if (isAdv) {
        app.ui.renderAdvanceClearedTable();
        try { app.ui.renderAdvanceBillsTable(); } catch (_) {}
      } else {
        app.ui.renderHospitalClearedTable();
        try { app.ui.renderBillsTable(); } catch (_) {}
      }
    },

    // Refreshes the lock/unlock buttons of the cleared panels
    refreshBatchLockUi() {
      try {
        const adv = document.getElementById('btn-lock-advance-batch');
        if (adv) {
          const b = String(app.ui.filters['advance-cleared']?.batch || document.getElementById('filter-advance-cleared-batch')?.value || '').trim();
          app.ui.applyBatchLockButton(adv, 'advance', b);
        }
        const hosp = document.getElementById('btn-lock-hospital-batch');
        if (hosp) {
          const b = String(app.ui.filters['hospital-cleared']?.batch || document.getElementById('filter-hospital-cleared-batch')?.value || '').trim();
          app.ui.applyBatchLockButton(hosp, 'hospital', b);
        }
      } catch (_) {}
    },

    applyBatchLockButton(btn, type, batchName) {
      if (!btn) return;
      if (!batchName || batchName === '__none__') {
        btn.style.display = 'none';
        return;
      }
      const locked = app.ui.isBatchLocked(type, batchName);
      btn.style.display = 'inline-flex';
      btn.textContent = locked ? `🔓 Unlock "${batchName}"` : `🔒 Lock "${batchName}"`;
      btn.title = locked
        ? 'Unlock this batch so bills can be added or removed again'
        : 'Lock this batch — no bills can be added or removed until unlocked';
      btn.style.color = locked ? 'var(--warning)' : 'var(--success)';
    },

    // Merge locks coming from the synced settings (other devices)
    async refreshBatchLocksFromSettings() {
      try {
        const raw = await app.db.getSetting('batchLocks', '');
        if (!raw) return;
        const remote = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!remote || typeof remote !== 'object') return;
        const data = { advance: [], hospital: [] };
        ['advance', 'hospital'].forEach(k => {
          if (Array.isArray(remote[k])) {
            data[k] = [...new Set(remote[k].map(x => String(x || '').trim()).filter(Boolean))];
          }
        });
        app.ui._batchLocks = data;
        try { localStorage.setItem(app.ui.BATCH_LOCK_KEY, JSON.stringify(data)); } catch (_) {}
        app.ui.refreshBatchLockUi();
      } catch (_) {}
    },
    generateNextBillNumber() {
      const bills = app.state.bills || [];
      let maxNum = 0;
      let detectedPrefix = 'INV-';

      bills.forEach(b => {
        const raw = String(b.billNumber || '').trim();
        const match = raw.match(/^([A-Za-z_-]*?)(\d+)$/);
        if (match) {
          const prefix = match[1] || 'INV-';
          const num = parseInt(match[2], 10);
          if (!isNaN(num) && num > maxNum) {
            maxNum = num;
            detectedPrefix = prefix;
          }
        }
      });

      if (maxNum > 0) {
        return `${detectedPrefix}${maxNum + 1}`;
      }
      return 'INV-1001';
    },

    numberToWordsIndian(num) {
      if (!num || isNaN(num) || num <= 0) return 'Zero Rupees';
      const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
      const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
      
      const inWords = (n) => {
        if (n === 0) return '';
        if (n < 20) return a[n] + ' ';
        if (n < 100) return b[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + a[n % 10] : '') + ' ';
        if (n < 1000) return a[Math.floor(n / 100)] + ' Hundred ' + inWords(n % 100);
        if (n < 100000) return inWords(Math.floor(n / 1000)) + 'Thousand ' + inWords(n % 1000);
        if (n < 10000000) return inWords(Math.floor(n / 100000)) + 'Lakh ' + inWords(n % 100000);
        return inWords(Math.floor(n / 10000000)) + 'Crore ' + inWords(n % 10000000);
      };
      
      const intPart = Math.floor(num);
      const decPart = Math.round((num - intPart) * 100);
      let words = inWords(intPart).trim();
      if (!words) words = 'Zero';
      words += ' Rupees';
      if (decPart > 0) {
        words += ' & ' + inWords(decPart).trim() + ' Paise';
      }
      return words;
    },

    updateAmountWords(inputEl) {
      if (!inputEl) return;
      const targetId = inputEl.id;
      const wordsEl = document.getElementById(targetId + '-words');
      if (!wordsEl) return;
      const val = parseFloat(inputEl.value) || 0;
      if (val > 0) {
        wordsEl.innerText = app.ui.numberToWordsIndian(val);
        wordsEl.classList.add('has-value');
      } else {
        wordsEl.innerText = 'Zero Rupees';
        wordsEl.classList.remove('has-value');
      }
    },
    /** Comparable Label ID key: normalised text; empty when the record has no Label ID. */
    labelIdKey(x) {
      const raw = x && (x.labelId != null ? x.labelId : (x.label || ''));
      try { return app.normalizeLabelId(raw); } catch (_) { return String(raw || '').trim(); }
    },

    /**
     * Second-priority order used by every bill sort/filter: Label ID ascending,
     * natural for the numeric part (73-9 before 73-123). Records without a
     * Label ID go last.
     */
    compareLabelId(a, b) {
      const A = app.ui.labelIdKey(a);
      const B = app.ui.labelIdKey(b);
      if (!A && !B) return 0;
      if (!A) return 1;
      if (!B) return -1;
      return A.localeCompare(B, undefined, { numeric: true, sensitivity: 'base' });
    },

    getFiltered(list, page, opts={}){
      const defSort=app.ui.defaultSort(page);
      const f=app.ui.filters[page]||{search:'',from:'',to:'',sort:defSort,head:'',batch:''};
      let out=[...list];
      if(f.from) out=out.filter(x=>{const d=x.date||x.dateSent||''; return d>=f.from});
      if(f.to) out=out.filter(x=>{const d=x.date||x.dateSent||''; return d<=f.to});
      if(f.search){
        const q=f.search.toLowerCase();
        out=out.filter(x=>JSON.stringify(x).toLowerCase().includes(q));
      }
      if(page==='advance-cleared'){
        const bv=(f.batch !== undefined && f.batch !== '') ? f.batch : (document.getElementById('filter-advance-cleared-batch')?.value || '');
        if(bv==='__none__') out=out.filter(x=>!x.clearBatch || !String(x.clearBatch).trim());
        else if(bv) out=out.filter(x=>String(x.clearBatch||'').trim()===bv.trim());
      }
      if(page==='hospital-cleared'){
        const bv=(f.batch !== undefined && f.batch !== '') ? f.batch : (document.getElementById('filter-hospital-cleared-batch')?.value || '');
        if(bv==='__none__') out=out.filter(x=>!x.clearBatch || !String(x.clearBatch).trim());
        else if(bv) out=out.filter(x=>String(x.clearBatch||'').trim()===bv.trim());
      }
      if(page==='bills' && opts.billsType!==undefined){
        const bt=document.getElementById('filter-bills-type')?.value;
        if(bt) out=out.filter(b=>b.expenseType===bt);
      }
      const headOf=x=>String(x&&x.head!=null&&x.head!==''?x.head:(x&&x.category!=null?x.category:''));
      if(f.head){
        const hv=String(f.head);
        out=out.filter(x=>headOf(x)===hv);
      }
      const sort=f.sort||defSort;
      const alphaKey={advance:'remarks',hospital:'source',deposits:'receiptNumber',slips:'vendor','advance-slips':'vendor',bills:'vendor','advance-bills':'vendor','advance-cleared':'vendor','hospital-cleared':'vendor',accounts:'referenceNo',transfers:'remarks'}[page];
      const dateKey= page==='accounts' ? 'dateSent' : 'date';
      const strKey=(x,k)=>String(x&&x[k]!=null?x[k]:'');
      out.sort((a,b)=>{
        let r = 0;
        if(sort==='date_asc') r = new Date(a[dateKey]||0)-new Date(b[dateKey]||0);
        else if(sort==='date_desc') r = new Date(b[dateKey]||0)-new Date(a[dateKey]||0);
        else if(sort==='amount_asc') r = (a.amount||0)-(b.amount||0);
        else if(sort==='amount_desc') r = (b.amount||0)-(a.amount||0);
        else if(sort==='alpha_asc') r = strKey(a,alphaKey).localeCompare(strKey(b,alphaKey));
        else if(sort==='alpha_desc') r = strKey(b,alphaKey).localeCompare(strKey(a,alphaKey));
        else if(sort==='head_asc') r = headOf(a).localeCompare(headOf(b));
        else if(sort==='head_desc') r = headOf(b).localeCompare(headOf(a));
        // Second priority for every sort: Label ID (blank ids last)
        r = (r || 0) || app.ui.compareLabelId(a, b);
        // Head sorts break the remaining ties by vendor, then every list falls
        // back to the stable id tie-breaker so registers and exports match.
        if(!r && (sort==='head_asc' || sort==='head_desc')) r = strKey(a,'vendor').localeCompare(strKey(b,'vendor'));
        return (r || 0) || ((Number(b.id)||0) - (Number(a.id)||0));
      });
      return out;
    },

    // Bills sorted exactly like the register page (same Sort dropdown, same
    // stable tie-breaker). The Reports Centre preview/export uses this so the
    // exported file always follows the order shown in the register.
    sortBillsLikeRegister(list, pageKey = 'bills', sortOverride = '') {
      const sort = sortOverride || (app.ui.filters[pageKey] && app.ui.filters[pageKey].sort) || app.ui.defaultSort(pageKey);
      const strKey = (x, k) => String(x && x[k] != null ? x[k] : '');
      const headOf = x => String(x && x.head != null && x.head !== '' ? x.head : (x && x.category != null ? x.category : ''));
      const out = [...(list || [])];
      out.sort((a, b) => {
        let r = 0;
        if (sort === 'date_asc') r = new Date(a.date || 0) - new Date(b.date || 0);
        else if (sort === 'amount_asc') r = (Number(a.amount) || 0) - (Number(b.amount) || 0);
        else if (sort === 'amount_desc') r = (Number(b.amount) || 0) - (Number(a.amount) || 0);
        else if (sort === 'alpha_asc') r = strKey(a, 'vendor').localeCompare(strKey(b, 'vendor'));
        else if (sort === 'alpha_desc') r = strKey(b, 'vendor').localeCompare(strKey(a, 'vendor'));
        else if (sort === 'head_asc') r = headOf(a).localeCompare(headOf(b));
        else if (sort === 'head_desc') r = headOf(b).localeCompare(headOf(a));
        else r = new Date(b.date || 0) - new Date(a.date || 0); // date_desc default
        // Second priority everywhere: Label ID (blank ids last), then vendor for
        // head sorts, then the stable id tie-breaker.
        r = (r || 0) || app.ui.compareLabelId(a, b);
        if (!r && (sort === 'head_asc' || sort === 'head_desc')) r = strKey(a, 'vendor').localeCompare(strKey(b, 'vendor'));
        return (r || 0) || ((Number(b.id) || 0) - (Number(a.id) || 0));
      });
      return out;
    },

    // ===== Pagination for long tables =====
    // Rendering hundreds of rows at once made the pages feel slow. Each list now
    // builds only its current page (25 rows by default, switchable to 50 / 100).
    pagination: {},
    PAGE_SIZES: [25, 50, 100],

    pageState(key) {
      if (!app.ui.pagination[key]) app.ui.pagination[key] = { page: 1, size: 25 };
      return app.ui.pagination[key];
    },

    resetPage(key) {
      if (app.ui.pagination && app.ui.pagination[key]) app.ui.pagination[key].page = 1;
    },

    sliceList(key, items) {
      const st = app.ui.pageState(key);
      const total = items.length;
      const pages = Math.max(1, Math.ceil(total / st.size));
      if (st.page > pages) st.page = pages;
      if (st.page < 1) st.page = 1;
      const start = (st.page - 1) * st.size;
      return {
        items: items.slice(start, start + st.size),
        page: st.page,
        pages: pages,
        size: st.size,
        total: total,
        start: start
      };
    },

    /** Vendor ID for a bill row: stored bill.vendorId first, else the vendor master code. */
    billVendorId(bill) {
      if (!bill) return '';
      const own = String(bill.vendorId || '').trim();
      if (own) return own;
      try { return String(app.vendors.getVendorCodeByName(bill.vendor) || '').trim(); } catch (_) { return ''; }
    },

    pagerHTML(key, meta, colspan) {
      if (!meta || meta.total <= meta.size) return '';
      const from = meta.start + 1;
      const to = Math.min(meta.total, meta.start + meta.size);
      const sizeOpts = app.ui.PAGE_SIZES.map(n =>
        `<option value="${n}"${n === meta.size ? ' selected' : ''}>${n} / page</option>`).join('');
      const hasPrev = meta.page > 1;
      const hasNext = meta.page < meta.pages;
      return `<tr class="pager-row"><td colspan="${colspan}">
        <div class="list-pager">
          <span class="list-pager-info">Showing <strong>${from}–${to}</strong> of <strong>${meta.total}</strong></span>
          <span class="list-pager-controls">
            <select class="form-select form-input-sm list-pager-size" onchange="app.ui.setPageSize('${key}', this.value)" title="Rows per page">${sizeOpts}</select>
            <button type="button" class="btn btn-secondary btn-sm" ${hasPrev ? '' : 'disabled'} onclick="app.ui.goPage('${key}', 1)" title="First page">«</button>
            <button type="button" class="btn btn-secondary btn-sm" ${hasPrev ? '' : 'disabled'} onclick="app.ui.goPage('${key}', ${meta.page - 1})">‹ Prev</button>
            <span class="list-pager-page">Page ${meta.page} / ${meta.pages}</span>
            <button type="button" class="btn btn-secondary btn-sm" ${hasNext ? '' : 'disabled'} onclick="app.ui.goPage('${key}', ${meta.page + 1})">Next ›</button>
            <button type="button" class="btn btn-secondary btn-sm" ${hasNext ? '' : 'disabled'} onclick="app.ui.goPage('${key}', ${meta.pages})" title="Last page">»</button>
          </span>
        </div></td></tr>`;
    },

    goPage(key, page) {
      app.ui.pageState(key).page = Math.max(1, parseInt(page, 10) || 1);
      app.ui.refreshPagedList(key);    },

    setPageSize(key, size) {
      const st = app.ui.pageState(key);
      st.size = parseInt(size, 10) || 25;
      st.page = 1;
      app.ui.refreshPagedList(key);
    },

    refreshPagedList(key) {
      const map = {
        'vendors': () => app.vendors.renderVendorsTable(),
        'advance-bills': () => app.ui.renderAdvanceBillsTable(),
        'bills': () => app.ui.renderBillsTable(),
        'advance-slips': () => app.ui.renderAdvanceSlipsTable(),
        'slips': () => app.ui.renderSlipsTable(),
        'advance-cleared': () => app.ui.renderAdvanceClearedTable(),
        'hospital-cleared': () => app.ui.renderHospitalClearedTable()
      };
      try { if (map[key]) map[key](); } catch (e) { console.error('Pager render failed:', e); }
    },
    /**
     * Initializes listeners for click, navigation, form submissions, and dropdown changes.
     */
    init() {
      // Sidebar Tab Toggling
      const navButtons = document.querySelectorAll('.sidebar-nav .nav-item');
      navButtons.forEach(btn => {
        btn.addEventListener('click', () => {
          const panelId = btn.getAttribute('data-panel');
          app.ui.switchTab(panelId);
        });
      });

      // Mobile Menu Trigger Buttons & Backdrop
      const mobileMenuBtn = document.getElementById('mobile-menu-btn');
      const mobileCloseBtn = document.getElementById('mobile-close-btn');
      const sidebar = document.getElementById('sidebar');
      const sidebarBackdrop = document.getElementById('sidebar-backdrop');

      function openSidebar() {
        sidebar.classList.add('mobile-open');
        if (sidebarBackdrop) sidebarBackdrop.classList.add('active');
      }

      function closeSidebar() {
        sidebar.classList.remove('mobile-open');
        if (sidebarBackdrop) sidebarBackdrop.classList.remove('active');
      }

      if (mobileMenuBtn) mobileMenuBtn.addEventListener('click', openSidebar);
      if (mobileCloseBtn) mobileCloseBtn.addEventListener('click', closeSidebar);
      if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', closeSidebar);

      // Desktop Sidebar Collapse Toggle
      const collapseBtn = document.getElementById('sidebar-collapse-btn');
      const appLayout = document.querySelector('.app-layout');
      if (collapseBtn && appLayout) {
        // Restore saved state (inline script already handled pre-paint, now hand off to CSS class)
        if (localStorage.getItem('noor_sidebar_collapsed') === 'true') {
          appLayout.classList.add('sidebar-collapsed');
          collapseBtn.title = 'Expand sidebar';
        }
        // Remove the pre-collapsed override now that JS has taken over
        document.documentElement.classList.remove('sidebar-pre-collapsed');
        collapseBtn.addEventListener('click', () => {
          const isCollapsed = appLayout.classList.toggle('sidebar-collapsed');
          localStorage.setItem('noor_sidebar_collapsed', isCollapsed);
          collapseBtn.title = isCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
        });
      }

      // Mobile Theme Button Listener
      const mobileThemeBtn = document.getElementById('mobile-theme-btn');
      if (mobileThemeBtn) {
        mobileThemeBtn.addEventListener('click', () => {
          const current = document.documentElement.getAttribute('data-theme') || 'light';
          const next = current === 'dark' ? 'light' : 'dark';
          app.ui.setTheme(next, true);
        });
      }

      // Form Modals Declarative Click Fallbacks for outside clicks (light dismiss polyfill)
      const dialogs = document.querySelectorAll('dialog');
      dialogs.forEach(dialog => {
        if (!('closedBy' in HTMLDialogElement.prototype)) {
          dialog.addEventListener('click', (event) => {
            if (event.target !== dialog) return;
            const rect = dialog.getBoundingClientRect();
            const isClickInside = (
              rect.top <= event.clientY &&
              event.clientY <= rect.top + rect.height &&
              rect.left <= event.clientX &&
              event.clientX <= rect.left + rect.width
            );
            if (!isClickInside) {
              dialog.close();
            }
          });
        }
      });

      // Theme toggle handlers
      document.getElementById('theme-light-btn').addEventListener('click', () => app.ui.setTheme('light'));
      document.getElementById('theme-dark-btn').addEventListener('click', () => app.ui.setTheme('dark'));

      const bindPage=(page)=>{
        const s=document.getElementById('search-'+page);
        if(s) s.addEventListener('input', e=> app.ui.applyFilter(page,{search:e.target.value}));
        const f=document.getElementById('filter-'+page+'-from');
        if(f) f.addEventListener('change', e=> app.ui.applyFilter(page,{from:e.target.value}));
        const t=document.getElementById('filter-'+page+'-to');
        if(t) t.addEventListener('change', e=> app.ui.applyFilter(page,{to:e.target.value}));
        const so=document.getElementById('sort-'+page);
        if(so) so.addEventListener('change', e=> app.ui.applyFilter(page,{sort:e.target.value}));
      };
      ['advance','hospital','deposits','slips','bills','advance-bills','advance-cleared','hospital-cleared','advance-slips','accounts','transfers'].forEach(bindPage);

      // Paid From segmented control <-> hidden select sync (fixes mode not changing)
      const syncBillSegUI = (val) => {
        const v = val || document.getElementById('bill-exp-type')?.value || 'advance';
        document.querySelectorAll('#bill-seg .seg-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.val === v);
        });
        const sel = document.getElementById('bill-exp-type');
        if (sel && sel.value !== v) sel.value = v;
        if (typeof app.ui.updateDriveFolderUI === 'function') app.ui.updateDriveFolderUI();
      };
      window.syncBillSegUI = syncBillSegUI;
      document.querySelectorAll('#bill-seg .seg-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const sel = document.getElementById('bill-exp-type');
          if (sel) {
            sel.value = btn.dataset.val;
            sel.dispatchEvent(new Event('change'));
          }
          syncBillSegUI(btn.dataset.val);
        });
      });
      // Auto-switch Google Drive folder link & dynamic token when bill expense type changes
      document.getElementById('bill-exp-type').addEventListener('change', () => {
        const val = document.getElementById('bill-exp-type').value;
        syncBillSegUI(val);
        if (app.attachments.activeSources['bill'] === 'gdrive') {
          app.attachments.setUploadSource('bill', 'gdrive');
        }
      });

      // Label ID: always show the 73- prefix and normalise what was typed
      const billLabelInput = document.getElementById('bill-label-id');
      if (billLabelInput) {
        billLabelInput.addEventListener('focus', () => {
          if (!billLabelInput.value.trim()) billLabelInput.value = app.LABEL_ID_PREFIX;
        });
        billLabelInput.addEventListener('blur', () => {
          const norm = app.normalizeLabelId(billLabelInput.value);
          if (norm) billLabelInput.value = norm;
        });
      }

      // Paid From segmented control for Slips <-> hidden select sync
      const syncSlipSegUI = (val) => {
        const v = val || document.getElementById('slip-exp-type')?.value || 'advance';
        document.querySelectorAll('#slip-seg .seg-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.val === v);
        });
        const sel = document.getElementById('slip-exp-type');
        if (sel && sel.value !== v) sel.value = v;
      };
      window.syncSlipSegUI = syncSlipSegUI;
      document.querySelectorAll('#slip-seg .seg-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const sel = document.getElementById('slip-exp-type');
          if (sel) {
            sel.value = btn.dataset.val;
            sel.dispatchEvent(new Event('change'));
          }
          syncSlipSegUI(btn.dataset.val);
        });
      });

      // Dynamic token when slip expense type changes
      const slipExpEl = document.getElementById('slip-exp-type');
      if (slipExpEl) {
        slipExpEl.addEventListener('change', () => {
          syncSlipSegUI(slipExpEl.value);
          const slipTokenEl = document.getElementById('slip-token');
          if (slipTokenEl && !document.getElementById('edit-slip-id')?.value) {
            slipTokenEl.value = app.generateToken(slipExpEl.value === 'hospital' ? 'hospital_slip' : 'advance_slip');
            const slipBadge = document.getElementById('slip-token-badge');
            if (slipBadge) slipBadge.textContent = slipTokenEl.value;
          }
        });
      }

      // (Convert destination token generation removed — bills no longer use tokens)

      // Transfer amount field validation as user types
      const transferTypeSelect = document.getElementById('transfer-type');
      const transferAmountInput = document.getElementById('transfer-amount');
      
      const validateTransferAmount = () => {
        const type = transferTypeSelect.value;
        const amount = parseFloat(transferAmountInput.value) || 0;
        const limit = type === 'imprest' ? app.state.advanceBillsPending : app.state.hospitalBillsPending;
        
        const errorHelp = document.getElementById('transfer-amount-error-help');
        const submitBtn = document.querySelector('#form-transfer-add button[type="submit"]');

        document.getElementById('transfer-pending-limit-display').innerText = app.ui.formatCurrency(limit);

        if (amount > limit) {
          errorHelp.classList.remove('hidden');
          submitBtn.disabled = true;
        } else {
          errorHelp.classList.add('hidden');
          submitBtn.disabled = false;
        }
      };

      transferTypeSelect.addEventListener('change', validateTransferAmount);
      transferAmountInput.addEventListener('input', validateTransferAmount);

      // ── Real-time Currency Words & Amount Formatting Listener ──
      document.addEventListener('input', (e) => {
        if (e.target && e.target.id && (e.target.id.endsWith('-amount') || e.target.classList.contains('amt-input'))) {
          app.ui.updateAmountWords(e.target);
        }
      });

      // ── Quick Amount Chips, Date Presets & Remark Chips Global Delegator ──
      document.addEventListener('click', (e) => {
        // ── Quick Date Pills (Today / Yesterday) ──
        const dpill = e.target.closest('.date-pill[data-target][data-preset]');
        if (dpill) {
          e.preventDefault();
          const targetId = dpill.getAttribute('data-target');
          const targetInput = document.getElementById(targetId);
          if (targetInput) {
            const preset = dpill.getAttribute('data-preset');
            const d = new Date();
            if (preset === 'yesterday') {
              d.setDate(d.getDate() - 1);
            }
            const yyyy = d.getFullYear();
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            targetInput.value = `${yyyy}-${mm}-${dd}`;
            targetInput.dispatchEvent(new Event('input', { bubbles: true }));
            targetInput.dispatchEvent(new Event('change', { bubbles: true }));
            targetInput.focus();
          }
          return;
        }

        // ── Quick Amount Chips (+100, +500, +1000, +5000, Clear) ──
        const chip = e.target.closest('.qchip[data-target]');
        if (chip) {
          e.preventDefault();
          const targetId = chip.getAttribute('data-target');
          const input = document.getElementById(targetId);
          if (!input) return;

          if (chip.classList.contains('qchip-clear') || chip.getAttribute('data-clear') === '1') {
            input.value = '';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            app.ui.updateAmountWords(input);
            input.focus();
            return;
          }

          const addVal = parseFloat(chip.getAttribute('data-add') || '0');
          if (!isNaN(addVal) && addVal > 0) {
            const curVal = parseFloat(input.value) || 0;
            const newVal = curVal + addVal;
            input.value = Number.isInteger(newVal) ? newVal.toString() : newVal.toFixed(2);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            app.ui.updateAmountWords(input);
            input.focus();
          }
          return;
        }

        // ── Remark Chips Delegator ──
        const rchip = e.target.closest('.rchip[data-remark]');
        if (rchip) {
          e.preventDefault();
          const remark = rchip.getAttribute('data-remark');
          const parentModal = rchip.closest('dialog');
          const remTextarea = parentModal ? parentModal.querySelector('textarea') : document.getElementById('bill-remarks');
          if (remTextarea && remark) {
            const cur = remTextarea.value.trim();
            if (!cur) {
              remTextarea.value = remark;
            } else if (!cur.includes(remark)) {
              remTextarea.value = cur + ' • ' + remark;
            }
            remTextarea.dispatchEvent(new Event('input', { bubbles: true }));
            remTextarea.focus();
          }
          return;
        }

        // ── Hospital Department Cards Delegator (Pro Cards) ──
        const dcard = e.target.closest('.dept-card[data-source]');
        if (dcard) {
          e.preventDefault();
          const srcVal = dcard.getAttribute('data-source');
          const srcSelect = document.getElementById('hosp-source');
          if (srcSelect && srcVal) {
            srcSelect.value = srcVal;
            srcSelect.dispatchEvent(new Event('change', { bubbles: true }));
          }
          document.querySelectorAll('.dept-card').forEach(c => c.classList.toggle('active', c.getAttribute('data-source') === srcVal));
          return;
        }

        // ── Muhasib Float Category Cards Delegator ──
        const fcard = e.target.closest('.float-cat-card[data-cat]');
        if (fcard) {
          e.preventDefault();
          const catTitle = fcard.getAttribute('data-cat');
          const remArea = document.getElementById('adv-remarks');
          if (remArea && catTitle) {
            remArea.value = catTitle;
            remArea.dispatchEvent(new Event('input', { bubbles: true }));
            remArea.focus();
          }
          document.querySelectorAll('.float-cat-card').forEach(c => c.classList.remove('active'));
          fcard.classList.add('active');
          return;
        }

        // ── Shift Chips Delegator ──
        const schip = e.target.closest('.shift-chip[data-shift]');
        if (schip) {
          e.preventDefault();
          const shiftVal = schip.getAttribute('data-shift');
          const remArea = document.getElementById('hosp-remarks');
          if (remArea && shiftVal) {
            const cur = remArea.value.trim();
            if (!cur) {
              remArea.value = shiftVal;
            } else if (!cur.includes(shiftVal)) {
              remArea.value = cur + ' • ' + shiftVal;
            }
            remArea.dispatchEvent(new Event('input', { bubbles: true }));
            remArea.focus();
          }
          document.querySelectorAll('.shift-chip').forEach(c => c.classList.remove('active'));
          schip.classList.add('active');
          return;
        }

        // ── Hospital Department / Source Chips Delegator ──
        const srcChip = e.target.closest('.source-chip[data-source]');
        if (srcChip) {
          e.preventDefault();
          const srcVal = srcChip.getAttribute('data-source');
          const srcSelect = document.getElementById('hosp-source');
          if (srcSelect && srcVal) {
            srcSelect.value = srcVal;
            srcSelect.dispatchEvent(new Event('change', { bubbles: true }));
            srcChip.parentElement.querySelectorAll('.source-chip').forEach(c => c.classList.remove('active'));
            srcChip.classList.add('active');
          }
          return;
        }

        // ── Recent Vendor Chip Selection ──
        const vchip = e.target.closest('.recent-vendor-chip[data-vendor]');
        if (vchip) {
          e.preventDefault();
          const vendorName = vchip.getAttribute('data-vendor');
          const parent = vchip.closest('.recent-vendors');
          const isSlip = parent && parent.id === 'recent-slip-vendors';
          const targetSelect = document.getElementById(isSlip ? 'slip-vendor' : 'bill-vendor');
          if (targetSelect && vendorName) {
            targetSelect.value = vendorName;
            targetSelect.dispatchEvent(new Event('change', { bubbles: true }));
            targetSelect.focus();
          }
          return;
        }

        // ── Recent Head Chip Selection ──
        const hchip = e.target.closest('.recent-vendor-chip[data-head]');
        if (hchip) {
          e.preventDefault();
          const headName = hchip.getAttribute('data-head');
          const headSelect = document.getElementById('bill-head');
          if (headSelect && headName) {
            headSelect.value = headName;
            headSelect.dispatchEvent(new Event('change', { bubbles: true }));
            headSelect.focus();
          }
          return;
        }
      });

      // Hospital Source Select change -> sync source chips & dept cards
      const hospSourceSelect = document.getElementById('hosp-source');
      if (hospSourceSelect) {
        hospSourceSelect.addEventListener('change', () => {
          const val = hospSourceSelect.value;
          document.querySelectorAll('.source-chips .source-chip').forEach(c => {
            c.classList.toggle('active', c.getAttribute('data-source') === val);
          });
          document.querySelectorAll('.dept-card').forEach(c => {
            c.classList.toggle('active', c.getAttribute('data-source') === val);
          });
        });
      }



      // Save & Next button for bill entry form
      const billSaveNewBtn = document.getElementById('bill-save-new-btn');
      if (billSaveNewBtn) {
        billSaveNewBtn.addEventListener('click', () => {
          window._isBillSaveAndNext = true;
          const form = document.getElementById('form-bill-add');
          if (form) {
            if (form.reportValidity && !form.reportValidity()) {
              window._isBillSaveAndNext = false;
              return;
            }
            form.requestSubmit();
          }
        });
      }

      // FORM SUBMISSIONS

      // Form: Edit Opening Balances
      document.getElementById('form-settings-balances').addEventListener('submit', async (e) => {
        e.preventDefault();
        const advVal = parseFloat(document.getElementById('input-opening-advance').value) || 0;
        const hospVal = parseFloat(document.getElementById('input-opening-hospital').value) || 0;
        await app.db.setSetting('openingAdvanceCash', advVal);
        await app.db.setSetting('openingHospitalCash', hospVal);
        app.ui.closeModal('dialog-settings');
        app.ui.showToast('Opening balances adjusted.');
        app.syncState();
      });

      document.getElementById('form-update-opening-balances').addEventListener('submit', async (e) => {
        e.preventDefault();
        const advVal = parseFloat(document.getElementById('setting-opening-advance').value) || 0;
        const hospVal = parseFloat(document.getElementById('setting-opening-hospital').value) || 0;
        await app.db.setSetting('openingAdvanceCash', advVal);
        await app.db.setSetting('openingHospitalCash', hospVal);
        app.ui.showToast('Starting balances updated.');
        app.syncState();
      });

      // Form: Add/Edit Muhasib Cash Entry
      document.getElementById('form-advance-add').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const editId = document.getElementById('edit-advance-id').value;
          const entry = {
            date: document.getElementById('adv-date').value,
            amount: parseFloat(document.getElementById('adv-amount').value),
            remarks: document.getElementById('adv-remarks').value
          };
          if (editId) {
            entry.id = parseInt(editId);
            await app.db.put('advance_cash', entry.id, entry);
            app.ui.showToast('Muhasib cash entry updated successfully!');
          } else {
            await app.db.add('advance_cash', entry);
            app.ui.showToast('Muhasib cash entry added successfully!');
          }
          app.ui.closeModal('dialog-advance-add');
          app.syncState();
        } catch (err) {
          console.error(err);
          app.ui.showToast('Failed to save Muhasib cash entry.', 'error');
        }
      });

      // Form: Add/Edit Hospital Cash collection
      document.getElementById('form-hospital-add').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const editId = document.getElementById('edit-hospital-id').value;
          const entry = {
            date: document.getElementById('hosp-date').value,
            source: document.getElementById('hosp-source').value,
            amount: parseFloat(document.getElementById('hosp-amount').value),
            remarks: document.getElementById('hosp-remarks').value
          };
          if (editId) {
            entry.id = parseInt(editId);
            await app.db.put('hospital_cash', entry.id, entry);
            app.ui.showToast('Hospital collection entry updated!');
          } else {
            await app.db.add('hospital_cash', entry);
            app.ui.showToast('Hospital collection entry recorded!');
          }
          app.ui.closeModal('dialog-hospital-add');
          app.syncState();
        } catch (err) {
          console.error(err);
          app.ui.showToast('Failed to save hospital collection entry.', 'error');
        }
      });

      // Form: Add/Edit Hospital Cash Deposit to Muhasib
      document.getElementById('form-deposit-add').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const editId = document.getElementById('edit-deposit-id').value;
          let attachmentProps = {};
          
          if (app.attachments.activeSources['deposit'] === 'gdrive') {
            const driveUrl = document.getElementById('deposit-gdrive-url').value.trim();
            if (driveUrl) {
              attachmentProps = {
                attachmentUrl: driveUrl,
                fileName: 'Google Drive File',
                fileType: 'url/gdrive',
                uploadDate: new Date().toISOString(),
                pendingUpload: false,
                localAttachmentData: null
              };
            }
          } else {
            const staged = app.attachments.stagedDepositAttachment;
            if (staged) {
              if (staged.removed) {
                attachmentProps = {
                  attachmentUrl: null,
                  fileName: null,
                  fileType: null,
                  uploadDate: null,
                  pendingUpload: false,
                  localAttachmentData: null
                };
              } else {
                attachmentProps = await app.attachments.processSave(staged);
              }
            }
          }

          const deposit = {
            date: document.getElementById('dep-date').value,
            amount: parseFloat(document.getElementById('dep-amount').value),
            receiptNumber: document.getElementById('dep-receipt').value,
            remarks: document.getElementById('dep-remarks').value,
            ...attachmentProps
          };

          if (editId) {
            deposit.id = parseInt(editId);
            if (!attachmentProps.attachmentUrl && app.attachments.activeViewedRecord && app.attachments.activeViewedRecord.attachmentUrl && !app.attachments.stagedDepositAttachment?.removed && app.attachments.activeSources['deposit'] !== 'gdrive') {
              deposit.attachmentUrl = app.attachments.activeViewedRecord.attachmentUrl;
              deposit.fileName = app.attachments.activeViewedRecord.fileName;
              deposit.fileType = app.attachments.activeViewedRecord.fileType;
              deposit.uploadDate = app.attachments.activeViewedRecord.uploadDate;
              deposit.pendingUpload = app.attachments.activeViewedRecord.pendingUpload || false;
              deposit.localAttachmentData = app.attachments.activeViewedRecord.localAttachmentData || null;
            }
            await app.db.put('hospital_deposits', deposit.id, deposit);
            app.ui.showToast('Hospital cash deposit updated successfully!');
          } else {
            await app.db.add('hospital_deposits', deposit);
            app.ui.showToast('Hospital cash deposit to Muhasib recorded successfully!');
          }
          
          app.attachments.clearStagedFile('deposit');
          app.ui.closeModal('dialog-deposit-add');
          app.syncState();
        } catch (err) {
          console.error(err);
          app.ui.showToast('Failed to save hospital cash deposit.', 'error');
        }
      });

      // Form: Add/Edit Temporary Slip
      document.getElementById('form-slip-add').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const editId = document.getElementById('edit-slip-id').value;
          let attachmentProps = {};
          
          if (app.attachments.activeSources['slip'] === 'gdrive') {
            const driveUrl = document.getElementById('slip-gdrive-url').value.trim();
            if (driveUrl) {
              attachmentProps = {
                attachmentUrl: driveUrl,
                fileName: 'Google Drive File',
                fileType: 'url/gdrive',
                uploadDate: new Date().toISOString(),
                pendingUpload: false,
                localAttachmentData: null
              };
            }
          } else {
            const staged = app.attachments.stagedSlipAttachment;
            if (staged) {
              if (staged.removed) {
                attachmentProps = {
                  attachmentUrl: null,
                  fileName: null,
                  fileType: null,
                  uploadDate: null,
                  pendingUpload: false,
                  localAttachmentData: null
                };
              } else {
                attachmentProps = await app.attachments.processSave(staged);
              }
            }
          }

          const selectedVendor = (document.getElementById('slip-vendor')?.value || '').trim();
          if (!selectedVendor) {
            app.ui.showToast('Please select a vendor from the registered Vendor List.', 'warning');
            return;
          }
          const vendorExists = (app.state.vendors || []).some(v => v.name && v.name.trim().toLowerCase() === selectedVendor.toLowerCase());
          if (!vendorExists) {
            app.ui.showToast(`Vendor "${selectedVendor}" is not in the Vendor List. Please create the vendor first.`, 'error');
            return;
          }

          const slipExp = document.getElementById('slip-exp-type').value;
          const slipTokenType = slipExp === 'hospital' ? 'hospital_slip' : 'advance_slip';
          const slip = {
            date: document.getElementById('slip-date').value,
            vendor: selectedVendor,
            amount: parseFloat(document.getElementById('slip-amount').value),
            expenseType: slipExp,
            remarks: document.getElementById('slip-remarks').value,
            status: editId ? app.attachments.activeViewedRecord.status : 'pending',
            tokenNumber: editId
              ? (app.attachments.activeViewedRecord.tokenNumber || app.generateToken(slipTokenType))
              : (document.getElementById('slip-token')?.value || app.generateToken(slipTokenType)),
            ...attachmentProps
          };

          if (editId) {
            slip.id = parseInt(editId);
            if (!attachmentProps.attachmentUrl && app.attachments.activeViewedRecord && app.attachments.activeViewedRecord.attachmentUrl && !app.attachments.stagedSlipAttachment?.removed && app.attachments.activeSources['slip'] !== 'gdrive') {
              slip.attachmentUrl = app.attachments.activeViewedRecord.attachmentUrl;
              slip.fileName = app.attachments.activeViewedRecord.fileName;
              slip.fileType = app.attachments.activeViewedRecord.fileType;
              slip.uploadDate = app.attachments.activeViewedRecord.uploadDate;
              slip.pendingUpload = app.attachments.activeViewedRecord.pendingUpload || false;
              slip.localAttachmentData = app.attachments.activeViewedRecord.localAttachmentData || null;
            }
            await app.db.put('temporary_slips', slip.id, slip);
            app.ui.showToast('Temporary slip updated successfully!');
          } else {
            await app.db.add('temporary_slips', slip);
            app.ui.showToast('Temporary slip registered successfully!');
          }

          app.attachments.clearStagedFile('slip');
          app.ui.closeModal('dialog-slip-add');
          app.syncState();
        } catch (err) {
          console.error(err);
          app.ui.showToast('Failed to save temporary slip.', 'error');
        }
      });

      // Form: Convert Temporary Slip to Final Bills/Slips (SPLIT — one slip creates N entries with separate vendor/amount/date)
      document.getElementById('form-slip-convert').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const slipIdRaw = document.getElementById('convert-slip-id').value;
          const slipId = parseInt(slipIdRaw, 10);
          const destInfo = app.ui._convertDestInfo();
          // Treat legacy values ('advance'/'hospital') as bill destination
          const isSlipDest = !!destInfo.isSlip;
          const expenseType = destInfo.exp;
          const destLabel = destInfo.label;

          const slip = app.state.temporarySlips.find(s => String(s.id) === String(isNaN(slipId) ? slipIdRaw : slipId));
          const slipAmount = slip ? Number(slip.amount) || 0 : 0;
          const rows = app.ui.getConvertSplitRows();
          const kindWord = isSlipDest ? 'slip row' : 'bill row';
          if (!rows.length) { app.ui.showToast(`At least one ${kindWord} is required.`, 'warning'); return; }
          for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            if (!r.vendor) { app.ui.showToast(`Row ${i + 1}: Please select a vendor.`, 'warning'); return; }
            if (!isSlipDest && !r.billNumber) { app.ui.showToast(`Row ${i + 1}: Please enter the bill / invoice number.`, 'warning'); return; }
            if (!isSlipDest && !r.head) { app.ui.showToast(`Row ${i + 1}: Please select a head.`, 'warning'); return; }
            if (!r.date) { app.ui.showToast(`Row ${i + 1}: Please select a date.`, 'warning'); return; }
            if (!(r.amount > 0)) { app.ui.showToast(`Row ${i + 1}: Please enter an amount greater than zero.`, 'warning'); return; }
            if (isSlipDest) {
              const ok = (app.state.vendors || []).some(v => v.name && v.name.trim().toLowerCase() === String(r.vendor).trim().toLowerCase());
              if (!ok) { app.ui.showToast(`Row ${i + 1}: Vendor "${r.vendor}" is not registered. Please create the vendor first.`, 'error'); return; }
            }
          }
          const splitTotal = rows.reduce((s, r) => s + r.amount, 0);
          if (splitTotal - slipAmount > 0.009) {
            app.ui.showToast(`Split total (${app.ui.formatCurrency(splitTotal)}) exceeds slip amount (${app.ui.formatCurrency(slipAmount)}).`, 'error');
            return;
          }
          const remaining = slipAmount - splitTotal;
          if (remaining > 0.009) {
            const ok = confirm(`Split total is ${app.ui.formatCurrency(splitTotal)}, slip was ${app.ui.formatCurrency(slipAmount)}.\nRemaining ${app.ui.formatCurrency(remaining)} will be left over (treated as cash back / adjustment).\n\nDo you want to continue?`);
            if (!ok) return;
          }
          
          let attachmentProps = {};
          
          if (app.attachments.activeSources['convert'] === 'gdrive') {
            const driveUrl = document.getElementById('convert-gdrive-url').value.trim();
            if (driveUrl) {
              attachmentProps = {
                attachmentUrl: driveUrl,
                fileName: 'Google Drive File',
                fileType: 'url/gdrive',
                uploadDate: new Date().toISOString(),
                pendingUpload: false,
                localAttachmentData: null
              };
            }
          } else {
            const staged = app.attachments.stagedConvertAttachment;
            if (staged) {
              if (staged.removed) {
                attachmentProps = {
                  attachmentUrl: null,
                  fileName: null,
                  fileType: null,
                  uploadDate: null,
                  pendingUpload: false,
                  localAttachmentData: null
                };
              } else {
                const processed = await app.attachments.processSave(staged);
                attachmentProps = processed;
                if (slip && slip.attachmentUrl) {
                  await app.attachments.deleteRecordAttachment(slip);
                }
              }
            } else if (slip && slip.attachmentUrl) {
              attachmentProps = {
                attachmentUrl: slip.attachmentUrl,
                fileName: slip.fileName,
                fileType: slip.fileType,
                uploadDate: slip.uploadDate,
                pendingUpload: slip.pendingUpload || false,
                localAttachmentData: slip.localAttachmentData || null
              };
            }
          }

          const commonRemarks = document.getElementById('convert-bill-remarks').value || '';
          const parentSlipId = isNaN(slipId) ? slipIdRaw : slipId;

          // Immediately mark converted in memory so no stale render can ever show it
          if (slip) {
            slip.status = 'converted';
          }
          app.state.temporarySlips = (app.state.temporarySlips || []).filter(s => String(s.id) !== String(parentSlipId));

          let created = 0;
          if (isSlipDest) {
            // Build N slips — first slip carries the previous attachment, each row keeps its own date
            const slipTokenType = expenseType === 'advance' ? 'advance_slip' : 'hospital_slip';
            for (let idx = 0; idx < rows.length; idx++) {
              const r = rows[idx];
              await app.db.add('temporary_slips', {
                date: r.date,
                vendor: r.vendor,
                amount: r.amount,
                expenseType: expenseType,
                remarks: commonRemarks,
                status: 'pending',
                tokenNumber: app.generateToken(slipTokenType),
                ...(idx === 0 ? attachmentProps : {})
              });
              created++;
            }
          } else {
            // Build N bills — first bill carries slip attachment, each row keeps its own bill number and date
            for (let idx = 0; idx < rows.length; idx++) {
              const r = rows[idx];
              await app.db.add('bills', {
                date: r.date,
                billNumber: r.billNumber,
                vendor: r.vendor,
                amount: r.amount,
                expenseType: expenseType,
                category: (r.head || 'General').trim().toUpperCase() || 'General',
                head: (r.head || 'General').trim().toUpperCase() || 'General',
                remarks: commonRemarks,
                slipId: parentSlipId,
                status: 'pending',
                labelId: (r.labelId || '').trim(),
                ...(idx === 0 ? attachmentProps : {})
              });
              created++;
            }
          }

          // Fully remove the original slip from temporary_slips
          const delId = parentSlipId;
          await app.db.delete('temporary_slips', delId);
          if (typeof delId === 'string' && !isNaN(parseInt(delId, 10))) {
            try { await app.db.delete('temporary_slips', parseInt(delId, 10)); } catch (_) {}
          } else if (typeof delId === 'number') {
            try { await app.db.delete('temporary_slips', String(delId)); } catch (_) {}
          }

          app.attachments.clearStagedFile('convert');
          app.ui.closeModal('dialog-slip-convert');
          app.ui.showToast(`${created} ${isSlipDest ? 'slip(s)' : 'bill(s)'} created in ${destLabel}. Slip converted.`);
          await app.syncState();
        } catch (err) {
          console.error(err);
          app.ui.showToast('Failed to convert temporary slip.', 'error');
        }
      });

      // Form: Add/Edit Bill Directly
      document.getElementById('form-bill-add').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const editId = document.getElementById('edit-bill-id').value;
          let attachmentProps = {};
          
          if (app.attachments.activeSources['bill'] === 'gdrive') {
            const driveUrl = document.getElementById('bill-gdrive-url').value.trim();
            if (driveUrl) {
              attachmentProps = {
                attachmentUrl: driveUrl,
                fileName: 'Google Drive File',
                fileType: 'url/gdrive',
                uploadDate: new Date().toISOString(),
                pendingUpload: false,
                localAttachmentData: null
              };
            }
          } else {
            const staged = app.attachments.stagedBillAttachment;
            if (staged) {
              if (staged.removed) {
                attachmentProps = {
                  attachmentUrl: null,
                  fileName: null,
                  fileType: null,
                  uploadDate: null,
                  pendingUpload: false,
                  localAttachmentData: null
                };
              } else {
                attachmentProps = await app.attachments.processSave(staged);
              }
            }
          }

          const selectedVendor = (document.getElementById('bill-vendor')?.value || '').trim();
          if (!selectedVendor) {
            app.ui.showToast('Please select a vendor from the registered Vendor List.', 'warning');
            return;
          }
          const vendorExists = (app.state.vendors || []).some(v => v.name && v.name.trim().toLowerCase() === selectedVendor.toLowerCase());
          if (!vendorExists) {
            app.ui.showToast(`Vendor "${selectedVendor}" is not in the Vendor List. Please create the vendor first.`, 'error');
            return;
          }

          const selectedHead = (document.getElementById('bill-head')?.value || document.getElementById('bill-category')?.value || '').trim().toUpperCase();
          if (!selectedHead) {
            app.ui.showToast('Please select a Head (e.g. STATIONARY).', 'warning');
            return;
          }
          const headExists = (app.state.heads || []).some(h => h.name && h.name.trim().toUpperCase() === selectedHead);
          if (!headExists) {
            app.ui.showToast(`Head "${selectedHead}" is not in the Head List. Please create the head first.`, 'error');
            return;
          }
          const expenseType = document.getElementById('bill-exp-type').value;
          const labelId = app.normalizeLabelId(document.getElementById('bill-label-id')?.value || '');
          if (labelId) {
            const dup = (app.state.bills || []).some(b =>
              String(b.id) !== String(editId || '') &&
              app.normalizeLabelId(b.labelId).toLowerCase() === labelId.toLowerCase()
            );
            if (dup) {
              app.ui.showToast(`Label ID "${labelId}" is already used by another bill. Please enter a different one.`, 'error');
              return;
            }
          }
          const bill = {
            date: document.getElementById('bill-date').value,
            billNumber: document.getElementById('bill-number').value,
            vendor: selectedVendor,
            amount: parseFloat(document.getElementById('bill-amount').value),
            expenseType: expenseType,
            category: selectedHead,
            head: selectedHead,
            remarks: document.getElementById('bill-remarks').value,
            slipId: editId ? app.attachments.activeViewedRecord.slipId : null,
            status: editId ? app.attachments.activeViewedRecord.status : 'pending',
            transferId: editId ? app.attachments.activeViewedRecord.transferId : null,
            labelId: labelId,
            ...attachmentProps
          };
          // Keep the legacy token of an existing bill untouched (tokens are no longer generated).
          if (editId && app.attachments.activeViewedRecord && app.attachments.activeViewedRecord.tokenNumber) {
            bill.tokenNumber = app.attachments.activeViewedRecord.tokenNumber;
          }

          if (editId) {
            bill.id = parseInt(editId);
            if (!attachmentProps.attachmentUrl && app.attachments.activeViewedRecord && app.attachments.activeViewedRecord.attachmentUrl && !app.attachments.stagedBillAttachment?.removed && app.attachments.activeSources['bill'] !== 'gdrive') {
              bill.attachmentUrl = app.attachments.activeViewedRecord.attachmentUrl;
              bill.fileName = app.attachments.activeViewedRecord.fileName;
              bill.fileType = app.attachments.activeViewedRecord.fileType;
              bill.uploadDate = app.attachments.activeViewedRecord.uploadDate;
              bill.pendingUpload = app.attachments.activeViewedRecord.pendingUpload || false;
              bill.localAttachmentData = app.attachments.activeViewedRecord.localAttachmentData || null;
            }
            await app.db.put('bills', bill.id, bill);
            app.ui.showToast('Direct bill updated successfully!');
          } else {
            await app.db.add('bills', bill);
            app.ui.showToast('Direct bill registered successfully!');
          }

          const isSaveAndNext = window._isBillSaveAndNext;
          window._isBillSaveAndNext = false;

          app.attachments.clearStagedFile('bill');
          if (isSaveAndNext) {
            // Keep modal open and ready for next bill
            const amtEl = document.getElementById('bill-amount');
            if (amtEl) amtEl.value = '';
            const remEl = document.getElementById('bill-remarks');
            if (remEl) remEl.value = '';
            const numEl = document.getElementById('bill-number');
            if (numEl) numEl.value = '';
            const lblEl = document.getElementById('bill-label-id');
            if (lblEl) lblEl.value = '';
            if (amtEl) setTimeout(() => amtEl.focus(), 60);
            app.ui.showToast('Bill registered! Ready for next bill.', 'success');
          } else {
            app.ui.closeModal('dialog-bill-add');
          }
          app.syncState();
        } catch (err) {
          console.error(err);
          app.ui.showToast('Failed to save direct bill.', 'error');
        }
      });

      // Form: Send To Accounts Department
      const formAccountsAdd = document.getElementById('form-accounts-add');
      if (formAccountsAdd) {
        formAccountsAdd.addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const editId = document.getElementById('edit-accounts-id').value;
            const dateSent = document.getElementById('accounts-date').value;
            const billType = document.getElementById('accounts-bill-type').value;
            const amount = parseFloat(document.getElementById('accounts-amount').value);
            const referenceNo = document.getElementById('accounts-ref').value;
            const remarks = document.getElementById('accounts-remarks').value;

            if (isNaN(amount) || amount <= 0) {
              app.ui.showToast('Please enter a valid amount.', 'error');
              return;
            }

            let maxAvailable = billType === 'advance' ? app.state.advanceAvailableToSend : app.state.hospitalAvailableToSend;
            if (editId && app.attachments.activeViewedRecord && app.attachments.activeViewedRecord.billType === billType) {
              maxAvailable += app.attachments.activeViewedRecord.amount;
            }

            if (amount > maxAvailable) {
              app.ui.showToast(`Amount exceeds maximum available bills (₹${maxAvailable.toFixed(2)})`, 'error');
              return;
            }

            const batch = {
              dateSent,
              billType,
              amount,
              referenceNo,
              remarks
            };

            if (editId) {
              const batchId = parseInt(editId);
              batch.id = batchId;
              await app.db.put('accounts_register', batchId, batch);
              app.ui.showToast('Accounts Department entry updated.');
            } else {
              await app.db.add('accounts_register', batch);
              app.ui.showToast(`Successfully sent ₹${amount} to accounts.`);
            }

            app.ui.closeModal('dialog-accounts-add');
            app.syncState();
          } catch (err) {
            console.error(err);
            app.ui.showToast(`Failed to save accounts entry: ${err.message || err}`, 'error');
          }
        });
      }

      // Form: Add/Edit Transfer Record
      document.getElementById('form-transfer-add').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const editId = document.getElementById('edit-transfer-id').value;
          const type = document.getElementById('transfer-type').value;
          const amount = parseFloat(document.getElementById('transfer-amount').value);
          let limit = type === 'imprest' ? app.state.advanceAwaitingTransfer : app.state.hospitalAwaitingTransfer;

          if (editId && app.attachments.activeViewedRecord && app.attachments.activeViewedRecord.type === type) {
            limit += app.attachments.activeViewedRecord.amount;
          }

          // Double check validation before storing
          if (amount > limit) {
            app.ui.showToast('Transfer exceeds pending bills limit!', 'error');
            return;
          }

          const transfer = {
            date: document.getElementById('transfer-date').value,
            type: type, // imprest / amanat
            amount: amount,
            remarks: document.getElementById('transfer-remarks').value
          };

          let transferId;
          if (editId) {
            transferId = parseInt(editId);
            transfer.id = transferId;
            await app.db.put('transfers', transferId, transfer);
            app.ui.showToast('Verification transfer updated.');
          } else {
            transferId = await app.db.add('transfers', transfer);
            app.ui.showToast('Verification transfer recorded.');
          }
   
          app.ui.closeModal('dialog-transfer-add');
          app.syncState();
        } catch (err) {
          console.error(err);
          app.ui.showToast('Failed to save verification transfer.', 'error');
        }
      });

      // Form: Google Drive Folders Configuration
      const gdriveForm = document.getElementById('form-gdrive-folders');
      if (gdriveForm) {
        gdriveForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const hosp = document.getElementById('setting-gdrive-hosp-bills').value.trim();
          const adv = document.getElementById('setting-gdrive-adv-bills').value.trim();
          const slips = document.getElementById('setting-gdrive-slips').value.trim();
          const deposits = document.getElementById('setting-gdrive-deposits').value.trim();
          
          await app.db.setSetting('gdriveHospitalBills', hosp);
          await app.db.setSetting('gdriveAdvanceBills', adv);
          await app.db.setSetting('gdriveTempSlips', slips);
          await app.db.setSetting('gdriveMuhasibDeposits', deposits);
          
          app.ui.showToast('Google Drive folder links saved successfully!');
          app.syncState();
        });
      }

      // Handle JSON import trigger
      document.getElementById('import-file-input').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
          app.db.importBackup(file);
        }
      });

      // Form: Add/Edit Vendor
      const formVendorAdd = document.getElementById('form-vendor-add');
      if (formVendorAdd) {
        formVendorAdd.addEventListener('submit', async (e) => {
          e.preventDefault();
          const vendorData = {
            id: document.getElementById('edit-vendor-id')?.value,
            name: document.getElementById('vendor-name')?.value,
            vendorCode: document.getElementById('vendor-code')?.value,
            category: document.getElementById('vendor-category-input')?.value,
            phone: document.getElementById('vendor-phone')?.value,
            remarks: document.getElementById('vendor-remarks')?.value
          };
          await app.vendors.saveVendor(vendorData);
        });
      }
      const vendorNameInput = document.getElementById('vendor-name');
      if (vendorNameInput) {
        vendorNameInput.addEventListener('input', () => {
          const val = vendorNameInput.value.trim().toLowerCase();
          const editId = String(document.getElementById('edit-vendor-id')?.value || '').trim();
          const errEl = document.getElementById('vendor-name-error');
          if (!val) {
            vendorNameInput.style.borderColor = '';
            if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
            return;
          }
          const exists = (app.state.vendors || []).some(v => {
            if (!v || !v.name) return false;
            const vNorm = String(v.name).trim().toLowerCase();
            const vId = v.id != null ? String(v.id).trim() : '';
            return vNorm === val && (!editId || vId !== editId);
          });
          if (exists) {
            vendorNameInput.style.borderColor = 'var(--error)';
            if (errEl) {
              errEl.textContent = `⚠️ Duplicate Error: A vendor with this name already exists!`;
              errEl.style.display = 'block';
            }
          } else {
            vendorNameInput.style.borderColor = '';
            if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
          }
        });
      }

      // Form: Add/Edit Head
      const formHeadAdd = document.getElementById('form-head-add');
      if (formHeadAdd) {
        formHeadAdd.addEventListener('submit', async (e) => {
          e.preventDefault();
          const headData = {
            id: document.getElementById('edit-head-id')?.value,
            name: document.getElementById('head-name')?.value
          };
          await app.heads.saveHead(headData);
        });
      }
      const searchHeads = document.getElementById('search-heads');
      if (searchHeads) searchHeads.addEventListener('input', () => app.heads.renderHeadsTable());
      const billHeadSel = document.getElementById('bill-head');
      if (billHeadSel) billHeadSel.addEventListener('change', () => {
        const hc = document.getElementById('bill-category');
        if (hc) hc.value = billHeadSel.value;
      });
      const convHeadSel = document.getElementById('convert-bill-head');
      if (convHeadSel) convHeadSel.addEventListener('change', () => {
        const cc = document.getElementById('convert-bill-category');
        if (cc) cc.value = convHeadSel.value;
      });

      if (app.upiReconciliation) {
        app.upiReconciliation.init();
      }

      // Register report type change
      document.getElementById('report-select-type').addEventListener('change', () => {
        const vGrp = document.getElementById('report-vendor-group');
        if (vGrp) {
          vGrp.style.display = document.getElementById('report-select-type').value === 'vendor' ? 'block' : 'none';
        }
        app.reports.renderReportView();
      });
      const reportVendorSelEl = document.getElementById('report-vendor-select');
      if (reportVendorSelEl) {
        reportVendorSelEl.addEventListener('change', () => app.reports.renderReportView());
      }
      document.getElementById('report-date-start').addEventListener('input', () => app.reports.renderReportView());
      document.getElementById('report-date-end').addEventListener('input', () => app.reports.renderReportView());

      // Supabase credentials configuration submit
      document.getElementById('form-supabase-config').addEventListener('submit', async (e) => {
        e.preventDefault();
        const url = document.getElementById('setting-supabase-url').value.trim();
        const key = document.getElementById('setting-supabase-key').value.trim();
        const bucket = document.getElementById('setting-supabase-bucket').value.trim();
        
        localStorage.setItem('noor_supabase_url', url);
        localStorage.setItem('noor_supabase_key', key);
        localStorage.setItem('noor_supabase_bucket', bucket);
        
        await app.db.setSetting('supabaseUrl', url);
        await app.db.setSetting('supabaseKey', key);
        await app.db.setSetting('supabaseBucket', bucket);
        
        await app.supabase.init();
        
        app.ui.showToast('Supabase configuration saved successfully!');
        
        // Trigger initial sync and queue processing
        if (navigator.onLine && url && key) {
          app.sync.setStatus('syncing', 'Syncing...');
          try {
            await app.sync.processQueue();
            app.sync._clearSyncTimestamps(); // Fresh config = full sync
            await app.sync.pullAllData(true);
            app.ui.showToast('Initial sync completed successfully!');
            app.sync.setStatus('synced', 'Online & Synced');
            await app.syncState();
          } catch (err) {
            console.error('Initial sync failed:', err);
            app.ui.showToast('Initial sync failed. Check settings and connection.', 'error');
            app.sync.setStatus('error', 'Sync Error');
          }
        }
        
        // Trigger offline sync queue for attachments
        app.attachments.runSyncQueue();
      });

      // Bind drag and drop / mobile upload triggers for each modal context
      app.attachments.bindUploadEvents('slip');
      app.attachments.bindUploadEvents('convert');
      app.attachments.bindUploadEvents('bill');
      app.attachments.bindUploadEvents('deposit');

      // Bind Document Viewer modal actions
      const replaceBtn = document.getElementById('viewer-replace-btn');
      const replaceInput = document.getElementById('viewer-replace-input');
      const deleteBtn = document.getElementById('viewer-delete-btn');

      replaceBtn.addEventListener('click', () => {
        replaceInput.click();
      });

      replaceInput.addEventListener('change', async () => {
        if (!replaceInput.files.length) return;
        const file = replaceInput.files[0];
        
        const storeName = app.attachments.activeViewedStore;
        const record = app.attachments.activeViewedRecord;
        if (!storeName || !record) return;

        app.ui.showToast('Processing attachment replacement...', 'info');
        const optimized = await app.attachments.optimizeImage(file);
        
        const reader = new FileReader();
        reader.onload = async (e) => {
          const dataUrl = e.target.result;
          
          // Delete old storage asset
          await app.attachments.deleteRecordAttachment(record);
          
          const credentials = await app.attachments.getCredentials();
          const isOnline = navigator.onLine;
          
          let updatedProps = {};
          if (isOnline && credentials) {
            try {
              const ext = optimized.fileName.split('.').pop();
              const uniqueName = `doc_${Date.now()}_${Math.random().toString(36).substr(2, 9)}.${ext}`;
              const publicUrl = await app.attachments.uploadToSupabase(optimized.file, uniqueName, optimized.fileType, credentials);
              updatedProps = {
                attachmentUrl: publicUrl,
                fileName: optimized.fileName,
                fileType: optimized.fileType,
                uploadDate: new Date().toISOString(),
                pendingUpload: false,
                localAttachmentData: null
              };
            } catch (err) {
              console.error(err);
              app.ui.showToast('Supabase upload failed. Saving replacement locally.', 'warning');
              updatedProps = {
                attachmentUrl: 'local',
                fileName: optimized.fileName,
                fileType: optimized.fileType,
                uploadDate: new Date().toISOString(),
                pendingUpload: true,
                localAttachmentData: dataUrl
              };
            }
          } else {
            updatedProps = {
              attachmentUrl: 'local',
              fileName: optimized.fileName,
              fileType: optimized.fileType,
              uploadDate: new Date().toISOString(),
              pendingUpload: true,
              localAttachmentData: dataUrl
            };
          }
          
          const updatedRecord = { ...record, ...updatedProps };
          await app.db.put(storeName, record.id, updatedRecord);
          
          app.ui.showToast('Attachment replaced successfully!');
          app.ui.closeModal('dialog-viewer');
          app.syncState();
        };
        reader.readAsDataURL(optimized.file);
      });

      deleteBtn.addEventListener('click', () => {
        const storeName = app.attachments.activeViewedStore;
        const record = app.attachments.activeViewedRecord;
        if (!storeName || !record) return;

        app.ui.showConfirm(
          'Delete Attachment',
          'Are you sure you want to permanently delete this attachment? This action cannot be undone.',
          async () => {
            try {
              await app.attachments.deleteRecordAttachment(record);
              
              const updatedRecord = { ...record };
              updatedRecord.attachmentUrl = null;
              updatedRecord.fileName = null;
              updatedRecord.fileType = null;
              updatedRecord.uploadDate = null;
              updatedRecord.pendingUpload = false;
              updatedRecord.localAttachmentData = null;
              
              await app.db.put(storeName, record.id, updatedRecord);
              
              app.ui.showToast('Attachment deleted successfully!');
              app.ui.closeModal('dialog-viewer');
              app.syncState();
            } catch (err) {
              console.error(err);
              app.ui.showToast('Failed to delete attachment: ' + err.message, 'error');
            }
          }
        );
      });

      // Listen for browser URL hash changes (back/forward navigation)
      window.addEventListener('hashchange', () => {
        const p = (window.location.hash || '').replace(/^#/, '').trim();
        if (p && document.getElementById(`panel-${p}`)) {
          app.ui.switchTab(p, false);
        }
      });

      // Initialize global keyboard shortcuts (Ctrl+M, Ctrl+Shift+M, Ctrl+H, Ctrl+Shift+H, Ctrl+S, Ctrl+B)
      app.ui.initKeyboardShortcuts();

      // Restore active panel immediately on UI init
      app.ui.restoreActivePanel();
    },

    /**
     * Entry-form UX guards:
     * - Keep Tab moving through real form fields (skip quick chips / preset cards / hidden selects).
     * - Prevent mouse wheel and arrow keys from changing number inputs (amounts change by typing only).
     */
    initEntryFormUX() {
      if (app.ui._entryFormUXBound) return;
      app.ui._entryFormUXBound = true;

      const AUX_SELECTOR = '.qchip, .date-pill, .rchip, .float-cat-card, .dept-card, .source-chip, .shift-chip, .recent-vendor-chip, .recent-vendors button, #recent-receipt-vendors button, .hidden-select';
      const markAux = (root) => {
        if (!root || root.nodeType !== 1) return;
        if (root.matches && root.matches(AUX_SELECTOR) && !root.hasAttribute('tabindex')) {
          root.setAttribute('tabindex', '-1');
        }
        if (root.querySelectorAll) {
          root.querySelectorAll(AUX_SELECTOR).forEach(el => {
            if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
          });
        }
      };
      app.ui._markAux = markAux;
      markAux(document.body);

      // Watch dynamically added chips / cards / hidden selects so they never enter the Tab order.
      try {
        const mo = new MutationObserver((mutations) => {
          for (const m of mutations) {
            for (const n of m.addedNodes) {
              if (n.nodeType === 1) markAux(n);
            }
          }
        });
        mo.observe(document.body, { childList: true, subtree: true });
      } catch (e) {}

      // Never allow mouse wheel scrolling to change a number input value.
      document.addEventListener('wheel', (e) => {
        const t = e.target;
        if (t && t.tagName === 'INPUT' && t.type === 'number') {
          e.preventDefault();
          e.stopPropagation();
        }
      }, { passive: false, capture: true });

      // Block accidental ArrowUp / ArrowDown stepping on number inputs.
      document.addEventListener('keydown', (e) => {
        const t = e.target;
        if (t && t.tagName === 'INPUT' && t.type === 'number' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          return;
        }
        // Date inputs normally trap Tab across day/month/year sub-fields.
        // Make one Tab jump straight to the next field (amount) with a visible highlight.
        if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && t && t.tagName === 'INPUT' && t.type === 'date') {
          const dlg = t.closest('dialog[open]');
          const scope = dlg || t.form || document;
          const focusables = Array.from(scope.querySelectorAll('input, select, textarea, button, a[href], [tabindex]'))
            .filter(el => {
              if (el.disabled || el.tabIndex < 0) return false;
              if (el.tagName === 'INPUT' && el.type === 'hidden') return false;
              if (el.closest('details:not([open])')) return false;
              const st = getComputedStyle(el);
              return st.display !== 'none' && st.visibility !== 'hidden';
            });
          const idx = focusables.indexOf(t);
          if (idx >= 0) {
            const next = focusables[idx + (e.shiftKey ? -1 : 1)];
            if (next) {
              e.preventDefault();
              next.focus();
            }
          }
        }
      }, true);
    },

    initKeyboardShortcuts() {
      document.addEventListener('keydown', (e) => {
        // Only proceed if Ctrl, Cmd, or Alt key is pressed
        const isMod = e.ctrlKey || e.metaKey || e.altKey;
        if (!isMod) return;

        const key = e.key.toLowerCase();

        // Check if any modal is currently open
        const openDialog = document.querySelector('dialog[open], .modal-dialog[open]');
        const isModalOpen = !!openDialog;

        // Inside open modal: Ctrl+S saves the modal form
        if (isModalOpen) {
          if ((e.ctrlKey || e.metaKey) && key === 's') {
            e.preventDefault();
            const form = openDialog.querySelector('form');
            if (form) {
              if (form.requestSubmit) form.requestSubmit();
              else form.dispatchEvent(new Event('submit', { cancelable: true }));
            }
          }
          return; // Do not open other quick action modals over an active modal
        }

        // 1. Muhasib Bill: Ctrl+M / Cmd+M / Alt+M (without Shift)
        if (!e.shiftKey && key === 'm') {
          e.preventDefault();
          app.ui.openBillModal('advance');
          return;
        }

        // 2. Muhasib Advance Slip: Ctrl+Shift+M / Cmd+Shift+M / Alt+Shift+M
        if (e.shiftKey && key === 'm') {
          e.preventDefault();
          app.ui.openModal('dialog-slip-add', 'advance');
          return;
        }

        // 3. Hospital Bill: Ctrl+H / Cmd+H / Alt+H (without Shift)
        if (!e.shiftKey && key === 'h') {
          e.preventDefault();
          app.ui.openBillModal('hospital');
          return;
        }

        // 4. Hospital Advance Slip: Ctrl+Shift+H / Cmd+Shift+H / Alt+Shift+H
        if (e.shiftKey && key === 'h') {
          e.preventDefault();
          app.ui.openModal('dialog-slip-add', 'hospital');
          return;
        }

        // 5. Staff Receipt: Ctrl+S / Cmd+S / Alt+S
        if (key === 's') {
          e.preventDefault();
          if (window.app && app.receipts && app.receipts.openAddModal) {
            app.receipts.openAddModal();
          }
          return;
        }

        // 6. Cash Borrow: Ctrl+B / Cmd+B / Alt+B
        if (key === 'b') {
          e.preventDefault();
          if (window.CashBorrow && window.CashBorrow.openAddModal) {
            window.CashBorrow.openAddModal();
          } else if (window.app && app.cashBorrow && app.cashBorrow.openAddModal) {
            app.cashBorrow.openAddModal();
          }
          return;
        }
      });
    },

    restoreActivePanel() {
      try {
        const hashPanel = (window.location.hash || '').replace(/^#/, '').trim();
        const savedPanel = localStorage.getItem('noor_active_panel');
        const targetPanel = hashPanel || savedPanel;
        if (targetPanel && document.getElementById(`panel-${targetPanel}`)) {
          app.ui.switchTab(targetPanel, false);
          return true;
        }
      } catch (e) {
        console.error('Error restoring active panel:', e);
      }
      return false;
    },

    switchTab(panelId, updateHash = true) {
      if (!panelId) return;

      // Update sidebar highlight
      const navItems = document.querySelectorAll('.sidebar-nav .nav-item');
      navItems.forEach(item => {
        if (item.getAttribute('data-panel') === panelId) {
          item.classList.add('active');
        } else {
          item.classList.remove('active');
        }
      });

      // Switch panels visibility
      const panels = document.querySelectorAll('.panel-container .panel');
      panels.forEach(panel => {
        if (panel.id === `panel-${panelId}`) {
          panel.classList.add('active');
        } else {
          panel.classList.remove('active');
        }
      });

      // Persist active panel to localStorage and update URL hash (keeps user on same page on refresh!)
      try {
        localStorage.setItem('noor_active_panel', panelId);
        if (updateHash && window.location.hash !== '#' + panelId) {
          history.replaceState(null, '', '#' + panelId);
        }
      } catch (_) {}

      // Close mobile drawer if open
      document.getElementById('sidebar').classList.remove('mobile-open');
      const sbBackdrop = document.getElementById('sidebar-backdrop');
      if (sbBackdrop) sbBackdrop.classList.remove('active');

      // Close mobile submenus if open
      const ledgerSub = document.getElementById('mobile-ledger-submenu');
      if (ledgerSub) ledgerSub.classList.remove('active');
      const billsSub2 = document.getElementById('mobile-bills-submenu');
      if (billsSub2) billsSub2.classList.remove('active');
      const reportsSub = document.getElementById('mobile-reports-submenu');
      if (app.mobile.isMobile()) setTimeout(()=>app.mobile.renderAllMobileCards(),20);
      if (panelId === 'dashboard') {
        setTimeout(() => app.ui.renderCharts(), 20);
      }
      if (window.syncHeroUI) window.syncHeroUI();

      // Sync bottom nav active state
      const bottomNavMapping = {
        'dashboard': 'dashboard',
        'advance-cash': 'ledgers',
        'hospital-cash': 'ledgers',
        'hospital-deposits': 'ledgers',
        'temp-slips': 'ledgers',
        'advance-slips': 'ledgers',
        'advance-bills': 'bills',
        'advance-cleared': 'bills',
        'hospital-cleared': 'bills',
        'accounts': 'ledgers',
        'transfers': 'ledgers',
        'upi-reconciliation': 'ledgers',
        'staff-receipts': 'ledgers',
        'cash-borrow': 'ledgers',
        'bills': 'bills',
        'balance-sheet': 'reports',
        'reports': 'reports',
        'notepad': 'reports',
        'advance-payments': 'ledgers',
        'settings': 'settings'
      };
      const activeNav = bottomNavMapping[panelId] || 'dashboard';
      const bottomNavItems = document.querySelectorAll('.bottom-nav-item');
      bottomNavItems.forEach(item => {
        if (item.getAttribute('data-nav') === activeNav) {
          item.classList.add('active');
        } else {
          item.classList.remove('active');
        }
      });

      // Update Top Title Bar
      const titles = {
        'dashboard': 'Overview Dashboard',
        'advance-cash': 'Muhasib Cash Ledger',
        'hospital-cash': 'Hospital Cash Collection Ledger',
        'hospital-deposits': 'Hospital Cash Deposits Ledger',
        'advance-slips': 'Muhasib Advance Slip Register',
        'temp-slips': 'Hospital Advance Slip Register',
        'advance-bills': 'Muhasib Bills Register',
        'advance-cleared': 'Muhasib Bill Sayer',
        'bills': 'Hospital Bills Register',
        'hospital-cleared': 'Hospital Bill Sayer',
        'accounts': 'Accounts Department Register',
        'transfers': 'Accounts Verification & Transfers',
        'upi-reconciliation': 'UPI Transaction Reconciliation',
        'staff-receipts': 'Staff Advance Receipts',
        'cash-borrow': 'Cash Borrowing & Liability Register',
        'balance-sheet': 'Cash Position Balance Sheet',
        'reports': 'Financial Reports Centre',
        'vendors': 'Vendor Directory',
        'heads': 'Head Directory',
        'notepad': 'Notepad',
        'advance-payments': 'Advance Payments',
        'settings': 'Data Backup & Settings'
      };
      
      document.getElementById('main-panel-title').innerText = titles[panelId] || 'Noor Hospital CMS';

      // Load specific view layouts
      if (panelId === 'reports') {
        app.reports.renderReportView();
      } else if (panelId === 'balance-sheet') {
        app.ui.renderBalanceSheet();
      } else if (panelId === 'cash-borrow' && app.cashBorrow) {
        app.cashBorrow.render();
      } else if (panelId === 'upi-reconciliation' && app.upiReconciliation) {
        app.upiReconciliation.renderTable();
        app.upiReconciliation.renderKPIs();
        if (app.upiReconciliation.activeTab === 'monthly') {
          app.upiReconciliation.renderMonthlyComparison();
        }
      } else if (panelId === 'staff-receipts' && window.app && app.receipts && app.receipts.render) {
        app.receipts.render();
      } else if (panelId === 'notepad' && window.notepadModule) {
        window.notepadModule.render();
      } else if (panelId === 'advance-payments' && window.advancePayments) {
        window.advancePayments.openPanel();
      }

      // Sync floating messenger notes bubble visibility and close popup on tab switch
      if (window.updateNotepadNotificationBadge) {
        window.updateNotepadNotificationBadge();
      }
      if (window.closeNotesBubblePopup) {
        window.closeNotesBubblePopup();
      }

      // Scroll to top on mobile (panel-container is the scroller, not window)
      try {
        var sc = document.querySelector('.panel-container');
        if (sc) sc.scrollTo({ top: 0, behavior: 'auto' });
        else window.scrollTo({ top: 0 });
      } catch (e) { window.scrollTo(0, 0); }
    },

    openBillModal(type){
      const targetType = type || 'advance';
      const editId = document.getElementById('edit-bill-id');
      if (editId) editId.value = '';
      const titleEl = document.getElementById('dialog-bill-title');
      if (titleEl) titleEl.innerText = targetType === 'advance' ? 'Add Muhasib Bill' : 'Add Hospital Bill';
      const numEl = document.getElementById('bill-number');
      if (numEl) numEl.value = '';
      const sel=document.getElementById('bill-exp-type');
      if(sel) sel.value=targetType;
      app.ui.openModal('dialog-bill-add', targetType);
      if(sel) sel.dispatchEvent(new Event('change'));
      if (window.syncBillSegUI) window.syncBillSegUI(targetType);
    },
    openModal(dialogId) {
      const dialog = document.getElementById(dialogId);
      if (dialog) {
        // Set default dates to today
        const dateInputs = dialog.querySelectorAll('input[type="date"]');
        const todayStr = new Date().toISOString().split('T')[0]; // formats as YYYY-MM-DD local time
        dateInputs.forEach(input => {
          if (!input.value) {
            input.value = todayStr;
          }
        });

        // Initialize display values for specific dialogs
        if (dialogId === 'dialog-advance-add') {
          const advAmt = document.getElementById('adv-amount');
          if (advAmt && !advAmt.value) setTimeout(() => advAmt.focus(), 80);
        } else if (dialogId === 'dialog-slip-add') {
          app.attachments.clearStagedFile('slip');
          const slipAmt = document.getElementById('slip-amount');
          if (slipAmt && !slipAmt.value) setTimeout(() => slipAmt.focus(), 80);
          const isEdit = !!document.getElementById('edit-slip-id').value;
          let defaultExp = (arguments.length > 1 && arguments[1]) ? arguments[1] : null;
          if (!defaultExp && !isEdit) {
            const activePanel = document.querySelector('.panel.active');
            if (activePanel && activePanel.id === 'panel-advance-slips') defaultExp = 'advance';
            else defaultExp = 'hospital';
          }
          if (!isEdit && defaultExp) {
            const expEl = document.getElementById('slip-exp-type');
            if (expEl) expEl.value = defaultExp;
            const titleEl = document.getElementById('dialog-slip-title');
            if (titleEl) {
              titleEl.innerText = defaultExp === 'advance' ? 'Add Muhasib Temp Slip' : 'Add Hospital Temp Slip';
            }
          }
          // Auto-generate token for new slips
          const slipTokenEl = document.getElementById('slip-token');
          const slipBadge = document.getElementById('slip-token-badge');
          if (slipTokenEl && !isEdit) {
            const expVal = document.getElementById('slip-exp-type')?.value || 'hospital';
            const tok = app.generateToken(expVal === 'hospital' ? 'hospital_slip' : 'advance_slip');
            slipTokenEl.value = tok;
            if (slipBadge) slipBadge.innerText = tok;
          } else if (slipBadge && slipTokenEl) {
            slipBadge.innerText = slipTokenEl.value || 'AUTO';
          }
        } else if (dialogId === 'dialog-bill-add') {
          app.attachments.clearStagedFile('bill');
          if (app.heads) app.heads.populateHeadDropdowns();
          if (window.syncBillSegUI) setTimeout(() => window.syncBillSegUI(document.getElementById('bill-exp-type')?.value || 'advance'), 0);
          if (app.vendors) app.vendors.populateVendorDropdowns();
          if (app.heads) app.heads.populateHeadDropdowns();
          if (!document.getElementById('edit-bill-id')?.value) {
            const numEl = document.getElementById('bill-number');
            if (numEl) numEl.value = '';
            const lblEl = document.getElementById('bill-label-id');
            if (lblEl) lblEl.value = app.LABEL_ID_PREFIX;
          }
        } else if (dialogId === 'dialog-hospital-add') {
          const curSrc = document.getElementById('hosp-source')?.value || 'OPD';
          document.querySelectorAll('.source-chips .source-chip').forEach(c => {
            c.classList.toggle('active', c.getAttribute('data-source') === curSrc);
          });
          document.querySelectorAll('.dept-card').forEach(c => {
            c.classList.toggle('active', c.getAttribute('data-source') === curSrc);
          });
          const hospAmt = document.getElementById('hosp-amount');
          if (hospAmt && !hospAmt.value) setTimeout(() => hospAmt.focus(), 80);
        } else if (dialogId === 'dialog-deposit-add') {
          app.attachments.clearStagedFile('deposit');
          const depAmt = document.getElementById('dep-amount');
          if (depAmt && !depAmt.value) setTimeout(() => depAmt.focus(), 80);
        } else if (dialogId === 'dialog-settings') {
          document.getElementById('input-opening-advance').value = app.state.openingAdvanceCash;
          document.getElementById('input-opening-hospital').value = app.state.openingHospitalCash;
        } else if (dialogId === 'dialog-transfer-add') {
          // Trigger initial validation
          document.getElementById('transfer-amount').value = '';
          const type = document.getElementById('transfer-type').value;
          const limit = type === 'imprest' ? app.state.advanceBillsPending : app.state.hospitalBillsPending;
          document.getElementById('transfer-pending-limit-display').innerText = app.ui.formatCurrency(limit);
          document.getElementById('transfer-amount-error-help').classList.add('hidden');
          document.querySelector('#form-transfer-add button[type="submit"]').disabled = false;
        }

        // Initialize live currency words for all amount inputs inside this dialog
        dialog.querySelectorAll('input.amt-input, input[id$="-amount"]').forEach(inp => {
          app.ui.updateAmountWords(inp);
        });

        dialog.showModal();
      }
    },

    /**
     * Close modal dialog.
     */
    closeModal(dialogId) {
      const dialog = document.getElementById(dialogId);
      if (dialog) {
        dialog.close();
        // Reset form inside dialog if it exists
        const form = dialog.querySelector('form');
        if (form) form.reset();

        // Reset any currency words displays
        dialog.querySelectorAll('.amt-words').forEach(w => {
          w.innerText = 'Zero Rupees';
          w.classList.remove('has-value');
        });
        
        // Reset staged files & edit states
        if (dialogId === 'dialog-advance-add') {
          document.getElementById('edit-advance-id').value = '';
          document.getElementById('dialog-advance-title').innerText = 'Add Muhasib Cash Entry';
          app.attachments.clearStagedFile('slip');
        } else if (dialogId === 'dialog-hospital-add') {
          document.getElementById('edit-hospital-id').value = '';
          document.getElementById('dialog-hospital-title').innerText = 'Add Hospital Cash Collection';
        } else if (dialogId === 'dialog-deposit-add') {
          document.getElementById('edit-deposit-id').value = '';
          document.getElementById('dialog-deposit-title').innerText = 'Add Hospital Cash Deposit';
          app.attachments.clearStagedFile('deposit');
        } else if (dialogId === 'dialog-slip-add') {
          document.getElementById('edit-slip-id').value = '';
          document.getElementById('dialog-slip-title').innerText = 'Add Temporary Slip';
          app.attachments.clearStagedFile('slip');
          if (window.syncSlipSegUI) window.syncSlipSegUI('advance');
          const slipTokenEl = document.getElementById('slip-token');
          if (slipTokenEl) slipTokenEl.value = '';
          const slipBadge = document.getElementById('slip-token-badge');
          if (slipBadge) slipBadge.innerText = 'AUTO';
          if (app.vendors) app.vendors.populateVendorDropdowns();
          const slipVendorEl = document.getElementById('slip-vendor');
          if (slipVendorEl) slipVendorEl.value = '';
        } else if (dialogId === 'dialog-bill-add') {
          document.getElementById('edit-bill-id').value = '';
          document.getElementById('dialog-bill-title').innerText = 'Add Direct Bill';
          app.attachments.clearStagedFile('bill');
          const passedType = (arguments.length > 1 && arguments[1]) ? arguments[1] : (document.getElementById('bill-exp-type')?.value || 'advance');
          if (window.syncBillSegUI) window.syncBillSegUI(passedType);
          const billLabelEl = document.getElementById('bill-label-id');
          if (billLabelEl) billLabelEl.value = app.LABEL_ID_PREFIX;
          if (app.vendors) app.vendors.populateVendorDropdowns();
          const billVendorEl = document.getElementById('bill-vendor');
          if (billVendorEl) billVendorEl.value = '';
          if (app.heads) app.heads.populateHeadDropdowns();
          const billHeadEl = document.getElementById('bill-head');
          if (billHeadEl) billHeadEl.value = '';
        } else if (dialogId === 'dialog-transfer-add') {
          document.getElementById('edit-transfer-id').value = '';
          document.getElementById('dialog-transfer-title').innerText = 'Record Verification Transfer';
        } else if (dialogId === 'dialog-accounts-add') {
          document.getElementById('edit-accounts-id').value = '';
          document.getElementById('dialog-accounts-title').innerText = 'Send To Accounts Department';
          document.getElementById('btn-accounts-save').innerText = 'Send to Accounts';
        } else if (dialogId === 'dialog-slip-convert') {
          app.attachments.clearStagedFile('convert');
        } else if (dialogId === 'dialog-head-add') {
          document.getElementById('edit-head-id').value = '';
          document.getElementById('dialog-head-title').innerText = 'Add New Head';
        }
      }
    },

    async initiateEdit(storeName, id) {
      try {
        const records = await app.db.getAll(storeName);
        const record = records.find(r => r.id === id);
        if (!record) {
          app.ui.showToast('Record not found.', 'error');
          return;
        }

        // Bills that sit in a locked batch cannot be edited
        if (storeName === 'bills' && app.ui.isBillLocked(record)) {
          app.ui.batchLockedToast(app.ui.batchTypeOfBill(record), record.clearBatch);
          return;
        }

        app.attachments.activeViewedStore = storeName;
        app.attachments.activeViewedRecord = record;

        if (storeName === 'advance_cash') {
          document.getElementById('edit-advance-id').value = id;
          document.getElementById('dialog-advance-title').innerText = 'Edit Muhasib Cash Entry';
          document.getElementById('adv-date').value = record.date;
          document.getElementById('adv-amount').value = record.amount;
          document.getElementById('adv-remarks').value = record.remarks;
          app.ui.openModal('dialog-advance-add');

        } else if (storeName === 'hospital_cash') {
          document.getElementById('edit-hospital-id').value = id;
          document.getElementById('dialog-hospital-title').innerText = 'Edit Hospital Cash Collection';
          document.getElementById('hosp-date').value = record.date;
          document.getElementById('hosp-source').value = record.source;
          document.getElementById('hosp-amount').value = record.amount;
          document.getElementById('hosp-remarks').value = record.remarks || '';
          app.ui.openModal('dialog-hospital-add');

        } else if (storeName === 'hospital_deposits') {
          document.getElementById('edit-deposit-id').value = id;
          document.getElementById('dialog-deposit-title').innerText = 'Edit Hospital Cash Deposit';
          document.getElementById('dep-date').value = record.date;
          document.getElementById('dep-receipt').value = record.receiptNumber;
          document.getElementById('dep-amount').value = record.amount;
          document.getElementById('dep-remarks').value = record.remarks || '';
          
          app.ui.setupEditAttachment('deposit', record);
          app.ui.openModal('dialog-deposit-add');

        } else if (storeName === 'temporary_slips') {
          document.getElementById('edit-slip-id').value = id;
          document.getElementById('dialog-slip-title').innerText = record.expenseType === 'advance' ? 'Edit Muhasib Temp Slip' : 'Edit Hospital Temp Slip';
          document.getElementById('slip-date').value = record.date;
          if (app.vendors) app.vendors.populateVendorDropdowns(record.vendor);
          const sVendor = document.getElementById('slip-vendor');
          if (sVendor) sVendor.value = record.vendor || '';
          document.getElementById('slip-amount').value = record.amount;
          document.getElementById('slip-exp-type').value = record.expenseType;
          if (window.syncSlipSegUI) window.syncSlipSegUI(record.expenseType);
          document.getElementById('slip-remarks').value = record.remarks || '';
          const slipTokenEl = document.getElementById('slip-token');
          if (slipTokenEl) slipTokenEl.value = record.tokenNumber || '';
          const slipBadge = document.getElementById('slip-token-badge');
          if (slipBadge) slipBadge.innerText = record.tokenNumber || 'AUTO';
          
          app.ui.setupEditAttachment('slip', record);
          app.ui.openModal('dialog-slip-add');

        } else if (storeName === 'bills') {
          document.getElementById('edit-bill-id').value = id;
          document.getElementById('dialog-bill-title').innerText = 'Edit Direct Bill';
          document.getElementById('bill-date').value = record.date;
          document.getElementById('bill-number').value = record.billNumber;
          if (app.vendors) app.vendors.populateVendorDropdowns(record.vendor);
          const bVendor = document.getElementById('bill-vendor');
          if (bVendor) bVendor.value = record.vendor || '';
          document.getElementById('bill-amount').value = record.amount;
          document.getElementById('bill-exp-type').value = record.expenseType;
          if (window.syncBillSegUI) window.syncBillSegUI(record.expenseType);
          if (document.getElementById('bill-category')) document.getElementById('bill-category').value = record.category || record.head || '';
          if (app.heads) app.heads.populateHeadDropdowns(record.head || record.category || '');
          const bHead = document.getElementById('bill-head');
          if (bHead) bHead.value = (record.head || record.category || '').trim().toUpperCase();
          document.getElementById('bill-remarks').value = record.remarks || '';
          const billLabelEl = document.getElementById('bill-label-id');
          if (billLabelEl) billLabelEl.value = record.labelId || app.LABEL_ID_PREFIX;
          
          app.ui.setupEditAttachment('bill', record);
          app.ui.openModal('dialog-bill-add');

        } else if (storeName === 'transfers') {
          document.getElementById('edit-transfer-id').value = id;
          document.getElementById('dialog-transfer-title').innerText = 'Edit Verification Transfer';
          document.getElementById('transfer-date').value = record.date;
          document.getElementById('transfer-type').value = record.type;
          document.getElementById('transfer-amount').value = record.amount;
          document.getElementById('transfer-remarks').value = record.remarks;
          
          const limit = record.type === 'imprest' ? app.state.advanceBillsPending : app.state.hospitalBillsPending;
          const adjustedLimit = limit + record.amount;
          document.getElementById('transfer-pending-limit-display').innerText = app.ui.formatCurrency(adjustedLimit);
          
          app.ui.openModal('dialog-transfer-add');
        } else if (storeName === 'accounts_register') {
          document.getElementById('edit-accounts-id').value = id;
          document.getElementById('dialog-accounts-title').innerText = 'Edit Sent To Accounts Batch';
          document.getElementById('btn-accounts-save').innerText = 'Save Changes';
          document.getElementById('accounts-date').value = record.dateSent;
          document.getElementById('accounts-bill-type').value = record.billType;
          document.getElementById('accounts-amount').value = record.amount;
          document.getElementById('accounts-ref').value = record.referenceNo || '';
          document.getElementById('accounts-remarks').value = record.remarks || '';
          
          const limit = record.billType === 'advance' ? app.state.advanceAvailableToSend : app.state.hospitalAvailableToSend;
          const adjustedLimit = limit + record.amount;
          document.getElementById('accounts-pending-amount').innerText = app.ui.formatCurrency(adjustedLimit);
          document.getElementById('accounts-amount').max = adjustedLimit;
          document.getElementById('btn-accounts-save').disabled = false;
          
          app.ui.openModal('dialog-accounts-add');
        }
      } catch (err) {
        console.error(err);
        app.ui.showToast('Failed to load record for editing.', 'error');
      }
    },

    setupEditAttachment(prefix, record) {
      app.attachments.clearStagedFile(prefix);
      
      const gdriveUrlInput = document.getElementById(`${prefix}-gdrive-url`);
      const previewZone = document.getElementById(`${prefix}-upload-preview`);
      const uploadZone = document.getElementById(`${prefix}-upload-zone`);
      
      if (record.attachmentUrl) {
        if (record.fileType === 'url/gdrive' || record.attachmentUrl.includes('drive.google.com')) {
          app.attachments.setUploadSource(prefix, 'gdrive');
          if (gdriveUrlInput) gdriveUrlInput.value = record.attachmentUrl;
        } else {
          app.attachments.setUploadSource(prefix, 'supabase');
          if (uploadZone) uploadZone.classList.add('hidden');
          if (previewZone) {
            previewZone.classList.remove('hidden');
            let mediaHtml = '';
            if (record.fileType && record.fileType.startsWith('image/')) {
              const url = (record.pendingUpload || record.attachmentUrl === 'local') ? record.localAttachmentData : record.attachmentUrl;
              mediaHtml = `<img src="${url}" alt="Preview" class="preview-thumbnail">`;
            } else {
              mediaHtml = `
                <div class="preview-file-icon">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>
                </div>
              `;
            }
            previewZone.innerHTML = `
              <div class="preview-info">
                ${mediaHtml}
                <div class="preview-details">
                  <span class="preview-name">${record.fileName || 'Attachment'}</span>
                  <div class="preview-size-status">
                    <span class="preview-status synced">${record.pendingUpload ? 'Local Cache' : 'Synced'}</span>
                  </div>
                </div>
              </div>
              <div class="preview-actions">
                <button type="button" class="btn btn-secondary btn-sm" onclick="app.attachments.triggerReplace('${prefix}')">Replace</button>
                <button type="button" class="btn btn-secondary btn-sm text-error" onclick="app.attachments.clearStagedFile('${prefix}')">Remove</button>
              </div>
            `;
          }
        }
      } else {
        app.attachments.setUploadSource(prefix, 'supabase');
      }
    },

    /**
     * Set Application Theme (Light / Dark).
     */
    updateDriveFolderUI() {
      const updateLink = (id, url, label) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (url) el.href = url;
        if (label) {
          const span = el.querySelector('span');
          if (span) span.textContent = label;
        }
      };
      updateLink('slip-gdrive-folder-link', app.state.gdriveTempSlips);
      const billExpType = document.getElementById('bill-exp-type')?.value;
      updateLink(
        'bill-gdrive-folder-link',
        billExpType === 'hospital' ? app.state.gdriveHospitalBills : app.state.gdriveAdvanceBills,
        billExpType === 'hospital' ? 'Open Hospital Bills Folder' : 'Open Advance Bills Folder'
      );
      const convertExpType = document.getElementById('convert-slip-exptype')?.value;
      updateLink(
        'convert-gdrive-folder-link',
        convertExpType === 'hospital' ? app.state.gdriveHospitalBills : app.state.gdriveAdvanceBills,
        convertExpType === 'hospital' ? 'Open Hospital Bills Folder' : 'Open Advance Bills Folder'
      );
      updateLink('deposit-gdrive-folder-link', app.state.gdriveMuhasibDeposits);
    },

    setTheme(themeName, saveSetting = true) {
      document.documentElement.setAttribute('data-theme', themeName);
      app.state.theme = themeName;
      if (saveSetting) {
        app.db.setSetting('theme', themeName);
      }

      const lightBtn = document.getElementById('theme-light-btn');
      const darkBtn = document.getElementById('theme-dark-btn');
      const mobThemeBtn = document.getElementById('mobile-theme-btn');

      if (themeName === 'light') {
        if (lightBtn) lightBtn.classList.add('active');
        if (darkBtn) darkBtn.classList.remove('active');
        if (mobThemeBtn) {
          const sun = mobThemeBtn.querySelector('.theme-icon-sun');
          const moon = mobThemeBtn.querySelector('.theme-icon-moon');
          if (sun) sun.style.display = 'none';
          if (moon) moon.style.display = 'block';
        }
      } else {
        if (lightBtn) lightBtn.classList.remove('active');
        if (darkBtn) darkBtn.classList.add('active');
        if (mobThemeBtn) {
          const sun = mobThemeBtn.querySelector('.theme-icon-sun');
          const moon = mobThemeBtn.querySelector('.theme-icon-moon');
          if (sun) sun.style.display = 'block';
          if (moon) moon.style.display = 'none';
        }
      }

      const loginIcon = document.getElementById('login-theme-icon');
      if (loginIcon) {
        if (themeName === 'light') {
          loginIcon.innerHTML = `<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>`;
        } else {
          loginIcon.innerHTML = `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>`;
        }
      }

      // Redraw charts to update text/border colors dynamically
      if (typeof app.ui.renderCharts === 'function') {
        app.ui.renderCharts();
      }
    },

    /**
     * Formats floating number to Indian Rupees format (e.g. ₹4,500.00).
     */
    formatCurrency(val) {
      const num = Number(val);
      return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR'
      }).format(isNaN(num) ? 0 : num);
    },

    /**
     * Formats date string to standard readable format.
     */
    formatDate(val) {
      if (!val) return '-';
      if (typeof val === 'string') {
        const trimmed = val.trim();
        const matchIso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (matchIso) {
          return `${matchIso[3]}-${matchIso[2]}-${matchIso[1]}`;
        }
        const matchDmy = trimmed.match(/^(\d{2})-(\d{2})-(\d{4})/);
        if (matchDmy) {
          return trimmed;
        }
      }
      const d = new Date(val);
      if (isNaN(d.getTime())) return val;
      const dd = String(d.getDate()).padStart(2,'0');
      const mm = String(d.getMonth()+1).padStart(2,'0');
      const yyyy = d.getFullYear();
      return `${dd}-${mm}-${yyyy}`;
    },

    /**
     * Safely escapes HTML special characters to prevent XSS injection or rendering bugs.
     */
    escapeHTML(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    filterTable(tableId, query) {
      const map={'table-advance':'advance','table-hospital':'hospital','table-deposits':'deposits','table-slips':'slips','table-bills':'bills','table-accounts':'accounts','table-transfers':'transfers'};
      const page=map[tableId];
      if(page) app.ui.applyFilter(page,{search:query});
      else{
        const table=document.getElementById(tableId); if(!table) return;
        const rows=table.querySelectorAll('tbody tr'); const q=(query||'').toLowerCase();
        rows.forEach(row=>{ const t=row.innerText.toLowerCase(); row.classList.toggle('hidden', !t.includes(q)); });
      }
    },

    /**
     * Renders Toast Notifications.
     */
    showToast(message, type = 'success') {
      const container = document.getElementById('toast-container');
      const toast = document.createElement('div');
      toast.className = `toast ${type}`;
      
      const successIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`;
      const errorIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" x2="9" y1="9" y2="15"/><line x1="9" x2="15" y1="9" y2="15"/></svg>`;
      const icon = type === 'success' ? successIcon : errorIcon;

      toast.innerHTML = `
        <div class="toast-icon">${icon}</div>
        <div class="toast-message">${message}</div>
      `;
      
      container.appendChild(toast);
      
      // Auto dismiss
      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(8px) scale(0.95)';
        toast.style.transition = 'all 0.2s ease';
        setTimeout(() => toast.remove(), 200);
      }, 3000);
    },

    /**
     * Displays a custom confirmation overlay modal.
     */
    showConfirm(title, message, onYes) {
      const dialog = document.getElementById('dialog-confirm');
      document.getElementById('confirm-title').innerText = title;
      document.getElementById('confirm-message').innerText = message;
      
      const yesBtn = document.getElementById('confirm-yes-btn');
      const cancelBtn = document.getElementById('confirm-cancel-btn');

      const cleanup = () => {
        dialog.close();
        yesBtn.replaceWith(yesBtn.cloneNode(true));
        cancelBtn.replaceWith(cancelBtn.cloneNode(true));
      };

      document.getElementById('confirm-cancel-btn').addEventListener('click', cleanup);
      document.getElementById('confirm-yes-btn').addEventListener('click', () => {
        onYes();
        cleanup();
      });

      dialog.showModal();
    },

    /**
     * UI conversion triggers.
     */
    _convertSplitVendorOptions(selected = '') {
      const sorted = app.vendors.getUniqueVendors().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      return '<option value="">-- Vendor --</option>' + sorted.map(v => {
        const label = app.ui.escapeHTML(v.name);
        const val = String(v.name || '').replace(/"/g, '&quot;');
        return `<option value="${val}"${v.name === selected ? ' selected' : ''}>${label}</option>`;
      }).join('');
    },
    _convertSplitHeadOptions(selected = '') {
      const sorted = app.heads.getUniqueHeads().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      return '<option value="">-- Head --</option>' + sorted.map(h => {
        const val = String(h.name || '').replace(/"/g, '&quot;');
        return `<option value="${val}"${h.name === selected ? ' selected' : ''}>${app.ui.escapeHTML(h.name)}</option>`;
      }).join('');
    },
    addConvertSplitRow(vendorPrefill = '', amountPrefill = '', datePrefill = '') {
      const wrap = document.getElementById('convert-split-rows');
      if (!wrap) return;
      const idx = wrap.children.length + 1;
      let defaultDate = datePrefill || '';
      if (!defaultDate) {
        const lastDateEl = wrap.querySelector('.convert-split-row:last-child .convert-split-date');
        defaultDate = lastDateEl?.value || app.getTodayISO();
      }
      const row = document.createElement('div');
      row.className = 'convert-split-row';
      row.style.cssText = 'border:1px solid var(--border-color);border-radius:10px;padding:0.6rem;background:var(--bg-elevated);display:flex;flex-direction:column;gap:0.5rem;';
      row.innerHTML = `<div style="display:flex;align-items:center;gap:0.5rem;">`
        + `<strong style="font-size:0.8rem;">Bill ${idx}</strong>`
        + `<button type="button" class="btn btn-secondary btn-xs" style="margin-left:auto;" onclick="app.ui.removeConvertSplitRow(this)">✕ Remove</button>`
        + `</div>`
        + `<div class="grid-2">`
        + `<div class="form-group" style="margin:0;"><label class="form-label">Bill Date *</label><input type="date" class="form-input convert-split-date" value="${defaultDate}" required></div>`
        + `<div class="form-group" style="margin:0;"><label class="form-label">Amount (₹) *</label><input type="number" step="0.01" min="0.01" class="form-input convert-split-amount" inputmode="decimal" placeholder="0.00" value="${amountPrefill}" required></div>`
        + `</div>`
        + `<div class="grid-2 convert-split-row-bill">`
        + `<div class="form-group" style="margin:0;"><label class="form-label">Vendor *</label><select class="form-select convert-split-vendor" required>${app.ui._convertSplitVendorOptions(vendorPrefill)}</select></div>`
        + `<div class="form-group" style="margin:0;"><label class="form-label">Bill / Invoice # *</label><input type="text" class="form-input font-mono convert-split-billno" placeholder="INV-1002" required></div>`
        + `</div>`
        + `<div class="form-group" style="margin:0;"><label class="form-label">Head *</label><select class="form-select convert-split-head" required>${app.ui._convertSplitHeadOptions()}</select></div>`;
      wrap.appendChild(row);
      row.querySelector('.convert-split-amount').addEventListener('input', () => app.ui.recalcConvertSplitTotal());
      app.ui.recalcConvertSplitTotal();
      app.ui._renumberConvertSplitRows();
    },
    removeConvertSplitRow(btn) {
      const wrap = document.getElementById('convert-split-rows');
      const row = btn.closest('.convert-split-row');
      if (wrap && row) {
        if (wrap.children.length <= 1) { app.ui.showToast('At least one row is required.', 'warning'); return; }
        row.remove();
        app.ui.recalcConvertSplitTotal();
        app.ui._renumberConvertSplitRows();
      }
    },
    _convertDestInfo() {
      const dest = document.getElementById('convert-bill-exptype')?.value || 'hospital_bill';
      const isSlip = String(dest).endsWith('_slip');
      const exp = String(dest).startsWith('advance') ? 'advance' : 'hospital';
      const label = isSlip
        ? (exp === 'advance' ? 'Muhasib Adv Slip' : 'Hospital Adv Slip')
        : (exp === 'advance' ? 'Muhasib Bills' : 'Hospital Bills');
      return { dest, isSlip, exp, label };
    },
    onConvertDestinationChange() {
      const info = app.ui._convertDestInfo();
      const dlg = document.getElementById('dialog-slip-convert');
      if (dlg) dlg.classList.toggle('slip-mode', info.isSlip);
      const wrap = document.getElementById('convert-split-rows');
      if (wrap) {
        Array.from(wrap.querySelectorAll('.convert-split-billno, .convert-split-head')).forEach(el => {
          if (info.isSlip) el.removeAttribute('required');
          else el.setAttribute('required', '');
        });
      }
      const titleEl = document.getElementById('dialog-convert-title');
      if (titleEl) titleEl.innerText = `Convert to ${info.label} (Split)`;
      app.ui._renumberConvertSplitRows();
    },
    _renumberConvertSplitRows() {
      const wrap = document.getElementById('convert-split-rows');
      if (!wrap) return;
      const info = app.ui._convertDestInfo();
      const kind = info.isSlip ? 'Slip' : 'Bill';
      Array.from(wrap.children).forEach((row, i) => {
        const t = row.querySelector('strong');
        if (t) t.textContent = `${kind} ${i + 1}`;
      });
      const btn = document.getElementById('btn-convert-finalize');
      if (btn) btn.innerHTML = `<span>Finalize ${wrap.children.length} ${kind}(s) → ${info.label}</span>`;
    },
    getConvertSplitRows() {
      const wrap = document.getElementById('convert-split-rows');
      if (!wrap) return [];
      return Array.from(wrap.querySelectorAll('.convert-split-row')).map(row => ({
        vendor: row.querySelector('.convert-split-vendor')?.value?.trim() || '',
        billNumber: row.querySelector('.convert-split-billno')?.value?.trim() || '',
        head: row.querySelector('.convert-split-head')?.value?.trim() || '',
        date: row.querySelector('.convert-split-date')?.value || '',
        amount: parseFloat(row.querySelector('.convert-split-amount')?.value) || 0
      }));
    },
    recalcConvertSplitTotal() {
      const slipId = document.getElementById('convert-slip-id')?.value;
      const slip = (app.state.temporarySlips || []).find(s => String(s.id) === String(slipId));
      const slipAmount = slip ? Number(slip.amount) || 0 : 0;
      const total = app.ui.getConvertSplitRows().reduce((s, r) => s + (Number(r.amount) || 0), 0);
      const el = document.getElementById('convert-split-total-display');
      if (el) {
        const rem = slipAmount - total;
        el.innerText = `${app.ui.formatCurrency(total)} / ${app.ui.formatCurrency(rem)}`;
        el.style.color = rem < -0.009 ? 'var(--error)' : '';
      }
    },
    initiateSlipConversion(id, vendor, amount, expenseType) {
      document.getElementById('convert-slip-id').value = id;
      const targetExp = (expenseType === 'advance' || expenseType === 'hospital') ? expenseType : 'hospital';
      if (document.getElementById('convert-slip-exptype')) {
        document.getElementById('convert-slip-exptype').value = targetExp;
      }
      const convertExpEl = document.getElementById('convert-bill-exptype');
      if (convertExpEl) {
        convertExpEl.innerHTML = '<option value="hospital_bill">Hospital Bills (Against Hospital Cash Collection)</option>'
          + '<option value="advance_bill">Muhasib Bills (Against Muhasib Advance Float)</option>'
          + '<option value="hospital_slip">Hospital Adv Slip (Move to Hospital Advance)</option>'
          + '<option value="advance_slip">Muhasib Adv Slip (Move to Muhasib Advance)</option>';
        convertExpEl.value = targetExp === 'advance' ? 'advance_bill' : 'hospital_bill';
        convertExpEl.style.pointerEvents = '';
        convertExpEl.style.background = '';
        convertExpEl.style.cursor = '';
      }
      const dlg0 = document.getElementById('dialog-slip-convert');
      if (dlg0) dlg0.classList.remove('slip-mode');
      document.getElementById('convert-slip-vendor-display').innerText = vendor;
      document.getElementById('convert-slip-amount-display').innerText = app.ui.formatCurrency(amount);

      // Split rows: prefill first row with slip vendor and full amount, with today's date
      const wrap = document.getElementById('convert-split-rows');
      if (wrap) wrap.innerHTML = '';
      
      // Clear staged convert attachment
      app.attachments.stagedConvertAttachment = null;
      
      // Pre-populate existing attachment if present
      const slip = app.state.temporarySlips.find(s => s.id === id);
      const convertPreview = document.getElementById('convert-upload-preview');
      const convertZone = document.getElementById('convert-upload-zone');
      
      if (slip && slip.attachmentUrl) {
        convertZone.classList.add('hidden');
        convertPreview.classList.remove('hidden');
        
        let mediaHtml = '';
        if (slip.fileType && slip.fileType.startsWith('image/')) {
          const url = (slip.pendingUpload || slip.attachmentUrl === 'local') ? slip.localAttachmentData : slip.attachmentUrl;
          mediaHtml = `<img src="${url}" alt="Preview" class="preview-thumbnail">`;
        } else {
          mediaHtml = `
            <div class="preview-file-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>
            </div>
          `;
        }
        
        convertPreview.innerHTML = `
          <div class="preview-info">
            ${mediaHtml}
            <div class="preview-details">
              <span class="preview-name">${slip.fileName || 'Original Attachment'}</span>
              <div class="preview-size-status">
                <span class="preview-status synced">Carried from Slip</span>
              </div>
            </div>
          </div>
          <div class="preview-actions">
            <button type="button" class="btn btn-secondary btn-sm" onclick="app.attachments.triggerReplace('convert')">Replace</button>
            <button type="button" class="btn btn-secondary btn-sm text-error" onclick="app.attachments.clearStagedFile('convert')">Remove</button>
          </div>
        `;
      } else {
        convertZone.classList.remove('hidden');
        convertPreview.classList.add('hidden');
        convertPreview.innerHTML = '';
      }

      if (app.heads) app.heads.populateHeadDropdowns();
      app.ui.addConvertSplitRow(vendor, amount);
      const remEl = document.getElementById('convert-bill-remarks');
      if (remEl) remEl.value = '';
      app.ui.onConvertDestinationChange();

      app.ui.openModal('dialog-slip-convert');
    },

    /**
     * Renders all data list tables, metric text, and cards.
     */
    renderAll() {
      const setSafeText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.innerText = text;
      };
      const setSafeVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
      };

      // 1. Dashboard summary cards values
      setSafeText('dash-advance-cash', app.ui.formatCurrency(app.state.advanceCashAvailable));
      setSafeText('dash-hospital-cash', app.ui.formatCurrency(app.state.hospitalCashAvailable));
      setSafeText('dash-total-cash-me', app.ui.formatCurrency(app.state.totalCashWithMe));
      // Hero pillar cards (set directly — no mirror dependency)
      setSafeText('hero-adv-cash', app.ui.formatCurrency(app.state.advanceCashAvailable));
      setSafeText('hero-hosp-cash', app.ui.formatCurrency(app.state.hospitalCashAvailable));
      setSafeText('hero-pending', app.ui.formatCurrency(app.state.totalPendingBills));
      setSafeText('hero-pending-adv', app.ui.formatCurrency(app.state.advanceBillsPending));
      setSafeText('hero-pending-hosp', app.ui.formatCurrency(app.state.hospitalBillsPending));
      
      // Dynamic in-hand cash card footers reflecting inter-cash borrowing adjustment
      const advSub = document.getElementById('dash-advance-cash-sub');
      const hospSub = document.getElementById('dash-hospital-cash-sub');
      const netCb = Number(app.state.cbNetBorrowToMuhasib) || 0;
      if (advSub) {
        if (netCb > 0) {
          advSub.innerHTML = `Active float in hand <span style="color:#a855f7; font-weight:700;">(+${app.ui.formatCurrency(netCb)} from Hospital)</span>`;
        } else if (netCb < 0) {
          advSub.innerHTML = `Active float in hand <span style="color:#0284c7; font-weight:700;">(-${app.ui.formatCurrency(Math.abs(netCb))} lent to Hospital)</span>`;
        } else {
          advSub.textContent = 'Active float balance available in hand';
        }
      }
      if (hospSub) {
        if (netCb > 0) {
          hospSub.innerHTML = `Counter cash sitting <span style="color:#a855f7; font-weight:700;">(-${app.ui.formatCurrency(netCb)} lent to Muhasib)</span>`;
        } else if (netCb < 0) {
          hospSub.innerHTML = `Counter cash sitting <span style="color:#0284c7; font-weight:700;">(+${app.ui.formatCurrency(Math.abs(netCb))} from Muhasib)</span>`;
        } else {
          hospSub.textContent = 'Current cash collections sitting in counter';
        }
      }
      
      setSafeText('dash-total-advance-received', app.ui.formatCurrency(app.state.totalAdvanceCashReceived));
      setSafeText('dash-advance-total-cash', app.ui.formatCurrency(app.state.totalAdvanceCashReceived));
      setSafeText('dash-total-hospital-collected', app.ui.formatCurrency(app.state.totalHospitalCashCollected));
      
      setSafeText('dash-advance-bills-pending', app.ui.formatCurrency(app.state.advanceBillsPending));
      setSafeText('dash-hospital-bills-pending', app.ui.formatCurrency(app.state.hospitalBillsPending));
      setSafeText('dash-total-pending-bills', app.ui.formatCurrency(app.state.totalPendingBills));

      setSafeText('dash-amanat-received', app.ui.formatCurrency(app.state.amanatReceived));
      setSafeText('dash-imprest-received', app.ui.formatCurrency(app.state.imprestReceived));
      setSafeText('dash-total-hospital-deposited', app.ui.formatCurrency(app.state.totalHospitalDeposited));
      setSafeText('dash-total-transferred', app.ui.formatCurrency(app.state.totalTransferred));
      setSafeText('dash-total-sent-to-accounts', app.ui.formatCurrency(app.state.totalSentToAccounts));
      setSafeText('dash-awaiting-transfer', app.ui.formatCurrency(app.state.totalAwaitingTransfer));

      // Dashboard UPI summary (Bank UPI + Hospital UPI) — same source as UPI Reconciliation KPIs
      try {
        const upiList = app.state.upiReconciliations || [];
        const upiHosp = upiList.reduce((s, r) => s + (Number(r.hospital_upi) || 0), 0);
        const upiBank = upiList.reduce((s, r) => s + (Number(r.bank_upi) || 0), 0);
        const upiDiff = Math.round((upiHosp - upiBank) * 100) / 100;
        setSafeText('dash-upi-hospital', app.ui.formatCurrency(upiHosp));
        setSafeText('dash-upi-bank', app.ui.formatCurrency(upiBank));
        setSafeText('dash-upi-diff', upiDiff === 0 ? app.ui.formatCurrency(0) : ((upiDiff > 0 ? '-' : '+') + app.ui.formatCurrency(Math.abs(upiDiff))));
        const dashDiffSub = document.getElementById('dash-upi-diff-sub');
        if (dashDiffSub) {
          if (upiDiff === 0) dashDiffSub.textContent = upiList.length ? `Reconciled • ${upiList.length} day(s)` : 'Hospital UPI − Bank UPI';
          else if (upiDiff > 0) dashDiffSub.textContent = 'Hospital excess • Bank deficit';
          else dashDiffSub.textContent = 'Bank excess • Hospital deficit';
        }
        const dashDiffEl = document.getElementById('dash-upi-diff');
        if (dashDiffEl) dashDiffEl.style.color = upiDiff === 0 ? 'var(--success)' : (upiDiff > 0 ? '#0284c7' : '#8b5cf6');
      } catch (e) { /* dashboard UPI optional — never block render */ }
      
      setSafeText('dash-temp-slips-total', app.ui.formatCurrency(app.state.temporarySlipsPendingAmount));

      // Dashboard Muhasib section: Muhasib Advance Slip total (amount + count)
      setSafeText('dash-advance-slips-total', app.ui.formatCurrency(app.state.advanceSlipsPendingAmount || 0));
      setSafeText('dash-advance-slips-count', `${app.state.advanceSlipsPending || 0} slip${(app.state.advanceSlipsPending || 0) !== 1 ? 's' : ''} • Click to open register`);

      // Dashboard Muhasib section: Muhasib Bill Sayer total (cleared amount + count)
      try {
        const clearedList = (app.state.bills || []).filter(b => b.expenseType === 'advance' && b.status === 'adv_cleared');
        const clearedCount = clearedList.length;
        setSafeText('dash-advance-cleared-total', app.ui.formatCurrency(app.state.advanceClearedAmount || 0));
        setSafeText('dash-advance-cleared-count', `${clearedCount} bill${clearedCount !== 1 ? 's' : ''} • Click to open register`);
      } catch (e) { /* dashboard cleared card optional */ }

      // Dashboard Hospital section: Hospital Advance Slip + Hospital Bill Sayer totals
      setSafeText('dash-hospital-slips-total', app.ui.formatCurrency(app.state.hospitalSlipsPendingAmount || 0));
      setSafeText('dash-hospital-slips-count', `${app.state.hospitalSlipsPending || 0} slip${(app.state.hospitalSlipsPending || 0) !== 1 ? 's' : ''} • Click to open register`);
      try {
        const hospClearedList = (app.state.bills || []).filter(b => String(b.expenseType || '').toLowerCase().trim() === 'hospital' && b.status === 'hosp_cleared');
        const hospClearedCount = hospClearedList.length;
        setSafeText('dash-hospital-cleared-total', app.ui.formatCurrency(app.state.hospitalClearedAmount || 0));
        setSafeText('dash-hospital-cleared-count', `${hospClearedCount} bill${hospClearedCount !== 1 ? 's' : ''} • Click to open register`);
      } catch (e) { /* dashboard hospital cleared card optional */ }
      
      const slipBadgeVal = `${app.state.temporarySlipsPending} slip${app.state.temporarySlipsPending !== 1 ? 's' : ''}`;
      setSafeText('dash-temp-slips-badge', slipBadgeVal);

      setSafeText('sidebar-temp-slips-badge', app.state.hospitalSlipsPending !== undefined ? app.state.hospitalSlipsPending : app.state.temporarySlipsPending);
      setSafeText('sidebar-advance-slips-badge', app.state.advanceSlipsPending || 0);
      setSafeText('sidebar-bills-badge', app.state.bills.filter(b => String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared').length);
      setSafeText('sidebar-hospital-cleared-badge', app.state.bills.filter(b => String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared').length);
      setSafeText('sidebar-advance-bills-badge', app.state.bills.filter(b => b.expenseType==='advance' && b.status!=='adv_cleared').length);
      const bb=document.getElementById('bottom-nav-bills-badge'); if(bb) bb.textContent=app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared').length;
      const ab=document.getElementById('bottom-nav-advance-bills-badge'); if(ab) ab.textContent=app.state.bills.filter(b=>b.expenseType==='advance' && b.status!=='adv_cleared').length;

      // Position math block updates
      setSafeText('math-total-cash', app.ui.formatCurrency(app.state.totalCashWithMe));
      setSafeText('math-adv-cash', app.ui.formatCurrency(app.state.advanceCashAvailable));
      setSafeText('math-hosp-cash', app.ui.formatCurrency(app.state.hospitalCashAvailable));

      setSafeText('math-total-pending', app.ui.formatCurrency(app.state.totalPendingBills));
      setSafeText('math-adv-pending', app.ui.formatCurrency(app.state.advanceBillsPending));
      setSafeText('math-hosp-pending', app.ui.formatCurrency(app.state.hospitalBillsPending));

      setSafeText('math-total-transferred', app.ui.formatCurrency(app.state.totalTransferred));
      setSafeText('math-total-transferred-sub', app.ui.formatCurrency(app.state.totalTransferred));
      setSafeText('math-total-awaiting', app.ui.formatCurrency(app.state.totalAwaitingTransfer));
      setSafeText('math-total-sent-accounts', app.ui.formatCurrency(app.state.totalSentToAccounts));
      setSafeText('math-amanat', app.ui.formatCurrency(app.state.amanatReceived));
      setSafeText('math-imprest', app.ui.formatCurrency(app.state.imprestReceived));

      // Startup configuration displays
      setSafeText('opening-adv-val', app.ui.formatCurrency(app.state.openingAdvanceCash));
      setSafeText('opening-hosp-val', app.ui.formatCurrency(app.state.openingHospitalCash));
      
      // Update configuration panel fields values
      setSafeVal('setting-opening-advance', app.state.openingAdvanceCash);
      setSafeVal('setting-opening-hospital', app.state.openingHospitalCash);
      setSafeVal('setting-gdrive-hosp-bills', app.state.gdriveHospitalBills || '');
      setSafeVal('setting-gdrive-adv-bills', app.state.gdriveAdvanceBills || '');
      setSafeVal('setting-gdrive-slips', app.state.gdriveTempSlips || '');
      setSafeVal('setting-gdrive-deposits', app.state.gdriveMuhasibDeposits || '');

      app.ui.renderAdvanceTable();
      app.ui.renderHospitalTable();
      app.ui.renderDepositsTable();
      app.ui.renderSlipsTable();
      app.ui.renderAdvanceSlipsTable();
      app.ui.renderAdvanceBillsTable();
      app.ui.renderAdvanceClearedTable();
      app.ui.renderBillsTable();
      app.ui.renderHospitalClearedTable();
      app.ui.renderAccountsTable();
      app.ui.renderTransfersTable();

      if (app.vendors) {
        app.vendors.populateVendorDropdowns();
        app.vendors.renderVendorsTable();
      }
      if (app.heads) {
        app.heads.populateHeadDropdowns();
        app.heads.renderHeadsTable();
      }
      if (app.upiReconciliation) {
        app.upiReconciliation.renderTable();
        app.upiReconciliation.renderKPIs();
        if (app.upiReconciliation.activeTab === 'monthly') {
          app.upiReconciliation.renderMonthlyComparison();
        }
      }

      // 3. Render Balance Sheet Panel
      app.ui.renderBalanceSheet();

      // 4. Render Visual Charts
      app.ui.renderCharts();

      // 5. Render Mobile Card Views
      app.mobile.renderAllMobileCards();

      // 6. Sync Hero UI metrics
      if (window.syncHeroUI) window.syncHeroUI();

      // 7. Sync Notepad notification badges
      if (window.updateNotepadNotificationBadge) {
        window.updateNotepadNotificationBadge();
      }

      window.dispatchEvent(new CustomEvent('app:rendered'));
    },

    renderAdvanceTable() {
      const list = document.getElementById('list-advance');
      if(!list) return;
      const filtered = app.ui.getFiltered(app.state.advanceCashEntries,'advance');
      const total = filtered.reduce((s,e)=>s+e.amount,0);
      const totEl=document.getElementById('total-advance'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      if(!filtered.length){
        const f=app.ui.filters.advance; const isFiltered=f.search||f.from||f.to;
        list.innerHTML=`<tr><td colspan="5" class="text-center text-muted">${isFiltered?'No records match filter.':'No cash entry records found.'}</td></tr>`;
        return;
      }
      const sorted=[...filtered].sort((a,b)=> new Date(a.date)-new Date(b.date));
      let running=app.state.openingAdvanceCash;
      const sortMode=app.ui.filters.advance.sort;
      const displayList = (sortMode==='amount_desc'||sortMode==='amount_asc'||sortMode.startsWith('alpha')) ? filtered : sorted;
      if(!sortMode.startsWith('alpha') && sortMode!=='amount_desc' && sortMode!=='amount_asc'){
        running=app.state.openingAdvanceCash;
        displayList.forEach(e=>{ running+=e.amount; e._run=running; });
        if(sortMode==='date_desc') displayList.reverse();
      }
      list.innerHTML = displayList.map(entry => {
        const run = entry._run!==undefined ? entry._run : '';
        const runTxt = run!=='' ? app.ui.formatCurrency(run) : '-';
        return `
          <tr>
            <td class="num-val">${app.ui.formatDate(entry.date)}</td>
            <td class="num-val text-right text-bold text-success">+${app.ui.formatCurrency(entry.amount)}</td>
            <td>${app.ui.escapeHTML(entry.remarks||'-')}</td>
            <td class="num-val text-right text-bold">${runTxt}</td>
            <td class="text-center">
              <div class="flex gap-2 justify-center">
                <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('advance_cash', ${entry.id})">Edit</button>
                <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('advance_cash', ${entry.id})">Delete</button>
              </div>
            </td>
          </tr>
        `;
      }).join('');
    },

    renderHospitalTable() {
      const list = document.getElementById('list-hospital');
      if(!list) return;
      const filtered = app.ui.getFiltered(app.state.hospitalCashEntries,'hospital');
      const total = filtered.reduce((s,e)=>s+e.amount,0);
      const totEl=document.getElementById('total-hospital'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      if(!filtered.length){
        const f=app.ui.filters.hospital; const isF=f.search||f.from||f.to;
        list.innerHTML=`<tr><td colspan="6" class="text-center text-muted">${isF?'No records match filter.':'No collections recorded yet.'}</td></tr>`;
        return;
      }
      const sorted=[...filtered].sort((a,b)=> new Date(a.date)-new Date(b.date));
      let running=app.state.openingHospitalCash;
      const sortMode=app.ui.filters.hospital.sort;
      const displayList = (sortMode==='amount_desc'||sortMode==='amount_asc'||sortMode.startsWith('alpha')) ? filtered : sorted;
      if(!sortMode.startsWith('alpha') && sortMode!=='amount_desc' && sortMode!=='amount_asc'){
        running=app.state.openingHospitalCash;
        displayList.forEach(e=>{ running+=e.amount; e._run=running; });
        if(sortMode==='date_desc') displayList.reverse();
      }
      list.innerHTML = displayList.map(entry => {
        const run = entry._run!==undefined ? entry._run : '-';
        const runTxt = run!=='-'?app.ui.formatCurrency(run):'-';
        return `
          <tr>
            <td class="num-val">${app.ui.formatDate(entry.date)}</td>
            <td><span class="source-tag">${app.ui.escapeHTML(entry.source)}</span></td>
            <td class="num-val text-right text-bold text-success">+${app.ui.formatCurrency(entry.amount)}</td>
            <td>${app.ui.escapeHTML(entry.remarks || '-')}</td>
            <td class="num-val text-right text-bold">${runTxt}</td>
            <td class="text-center"><div class="flex gap-2 justify-center"><button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('hospital_cash', ${entry.id})">Edit</button><button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('hospital_cash', ${entry.id})">Delete</button></div></td>
          </tr>
        `;
      }).join('');
    },

    renderDepositsTable() {
      const list = document.getElementById('list-deposits');
      if (!list) return;
      const filtered = app.ui.getFiltered(app.state.hospitalDeposits,'deposits');
      const total = filtered.reduce((s,e)=>s+e.amount,0);
      const totEl=document.getElementById('total-deposits'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      if(!filtered.length){
        const f=app.ui.filters.deposits; const isF=f.search||f.from||f.to;
        list.innerHTML=`<tr><td colspan="5" class="text-center text-muted">${isF?'No records match filter.':'No deposits to Muhasib recorded.'}</td></tr>`;
        return;
      }
      list.innerHTML = filtered.map(deposit => {
        return `
          <tr>
            <td class="num-val">${app.ui.escapeHTML(deposit.date)}</td>
            <td class="num-val text-bold">${app.ui.escapeHTML(deposit.receiptNumber)}</td>
            <td class="num-val text-right text-bold text-error">-${app.ui.formatCurrency(deposit.amount)}</td>
            <td>${app.ui.escapeHTML(deposit.remarks || '-')}</td>
            <td class="text-center"><div class="flex gap-2 justify-center"><button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('hospital_deposits', ${deposit.id})">Edit</button><button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('hospital_deposits', ${deposit.id})">Delete</button></div></td>
          </tr>
        `;
      }).join('');
    },

    renderSlipsTable() {
      const list = document.getElementById('list-slips');
      if(!list) return;
      // Filter out converted slips and only show hospital temporary slips
      const activeSlips = app.getActiveTemporarySlips().filter(s => s.expenseType === 'hospital');
      const filtered = app.ui.getFiltered(activeSlips,'slips');
      const total = filtered.reduce((s,e)=>s+e.amount,0);
      const totEl=document.getElementById('total-slips'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      if(!filtered.length){
        const f=app.ui.filters.slips; const isF=f.search||f.from||f.to;
        list.innerHTML=`<tr><td colspan="6" class="text-center text-muted">${isF?'No records match filter.':'No pending hospital temporary slips registered.'}</td></tr>`;
        return;
      }
      const pageMeta = app.ui.sliceList('slips', filtered);
      list.innerHTML = pageMeta.items.map(slip => {
        const statusClass = slip.status === 'pending' ? 'pending' : 'converted';
        
        let actionBtn = '';
        if (slip.status === 'pending') {
          actionBtn = `
            <div class="flex gap-2 justify-center">
              <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('temporary_slips', ${slip.id})">
                Edit
              </button>
              <button class="btn btn-secondary btn-sm" onclick="app.ui.initiateSlipConversion(${slip.id}, '${slip.vendor.replace(/'/g, "\\'")}', ${slip.amount}, '${slip.expenseType}')">
                Convert
              </button>
              <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('temporary_slips', ${slip.id})">
                Delete
              </button>
            </div>
          `;
        } else {
          actionBtn = `
            <div class="flex gap-2 justify-center items-center">
              <span class="text-muted text-sm">Converted</span>
              <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('temporary_slips', ${slip.id})">
                Edit
              </button>
              <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('temporary_slips', ${slip.id})">
                Delete
              </button>
            </div>
          `;
        }

        return `
          <tr>
            <td class="num-val">${app.ui.formatDate(slip.date)}</td>
            <td class="text-bold">${slip.vendor}</td>
            <td class="num-val text-right text-bold text-error">-${app.ui.formatCurrency(slip.amount)}</td>
            <td><span class="status-pill ${statusClass}">${slip.status}</span></td>
            <td>${slip.remarks || '-'}</td>
            <td class="text-center">${actionBtn}</td>
          </tr>
        `;
      }).join('') + app.ui.pagerHTML('slips', pageMeta, 6);
    },

    renderAdvanceSlipsTable() {
      const list = document.getElementById('list-advance-slips');
      if(!list) return;
      // Filter out converted slips and only show muhasib temporary slips
      const activeSlips = app.getActiveTemporarySlips().filter(s => s.expenseType === 'advance');
      const filtered = app.ui.getFiltered(activeSlips,'advance-slips');
      const total = filtered.reduce((s,e)=>s+e.amount,0);
      const totEl=document.getElementById('total-advance-slips'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      if(!filtered.length){
        const f=app.ui.filters['advance-slips']||{}; const isF=f.search||f.from||f.to;
        list.innerHTML=`<tr><td colspan="6" class="text-center text-muted">${isF?'No records match filter.':'No pending muhasib temporary slips registered.'}</td></tr>`;
        return;
      }
      const pageMeta = app.ui.sliceList('advance-slips', filtered);
      list.innerHTML = pageMeta.items.map(slip => {
        const statusClass = slip.status === 'pending' ? 'pending' : 'converted';
        
        let actionBtn = '';
        if (slip.status === 'pending') {
          actionBtn = `
            <div class="flex gap-2 justify-center">
              <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('temporary_slips', ${slip.id})">
                Edit
              </button>
              <button class="btn btn-secondary btn-sm" onclick="app.ui.initiateSlipConversion(${slip.id}, '${slip.vendor.replace(/'/g, "\\'")}', ${slip.amount}, '${slip.expenseType}')">
                Convert
              </button>
              <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('temporary_slips', ${slip.id})">
                Delete
              </button>
            </div>
          `;
        } else {
          actionBtn = `
            <div class="flex gap-2 justify-center items-center">
              <span class="text-muted text-sm">Converted</span>
              <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('temporary_slips', ${slip.id})">
                Edit
              </button>
              <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('temporary_slips', ${slip.id})">
                Delete
              </button>
            </div>
          `;
        }

        return `
          <tr>
            <td class="num-val">${app.ui.formatDate(slip.date)}</td>
            <td class="text-bold">${slip.vendor}</td>
            <td class="num-val text-right text-bold text-error">-${app.ui.formatCurrency(slip.amount)}</td>
            <td><span class="status-pill ${statusClass}">${slip.status}</span></td>
            <td>${slip.remarks || '-'}</td>
            <td class="text-center">${actionBtn}</td>
          </tr>
        `;
      }).join('') + app.ui.pagerHTML('advance-slips', pageMeta, 6);
    },

    renderAdvanceBillsTable() {
      const list=document.getElementById('list-advance-bills');
      if(!list) return;
      try{ app.ui.refreshHeadFilter('advance-bills', (app.state.bills||[]).filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status!=='adv_cleared')); }catch(e){}
      const allFiltered=app.ui.getFiltered(app.state.bills,'advance-bills');
      let filtered=allFiltered.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status!=='adv_cleared');
      if(!filtered.length && app.state.bills.length){
        const raw=app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status!=='adv_cleared');
        const fh=app.ui.filters['advance-bills'].head||'';
        if(!fh && raw.length && !app.ui.filters['advance-bills'].search && !app.ui.filters['advance-bills'].from && !app.ui.filters['advance-bills'].to) filtered=raw;
        else if(!fh && raw.length && !filtered.length) filtered=raw;
      }
      const total=filtered.reduce((s,e)=>s+e.amount,0);
      const totEl=document.getElementById('total-advance-bills'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      if(!filtered.length){
        const f=app.ui.filters['advance-bills']; const isF=f.search||f.from||f.to||f.head;
        list.innerHTML=`<tr><td colspan="10" class="text-center text-muted">${isF?'No records match filter.':'No muhasib bills found.'}</td></tr>`;
        return;
      }
      const pageMeta = app.ui.sliceList('advance-bills', filtered);
      list.innerHTML = pageMeta.items.map(bill=>{
        const isDirect=!bill.slipId;
        const note=isDirect?'Direct':'From Slip';
        const headTxt=app.ui.escapeHTML(bill.head||bill.category||'-');
        const isSel=app.ui.selectedAdvanceBills && app.ui.selectedAdvanceBills.has(bill.id);
        return `<tr class="${isSel?'row-selected':''}">
          <td class="text-center" onclick="event.stopPropagation()"><input type="checkbox" class="row-check" ${isSel?'checked':''} onchange="app.ui.toggleAdvanceBillSelect(${bill.id},this.checked)" title="Select for batch"></td>
          <td class="num-val" style="white-space:nowrap">${app.ui.formatDate(bill.date)}</td>
          <td class="num-val text-bold font-mono">${app.ui.escapeHTML(bill.billNumber)}<span class="text-muted text-xs block font-normal" style="display:block;font-size:0.72rem;font-weight:normal;margin-top:2px;">${note}</span></td>
          <td class="num-val font-mono" style="font-size:0.8rem;white-space:nowrap;">${bill.labelId ? app.ui.escapeHTML(bill.labelId) : '<span class="text-muted">-</span>'}</td>
          <td style="font-weight:600;">${app.ui.escapeHTML(bill.vendor)}</td>
          <td class="num-val font-mono" style="font-size:0.8rem;white-space:nowrap;">${app.ui.escapeHTML(app.ui.billVendorId(bill) || '-')}</td>
          <td><span class="source-tag" style="font-size:0.75rem;padding:3px 8px;border-radius:6px;white-space:normal">${headTxt}</span></td>
          <td class="num-val text-right text-bold text-error" style="font-size:0.92rem;">-${app.ui.formatCurrency(bill.amount)}</td>
          <td style="font-size:0.84rem;color:var(--text-muted);">${app.ui.escapeHTML(bill.remarks||'-')}</td>
          <td class="text-center"><div class="bill-actions"><button type="button" class="bill-act clear" title="Clear against Muhasib Advance" onclick="app.ui.clearAdvanceBill(${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></button><button type="button" class="bill-act convert" title="Convert to Hospital Bill" onclick="app.ui.convertBill(${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4M20 7H4M8 21l-4-4 4-4M4 17h16"/></svg></button><button type="button" class="bill-act" title="Edit" onclick="app.ui.initiateEdit('bills', ${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button><button type="button" class="bill-act del" title="Delete" onclick="app.db.promptDelete('bills', ${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button></div></td>
        </tr>`;
      }).join('') + app.ui.pagerHTML('advance-bills', pageMeta, 10);
      try{ app.ui.updateAdvanceBatchBar(); }catch(e){}
    },
    async convertBill(id){
      const bill=app.state.bills.find(b=>b.id===id);
      if(!bill){ app.ui.showToast('Bill not found','error'); return; }
      if(app.ui.isBillLocked(bill)){ app.ui.batchLockedToast(app.ui.batchTypeOfBill(bill), bill.clearBatch); return; }
      const toHospital=bill.expenseType==='advance';
      const targetType=toHospital?'hospital':'advance';
      const targetLabel=toHospital?'Hospital Bill':'Muhasib Bill';
      const sourceLabel=toHospital?'Muhasib Bill':'Hospital Bill';
      app.ui.showConfirm('Convert Bill', `Convert ${sourceLabel} #${bill.billNumber} (${app.ui.formatCurrency(bill.amount)}) to ${targetLabel}? This bill will be moved from ${sourceLabel} to ${targetLabel}.`, async()=>{
        try{
          bill.expenseType=targetType;
          bill.status='pending';
          bill.clearBatch='';
          bill.clearedAt=null;
          if(app.ui.selectedAdvanceBills) app.ui.selectedAdvanceBills.delete(bill.id);
          if(app.ui.selectedHospitalBills) app.ui.selectedHospitalBills.delete(bill.id);
          await app.db.put('bills',bill.id,bill);
          app.ui.showToast(`Converted to ${targetLabel}!`);
          app.syncState();
        }catch(e){ app.ui.showToast('Convert failed: '+(e.message||e),'error'); }
      });
    },
    // Bulk version of convertBill(): moves every selected bill from the current
    // register to the other one (Muhasib Bills <-> Hospital Bills) in one go.
    // Uses the same checkbox selection / Select All as the batch actions.
    async moveSelectedBills(targetType){
      const toHospital = targetType === 'hospital';
      const sourceType = toHospital ? 'advance' : 'hospital';
      const sourceLabel = toHospital ? 'Muhasib' : 'Hospital';
      const targetLabel = toHospital ? 'Hospital' : 'Muhasib';
      const sel = toHospital ? app.ui.getSelectedAdvanceBills() : app.ui.getSelectedHospitalBills();
      if(!sel.length){ app.ui.showToast('Please select at least one bill first.','warning'); return; }
      const movable = sel.filter(b=>!app.ui.isBillLocked(b));
      const skipped = sel.length - movable.length;
      if(!movable.length){
        app.ui.showToast('The selected bills are locked in a batch. Unlock the batch first.','warning');
        return;
      }
      const total = movable.reduce((s,b)=>s+(Number(b.amount)||0),0);
      app.ui.showConfirm(
        `Move to ${targetLabel} Bills`,
        `Move ${movable.length} selected ${sourceLabel} bill(s) worth ${app.ui.formatCurrency(total)} to ${targetLabel} Bills?` +
          (skipped ? ` ${skipped} locked bill(s) will be skipped.` : ''),
        async()=>{
          try{
            let moved = 0;
            for(const b of movable){
              if(String(b.expenseType||'').toLowerCase().trim() === sourceType){
                b.expenseType = targetType;
                b.status = 'pending';
                b.clearBatch = '';
                b.clearedAt = null;
                await app.db.put('bills', b.id, b);
                moved++;
              }
              if(app.ui.selectedAdvanceBills) app.ui.selectedAdvanceBills.delete(b.id);
              if(app.ui.selectedHospitalBills) app.ui.selectedHospitalBills.delete(b.id);
            }
            app.ui.showToast(`Moved ${moved} bill(s) to ${targetLabel} Bills!`);
            await app.syncState();
          }catch(e){ app.ui.showToast('Move failed: '+(e.message||e),'error'); }
        }
      );
    },
    async clearAdvanceBill(id){
      const bill=app.state.bills.find(b=>b.id===id);
      if(!bill){ app.ui.showToast('Bill not found','error'); return; }
      if(bill.status==='adv_cleared'){ app.ui.showToast('Bill already cleared.','warning'); return; }
      app.ui.selectedAdvanceBills = new Set([id]);
      app.ui.updateAdvanceBatchBar();
      app.ui.openBatchClearModal();
    },
    toggleAdvanceBillSelect(id, checked){
      if(!app.ui.selectedAdvanceBills) app.ui.selectedAdvanceBills = new Set();
      if(checked) app.ui.selectedAdvanceBills.add(id);
      else app.ui.selectedAdvanceBills.delete(id);
      app.ui.updateAdvanceBatchBar();
      try{ if(app.mobile && app.mobile.renderAdvanceBillsCards) app.mobile.renderAdvanceBillsCards(); }catch(e){}
    },
    toggleSelectAllAdvanceBills(checked){
      if(!app.ui.selectedAdvanceBills) app.ui.selectedAdvanceBills = new Set();
      if(checked){
        // Select only the rows the register currently shows (same filter + same
        // order), so the Bill Payment Form / batch actions match the screen.
        const rows = app.ui.getFiltered(app.state.bills,'advance-bills')
          .filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status!=='adv_cleared');
        rows.forEach(b=>app.ui.selectedAdvanceBills.add(b.id));
      } else { app.ui.selectedAdvanceBills.clear(); }
      app.ui.renderAdvanceBillsTable();
      try{ if(app.mobile && app.mobile.renderAdvanceBillsCards) app.mobile.renderAdvanceBillsCards(); }catch(e){}
      app.ui.updateAdvanceBatchBar();
    },
    clearAdvanceBillSelection(){
      if(app.ui.selectedAdvanceBills) app.ui.selectedAdvanceBills.clear();
      const inline=document.getElementById('advance-batch-name-inline'); if(inline) inline.value='';
      app.ui.renderAdvanceBillsTable();
      try{ if(app.mobile && app.mobile.renderAdvanceBillsCards) app.mobile.renderAdvanceBillsCards(); }catch(e){}
      app.ui.updateAdvanceBatchBar();
    },
    getSelectedAdvanceBills(){
      if(!app.ui.selectedAdvanceBills) app.ui.selectedAdvanceBills = new Set();
      const ids=[...app.ui.selectedAdvanceBills];
      const out=ids.map(id=>app.state.bills.find(b=>b.id===id)).filter(b=>b && String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status!=='adv_cleared');
      // Keep the selected bills in exactly the same order as the register list
      // (same Sort dropdown + stable tie-breaker) so batch print / Bill Payment
      // Request Form rows follow the on-screen sequence.
      try{ return app.ui.sortBillsLikeRegister(out,'advance-bills'); }catch(_){ return out; }
    },
    updateAdvanceBatchBar(){
      const sel=app.ui.getSelectedAdvanceBills();
      const n=sel.length;
      const total=sel.reduce((s,b)=>s+(Number(b.amount)||0),0);
      const cEl=document.getElementById('selected-advance-count');
      if(cEl) cEl.textContent = n ? `${n} selected` : '0 selected';
      const tEl=document.getElementById('selected-advance-total');
      if(tEl) tEl.textContent = n ? `• ${app.ui.formatCurrency(total)}` : '';
      const btn=document.getElementById('btn-batch-clear');
      if(btn) btn.disabled = !n;
      const exBtn=document.getElementById('btn-batch-clear-existing');
      if(exBtn) exBtn.disabled = !n;
      const mvBtn=document.getElementById('btn-move-advance-to-hospital');
      if(mvBtn) mvBtn.disabled = !n;
      ['select-all-advance-bills','select-all-advance-bills-head'].forEach(hid=>{
        const h=document.getElementById(hid); if(!h) return;
        const all=app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status!=='adv_cleared');
        h.checked = all.length>0 && n>0 && n>=all.length;
        h.indeterminate = n>0 && n<all.length;
      });
    },
    suggestBatchName(){
      const existing=[...new Set((app.state.bills||[]).map(b=>b.clearBatch).filter(Boolean))];
      const dl=document.getElementById('advance-batch-list'); if(dl) dl.innerHTML=existing.map(b=>`<option value="${app.ui.escapeHTML(b)}">`).join('');
      const today=new Date().toISOString().split('T')[0];
      const nextN=existing.length+1;
      return `Batch-${String(nextN).padStart(2,'0')} / ${today}`;
    },
    /* ===== Bill Sayer (batch) targeting: new vs existing, and merging ===== */
    // All named Bill Sayers (batches) of one register, A→Z, with counts/totals.
    getClearedBatchGroups(type){
      const t = String(type || 'advance').toLowerCase() === 'hospital' ? 'hospital' : 'advance';
      const status = t === 'hospital' ? 'hosp_cleared' : 'adv_cleared';
      const map = new Map();
      (app.state.bills || []).forEach(b => {
        if (String(b.expenseType || '').toLowerCase().trim() !== t) return;
        if (b.status !== status) return;
        const name = String(b.clearBatch || '').trim();
        if (!name) return;
        if (!map.has(name)) map.set(name, { name, count: 0, total: 0 });
        const g = map.get(name);
        g.count += 1;
        g.total += Number(b.amount) || 0;
      });
      return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    },
    batchClearUi(type){
      const isAdv = String(type || 'advance').toLowerCase() !== 'hospital';
      return {
        type: isAdv ? 'advance' : 'hospital',
        isAdv,
        dialog: isAdv ? 'dialog-batch-clear' : 'dialog-hospital-batch-clear',
        nameGroup: isAdv ? 'batch-clear-name-group' : 'hospital-batch-clear-name-group',
        nameInput: isAdv ? 'batch-clear-name' : 'hospital-batch-clear-name',
        modeNew: isAdv ? 'batch-clear-mode-new' : 'hospital-batch-clear-mode-new',
        modeExisting: isAdv ? 'batch-clear-mode-existing' : 'hospital-batch-clear-mode-existing',
        existingGroup: isAdv ? 'batch-existing-group' : 'hospital-batch-existing-group',
        existingSelect: isAdv ? 'batch-existing-select' : 'hospital-batch-existing-select',
        existingHint: isAdv ? 'batch-existing-hint' : 'hospital-batch-existing-hint',
        confirmBtn: isAdv ? 'btn-batch-clear-confirm' : 'btn-hospital-batch-clear-confirm',
        confirmNewText: isAdv ? 'Confirm Move to Adv Clear' : 'Confirm Move to Bill Sayer'
      };
    },
    populateExistingBatchOptions(type, selectId){
      const ui = app.ui.batchClearUi(type);
      const sel = document.getElementById(selectId || ui.existingSelect);
      if (!sel) return;
      const groups = app.ui.getClearedBatchGroups(ui.type);
      const prev = String(sel.value || '');
      const esc = s => (app.ui.escapeHTML ? app.ui.escapeHTML(String(s)) : String(s));
      if (!groups.length) {
        sel.innerHTML = '<option value="">No existing Bill Sayers yet</option>';
        sel.value = '';
        return;
      }
      sel.innerHTML = '<option value="">Select an existing Bill Sayer…</option>' + groups.map(g => {
        const lock = app.ui.isBatchLocked(ui.type, g.name) ? ' 🔒' : '';
        return `<option value="${esc(g.name)}">${esc(g.name)} — ${g.count} bill(s)${lock}</option>`;
      }).join('');
      if (groups.some(g => g.name === prev)) sel.value = prev;
    },
    onBatchClearModeChange(type){
      const ui = app.ui.batchClearUi(type);
      const existing = !!(document.getElementById(ui.modeExisting) && document.getElementById(ui.modeExisting).checked);
      const nameGroup = document.getElementById(ui.nameGroup);
      const existingGroup = document.getElementById(ui.existingGroup);
      if (nameGroup) nameGroup.style.display = existing ? 'none' : '';
      if (existingGroup) existingGroup.style.display = existing ? '' : 'none';
      const btn = document.getElementById(ui.confirmBtn);
      if (btn) btn.textContent = existing ? 'Add to Existing Bill Sayer' : ui.confirmNewText;
      if (existing) {
        app.ui.populateExistingBatchOptions(ui.type);
        app.ui.onBatchExistingChange(ui.type);
      }
    },
    onBatchExistingChange(type){
      const ui = app.ui.batchClearUi(type);
      const sel = document.getElementById(ui.existingSelect);
      const hint = document.getElementById(ui.existingHint);
      if (!sel || !hint) return;
      const name = String(sel.value || '').trim();
      if (!name) { hint.textContent = 'Choose an existing Bill Sayer.'; return; }
      const g = app.ui.getClearedBatchGroups(ui.type).find(x => x.name === name);
      const locked = app.ui.isBatchLocked(ui.type, name);
      hint.textContent = `${g ? g.count : 0} bill(s) • ${app.ui.formatCurrency(g ? g.total : 0)} • ${locked ? 'Locked — it will be unlocked for this add and locked again afterwards.' : 'Unlocked.'}`;
    },

    openBatchClearModal(singleId, mode){
      const existingMode = String(mode || '').toLowerCase() === 'existing';
      if(singleId){ app.ui.selectedAdvanceBills = new Set([singleId]); }
      const sel=app.ui.getSelectedAdvanceBills();
      if(!sel.length){ app.ui.showToast('Please select at least one bill first.','warning'); return; }
      if(existingMode && !app.ui.getClearedBatchGroups('advance').length){
        app.ui.showToast('No existing Bill Sayers yet. Create one first with "Move Selected to Adv Clear".','warning');
        return;
      }
      const ui = app.ui.batchClearUi('advance');
      const nameInput=document.getElementById(ui.nameInput);
      const inline=document.getElementById('advance-batch-name-inline');
      const preset=(inline && inline.value.trim()) ? inline.value.trim() : app.ui.suggestBatchName();
      if(nameInput) nameInput.value = preset;
      const cEl=document.getElementById('batch-clear-count'); if(cEl) cEl.textContent=sel.length;
      const tEl=document.getElementById('batch-clear-total'); if(tEl) tEl.textContent=app.ui.formatCurrency(sel.reduce((s,b)=>s+(Number(b.amount)||0),0));
      const lEl=document.getElementById('batch-clear-list');
      if(lEl) lEl.innerHTML=sel.map(b=>`<div class="batch-clear-item"><span class="batch-clear-bill">#${app.ui.escapeHTML(String(b.billNumber||'-'))} • ${app.ui.escapeHTML(b.vendor||'-')}</span><span class="batch-clear-amt">${app.ui.formatCurrency(b.amount)}</span><button type="button" class="batch-clear-remove" title="Remove" onclick="app.ui.toggleAdvanceBillSelect(${b.id},false);app.ui.renderAdvanceBillsTable();app.ui.openBatchClearModal()">✕</button></div>`).join('');
      app.ui.suggestBatchName();
      const newRadio=document.getElementById(ui.modeNew);
      const exRadio=document.getElementById(ui.modeExisting);
      if(newRadio) newRadio.checked = !existingMode;
      if(exRadio) exRadio.checked = existingMode;
      app.ui.populateExistingBatchOptions('advance');
      app.ui.onBatchClearModeChange('advance');
      app.ui.openModal(ui.dialog);
      setTimeout(()=>{
        if(existingMode){
          const es=document.getElementById(ui.existingSelect); if(es) es.focus();
        } else {
          const ni=document.getElementById(ui.nameInput); if(ni){ ni.focus(); ni.select(); }
        }
      },120);
    },
    async confirmBatchClear(){
      const sel=app.ui.getSelectedAdvanceBills();
      if(!sel.length){ app.ui.showToast('No bills selected.','warning'); return; }
      const ui = app.ui.batchClearUi('advance');
      const existingMode = !!(document.getElementById(ui.modeExisting) && document.getElementById(ui.modeExisting).checked);
      const nameEl=document.getElementById(ui.nameInput);
      const existingEl=document.getElementById(ui.existingSelect);
      const batch = existingMode ? String(existingEl?.value||'').trim() : String(nameEl?.value||'').trim();
      if(!batch){
        app.ui.showToast(existingMode ? 'Please choose an existing Bill Sayer.' : 'Batch name is required to identify all bills in this batch.','warning');
        (existingMode ? existingEl : nameEl)?.focus();
        return;
      }
      const groups = app.ui.getClearedBatchGroups('advance');
      if(existingMode){
        if(!groups.some(g => g.name === batch)){
          app.ui.showToast('That Bill Sayer no longer exists. Please choose again.','warning');
          app.ui.populateExistingBatchOptions('advance');
          return;
        }
      } else {
        if(groups.some(g => g.name === batch)){
          app.ui.showToast('A Bill Sayer with this name already exists. Choose "Existing Bill Sayer" to add these bills to it.','warning');
          return;
        }
        if(app.ui.isBatchLocked('advance', batch)){ app.ui.batchLockedToast('advance', batch); return; }
      }
      const isExisting = existingMode;
      const wasLocked = isExisting && app.ui.isBatchLocked('advance', batch);
      const btn=document.getElementById(ui.confirmBtn); if(btn) btn.disabled=true;
      try{
        // An existing Bill Sayer may be locked: unlock only for this explicit add, then lock again.
        if(wasLocked) app.ui.setBatchLocked('advance', batch, false);
        const now=new Date().toISOString();
        for(const b of sel){
          b.status='adv_cleared';
          b.clearBatch=batch;
          b.clearedAt=now;
          await app.db.put('bills',b.id,b);
        }
        // A brand-new batch is locked right away; an existing one keeps its previous state.
        if(!isExisting || wasLocked) app.ui.setBatchLocked('advance', batch, true);
        const inline=document.getElementById('advance-batch-name-inline'); if(inline && !isExisting) inline.value='';
        app.ui.selectedAdvanceBills.clear();
        app.ui.closeModal(ui.dialog);
        app.ui.showToast(isExisting
          ? `${sel.length} bill(s) added to existing Bill Sayer "${batch}"${wasLocked ? ' — batch locked again.' : '.'}`
          : `${sel.length} bills cleared in Batch "${batch}" — batch LOCKED.`);
        app.syncState();
      }catch(e){
        if(wasLocked) app.ui.setBatchLocked('advance', batch, true);
        app.ui.showToast('Batch clear failed: '+(e.message||e),'error');
      }
      if(btn) btn.disabled=false;
    },
    async undoAdvanceClear(id){
      const bill=app.state.bills.find(b=>b.id===id);
      if(!bill){ app.ui.showToast('Bill not found','error'); return; }
      if(app.ui.isBillLocked(bill)){ app.ui.batchLockedToast('advance', bill.clearBatch); return; }
      app.ui.showConfirm('Undo Clear', `Move Bill #${bill.billNumber} (${app.ui.formatCurrency(bill.amount)}) back to Muhasib Bills?`, async()=>{
        if(app.ui.isBillLocked(bill)){ app.ui.batchLockedToast('advance', bill.clearBatch); return; }
        try{
          bill.status='pending';
          bill.clearBatch='';
          bill.clearedAt=null;
          await app.db.put('bills',bill.id,bill);
          app.ui.showToast('Bill moved back to Muhasib Bills.');
          app.syncState();
        }catch(e){ app.ui.showToast('Undo failed: '+(e.message||e),'error'); }
      });
    },
    async undoAdvanceClearBatch(batchName){
      const items=app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status==='adv_cleared' && String(b.clearBatch||'')===String(batchName));
      if(!items.length){ app.ui.showToast('No bills found in this batch.','warning'); return; }
      if(app.ui.isBatchLocked('advance', batchName)){ app.ui.batchLockedToast('advance', batchName); return; }
      app.ui.showConfirm('Undo Batch', `Move all ${items.length} bills in batch "${batchName}" back to Muhasib Bills?`, async()=>{
        if(app.ui.isBatchLocked('advance', batchName)){ app.ui.batchLockedToast('advance', batchName); return; }
        try{
          for(const b of items){ b.status='pending'; b.clearBatch=''; b.clearedAt=null; await app.db.put('bills',b.id,b); }
          app.ui.showToast(`Batch "${batchName}" moved back to Muhasib Bills.`);
          app.syncState();
        }catch(e){ app.ui.showToast('Undo failed: '+(e.message||e),'error'); }
      });
    },
    openRenameBatchModal(type, oldBatchName){
      type = (type || 'advance').toLowerCase();
      oldBatchName = oldBatchName != null ? String(oldBatchName).trim() : '';
      const isAdvance = type === 'advance';
      const targetType = isAdvance ? 'advance' : 'hospital';
      const targetStatus = isAdvance ? 'adv_cleared' : 'hosp_cleared';
      const isUnassigned = !oldBatchName || oldBatchName === '__none__';

      const items = (app.state.bills||[]).filter(b => {
        const t = String(b.expenseType||'').toLowerCase().trim();
        if(t !== targetType || b.status !== targetStatus) return false;
        if(isUnassigned) return !b.clearBatch || !String(b.clearBatch).trim();
        return String(b.clearBatch||'').trim() === oldBatchName;
      });

      if(!items.length){
        app.ui.showToast('No bills found matching this batch.','warning');
        return;
      }

      const totalAmt = items.reduce((s,b)=>s+(Number(b.amount)||0), 0);
      
      const typeInput = document.getElementById('rename-batch-type');
      const oldNameInput = document.getElementById('rename-batch-old-name');
      const newNameInput = document.getElementById('rename-batch-new-name');
      const curDisplay = document.getElementById('rename-batch-current-display');
      const countDisplay = document.getElementById('rename-batch-affected-count');
      const totalDisplay = document.getElementById('rename-batch-affected-total');
      const titleEl = document.getElementById('rename-batch-modal-title');
      const subTitleEl = document.getElementById('rename-batch-modal-subtitle');
      const btnConfirm = document.getElementById('btn-rename-batch-confirm');

      if(typeInput) typeInput.value = type;
      if(oldNameInput) oldNameInput.value = isUnassigned ? '__none__' : oldBatchName;
      if(curDisplay) curDisplay.textContent = isUnassigned ? 'Without Batch (Unassigned)' : oldBatchName;
      if(countDisplay) countDisplay.textContent = `${items.length} bill(s)`;
      if(totalDisplay) totalDisplay.textContent = app.ui.formatCurrency(totalAmt);

      if(isUnassigned){
        if(titleEl) titleEl.textContent = 'Assign Batch Name';
        if(subTitleEl) subTitleEl.textContent = `Assign a batch name to ${items.length} unassigned bills`;
        if(btnConfirm) btnConfirm.textContent = 'Assign Batch Name';
        if(newNameInput){
          newNameInput.value = isAdvance ? 'Batch-Legacy' : 'HBatch-Legacy';
          newNameInput.placeholder = 'e.g. Batch-01, Legacy Bills, etc.';
        }
      } else {
        if(titleEl) titleEl.textContent = `Rename Batch "${oldBatchName}"`;
        if(subTitleEl) subTitleEl.textContent = `Rename batch for all ${items.length} bills in this batch`;
        if(btnConfirm) btnConfirm.textContent = 'Save New Name';
        if(newNameInput){
          newNameInput.value = oldBatchName;
          newNameInput.placeholder = 'e.g. ' + oldBatchName;
        }
      }

      app.ui.openModal('dialog-rename-batch');
      setTimeout(()=>{
        if(newNameInput){
          newNameInput.focus();
          newNameInput.select();
        }
      }, 120);
    },

    async confirmRenameBatch(){
      const type = (document.getElementById('rename-batch-type')?.value || 'advance').toLowerCase();
      const oldName = (document.getElementById('rename-batch-old-name')?.value || '').trim();
      const newName = (document.getElementById('rename-batch-new-name')?.value || '').trim();

      if(!newName){
        app.ui.showToast('Please enter a valid batch name.','warning');
        document.getElementById('rename-batch-new-name')?.focus();
        return;
      }
      if(newName === '__none__'){
        app.ui.showToast('Batch name cannot be "__none__". Please enter a valid name.','warning');
        return;
      }
      if(oldName !== '__none__' && newName === oldName){
        app.ui.showToast('The new batch name is the same as the current name.','warning');
        return;
      }

      const isAdvance = type === 'advance';
      const targetType = isAdvance ? 'advance' : 'hospital';
      const targetStatus = isAdvance ? 'adv_cleared' : 'hosp_cleared';
      const isUnassigned = !oldName || oldName === '__none__';
      const lockType = isAdvance ? 'advance' : 'hospital';
      const wasLocked = !isUnassigned && app.ui.isBatchLocked(lockType, oldName);

      // Renaming into an already-locked batch would silently add bills to it
      if(!isUnassigned && app.ui.isBatchLocked(lockType, newName) && newName !== oldName){
        app.ui.batchLockedToast(lockType, newName);
        return;
      }

      const items = (app.state.bills||[]).filter(b => {
        const t = String(b.expenseType||'').toLowerCase().trim();
        if(t !== targetType || b.status !== targetStatus) return false;
        if(isUnassigned) return !b.clearBatch || !String(b.clearBatch).trim();
        return String(b.clearBatch||'').trim() === oldName;
      });

      if(!items.length){
        app.ui.showToast('No matching bills found to rename.','warning');
        app.ui.closeModal('dialog-rename-batch');
        return;
      }

      const btnConfirm = document.getElementById('btn-rename-batch-confirm');
      if(btnConfirm) btnConfirm.disabled = true;

      try {
        const now = new Date().toISOString();
        for(const b of items){
          b.clearBatch = newName;
          if(!b.clearedAt) b.clearedAt = now;
          await app.db.put('bills', b.id, b);
        }

        // Keep the lock attached to the renamed batch
        if(wasLocked){
          app.ui.setBatchLocked(lockType, oldName, false);
          app.ui.setBatchLocked(lockType, newName, true);
        }

        app.ui.closeModal('dialog-rename-batch');

        const page = isAdvance ? 'advance-cleared' : 'hospital-cleared';
        if(!app.ui.filters[page]) app.ui.filters[page] = {};
        app.ui.filters[page].batch = newName;

        const sel = document.getElementById(isAdvance ? 'filter-advance-cleared-batch' : 'filter-hospital-cleared-batch');
        if(sel) sel.value = newName;

        if(isAdvance) {
          app.ui.renderAdvanceClearedTable();
          try{ app.ui.renderAdvanceClearedCards(); }catch(e){}
        } else {
          app.ui.renderHospitalClearedTable();
          try{ app.ui.renderHospitalClearedCards(); }catch(e){}
        }

        app.ui.showToast(`Batch updated to "${newName}" (${items.length} bills updated).`, 'success');
        app.syncState();
      } catch(e) {
        app.ui.showToast('Failed to rename batch: ' + (e.message || e), 'error');
      } finally {
        if(btnConfirm) btnConfirm.disabled = false;
      }
    },

    /* ===== Merge two Bill Sayers (batches) ===== */
    openMergeBatchModal(type, preselectSource){
      const ui = app.ui.batchClearUi(type);
      const groups = app.ui.getClearedBatchGroups(ui.type);
      if(groups.length < 2){
        app.ui.showToast(`At least two ${ui.isAdv ? 'Muhasib' : 'Hospital'} Bill Sayers are needed to merge.`,'warning');
        return;
      }
      const page = ui.isAdv ? 'advance-cleared' : 'hospital-cleared';
      const current = String(
        preselectSource ||
        app.ui.filters[page]?.batch ||
        document.getElementById(ui.isAdv ? 'filter-advance-cleared-batch' : 'filter-hospital-cleared-batch')?.value ||
        ''
      ).trim();
      const typeInput = document.getElementById('merge-batch-type'); if(typeInput) typeInput.value = ui.type;
      const titleEl = document.getElementById('merge-batch-modal-title');
      if(titleEl) titleEl.textContent = ui.isAdv ? 'Merge Muhasib Bill Sayers (Batches)' : 'Merge Hospital Bill Sayers (Batches)';
      const esc = s => app.ui.escapeHTML(String(s));
      const src = document.getElementById('merge-batch-source');
      if(src){
        src.innerHTML = groups.map(g => `<option value="${esc(g.name)}">${esc(g.name)} — ${g.count} bill(s)${app.ui.isBatchLocked(ui.type, g.name) ? ' 🔒' : ''}</option>`).join('');
        src.value = groups.some(g => g.name === current) ? current : groups[0].name;
      }
      app.ui.onMergeBatchSelectChange();
      app.ui.openModal('dialog-merge-batch');
    },
    onMergeBatchSelectChange(){
      const type = String(document.getElementById('merge-batch-type')?.value || 'advance');
      const ui = app.ui.batchClearUi(type);
      const groups = app.ui.getClearedBatchGroups(ui.type);
      const srcEl = document.getElementById('merge-batch-source');
      const tgtEl = document.getElementById('merge-batch-target');
      if(!srcEl || !tgtEl) return;
      const srcName = String(srcEl.value || '').trim();
      const prevTarget = String(tgtEl.value || '').trim();
      const others = groups.filter(g => g.name !== srcName);
      const esc = s => app.ui.escapeHTML(String(s));
      tgtEl.innerHTML = others.length
        ? others.map(g => `<option value="${esc(g.name)}">${esc(g.name)} — ${g.count} bill(s)${app.ui.isBatchLocked(ui.type, g.name) ? ' 🔒' : ''}</option>`).join('')
        : '<option value="">No other Bill Sayer</option>';
      if(others.some(g => g.name === prevTarget)) tgtEl.value = prevTarget;
      const s = groups.find(g => g.name === srcName);
      const t = groups.find(g => g.name === String(tgtEl.value || '').trim());
      const info = document.getElementById('merge-batch-source-info');
      if(info) info.textContent = s ? `${s.count} bill(s) • ${app.ui.formatCurrency(s.total)}` : '-';
      const tinfo = document.getElementById('merge-batch-target-info');
      if(tinfo) tinfo.textContent = t ? `${t.count} bill(s) • ${app.ui.formatCurrency(t.total)}` : '-';
      const cinfo = document.getElementById('merge-batch-combined-info');
      if(cinfo) cinfo.textContent = (s || t) ? `${(s ? s.count : 0) + (t ? t.count : 0)} bill(s) • ${app.ui.formatCurrency((s ? s.total : 0) + (t ? t.total : 0))}` : '-';
      const hint = document.getElementById('merge-batch-hint');
      if(hint){
        const lockBits = [];
        if(s && app.ui.isBatchLocked(ui.type, s.name)) lockBits.push('source is locked (its lock is removed with it)');
        if(t && app.ui.isBatchLocked(ui.type, t.name)) lockBits.push('target is locked (it stays locked)');
        hint.textContent = 'Clear dates and bill details stay unchanged.' + (lockBits.length ? ' Note: ' + lockBits.join('; ') + '.' : '');
      }
    },
    async confirmMergeBatch(){
      const type = String(document.getElementById('merge-batch-type')?.value || 'advance');
      const ui = app.ui.batchClearUi(type);
      const source = String(document.getElementById('merge-batch-source')?.value || '').trim();
      const target = String(document.getElementById('merge-batch-target')?.value || '').trim();
      if(!source || !target){ app.ui.showToast('Please select both the source and target Bill Sayers.','warning'); return; }
      if(source === target){ app.ui.showToast('Source and target Bill Sayers must be different.','warning'); return; }
      const groups = app.ui.getClearedBatchGroups(ui.type);
      if(!groups.some(g => g.name === source) || !groups.some(g => g.name === target)){
        app.ui.showToast('One of the Bill Sayers no longer exists. Please choose again.','warning');
        app.ui.openMergeBatchModal(ui.type, source);
        return;
      }
      const status = ui.isAdv ? 'adv_cleared' : 'hosp_cleared';
      const items = (app.state.bills || []).filter(b =>
        String(b.expenseType || '').toLowerCase().trim() === ui.type &&
        b.status === status &&
        String(b.clearBatch || '').trim() === source
      );
      if(!items.length){ app.ui.showToast('No bills found in the source Bill Sayer.','warning'); return; }
      const targetLocked = app.ui.isBatchLocked(ui.type, target);
      const btn = document.getElementById('btn-merge-batch-confirm'); if(btn) btn.disabled = true;
      try{
        const now = new Date().toISOString();
        for(const b of items){
          b.clearBatch = target;
          if(!b.clearedAt) b.clearedAt = now;
          await app.db.put('bills', b.id, b);
        }
        // The source disappears, so its lock goes with it; the target keeps its own state.
        app.ui.setBatchLocked(ui.type, source, false);
        app.ui.closeModal('dialog-merge-batch');
        const page = ui.isAdv ? 'advance-cleared' : 'hospital-cleared';
        if(!app.ui.filters[page]) app.ui.filters[page] = {};
        app.ui.filters[page].batch = target;
        const filterSel = document.getElementById(ui.isAdv ? 'filter-advance-cleared-batch' : 'filter-hospital-cleared-batch');
        if(filterSel) filterSel.value = target;
        if(ui.isAdv){
          app.ui.renderAdvanceClearedTable();
          try{ if(app.mobile && app.mobile.renderAdvanceClearedCards) app.mobile.renderAdvanceClearedCards(); }catch(_){}
        } else {
          app.ui.renderHospitalClearedTable();
          try{ if(app.mobile && app.mobile.renderHospitalClearedCards) app.mobile.renderHospitalClearedCards(); }catch(_){}
        }
        app.ui.showToast(`Merged "${source}" into "${target}" — ${items.length} bill(s) moved${targetLocked ? ' (target stays locked)' : ''}.`, 'success');
        app.syncState();
      }catch(e){
        app.ui.showToast('Merge failed: ' + (e.message||e), 'error');
      }finally{
        if(btn) btn.disabled = false;
      }
    },

    openMoveBillBatchModal(billId){
      const bill = (app.state.bills||[]).find(b => b.id === Number(billId));
      if(!bill){ app.ui.showToast('Bill not found.','error'); return; }

      const isAdvance = String(bill.expenseType || '').toLowerCase().trim() === 'advance';
      const targetType = isAdvance ? 'advance' : 'hospital';
      const targetStatus = isAdvance ? 'adv_cleared' : 'hosp_cleared';
      const curBatch = String(bill.clearBatch || '').trim();

      // Find co-bills in the same batch (or same unassigned status)
      const coBills = (app.state.bills||[]).filter(b => {
        if(b.id === bill.id) return false;
        const t = String(b.expenseType || '').toLowerCase().trim();
        if(t !== targetType || b.status !== targetStatus) return false;
        const bBatch = String(b.clearBatch || '').trim();
        return curBatch ? bBatch === curBatch : !bBatch;
      });

      // Find all available target batches for this category
      const allBatches = [...new Set((app.state.bills||[]).filter(b => {
        const t = String(b.expenseType || '').toLowerCase().trim();
        return t === targetType && b.status === targetStatus && b.clearBatch && String(b.clearBatch).trim();
      }).map(b => String(b.clearBatch).trim()))].sort((a,b)=>a.localeCompare(b));

      document.getElementById('move-bill-batch-primary-id').value = bill.id;
      document.getElementById('move-bill-batch-type').value = targetType;

      const titleEl = document.getElementById('move-bill-modal-title');
      if(titleEl) titleEl.textContent = isAdvance ? 'Move Muhasib Cleared Bill Batch' : 'Move Hospital Cleared Bill Batch';

      const badgeEl = document.getElementById('move-bill-current-batch-badge');
      if(badgeEl){
        badgeEl.textContent = curBatch || 'Without Batch';
        badgeEl.className = curBatch ? 'batch-badge' : 'batch-badge-unassigned';
      }

      const descEl = document.getElementById('move-bill-primary-desc');
      if(descEl) descEl.textContent = `#${bill.billNumber} • ${bill.vendor} (${app.ui.formatCurrency(bill.amount)})`;

      // Set up co-bills list
      const coWrap = document.getElementById('move-bill-co-bills-wrap');
      const coList = document.getElementById('move-bill-co-bills-list');
      if(coBills.length > 0 && coWrap && coList){
        coWrap.style.display = 'block';
        coList.innerHTML = coBills.map(b => `
          <label class="batch-clear-item" style="cursor:pointer;margin:0" onclick="event.stopPropagation()">
            <input type="checkbox" class="move-co-bill-checkbox" value="${b.id}" data-amount="${b.amount||0}" onchange="app.ui.updateMoveBatchSummary()" style="width:16px;height:16px;accent-color:var(--tertiary)">
            <span class="batch-clear-bill">#${app.ui.escapeHTML(String(b.billNumber||'-'))} • ${app.ui.escapeHTML(b.vendor||'-')}</span>
            <span class="batch-clear-amt text-error">-${app.ui.formatCurrency(b.amount)}</span>
          </label>
        `).join('');
      } else if(coWrap) {
        coWrap.style.display = 'none';
        if(coList) coList.innerHTML = '';
      }

      // Populate target batch select
      const sel = document.getElementById('move-bill-target-batch-select');
      if(sel){
        let opts = `<option value="">-- Choose Existing Batch --</option>`;
        allBatches.forEach(b => {
          if(b === curBatch) return;
          opts += `<option value="${app.ui.escapeHTML(b)}">${app.ui.escapeHTML(b)}</option>`;
        });
        if(curBatch){
          opts += `<option value="__none__">🏷️ Remove from Batch (Set as Without Batch)</option>`;
        }
        opts += `<option value="__custom__">➕ Create New Batch...</option>`;
        sel.innerHTML = opts;
        sel.value = '';
      }

      // Hide custom input initially
      const custGroup = document.getElementById('move-bill-custom-batch-group');
      const custInput = document.getElementById('move-bill-target-batch-custom');
      if(custGroup) custGroup.style.display = 'none';
      if(custInput) custInput.value = '';

      app.ui.updateMoveBatchSummary();
      app.ui.openModal('dialog-move-bill-batch');
    },

    toggleMoveCoBillsSelectAll(){
      const boxes = document.querySelectorAll('.move-co-bill-checkbox');
      if(!boxes.length) return;
      const allChecked = Array.from(boxes).every(b => b.checked);
      boxes.forEach(b => b.checked = !allChecked);
      const btn = document.getElementById('btn-move-co-bills-toggle-all');
      if(btn) btn.textContent = allChecked ? 'Select All' : 'Deselect All';
      app.ui.updateMoveBatchSummary();
    },

    updateMoveBatchSummary(){
      const primaryId = Number(document.getElementById('move-bill-batch-primary-id')?.value);
      const primaryBill = (app.state.bills||[]).find(b => b.id === primaryId);
      if(!primaryBill) return;

      const checkedBoxes = document.querySelectorAll('.move-co-bill-checkbox:checked');
      let count = 1 + checkedBoxes.length;
      let total = Number(primaryBill.amount) || 0;
      checkedBoxes.forEach(cb => {
        total += Number(cb.getAttribute('data-amount')) || 0;
      });

      const sumEl = document.getElementById('move-bill-total-summary');
      if(sumEl) sumEl.textContent = `${count} bill(s) • ${app.ui.formatCurrency(total)}`;
      
      const confirmBtn = document.getElementById('btn-move-bill-batch-confirm');
      if(confirmBtn) confirmBtn.textContent = count > 1 ? `Move ${count} Bills` : 'Move Bill';
    },

    onMoveBillBatchSelectChange(val){
      const custGroup = document.getElementById('move-bill-custom-batch-group');
      const custInput = document.getElementById('move-bill-target-batch-custom');
      if(val === '__custom__'){
        if(custGroup) custGroup.style.display = 'block';
        if(custInput){
          custInput.focus();
        }
      } else {
        if(custGroup) custGroup.style.display = 'none';
      }
    },

    async confirmMoveBillBatch(){
      const primaryId = Number(document.getElementById('move-bill-batch-primary-id')?.value);
      const primaryBill = (app.state.bills||[]).find(b => b.id === primaryId);
      if(!primaryBill){ app.ui.showToast('Primary bill not found.','error'); return; }

      const type = document.getElementById('move-bill-batch-type')?.value || 'advance';
      const isAdvance = type === 'advance';

      const billIds = [primaryId];
      document.querySelectorAll('.move-co-bill-checkbox:checked').forEach(cb => {
        const id = Number(cb.value);
        if(id && !billIds.includes(id)) billIds.push(id);
      });

      const selVal = document.getElementById('move-bill-target-batch-select')?.value;
      let targetBatch = '';

      if(selVal === '__custom__'){
        targetBatch = (document.getElementById('move-bill-target-batch-custom')?.value || '').trim();
        if(!targetBatch){
          app.ui.showToast('Please type a new batch name.','warning');
          document.getElementById('move-bill-target-batch-custom')?.focus();
          return;
        }
        if(targetBatch === '__none__'){
          app.ui.showToast('Invalid batch name.','warning');
          return;
        }
      } else if(selVal === '__none__'){
        targetBatch = '';
      } else {
        targetBatch = (selVal || '').trim();
        if(!targetBatch){
          app.ui.showToast('Please select a target batch or choose "Create New Batch".','warning');
          return;
        }
      }

      const curBatch = String(primaryBill.clearBatch || '').trim();
      if(targetBatch === curBatch){
        app.ui.showToast(`Bill is already in batch "${curBatch || 'Without Batch'}".`,'warning');
        return;
      }

      // Locked batches: no bill may leave them or be added to them
      const lockType = isAdvance ? 'advance' : 'hospital';
      if(curBatch && app.ui.isBatchLocked(lockType, curBatch)){ app.ui.batchLockedToast(lockType, curBatch); return; }
      if(targetBatch && app.ui.isBatchLocked(lockType, targetBatch)){ app.ui.batchLockedToast(lockType, targetBatch); return; }
      for(const id of billIds){
        const b = (app.state.bills||[]).find(x => x.id === id);
        if(b && app.ui.isBillLocked(b)){ app.ui.batchLockedToast(app.ui.batchTypeOfBill(b), b.clearBatch); return; }
      }

      const btnConfirm = document.getElementById('btn-move-bill-batch-confirm');
      if(btnConfirm) btnConfirm.disabled = true;

      try {
        const now = new Date().toISOString();
        const updatedBills = [];
        for(const id of billIds){
          const b = (app.state.bills||[]).find(x => x.id === id);
          if(b){
            b.clearBatch = targetBatch;
            if(!b.clearedAt) b.clearedAt = now;
            await app.db.put('bills', b.id, b);
            updatedBills.push(b);
          }
        }

        app.ui.closeModal('dialog-move-bill-batch');

        if(isAdvance){
          app.ui.renderAdvanceClearedTable();
          try{ app.ui.renderAdvanceClearedCards(); }catch(e){}
        } else {
          app.ui.renderHospitalClearedTable();
          try{ app.ui.renderHospitalClearedCards(); }catch(e){}
        }

        const msg = targetBatch
          ? `${updatedBills.length} bill(s) moved to batch "${targetBatch}".`
          : `${updatedBills.length} bill(s) removed from batch.`;
        app.ui.showToast(msg, 'success');
        app.syncState();
      } catch(e) {
        app.ui.showToast('Failed to move bills: ' + (e.message || e), 'error');
      } finally {
        if(btnConfirm) btnConfirm.disabled = false;
      }
    },

    /* ===== Bill Sayer (cleared) → Bill Payment Request Form =====
       This selection exists ONLY to export rows to the payment form. Nothing
       here changes a bill's status, batch name, lock or clear date. */
    toggleAdvanceClearedSelect(id, checked){
      if(!app.ui.selectedAdvanceCleared) app.ui.selectedAdvanceCleared = new Set();
      if(checked) app.ui.selectedAdvanceCleared.add(id);
      else app.ui.selectedAdvanceCleared.delete(id);
      app.ui.updateAdvanceClearedBar();
      try{ if(app.mobile && app.mobile.renderAdvanceClearedCards) app.mobile.renderAdvanceClearedCards(); }catch(e){}
    },
    toggleSelectAllAdvanceCleared(checked){
      if(!app.ui.selectedAdvanceCleared) app.ui.selectedAdvanceCleared = new Set();
      if(checked){
        const rows = app.ui.getFiltered(app.state.bills,'advance-cleared')
          .filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status==='adv_cleared');
        rows.forEach(b=>app.ui.selectedAdvanceCleared.add(b.id));
      } else { app.ui.selectedAdvanceCleared.clear(); }
      app.ui.renderAdvanceClearedTable();
      try{ if(app.mobile && app.mobile.renderAdvanceClearedCards) app.mobile.renderAdvanceClearedCards(); }catch(e){}
      app.ui.updateAdvanceClearedBar();
    },
    clearAdvanceClearedSelection(){
      if(app.ui.selectedAdvanceCleared) app.ui.selectedAdvanceCleared.clear();
      app.ui.renderAdvanceClearedTable();
      try{ if(app.mobile && app.mobile.renderAdvanceClearedCards) app.mobile.renderAdvanceClearedCards(); }catch(e){}
      app.ui.updateAdvanceClearedBar();
    },
    getSelectedAdvanceCleared(){
      if(!app.ui.selectedAdvanceCleared) app.ui.selectedAdvanceCleared = new Set();
      const ids=[...app.ui.selectedAdvanceCleared];
      const out=ids.map(id=>app.state.bills.find(b=>b.id===id))
        .filter(b=>b && String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status==='adv_cleared');
      try{ return app.ui.sortBillsLikeRegister(out,'advance-cleared'); }catch(_){ return out; }
    },
    updateAdvanceClearedBar(){
      const sel=app.ui.getSelectedAdvanceCleared();
      const n=sel.length;
      const total=sel.reduce((s,b)=>s+(Number(b.amount)||0),0);
      const cEl=document.getElementById('selected-advance-cleared-count');
      if(cEl) cEl.textContent = n ? `${n} selected` : '0 selected';
      const tEl=document.getElementById('selected-advance-cleared-total');
      if(tEl) tEl.textContent = n ? `• ${app.ui.formatCurrency(total)}` : '';
      const btn=document.getElementById('btn-cleared-export-advance');
      if(btn) btn.disabled = !n;
      const rows=app.ui.getFiltered(app.state.bills,'advance-cleared')
        .filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status==='adv_cleared');
      const chosen = app.ui.selectedAdvanceCleared || new Set();
      const allSel = rows.length>0 && rows.every(b=>chosen.has(b.id));
      const someSel = rows.some(b=>chosen.has(b.id));
      ['select-all-advance-cleared','select-all-advance-cleared-head'].forEach(hid=>{
        const h=document.getElementById(hid); if(!h) return;
        h.checked = allSel;
        h.indeterminate = !allSel && someSel;
      });
    },
    toggleHospitalClearedSelect(id, checked){
      if(!app.ui.selectedHospitalCleared) app.ui.selectedHospitalCleared = new Set();
      if(checked) app.ui.selectedHospitalCleared.add(id);
      else app.ui.selectedHospitalCleared.delete(id);
      app.ui.updateHospitalClearedBar();
      try{ if(app.mobile && app.mobile.renderHospitalClearedCards) app.mobile.renderHospitalClearedCards(); }catch(e){}
    },
    toggleSelectAllHospitalCleared(checked){
      if(!app.ui.selectedHospitalCleared) app.ui.selectedHospitalCleared = new Set();
      if(checked){
        const rows = app.ui.getFiltered(app.state.bills,'hospital-cleared')
          .filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared');
        rows.forEach(b=>app.ui.selectedHospitalCleared.add(b.id));
      } else { app.ui.selectedHospitalCleared.clear(); }
      app.ui.renderHospitalClearedTable();
      try{ if(app.mobile && app.mobile.renderHospitalClearedCards) app.mobile.renderHospitalClearedCards(); }catch(e){}
      app.ui.updateHospitalClearedBar();
    },
    clearHospitalClearedSelection(){
      if(app.ui.selectedHospitalCleared) app.ui.selectedHospitalCleared.clear();
      app.ui.renderHospitalClearedTable();
      try{ if(app.mobile && app.mobile.renderHospitalClearedCards) app.mobile.renderHospitalClearedCards(); }catch(e){}
      app.ui.updateHospitalClearedBar();
    },
    getSelectedHospitalCleared(){
      if(!app.ui.selectedHospitalCleared) app.ui.selectedHospitalCleared = new Set();
      const ids=[...app.ui.selectedHospitalCleared];
      const out=ids.map(id=>app.state.bills.find(b=>b.id===id))
        .filter(b=>b && String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared');
      try{ return app.ui.sortBillsLikeRegister(out,'hospital-cleared'); }catch(_){ return out; }
    },
    updateHospitalClearedBar(){
      const sel=app.ui.getSelectedHospitalCleared();
      const n=sel.length;
      const total=sel.reduce((s,b)=>s+(Number(b.amount)||0),0);
      const cEl=document.getElementById('selected-hospital-cleared-count');
      if(cEl) cEl.textContent = n ? `${n} selected` : '0 selected';
      const tEl=document.getElementById('selected-hospital-cleared-total');
      if(tEl) tEl.textContent = n ? `• ${app.ui.formatCurrency(total)}` : '';
      const btn=document.getElementById('btn-cleared-export-hospital');
      if(btn) btn.disabled = !n;
      const rows=app.ui.getFiltered(app.state.bills,'hospital-cleared')
        .filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared');
      const chosen = app.ui.selectedHospitalCleared || new Set();
      const allSel = rows.length>0 && rows.every(b=>chosen.has(b.id));
      const someSel = rows.some(b=>chosen.has(b.id));
      ['select-all-hospital-cleared','select-all-hospital-cleared-head'].forEach(hid=>{
        const h=document.getElementById(hid); if(!h) return;
        h.checked = allSel;
        h.indeterminate = !allSel && someSel;
      });
    },
    openBillPaymentFormForCleared(type){
      const sel = type === 'hospital' ? app.ui.getSelectedHospitalCleared() : app.ui.getSelectedAdvanceCleared();
      if(!sel.length){ app.ui.showToast('Tick at least one cleared bill first.','warning'); return; }
      // Export only: batch names, status and clear dates are never modified.
      app.vendors.openBillPaymentFormFor(type, sel, type === 'hospital' ? 'hospital-cleared' : 'advance-cleared');
    },
    renderAdvanceClearedTable(){
      const list=document.getElementById('list-advance-cleared');
      if(!list) return;
      const advClearedAll = (app.state.bills||[]).filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status==='adv_cleared');
      try{ app.ui.refreshBatchFilter('advance-cleared', advClearedAll); }catch(e){}
      try{ app.ui.refreshHeadFilter('advance-cleared', advClearedAll); }catch(e){}
      const curBatch = app.ui.filters['advance-cleared']?.batch || document.getElementById('filter-advance-cleared-batch')?.value || '';
      const undoBtn = document.getElementById('btn-undo-advance-batch');
      if(undoBtn){
        undoBtn.style.display = (curBatch && curBatch !== '__none__') ? 'inline-flex' : 'none';
        if(curBatch && curBatch !== '__none__') undoBtn.textContent = `↩ Undo Batch "${curBatch}"`;
      }
      const renameBtn = document.getElementById('btn-rename-advance-batch');
      if(renameBtn){
        if(curBatch && curBatch !== '__none__'){
          renameBtn.style.display = 'inline-flex';
          renameBtn.textContent = `✏️ Rename "${curBatch}"`;
          renameBtn.title = `Rename batch "${curBatch}"`;
        } else if(curBatch === '__none__'){
          renameBtn.style.display = 'inline-flex';
          renameBtn.textContent = `🏷️ Assign Batch Name`;
          renameBtn.title = `Assign a batch name to all unassigned bills`;
        } else {
          renameBtn.style.display = 'none';
        }
      }
      const lockBtn = document.getElementById('btn-lock-advance-batch');
      if(lockBtn) app.ui.applyBatchLockButton(lockBtn, 'advance', curBatch);
      const allFiltered=app.ui.getFiltered(app.state.bills,'advance-cleared');
      const filtered=allFiltered.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status==='adv_cleared');
      const total=filtered.reduce((s,e)=>s+(Number(e.amount)||0),0);
      const totEl=document.getElementById('total-advance-cleared'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      const navBadge=document.getElementById('sidebar-advance-cleared-badge'); if(navBadge) navBadge.textContent=filtered.length;
      if(!filtered.length){
        const f=app.ui.filters['advance-cleared']; const isF=f && (f.search||f.from||f.to||f.head||f.batch);
        list.innerHTML=`<tr><td colspan="9" class="text-center text-muted">${isF?'No records match filter.':'No cleared bills yet. Clear bills from Muhasib Bills via ✓ Adv Clear.'}</td></tr>`;
        try{ app.ui.updateAdvanceClearedBar(); }catch(e){}
        return;
      }
      const pageMeta = app.ui.sliceList('advance-cleared', filtered);
      list.innerHTML = pageMeta.items.map(bill=>{
        const isDirect=!bill.slipId;
        const note=isDirect?'Direct':'From Slip';
        const headTxt=app.ui.escapeHTML(bill.head||bill.category||'-');
        const isSel=app.ui.selectedAdvanceCleared && app.ui.selectedAdvanceCleared.has(bill.id);
        const batchHtml = bill.clearBatch
          ? `<span class="batch-badge" style="font-size:0.75rem;padding:3px 8px;border-radius:6px;">${app.ui.isBillLocked(bill) ? '🔒 ' : ''}${app.ui.escapeHTML(bill.clearBatch)}</span>`
          : `<span class="batch-badge-unassigned" style="font-size:0.75rem;padding:3px 8px;border-radius:6px;">No Batch</span>`;
        return `<tr class="${isSel?'row-selected':''}">
          <td class="text-center" onclick="event.stopPropagation()"><input type="checkbox" class="row-check" ${isSel?'checked':''} onchange="app.ui.toggleAdvanceClearedSelect(${bill.id},this.checked)" title="Select to export to Bill Payment Form"></td>
          <td class="num-val" style="white-space:nowrap">${app.ui.formatDate(bill.date)}</td>
          <td class="num-val text-bold font-mono">${app.ui.escapeHTML(bill.billNumber)}<span class="text-muted text-xs block font-normal" style="display:block;font-size:0.72rem;font-weight:normal;margin-top:2px;">${note}</span></td>
          <td style="font-weight:600;">${app.ui.escapeHTML(bill.vendor)}</td>
          <td><span class="source-tag" style="font-size:0.75rem;padding:3px 8px;border-radius:6px;white-space:normal">${headTxt}</span></td>
          <td class="num-val text-right text-bold text-error" style="font-size:0.92rem;">-${app.ui.formatCurrency(bill.amount)}</td>
          <td class="text-center">${batchHtml}</td>
          <td style="font-size:0.84rem;color:var(--text-muted);">${app.ui.escapeHTML(bill.remarks||'-')}</td>
          <td class="text-center"><div class="bill-actions"><button type="button" class="bill-act undo" title="Move back to Muhasib Bills" onclick="app.ui.undoAdvanceClear(${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg></button><button type="button" class="bill-act move" title="Move to another batch" onclick="app.ui.openMoveBillBatchModal(${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg></button><button type="button" class="bill-act" title="Edit" onclick="app.ui.initiateEdit('bills', ${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button><button type="button" class="bill-act del" title="Delete" onclick="app.db.promptDelete('bills', ${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button></div></td>
        </tr>`;
      }).join('') + app.ui.pagerHTML('advance-cleared', pageMeta, 9);
      try{ app.ui.updateAdvanceClearedBar(); }catch(e){}
    },
    renderBillsTable() {
      const list=document.getElementById('list-bills');
      if(!list) return;
      try{ app.ui.refreshHeadFilter('bills', (app.state.bills||[]).filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared')); }catch(e){}
      const allFiltered=app.ui.getFiltered(app.state.bills,'bills');
      let filtered=allFiltered.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared');
      if(!filtered.length && app.state.bills.length){
        const raw=app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared');
        const fh=app.ui.filters.bills.head||'';
        if(!fh && raw.length && !app.ui.filters.bills.search && !app.ui.filters.bills.from && !app.ui.filters.bills.to) filtered=raw;
        else if(!fh && raw.length && !filtered.length) filtered=raw;
      }
      const total=filtered.reduce((s,e)=>s+e.amount,0);
      const totEl=document.getElementById('total-bills'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      if(!filtered.length){
        const f=app.ui.filters.bills; const isF=f.search||f.from||f.to||f.head;
        list.innerHTML=`<tr><td colspan="10" class="text-center text-muted">${isF?'No records match filter.':'No hospital bills found.'}</td></tr>`;
        try{ app.ui.updateHospitalBatchBar(); }catch(e){}
        return;
      }
      const pageMeta = app.ui.sliceList('bills', filtered);
      list.innerHTML = pageMeta.items.map(bill=>{
        const isDirect=!bill.slipId;
        const note=isDirect?'Direct':'From Slip';
        const headTxt=app.ui.escapeHTML(bill.head||bill.category||'-');
        const isSel=app.ui.selectedHospitalBills && app.ui.selectedHospitalBills.has(bill.id);
        return `<tr class="${isSel?'row-selected':''}">
          <td class="text-center" onclick="event.stopPropagation()"><input type="checkbox" class="row-check" ${isSel?'checked':''} onchange="app.ui.toggleHospitalBillSelect(${bill.id},this.checked)" title="Select for batch"></td>
          <td class="num-val" style="white-space:nowrap">${app.ui.formatDate(bill.date)}</td>
          <td class="num-val text-bold font-mono">${app.ui.escapeHTML(bill.billNumber)}<span class="text-muted text-xs block font-normal" style="display:block;font-size:0.72rem;font-weight:normal;margin-top:2px;">${note}</span></td>
          <td class="num-val font-mono" style="font-size:0.8rem;white-space:nowrap;">${bill.labelId ? app.ui.escapeHTML(bill.labelId) : '<span class="text-muted">-</span>'}</td>
          <td style="font-weight:600;">${app.ui.escapeHTML(bill.vendor)}</td>
          <td class="num-val font-mono" style="font-size:0.8rem;white-space:nowrap;">${app.ui.escapeHTML(app.ui.billVendorId(bill) || '-')}</td>
          <td><span class="source-tag" style="font-size:0.75rem;padding:3px 8px;border-radius:6px;white-space:normal">${headTxt}</span></td>
          <td class="num-val text-right text-bold text-error" style="font-size:0.92rem;">-${app.ui.formatCurrency(bill.amount)}</td>
          <td style="font-size:0.84rem;color:var(--text-muted);">${app.ui.escapeHTML(bill.remarks||'-')}</td>
          <td class="text-center"><div class="bill-actions"><button type="button" class="bill-act clear" title="Move to Hospital Bill Clear" onclick="app.ui.clearHospitalBill(${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></button><button type="button" class="bill-act convert" title="Convert to Muhasib Bill" onclick="app.ui.convertBill(${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4M20 7H4M8 21l-4-4 4-4M4 17h16"/></svg></button><button type="button" class="bill-act" title="Edit" onclick="app.ui.initiateEdit('bills', ${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button><button type="button" class="bill-act del" title="Delete" onclick="app.db.promptDelete('bills', ${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button></div></td>
        </tr>`;
      }).join('') + app.ui.pagerHTML('bills', pageMeta, 10);
      try{ app.ui.updateHospitalBatchBar(); }catch(e){}
    },
    async clearHospitalBill(id){
      const bill=app.state.bills.find(b=>b.id===id);
      if(!bill){ app.ui.showToast('Bill not found','error'); return; }
      if(bill.status==='hosp_cleared'){ app.ui.showToast('Bill already cleared.','warning'); return; }
      app.ui.selectedHospitalBills = new Set([id]);
      app.ui.updateHospitalBatchBar();
      app.ui.openHospitalBatchClearModal();
    },
    toggleHospitalBillSelect(id, checked){
      if(!app.ui.selectedHospitalBills) app.ui.selectedHospitalBills = new Set();
      if(checked) app.ui.selectedHospitalBills.add(id);
      else app.ui.selectedHospitalBills.delete(id);
      app.ui.updateHospitalBatchBar();
      try{ if(app.mobile && app.mobile.renderBillsCards) app.mobile.renderBillsCards(); }catch(e){}
    },
    toggleSelectAllHospitalBills(checked){
      if(!app.ui.selectedHospitalBills) app.ui.selectedHospitalBills = new Set();
      if(checked){
        // Only the rows the Hospital Bills register currently shows (same filter + order)
        const rows = app.ui.getFiltered(app.state.bills,'bills')
          .filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared');
        rows.forEach(b=>app.ui.selectedHospitalBills.add(b.id));
      } else { app.ui.selectedHospitalBills.clear(); }
      app.ui.renderBillsTable();
      try{ if(app.mobile && app.mobile.renderBillsCards) app.mobile.renderBillsCards(); }catch(e){}
      app.ui.updateHospitalBatchBar();
    },
    clearHospitalBillSelection(){
      if(app.ui.selectedHospitalBills) app.ui.selectedHospitalBills.clear();
      const inline=document.getElementById('hospital-batch-name-inline'); if(inline) inline.value='';
      app.ui.renderBillsTable();
      try{ if(app.mobile && app.mobile.renderBillsCards) app.mobile.renderBillsCards(); }catch(e){}
      app.ui.updateHospitalBatchBar();
    },
    getSelectedHospitalBills(){
      if(!app.ui.selectedHospitalBills) app.ui.selectedHospitalBills = new Set();
      const ids=[...app.ui.selectedHospitalBills];
      const out=ids.map(id=>app.state.bills.find(b=>b.id===id)).filter(b=>b && String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared');
      // Same order as the Hospital Bills register list (Sort dropdown + tie-breaker)
      try{ return app.ui.sortBillsLikeRegister(out,'bills'); }catch(_){ return out; }
    },
    updateHospitalBatchBar(){
      const sel=app.ui.getSelectedHospitalBills();
      const n=sel.length;
      const total=sel.reduce((s,b)=>s+(Number(b.amount)||0),0);
      const cEl=document.getElementById('selected-hospital-count');
      if(cEl) cEl.textContent = n ? `${n} selected` : '0 selected';
      const tEl=document.getElementById('selected-hospital-total');
      if(tEl) tEl.textContent = n ? `• ${app.ui.formatCurrency(total)}` : '';
      const btn=document.getElementById('btn-hospital-batch-clear');
      if(btn) btn.disabled = !n;
      const exBtn=document.getElementById('btn-hospital-batch-clear-existing');
      if(exBtn) exBtn.disabled = !n;
      const mvBtn=document.getElementById('btn-move-hospital-to-advance');
      if(mvBtn) mvBtn.disabled = !n;
      ['select-all-hospital-bills','select-all-hospital-bills-head'].forEach(hid=>{
        const h=document.getElementById(hid); if(!h) return;
        const all=app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared');
        h.checked = all.length>0 && n>0 && n>=all.length;
        h.indeterminate = n>0 && n<all.length;
      });
    },
    suggestHospitalBatchName(){
      const existing=[...new Set((app.state.bills||[]).filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.clearBatch).map(b=>b.clearBatch))];
      const dl=document.getElementById('hospital-batch-list'); if(dl) dl.innerHTML=existing.map(b=>`<option value="${app.ui.escapeHTML(b)}">`).join('');
      const today=new Date().toISOString().split('T')[0];
      const nextN=existing.length+1;
      return `HBatch-${String(nextN).padStart(2,'0')} / ${today}`;
    },
    openHospitalBatchClearModal(singleId, mode){
      const existingMode = String(mode || '').toLowerCase() === 'existing';
      if(singleId){ app.ui.selectedHospitalBills = new Set([singleId]); }
      const sel=app.ui.getSelectedHospitalBills();
      if(!sel.length){ app.ui.showToast('Please select at least one bill first.','warning'); return; }
      if(existingMode && !app.ui.getClearedBatchGroups('hospital').length){
        app.ui.showToast('No existing Bill Sayers yet. Create one first with "Move Selected to Bill Sayer".','warning');
        return;
      }
      const ui = app.ui.batchClearUi('hospital');
      const nameInput=document.getElementById(ui.nameInput);
      const inline=document.getElementById('hospital-batch-name-inline');
      const preset=(inline && inline.value.trim()) ? inline.value.trim() : app.ui.suggestHospitalBatchName();
      if(nameInput) nameInput.value = preset;
      const cEl=document.getElementById('hospital-batch-clear-count'); if(cEl) cEl.textContent=sel.length;
      const tEl=document.getElementById('hospital-batch-clear-total'); if(tEl) tEl.textContent=app.ui.formatCurrency(sel.reduce((s,b)=>s+(Number(b.amount)||0),0));
      const lEl=document.getElementById('hospital-batch-clear-list');
      if(lEl) lEl.innerHTML=sel.map(b=>`<div class="batch-clear-item"><span class="batch-clear-bill">#${app.ui.escapeHTML(String(b.billNumber||'-'))} • ${app.ui.escapeHTML(b.vendor||'-')}</span><span class="batch-clear-amt">${app.ui.formatCurrency(b.amount)}</span><button type="button" class="batch-clear-remove" title="Remove" onclick="app.ui.toggleHospitalBillSelect(${b.id},false);app.ui.renderBillsTable();app.ui.openHospitalBatchClearModal()">✕</button></div>`).join('');
      app.ui.suggestHospitalBatchName();
      const newRadio=document.getElementById(ui.modeNew);
      const exRadio=document.getElementById(ui.modeExisting);
      if(newRadio) newRadio.checked = !existingMode;
      if(exRadio) exRadio.checked = existingMode;
      app.ui.populateExistingBatchOptions('hospital');
      app.ui.onBatchClearModeChange('hospital');
      app.ui.openModal(ui.dialog);
      setTimeout(()=>{
        if(existingMode){
          const es=document.getElementById(ui.existingSelect); if(es) es.focus();
        } else {
          const ni=document.getElementById(ui.nameInput); if(ni){ ni.focus(); ni.select(); }
        }
      },120);
    },
    async confirmHospitalBatchClear(){
      const sel=app.ui.getSelectedHospitalBills();
      if(!sel.length){ app.ui.showToast('No bills selected.','warning'); return; }
      const ui = app.ui.batchClearUi('hospital');
      const existingMode = !!(document.getElementById(ui.modeExisting) && document.getElementById(ui.modeExisting).checked);
      const nameEl=document.getElementById(ui.nameInput);
      const existingEl=document.getElementById(ui.existingSelect);
      const batch = existingMode ? String(existingEl?.value||'').trim() : String(nameEl?.value||'').trim();
      if(!batch){
        app.ui.showToast(existingMode ? 'Please choose an existing Bill Sayer.' : 'Batch name is required to identify all bills in this batch.','warning');
        (existingMode ? existingEl : nameEl)?.focus();
        return;
      }
      const groups = app.ui.getClearedBatchGroups('hospital');
      if(existingMode){
        if(!groups.some(g => g.name === batch)){
          app.ui.showToast('That Bill Sayer no longer exists. Please choose again.','warning');
          app.ui.populateExistingBatchOptions('hospital');
          return;
        }
      } else {
        if(groups.some(g => g.name === batch)){
          app.ui.showToast('A Bill Sayer with this name already exists. Choose "Existing Bill Sayer" to add these bills to it.','warning');
          return;
        }
        if(app.ui.isBatchLocked('hospital', batch)){ app.ui.batchLockedToast('hospital', batch); return; }
      }
      const isExisting = existingMode;
      const wasLocked = isExisting && app.ui.isBatchLocked('hospital', batch);
      const btn=document.getElementById(ui.confirmBtn); if(btn) btn.disabled=true;
      try{
        // An existing Bill Sayer may be locked: unlock only for this explicit add, then lock again.
        if(wasLocked) app.ui.setBatchLocked('hospital', batch, false);
        const now=new Date().toISOString();
        for(const b of sel){
          b.status='hosp_cleared';
          b.clearBatch=batch;
          b.clearedAt=now;
          await app.db.put('bills',b.id,b);
        }
        // A brand-new batch is locked right away; an existing one keeps its previous state.
        if(!isExisting || wasLocked) app.ui.setBatchLocked('hospital', batch, true);
        const inline=document.getElementById('hospital-batch-name-inline'); if(inline && !isExisting) inline.value='';
        app.ui.selectedHospitalBills.clear();
        app.ui.closeModal(ui.dialog);
        app.ui.showToast(isExisting
          ? `${sel.length} bill(s) added to existing Bill Sayer "${batch}"${wasLocked ? ' — batch locked again.' : '.'}`
          : `${sel.length} hospital bills cleared in Batch "${batch}" — batch LOCKED.`);
        app.syncState();
      }catch(e){
        if(wasLocked) app.ui.setBatchLocked('hospital', batch, true);
        app.ui.showToast('Batch clear failed: '+(e.message||e),'error');
      }
      if(btn) btn.disabled=false;
    },
    async undoHospitalClear(id){
      const bill=app.state.bills.find(b=>b.id===id);
      if(!bill){ app.ui.showToast('Bill not found','error'); return; }
      if(app.ui.isBillLocked(bill)){ app.ui.batchLockedToast('hospital', bill.clearBatch); return; }
      app.ui.showConfirm('Undo Clear', `Move Hospital Bill #${bill.billNumber} (${app.ui.formatCurrency(bill.amount)}) back to Hospital Bills?`, async()=>{
        if(app.ui.isBillLocked(bill)){ app.ui.batchLockedToast('hospital', bill.clearBatch); return; }
        try{
          bill.status='pending';
          bill.clearBatch='';
          bill.clearedAt=null;
          await app.db.put('bills',bill.id,bill);
          app.ui.showToast('Bill moved back to Hospital Bills.');
          app.syncState();
        }catch(e){ app.ui.showToast('Undo failed: '+(e.message||e),'error'); }
      });
    },
    async undoHospitalClearBatch(batchName){
      const items=app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared' && String(b.clearBatch||'')===String(batchName));
      if(!items.length){ app.ui.showToast('No bills found in this batch.','warning'); return; }
      if(app.ui.isBatchLocked('hospital', batchName)){ app.ui.batchLockedToast('hospital', batchName); return; }
      app.ui.showConfirm('Undo Batch', `Move all ${items.length} bills in batch "${batchName}" back to Hospital Bills?`, async()=>{
        if(app.ui.isBatchLocked('hospital', batchName)){ app.ui.batchLockedToast('hospital', batchName); return; }
        try{
          for(const b of items){ b.status='pending'; b.clearBatch=''; b.clearedAt=null; await app.db.put('bills',b.id,b); }
          app.ui.showToast(`Batch "${batchName}" moved back to Hospital Bills.`);
          app.syncState();
        }catch(e){ app.ui.showToast('Undo failed: '+(e.message||e),'error'); }
      });
    },
    renderHospitalClearedTable(){
      const list=document.getElementById('list-hospital-cleared');
      if(!list) return;
      const hospClearedAll = (app.state.bills||[]).filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared');
      try{ app.ui.refreshBatchFilter('hospital-cleared', hospClearedAll); }catch(e){}
      try{ app.ui.refreshHeadFilter('hospital-cleared', hospClearedAll); }catch(e){}
      const curBatch = app.ui.filters['hospital-cleared']?.batch || document.getElementById('filter-hospital-cleared-batch')?.value || '';
      const undoBtn = document.getElementById('btn-undo-hospital-batch');
      if(undoBtn){
        undoBtn.style.display = (curBatch && curBatch !== '__none__') ? 'inline-flex' : 'none';
        if(curBatch && curBatch !== '__none__') undoBtn.textContent = `↩ Undo Batch "${curBatch}"`;
      }
      const renameBtn = document.getElementById('btn-rename-hospital-batch');
      if(renameBtn){
        if(curBatch && curBatch !== '__none__'){
          renameBtn.style.display = 'inline-flex';
          renameBtn.textContent = `✏️ Rename "${curBatch}"`;
          renameBtn.title = `Rename batch "${curBatch}"`;
        } else if(curBatch === '__none__'){
          renameBtn.style.display = 'inline-flex';
          renameBtn.textContent = `🏷️ Assign Batch Name`;
          renameBtn.title = `Assign a batch name to all unassigned bills`;
        } else {
          renameBtn.style.display = 'none';
        }
      }
      const lockBtn = document.getElementById('btn-lock-hospital-batch');
      if(lockBtn) app.ui.applyBatchLockButton(lockBtn, 'hospital', curBatch);
      const allFiltered=app.ui.getFiltered(app.state.bills,'hospital-cleared');
      const filtered=allFiltered.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared');
      const total=filtered.reduce((s,e)=>s+(Number(e.amount)||0),0);
      const totEl=document.getElementById('total-hospital-cleared'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      const navBadge=document.getElementById('sidebar-hospital-cleared-badge'); if(navBadge) navBadge.textContent=filtered.length;
      if(!filtered.length){
        const f=app.ui.filters['hospital-cleared']; const isF=f && (f.search||f.from||f.to||f.head||f.batch);
        list.innerHTML=`<tr><td colspan="9" class="text-center text-muted">${isF?'No records match filter.':'No cleared hospital bills yet. Clear bills from Hospital Bills via ✓.'}</td></tr>`;
        try{ app.ui.updateHospitalClearedBar(); }catch(e){}
        return;
      }
      const pageMeta = app.ui.sliceList('hospital-cleared', filtered);
      list.innerHTML = pageMeta.items.map(bill=>{
        const isDirect=!bill.slipId;
        const note=isDirect?'Direct':'From Slip';
        const headTxt=app.ui.escapeHTML(bill.head||bill.category||'-');
        const isSel=app.ui.selectedHospitalCleared && app.ui.selectedHospitalCleared.has(bill.id);
        const batchHtml = bill.clearBatch
          ? `<span class="batch-badge" style="font-size:0.75rem;padding:3px 8px;border-radius:6px;">${app.ui.isBillLocked(bill) ? '🔒 ' : ''}${app.ui.escapeHTML(bill.clearBatch)}</span>`
          : `<span class="batch-badge-unassigned" style="font-size:0.75rem;padding:3px 8px;border-radius:6px;">No Batch</span>`;
        return `<tr class="${isSel?'row-selected':''}">
          <td class="text-center" onclick="event.stopPropagation()"><input type="checkbox" class="row-check" ${isSel?'checked':''} onchange="app.ui.toggleHospitalClearedSelect(${bill.id},this.checked)" title="Select to export to Bill Payment Form"></td>
          <td class="num-val" style="white-space:nowrap">${app.ui.formatDate(bill.date)}</td>
          <td class="num-val text-bold font-mono">${app.ui.escapeHTML(bill.billNumber)}<span class="text-muted text-xs block font-normal" style="display:block;font-size:0.72rem;font-weight:normal;margin-top:2px;">${note}</span></td>
          <td style="font-weight:600;">${app.ui.escapeHTML(bill.vendor)}</td>
          <td><span class="source-tag" style="font-size:0.75rem;padding:3px 8px;border-radius:6px;white-space:normal">${headTxt}</span></td>
          <td class="num-val text-right text-bold text-error" style="font-size:0.92rem;">-${app.ui.formatCurrency(bill.amount)}</td>
          <td class="text-center">${batchHtml}</td>
          <td style="font-size:0.84rem;color:var(--text-muted);">${app.ui.escapeHTML(bill.remarks||'-')}</td>
          <td class="text-center"><div class="bill-actions"><button type="button" class="bill-act undo" title="Move back to Hospital Bills" onclick="app.ui.undoHospitalClear(${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg></button><button type="button" class="bill-act move" title="Move to another batch" onclick="app.ui.openMoveBillBatchModal(${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg></button><button type="button" class="bill-act" title="Edit" onclick="app.ui.initiateEdit('bills', ${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button><button type="button" class="bill-act del" title="Delete" onclick="app.db.promptDelete('bills', ${bill.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button></div></td>
        </tr>`;
      }).join('') + app.ui.pagerHTML('hospital-cleared', pageMeta, 9);
      try{ app.ui.updateHospitalClearedBar(); }catch(e){}
    },

    openAccountsModal() {
      document.getElementById('edit-accounts-id').value = '';
      document.getElementById('dialog-accounts-title').innerText = 'Send To Accounts Department';
      document.getElementById('btn-accounts-save').innerText = 'Send to Accounts';
      
      document.getElementById('accounts-date').value = new Date().toISOString().split('T')[0];
      document.getElementById('accounts-bill-type').value = '';
      document.getElementById('accounts-amount').value = '';
      document.getElementById('accounts-ref').value = '';
      document.getElementById('accounts-remarks').value = '';

      app.ui.calculateAccountsBatch();
      app.ui.openModal('dialog-accounts-add');
    },

    calculateAccountsBatch() {
      const type = document.getElementById('accounts-bill-type').value;
      const amountInput = document.getElementById('accounts-amount');
      const submitBtn = document.getElementById('btn-accounts-save');
      
      if (!type) {
        document.getElementById('accounts-pending-amount').innerText = app.ui.formatCurrency(0);
        amountInput.value = '';
        amountInput.max = 0;
        submitBtn.disabled = true;
        return;
      }
      
      let maxAvailable = type === 'advance' ? app.state.advanceAvailableToSend : app.state.hospitalAvailableToSend;
      const editId = document.getElementById('edit-accounts-id').value;
      
      if (editId && app.attachments.activeViewedRecord && app.attachments.activeViewedRecord.billType === type) {
        maxAvailable += app.attachments.activeViewedRecord.amount;
      }
      
      document.getElementById('accounts-pending-amount').innerText = app.ui.formatCurrency(maxAvailable);
      amountInput.max = maxAvailable;
      
      if (maxAvailable > 0) {
        if (!editId) {
          amountInput.value = maxAvailable;
        } else if (app.attachments.activeViewedRecord && app.attachments.activeViewedRecord.billType !== type) {
          amountInput.value = maxAvailable;
        } else if (app.attachments.activeViewedRecord && app.attachments.activeViewedRecord.billType === type) {
          amountInput.value = app.attachments.activeViewedRecord.amount;
        }
        submitBtn.disabled = false;
      } else {
        amountInput.value = '';
        submitBtn.disabled = editId ? false : true;
      }
    },

    renderAccountsTable() {
      const list = document.getElementById('list-accounts');
      if (!list) return;
      list.innerHTML = '';
      const filtered = app.ui.getFiltered(app.state.accountsRegister,'accounts');
      const total = filtered.reduce((s,e)=>s+e.amount,0);
      const totEl=document.getElementById('total-accounts'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      if(!filtered.length){
        const f=app.ui.filters.accounts; const isF=f.search||f.from||f.to;
        list.innerHTML=`<tr><td colspan="6" class="text-center text-muted">${isF?'No records match filter.':'No batches sent to accounts.'}</td></tr>`;
        return;
      }
      list.innerHTML = filtered.map(acc => {
        const typeBadge = acc.billType === 'advance' 
          ? `<span class="badge badge-primary">Advance</span>` 
          : `<span class="badge badge-secondary">Hospital</span>`;
          
        return `
          <tr>
            <td>${app.ui.formatDate(acc.dateSent)}</td>
            <td>${typeBadge}</td>
            <td class="num-val text-right font-bold">${app.ui.formatCurrency(acc.amount)}</td>
            <td>${app.ui.escapeHTML(acc.referenceNo || '-')}</td>
            <td>${app.ui.escapeHTML(acc.remarks || '-')}</td>
            <td class="text-center">
              <div class="flex gap-2 justify-center">
                <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('accounts_register', ${acc.id})">
                  Edit
                </button>
                <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('accounts_register', ${acc.id})">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/></svg>
                </button>
              </div>
            </td>
          </tr>
        `;
      }).join('');
    },

    renderTransfersTable() {
      const list = document.getElementById('list-transfers');
      if(!list) return;
      const filtered = app.ui.getFiltered(app.state.transfers,'transfers');
      const total = filtered.reduce((s,e)=>s+e.amount,0);
      const totEl=document.getElementById('total-transfers'); if(totEl) totEl.textContent=`Total: ${app.ui.formatCurrency(total)} (${filtered.length})`;
      if(!filtered.length){
        const f=app.ui.filters.transfers; const isF=f.search||f.from||f.to;
        list.innerHTML=`<tr><td colspan="5" class="text-center text-muted">${isF?'No records match filter.':'No transfers recorded.'}</td></tr>`;
        return;
      }
      list.innerHTML = filtered.map(trans => {
        const typeLabel = trans.type === 'amanat' ? 'Amanat Noor Hospital' : 'Imprest Noor Hospital';
        return `
          <tr>
            <td class="num-val">${app.ui.formatDate(trans.date)}</td>
            <td class="text-bold">${typeLabel}</td>
            <td class="num-val text-right text-bold text-success">${app.ui.formatCurrency(trans.amount)}</td>
            <td>${trans.remarks}</td>
            <td class="text-center">
              <div class="flex gap-2 justify-center">
                <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('transfers', ${trans.id})">
                  Edit
                </button>
                <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('transfers', ${trans.id})">
                  Delete
                </button>
              </div>
            </td>
          </tr>
        `;
      }).join('');
    },

    renderBalanceSheet() {
      // Set date display
      const bsDateEl = document.getElementById('balance-sheet-date-display');
      if (bsDateEl) {
        bsDateEl.innerText = `As on: ${app.ui.formatDate(new Date().toISOString().split('T')[0])}`;
      }
      
      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerText = app.ui.formatCurrency(val);
      };

      // Update values
      setVal('bs-advance-cash', app.state.advanceCashAvailable);
      setVal('bs-hospital-cash', app.state.hospitalCashAvailable);
      setVal('bs-total-cash', app.state.totalCashWithMe);

      setVal('bs-advance-bills', app.state.advanceBillsPending);
      setVal('bs-hospital-bills', app.state.hospitalBillsPending);
      setVal('bs-total-pending', app.state.totalPendingBills);

      setVal('bs-amanat', app.state.amanatReceived);
      setVal('bs-imprest', app.state.imprestReceived);
      setVal('bs-total-transferred', app.state.totalTransferred);

      setVal('bs-summary-cash', app.state.totalCashWithMe);
      setVal('bs-summary-pending', app.state.totalPendingBills);
      setVal('bs-summary-transferred', app.state.totalTransferred);

      // Render comprehensive detailed statement table
      if (app.reports && app.reports.renderBalanceSheetStatementTable) {
        app.reports.renderBalanceSheetStatementTable();
      }
    },

    /**
     * Interactive Chart Mode Switcher for Treasury Analytics
     */
    switchChartMode(mode) {
      if (!['solvency', 'flow', 'dept'].includes(mode)) mode = 'solvency';
      app.charts.currentMode = mode;

      // Update active state on mode buttons
      document.querySelectorAll('.chart-mode-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
      });

      // Destroy and rebuild chart smoothly
      if (app.charts.position) {
        app.charts.position.destroy();
        app.charts.position = null;
      }
      app.ui.renderCharts();
    },

    /**
     * Renders World-Class Executive Financial Intelligence & Analytics Suite
     * Supports: Multi-mode Treasury Analytics, Canvas Linear Gradients, Mini KPI ribbon,
     * Donut Expense Head Breakdown with Live Glass Center and Interactive Progress Rows.
     */
    renderCharts() {
      const dashPanel = document.getElementById('panel-dashboard');
      if (!dashPanel || !dashPanel.classList.contains('active')) {
        return;
      }

      const setText = (id, txt) => {
        const el = document.getElementById(id);
        if (el) el.textContent = txt;
      };

      const rawVal = (val) => Math.round((Number(val) || 0) * 100) / 100;

      // Format numbers with K/L/Cr for charts
      const formatK = (val) => {
        const abs = Math.abs(val);
        if (abs >= 10000000) return (val / 10000000).toFixed(1) + 'Cr';
        if (abs >= 100000) return (val / 100000).toFixed(1) + 'L';
        if (abs >= 1000) return (val / 1000).toFixed(1) + 'k';
        return val.toLocaleString('en-IN');
      };

      // 1. Calculate and update Mini KPI Ribbon in Card 1
      const liquidCash = (Number(app.state.advanceCashAvailable) || 0) + (Number(app.state.hospitalCashAvailable) || 0);
      const pendingBills = (Number(app.state.advanceBillsPending) || 0) + (Number(app.state.hospitalBillsPending) || 0);
      const totalTurnover = (Number(app.state.totalAdvanceCashReceived) || 0) + (Number(app.state.totalHospitalCashCollected) || 0);

      let ratioText = '0.0%';
      if (liquidCash > 0) {
        ratioText = ((pendingBills / liquidCash) * 100).toFixed(1) + '%';
      } else if (pendingBills > 0) {
        ratioText = '100+ %';
      }

      setText('chart-kpi-liquid', app.ui.formatCurrency(liquidCash));
      setText('chart-kpi-ratio', ratioText);
      setText('chart-kpi-turnover', app.ui.formatCurrency(totalTurnover));

      const ratioSubEl = document.getElementById('chart-kpi-ratio-sub');
      if (ratioSubEl) {
        if (pendingBills > liquidCash && liquidCash > 0) {
          ratioSubEl.textContent = 'Float Deficit Detected';
          ratioSubEl.style.color = 'var(--error)';
        } else if (pendingBills === 0) {
          ratioSubEl.textContent = 'Zero Unpaid Liabilities';
          ratioSubEl.style.color = 'var(--success)';
        } else {
          ratioSubEl.textContent = 'Healthy Float Coverage';
          ratioSubEl.style.color = 'var(--text-muted)';
        }
      }

      // 2. Extract theme styling
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      const styles = window.getComputedStyle(document.documentElement);
      const textColor = isDark ? '#f1f5f9' : '#0f172a';
      const mutedColor = isDark ? '#94a3b8' : '#64748b';
      const gridColor = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.06)';
      const fontFamily = styles.getPropertyValue('--font-sans').trim() || "'Plus Jakarta Sans', sans-serif";

      // Reusable modern tooltip configuration
      const customTooltip = {
        backgroundColor: isDark ? 'rgba(15, 23, 42, 0.94)' : 'rgba(255, 255, 255, 0.97)',
        titleColor: isDark ? '#ffffff' : '#0f172a',
        bodyColor: isDark ? '#cbd5e1' : '#334155',
        borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)',
        borderWidth: 1,
        padding: 11,
        cornerRadius: 8,
        boxPadding: 6,
        usePointStyle: true,
        callbacks: {
          label: function(context) {
            const val = Number(context.raw) || 0;
            const prefix = context.dataset.label ? context.dataset.label + ': ' : '';
            return ' ' + prefix + '₹' + val.toLocaleString('en-IN', { minimumFractionDigits: 2 });
          }
        }
      };

      // Check if Chart.js is available
      const hasChartJs = typeof Chart !== 'undefined';
      const primaryCanvas = document.getElementById('chart-financial-position');
      const fallbackDiv = document.getElementById('fallback-financial-position');
      const legendContainer = document.getElementById('chart-primary-legend');

      if (!primaryCanvas && app.charts.position) {
        try { app.charts.position.destroy(); } catch (_) {}
        app.charts.position = null;
      }

      if (hasChartJs && primaryCanvas) {
        primaryCanvas.classList.remove('hidden');
        if (fallbackDiv) fallbackDiv.classList.add('hidden');

        const ctx = primaryCanvas.getContext('2d');
        const makeGradient = (c1, c2) => {
          const grad = ctx.createLinearGradient(0, 0, 0, 300);
          grad.addColorStop(0, c1);
          grad.addColorStop(1, c2);
          return grad;
        };

        const currentMode = app.charts.currentMode || 'solvency';
        let chartConfig;
        let insightChips = [];

        if (currentMode === 'flow') {
          // Inflow vs Outflow
          const fAdv = rawVal(app.state.totalAdvanceCashReceived);
          const fHosp = rawVal(app.state.totalHospitalCashCollected);
          const fCleared = rawVal(app.state.totalBillsApproved);
          const fTransferred = rawVal(app.state.totalTransferred);

          const gradPurple = makeGradient('#8b5cf6', '#6d28d9');
          const gradCyan = makeGradient('#06b6d4', '#0e7490');
          const gradAmber = makeGradient('#f59e0b', '#d97706');
          const gradGreen = makeGradient('#10b981', '#059669');

          chartConfig = {
            type: 'bar',
            data: {
              labels: ['Advance Inflow', 'Hospital Collections', 'Cleared Bills', 'Transfers / Returned'],
              datasets: [{
                label: 'Cash Flow',
                data: [fAdv, fHosp, fCleared, fTransferred],
                backgroundColor: [gradPurple, gradCyan, gradAmber, gradGreen],
                borderColor: ['#8b5cf6', '#06b6d4', '#f59e0b', '#10b981'],
                borderWidth: 1.5,
                borderRadius: 8,
                borderSkipped: false,
                maxBarThickness: 52
              }]
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              plugins: {
                legend: { display: false },
                tooltip: customTooltip
              },
              scales: {
                x: {
                  grid: { display: false },
                  ticks: { color: mutedColor, font: { family: fontFamily, size: 10, weight: '700' } }
                },
                y: {
                  grid: { color: gridColor, borderDash: [4, 4] },
                  ticks: {
                    color: mutedColor,
                    font: { family: fontFamily, size: 10 },
                    callback: (v) => '₹' + formatK(v)
                  }
                }
              }
            }
          };

          insightChips = [
            { label: 'Adv Inflow', val: fAdv, color: '#8b5cf6', note: 'Float Received' },
            { label: 'Hospital Col', val: fHosp, color: '#06b6d4', note: 'OPD/IPD Receipts' },
            { label: 'Cleared Bills', val: fCleared, color: '#f59e0b', note: 'Vouchers Paid' },
            { label: 'Transferred', val: fTransferred, color: '#10b981', note: 'Deposited/Returned' }
          ];

        } else if (currentMode === 'dept') {
          // Department-wise Comparison
          const dLiquid = [rawVal(app.state.advanceCashAvailable), rawVal(app.state.hospitalCashAvailable)];
          const dPending = [rawVal(app.state.advanceBillsPending), rawVal(app.state.hospitalBillsPending)];
          const dGross = [rawVal(app.state.totalAdvanceCashReceived), rawVal(app.state.totalHospitalCashCollected)];

          const gradEmerald = makeGradient('#10b981', '#059669');
          const gradRose = makeGradient('#f43f5e', '#be123c');
          const gradIndigo = makeGradient('#6366f1', '#4338ca');

          chartConfig = {
            type: 'bar',
            data: {
              labels: ['Muhasib Department', 'Hospital Department'],
              datasets: [
                {
                  label: 'Liquid Cash',
                  data: dLiquid,
                  backgroundColor: gradEmerald,
                  borderColor: '#10b981',
                  borderWidth: 1.5,
                  borderRadius: 8,
                  borderSkipped: false,
                  maxBarThickness: 38
                },
                {
                  label: 'Pending Liabilities',
                  data: dPending,
                  backgroundColor: gradRose,
                  borderColor: '#f43f5e',
                  borderWidth: 1.5,
                  borderRadius: 8,
                  borderSkipped: false,
                  maxBarThickness: 38
                },
                {
                  label: 'Gross Inflow',
                  data: dGross,
                  backgroundColor: gradIndigo,
                  borderColor: '#6366f1',
                  borderWidth: 1.5,
                  borderRadius: 8,
                  borderSkipped: false,
                  maxBarThickness: 38
                }
              ]
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              plugins: {
                legend: {
                  display: true,
                  position: 'top',
                  align: 'end',
                  labels: {
                    color: textColor,
                    font: { family: fontFamily, size: 10, weight: '700' },
                    boxWidth: 9,
                    boxHeight: 9,
                    usePointStyle: true,
                    pointStyle: 'circle',
                    padding: 12
                  }
                },
                tooltip: customTooltip
              },
              scales: {
                x: {
                  grid: { display: false },
                  ticks: { color: textColor, font: { family: fontFamily, size: 11, weight: '800' } }
                },
                y: {
                  grid: { color: gridColor, borderDash: [4, 4] },
                  ticks: {
                    color: mutedColor,
                    font: { family: fontFamily, size: 10 },
                    callback: (v) => '₹' + formatK(v)
                  }
                }
              }
            }
          };

          insightChips = [
            { label: 'Muhasib Balance', val: dLiquid[0], color: '#10b981', note: 'Float In Hand' },
            { label: 'Hospital Balance', val: dLiquid[1], color: '#10b981', note: 'Cash In Hand' },
            { label: 'Muhasib Bills', val: dPending[0], color: '#f43f5e', note: 'Unpaid' },
            { label: 'Hospital Bills', val: dPending[1], color: '#f43f5e', note: 'Unpaid' }
          ];

        } else {
          // Default: Solvency & Liquidity Position
          const sMuhasibCash = rawVal(app.state.advanceCashAvailable);
          const sHospCash = rawVal(app.state.hospitalCashAvailable);
          const sMuhasibPend = rawVal(app.state.advanceBillsPending);
          const sHospPend = rawVal(app.state.hospitalBillsPending);

          const gradEmerald = makeGradient('#10b981', '#059669');
          const gradSky = makeGradient('#0ea5e9', '#0284c7');
          const gradAmber = makeGradient('#f59e0b', '#d97706');
          const gradRose = makeGradient('#ef4444', '#dc2626');

          chartConfig = {
            type: 'bar',
            data: {
              labels: ['Muhasib Liquid Cash', 'Hospital Liquid Cash', 'Muhasib Pending Bills', 'Hospital Pending Bills'],
              datasets: [{
                label: 'Treasury Position',
                data: [sMuhasibCash, sHospCash, sMuhasibPend, sHospPend],
                backgroundColor: [gradEmerald, gradSky, gradAmber, gradRose],
                borderColor: ['#10b981', '#0ea5e9', '#f59e0b', '#ef4444'],
                borderWidth: 1.5,
                borderRadius: 8,
                borderSkipped: false,
                maxBarThickness: 52
              }]
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              plugins: {
                legend: { display: false },
                tooltip: customTooltip
              },
              scales: {
                x: {
                  grid: { display: false },
                  ticks: { color: mutedColor, font: { family: fontFamily, size: 10, weight: '700' } }
                },
                y: {
                  grid: { color: gridColor, borderDash: [4, 4] },
                  ticks: {
                    color: mutedColor,
                    font: { family: fontFamily, size: 10 },
                    callback: (v) => '₹' + formatK(v)
                  }
                }
              }
            }
          };

          insightChips = [
            { label: 'Muhasib Cash', val: sMuhasibCash, color: '#10b981', note: 'Liquid Float' },
            { label: 'Hospital Cash', val: sHospCash, color: '#0ea5e9', note: 'Cash in Hand' },
            { label: 'Muhasib Pending', val: sMuhasibPend, color: '#f59e0b', note: 'Unpaid Bills' },
            { label: 'Hospital Pending', val: sHospPend, color: '#ef4444', note: 'Active Liabilities' }
          ];
        }

        // Render or update Primary Chart
        if (app.charts.position) {
          app.charts.position.destroy();
          app.charts.position = null;
        }
        app.charts.position = new Chart(ctx, chartConfig);

        // Render dynamic micro-legend chips
        if (legendContainer) {
          legendContainer.innerHTML = insightChips.map(c => `
            <div class="chart-insight-chip">
              <span class="chart-insight-dot" style="background:${c.color}; box-shadow: 0 0 6px ${c.color}80;"></span>
              <span>${c.label}:</span>
              <strong style="font-family:var(--font-mono); font-weight:800;">₹${c.val.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
              <span style="font-size:0.68rem; opacity:0.65; margin-left:2px;">(${c.note})</span>
            </div>
          `).join('');
        }

      } else if (fallbackDiv) {
        // Fallback if Chart.js is offline
        if (primaryCanvas) primaryCanvas.classList.add('hidden');
        fallbackDiv.classList.remove('hidden');
        const maxVal = Math.max(
          rawVal(app.state.advanceCashAvailable),
          rawVal(app.state.hospitalCashAvailable),
          rawVal(app.state.advanceBillsPending),
          rawVal(app.state.hospitalBillsPending),
          1
        );
        const getPct = (v) => Math.min(100, Math.max(5, (v / maxVal) * 100)) + '%';
        const fmt = (v) => '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 2 });
        fallbackDiv.innerHTML = `
          <div class="fallback-bar-list" style="width:100%; padding: 12px;">
            <div class="fallback-bar-item"><div class="fallback-bar-info"><span>Muhasib Cash</span><strong>${fmt(rawVal(app.state.advanceCashAvailable))}</strong></div><div class="fallback-bar-track"><div class="fallback-bar-fill" style="width:${getPct(rawVal(app.state.advanceCashAvailable))}; background:#10b981;"></div></div></div>
            <div class="fallback-bar-item"><div class="fallback-bar-info"><span>Hospital Cash</span><strong>${fmt(rawVal(app.state.hospitalCashAvailable))}</strong></div><div class="fallback-bar-track"><div class="fallback-bar-fill" style="width:${getPct(rawVal(app.state.hospitalCashAvailable))}; background:#0ea5e9;"></div></div></div>
            <div class="fallback-bar-item"><div class="fallback-bar-info"><span>Muhasib Pending</span><strong>${fmt(rawVal(app.state.advanceBillsPending))}</strong></div><div class="fallback-bar-track"><div class="fallback-bar-fill" style="width:${getPct(rawVal(app.state.advanceBillsPending))}; background:#f59e0b;"></div></div></div>
            <div class="fallback-bar-item"><div class="fallback-bar-info"><span>Hospital Pending</span><strong>${fmt(rawVal(app.state.hospitalBillsPending))}</strong></div><div class="fallback-bar-track"><div class="fallback-bar-fill" style="width:${getPct(rawVal(app.state.hospitalBillsPending))}; background:#ef4444;"></div></div></div>
          </div>
        `;
      }

      // 3. Card 2: Executive Capital Allocation & Expense Heads Donut Chart (if present in DOM)
      const donutCanvas = document.getElementById('chart-expense-donut');
      const donutBreakdownEl = document.getElementById('donut-heads-breakdown');

      if (donutCanvas || donutBreakdownEl) {
        // Aggregate spend by Head from all bills
        const bills = Array.isArray(app.state.bills) ? app.state.bills : [];
      const headMap = {};
      let totalExpenseAmount = 0;
      let validBillCount = 0;

      bills.forEach(b => {
        const amt = Number(b.amount) || 0;
        if (amt > 0) {
          const h = (b.head || b.category || 'General Expense').trim() || 'General Expense';
          headMap[h] = (headMap[h] || 0) + amt;
          totalExpenseAmount += amt;
          validBillCount++;
        }
      });

      // Update Center Badge
      setText('donut-center-total', app.ui.formatCurrency(totalExpenseAmount));
      setText('donut-center-count', `${validBillCount} Bills`);

      // Sort heads descending
      const sortedHeads = Object.keys(headMap)
        .map(h => ({ head: h, amount: headMap[h] }))
        .sort((a, b) => b.amount - a.amount);

      let topHeads = sortedHeads.slice(0, 4);
      const remainingAmount = sortedHeads.slice(4).reduce((sum, item) => sum + item.amount, 0);
      if (remainingAmount > 0) {
        topHeads.push({ head: 'Other Heads', amount: remainingAmount });
      }

      const donutPalette = [
        '#8b5cf6', // Electric Violet
        '#06b6d4', // Vivid Cyan
        '#f59e0b', // Radiant Amber
        '#ec4899', // Hot Pink
        '#10b981', // Emerald
        '#64748b'  // Muted Slate
      ];

      if (hasChartJs && donutCanvas) {
        if (app.charts.donut) {
          app.charts.donut.destroy();
          app.charts.donut = null;
        }

        const donutLabels = topHeads.length ? topHeads.map(h => h.head) : ['No Expenses'];
        const donutData = topHeads.length ? topHeads.map(h => h.amount) : [1];
        const donutBg = topHeads.length ? donutPalette.slice(0, topHeads.length) : [isDark ? '#334155' : '#e2e8f0'];

        const ctxDonut = donutCanvas.getContext('2d');
        app.charts.donut = new Chart(ctxDonut, {
          type: 'doughnut',
          data: {
            labels: donutLabels,
            datasets: [{
              data: donutData,
              backgroundColor: donutBg,
              borderColor: isDark ? '#0f172a' : '#ffffff',
              borderWidth: 2.5,
              hoverOffset: 6
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '72%',
            plugins: {
              legend: { display: false },
              tooltip: {
                ...customTooltip,
                callbacks: {
                  label: function(context) {
                    if (!totalExpenseAmount) return ' No expense data';
                    const pct = totalExpenseAmount > 0 ? ((context.raw / totalExpenseAmount) * 100).toFixed(1) + '%' : '0%';
                    return ' ' + context.label + ': ₹' + Number(context.raw).toLocaleString('en-IN', { minimumFractionDigits: 2 }) + ' (' + pct + ')';
                  }
                }
              }
            }
          }
        });
      }

      // Render Donut Progress Rows
      if (donutBreakdownEl) {
        if (!topHeads.length) {
          donutBreakdownEl.innerHTML = `
            <div style="text-align:center; font-size:0.75rem; color:var(--text-muted); padding:1rem 0;">
              No expense head data recorded yet
            </div>
          `;
        } else {
          donutBreakdownEl.innerHTML = topHeads.map((item, idx) => {
            const pct = totalExpenseAmount > 0 ? ((item.amount / totalExpenseAmount) * 100).toFixed(1) : '0';
            const color = donutPalette[idx % donutPalette.length];
            return `
              <div class="donut-head-row">
                <div class="donut-head-top">
                  <span class="donut-head-name">
                    <span class="donut-head-dot" style="background-color: ${color}; box-shadow: 0 0 6px ${color}80;"></span>
                    <span>${app.ui.escapeHTML(item.head)}</span>
                    <span style="font-size:0.68rem; opacity:0.75; font-family:var(--font-mono); font-weight:700;">${pct}%</span>
                  </span>
                  <span class="donut-head-amt">₹${item.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                </div>
                <div class="donut-head-track">
                  <div class="donut-head-fill" style="width: ${pct}%; background: linear-gradient(90deg, ${color}, ${color}cc);"></div>
                </div>
              </div>
            `;
          }).join('');
        }
      }
      }
    }
  },

  // ==========================================
  // VENDOR DIRECTORY & MANAGEMENT
  // ==========================================
  vendors: {
    _returnContext: null,

    getDeletedVendors() {
      try {
        return JSON.parse(localStorage.getItem('noor_deleted_vendors_v1') || '[]');
      } catch (_) {
        return [];
      }
    },

    markVendorDeleted(name) {
      if (!name) return;
      const norm = String(name).trim().toLowerCase();
      const list = app.vendors.getDeletedVendors();
      if (!list.includes(norm)) {
        list.push(norm);
        try { localStorage.setItem('noor_deleted_vendors_v1', JSON.stringify(list)); } catch (_) {}
      }
    },

    unmarkVendorDeleted(name) {
      if (!name) return;
      const norm = String(name).trim().toLowerCase();
      let list = app.vendors.getDeletedVendors();
      if (list.includes(norm)) {
        list = list.filter(n => n !== norm);
        try { localStorage.setItem('noor_deleted_vendors_v1', JSON.stringify(list)); } catch (_) {}
      }
    },

    isVendorDeleted(name) {
      if (!name) return false;
      const norm = String(name).trim().toLowerCase();
      return app.vendors.getDeletedVendors().includes(norm);
    },

    getUniqueVendors() {
      const uniqueMap = new Map();
      (app.state.vendors || []).forEach(v => {
        if (!v || !v.name) return;
        const norm = String(v.name).trim().toLowerCase();
        if (!norm) return;
        if (app.vendors.isVendorDeleted && app.vendors.isVendorDeleted(norm)) return;
        if (!uniqueMap.has(norm)) {
          uniqueMap.set(norm, { ...v, name: v.name.trim() });
        } else {
          const existing = uniqueMap.get(norm);
          if (!existing.phone && v.phone) existing.phone = v.phone;
          if (!existing.vendorCode && (v.vendorCode || v.code)) existing.vendorCode = v.vendorCode || v.code;
          if ((!existing.category || existing.category === 'General') && v.category && v.category !== 'General') existing.category = v.category;
          if ((!existing.remarks || existing.remarks.includes('Auto-migrated')) && v.remarks && !v.remarks.includes('Auto-migrated')) {
            existing.remarks = v.remarks;
          }
        }
      });
      return Array.from(uniqueMap.values());
    },

    getVendorCodeByName(vendorName) {
      if (!vendorName) return '';
      const norm = String(vendorName).trim().toLowerCase();
      if (!norm) return '';
      const found = (app.state.vendors || []).find(v => String(v.name || '').trim().toLowerCase() === norm);
      return found ? String(found.vendorCode || found.code || '').trim() : '';
    },

    openAddVendorModal(initialName = '', returnContext = null) {
      app.vendors._returnContext = returnContext;
      const form = document.getElementById('form-vendor-add');
      if (form) form.reset();
      const editId = document.getElementById('edit-vendor-id');
      if (editId) editId.value = '';
      const title = document.getElementById('dialog-vendor-title');
      if (title) title.innerText = 'Add New Vendor';
      const btn = document.getElementById('btn-save-vendor');
      if (btn) btn.innerText = 'Save Vendor';
      const nameInput = document.getElementById('vendor-name');
      if (nameInput) {
        nameInput.value = initialName || '';
        nameInput.style.borderColor = '';
      }
      const errEl = document.getElementById('vendor-name-error');
      if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
      const codeInput = document.getElementById('vendor-code');
      if (codeInput) codeInput.value = '';
      app.ui.openModal('dialog-vendor-add');
      setTimeout(() => {
        if (nameInput) nameInput.focus();
      }, 120);
    },

    async initiateEdit(id) {
      const vendor = (app.state.vendors || []).find(v => String(v.id) === String(id));
      if (!vendor) {
        app.ui.showToast('Vendor not found.', 'error');
        return;
      }
      app.vendors._returnContext = null;
      document.getElementById('edit-vendor-id').value = vendor.id;
      document.getElementById('dialog-vendor-title').innerText = 'Edit Vendor Details';
      const btn = document.getElementById('btn-save-vendor');
      if (btn) btn.innerText = 'Update Vendor';
      const nameInput = document.getElementById('vendor-name');
      if (nameInput) {
        nameInput.value = vendor.name || '';
        nameInput.style.borderColor = '';
      }
      const errEl = document.getElementById('vendor-name-error');
      if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
      const vcEl = document.getElementById('vendor-code');
      if (vcEl) vcEl.value = vendor.vendorCode || vendor.code || '';
      document.getElementById('vendor-category-input').value = vendor.category || 'General';
      document.getElementById('vendor-phone').value = vendor.phone || '';
      document.getElementById('vendor-remarks').value = vendor.remarks || '';
      app.ui.openModal('dialog-vendor-add');
    },

    async saveVendor(formData) {
      const name = (formData.name || '').trim();
      if (!name) {
        app.ui.showToast('Vendor name is required.', 'warning');
        return false;
      }
      // If user is intentionally creating or updating this vendor, unmark it from deleted list
      app.vendors.unmarkVendorDeleted(name);
      const editId = formData.id ? String(formData.id).trim() : null;
      const vendorCode = (formData.vendorCode || '').trim();

      const normName = name.toLowerCase();

      // Case-insensitive duplicate check against ALL vendors (raw + clean)
      const cleanList = app.vendors.getUniqueVendors();
      const duplicate = (app.state.vendors || []).find(v => {
        if (!v || !v.name) return false;
        const vNorm = String(v.name).trim().toLowerCase();
        const vId = v.id != null ? String(v.id).trim() : '';
        return vNorm === normName && (!editId || vId !== editId);
      }) || cleanList.find(v => {
        if (!v || !v.name) return false;
        const vNorm = String(v.name).trim().toLowerCase();
        const vId = v.id != null ? String(v.id).trim() : '';
        return vNorm === normName && (!editId || vId !== editId);
      });

      if (duplicate) {
        app.ui.showToast(`Duplicate Vendor Error: A vendor named "${duplicate.name || name}" is already registered! Duplicate names are not allowed.`, 'error');
        const nameInput = document.getElementById('vendor-name');
        if (nameInput) {
          nameInput.focus();
          nameInput.style.borderColor = 'var(--error)';
        }
        const errEl = document.getElementById('vendor-name-error');
        if (errEl) {
          errEl.textContent = `⚠️ Duplicate Error: A vendor with the name "${duplicate.name || name}" is already registered!`;
          errEl.style.display = 'block';
        }
        return false;
      }
      if (vendorCode) {
        const dupCode = cleanList.find(v => {
          const vCode = String(v.vendorCode || v.code || '').trim().toLowerCase();
          const vId = v.id != null ? String(v.id).trim() : '';
          return vCode === vendorCode.toLowerCase() && (!editId || vId !== editId);
        });
        if (dupCode) {
          app.ui.showToast(`Vendor ID "${vendorCode}" already used by "${dupCode.name}"!`, 'error');
          return false;
        }
      }

      if (editId) {
        const existing = (app.state.vendors || []).find(v => v.id === editId);
        const oldName = existing ? (existing.name || '').trim() : '';
        const updated = {
          ...existing,
          name: name,
          vendorCode: vendorCode,
          category: formData.category || 'General',
          phone: formData.phone || '',
          remarks: formData.remarks || '',
          updated_at: new Date().toISOString()
        };
        await app.db.put('vendors', editId, updated);
        const idx = app.state.vendors.findIndex(v => v.id === editId);
        if (idx !== -1) app.state.vendors[idx] = updated;

        // Cascade the exact vendor spelling to every past record of this vendor.
        // Always runs on update (not only when the name changed) so stale entries
        // left behind by earlier renames get repaired too.
        let touched = 0;
        {
          const norms = new Set();
          if (oldName) norms.add(oldName.toLowerCase());
          norms.add(name.trim().toLowerCase());
          const matches = (v) => norms.has((v || '').trim().toLowerCase());
          for (const b of (app.state.bills || [])) {
            if (matches(b.vendor) && b.vendor !== name) {
              b.vendor = name;
              try { await app.db.put('bills', b.id, b); touched++; } catch (_) {}
            }
          }
          for (const s of (app.state.temporarySlips || [])) {
            if (matches(s.vendor) && s.vendor !== name) {
              s.vendor = name;
              try { await app.db.put('temporary_slips', s.id, s); touched++; } catch (_) {}
            }
          }
          try {
            if (window.app && app.receipts && app.receipts.renameVendor) {
              touched += (await app.receipts.renameVendor(oldName || name, name)) || 0;
            }
          } catch (_) {}
        }

        // Merge any twin vendor rows that normalize to the new name so no duplicate can reappear after sync
        let mergedTwins = 0;
        const normNew = name.trim().toLowerCase();
        const twins = (app.state.vendors || []).filter(v =>
          v && v.id !== editId && String(v.name || '').trim().toLowerCase() === normNew
        );
        for (const t of twins) {
          if (!updated.phone && t.phone) updated.phone = t.phone;
          if ((!updated.vendorCode || updated.vendorCode === '') && (t.vendorCode || t.code)) updated.vendorCode = t.vendorCode || t.code;
          if ((!updated.category || updated.category === 'General') && t.category && t.category !== 'General') updated.category = t.category;
          if ((!updated.remarks || updated.remarks.indexOf('Auto-migrated') > -1 || updated.remarks.indexOf('Auto-created') > -1) && t.remarks && t.remarks.indexOf('Auto-migrated') === -1 && t.remarks.indexOf('Auto-created') === -1) updated.remarks = t.remarks;
          try { await app.db.delete('vendors', t.id); mergedTwins++; } catch (_) {}
        }
        if (mergedTwins) {
          try { await app.db.put('vendors', editId, updated); } catch (_) {}
          const keepIdx = app.state.vendors.findIndex(v => v.id === editId);
          if (keepIdx !== -1) app.state.vendors[keepIdx] = updated;
          app.state.vendors = (app.state.vendors || []).filter(v =>
            v && (v.id === editId || String(v.name || '').trim().toLowerCase() !== normNew)
          );
        }
        app.ui.showToast(
          mergedTwins
            ? `Vendor "${name}" updated (${touched} records, ${mergedTwins} duplicate${mergedTwins > 1 ? 's' : ''} merged).`
            : `Vendor "${name}" updated successfully!${touched ? ` (${touched} records).` : ''}`,
          'success'
        );
        // Re-render all registers from the database so updated entries show immediately
        try { if (app.syncState) await app.syncState(); } catch (_) {}
      } else {
        const newVendor = {
          name: name,
          vendorCode: vendorCode,
          category: formData.category || 'General',
          phone: formData.phone || '',
          remarks: formData.remarks || '',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
        const newId = await app.db.add('vendors', newVendor);
        newVendor.id = newId;
        app.state.vendors = (app.state.vendors || []).filter(v => (v.name || '').trim().toLowerCase() !== name.toLowerCase());
        app.state.vendors.push(newVendor);
        app.ui.showToast(`Vendor "${name}" registered successfully!`, 'success');
      }

      app.ui.closeModal('dialog-vendor-add');
      app.vendors.populateVendorDropdowns(name);
      app.vendors.renderVendorsTable();

      if (app.vendors._returnContext === 'bill') {
        const billVendorSel = document.getElementById('bill-vendor');
        if (billVendorSel) {
          billVendorSel.value = name;
          billVendorSel.dispatchEvent(new Event('change'));
        }
      } else if (app.vendors._returnContext === 'slip') {
        const slipVendorSel = document.getElementById('slip-vendor');
        if (slipVendorSel) {
          slipVendorSel.value = name;
          slipVendorSel.dispatchEvent(new Event('change'));
        }
      } else if (app.vendors._returnContext === 'receipt') {
        if (window.app && app.receipts && app.receipts.selectVendor) {
          app.receipts.selectVendor(name);
        } else {
          const rcptSel = document.getElementById('receipt-name');
          if (rcptSel) {
            rcptSel.value = name;
            rcptSel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
      }
      app.vendors._returnContext = null;

      const badge = document.getElementById('nav-vendors-badge');
      if (badge) badge.textContent = app.vendors.getUniqueVendors().length;

      return true;
    },

    async deleteVendor(id) {
      const vendor = (app.state.vendors || []).find(v => String(v.id) === String(id)) ||
                     (app.state.vendors || []).find(v => String(v.name || '').trim().toLowerCase() === String(id).trim().toLowerCase());
      if (!vendor) {
        app.ui.showToast('Vendor not found.', 'warning');
        return;
      }

      const vName = (vendor.name || '').trim().toLowerCase();
      const linkedBills = (app.state.bills || []).filter(b => (b.vendor || '').trim().toLowerCase() === vName);
      const linkedSlips = (app.state.temporarySlips || []).filter(s => (s.vendor || '').trim().toLowerCase() === vName);
      const totalCount = linkedBills.length + linkedSlips.length;

      let msg = `Are you sure you want to delete vendor "${vendor.name}"?`;
      if (totalCount > 0) {
        msg += `\n\nNotice: This vendor has ${totalCount} recorded transaction(s) (${linkedBills.length} bills, ${linkedSlips.length} slips). Existing transactions will retain this vendor name, but creating future entries will require registering the vendor again.`;
      }

      if (!confirm(msg)) return;

      try {
        // 1. Mark vendor as deleted in local storage so it will never be auto-resurrected
        app.vendors.markVendorDeleted(vendor.name);

        // 2. Find all matching local vendor records (matching ID or normalized name)
        const matchingVendors = (app.state.vendors || []).filter(v => 
          String(v.id) === String(id) || (v.name && String(v.name).trim().toLowerCase() === vName)
        );

        // 3. Delete from IndexedDB and queue sync delete for each ID
        for (const mv of matchingVendors) {
          if (mv.id != null) {
            await app.db.delete('vendors', mv.id);
          }
        }

        // 4. Clean up any other lingering entries in IndexedDB with matching name or ID
        try {
          const allLocal = await app.db.getAll('vendors');
          for (const lv of allLocal) {
            if (String(lv.id) === String(id) || (lv.name && String(lv.name).trim().toLowerCase() === vName)) {
              await app.db.delete('vendors', lv.id, true);
            }
          }
        } catch (_) {}

        // 5. Direct remote delete from Supabase by vendor name to ensure no remote twin survives
        if (app.supabase && app.supabase.isConfigured && app.supabase.isConfigured() && navigator.onLine) {
          try {
            await app.supabase.request('vendors', 'DELETE', null, { name: `ilike.${vendor.name.trim()}` });
          } catch (_) {}
        }

        // 6. Remove from state in-memory
        app.state.vendors = (app.state.vendors || []).filter(v => 
          String(v.id) !== String(id) && (!v.name || String(v.name).trim().toLowerCase() !== vName)
        );

        app.vendors.populateVendorDropdowns();
        app.vendors.renderVendorsTable();
        const badge = document.getElementById('nav-vendors-badge');
        if (badge) badge.textContent = app.vendors.getUniqueVendors().length;
        app.ui.showToast(`Vendor "${vendor.name}" deleted.`, 'info');
      } catch (err) {
        console.error(err);
        app.ui.showToast('Failed to delete vendor.', 'error');
      }
    },

    populateVendorDropdowns(selectedVendor = '') {
      const sorted = app.vendors.getUniqueVendors().sort((a,b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
      // Show ONLY the vendor name in dropdowns — vendor ID/code is not glued to it
      const optLabel = v => app.ui.escapeHTML(v.name || '');

      // 1. Bill Vendor Select
      const billSel = document.getElementById('bill-vendor');
      if (billSel) {
        const currVal = selectedVendor || billSel.value;
        billSel.innerHTML = '<option value="">-- Select Registered Vendor --</option>' +
          sorted.map(v => `<option value="${String(v.name || '').replace(/"/g, '&quot;')}">${optLabel(v)}</option>`).join('');
        if (currVal) billSel.value = currVal;
      }

      // 2. Slip Vendor Select
      const slipSel = document.getElementById('slip-vendor');
      if (slipSel) {
        const currVal = selectedVendor || slipSel.value;
        slipSel.innerHTML = '<option value="">-- Select Registered Vendor --</option>' +
          sorted.map(v => `<option value="${String(v.name || '').replace(/"/g, '&quot;')}">${optLabel(v)}</option>`).join('');
        if (currVal) slipSel.value = currVal;
      }

      // 3. Report Vendor Select
      const reportSel = document.getElementById('report-vendor-select');
      if (reportSel) {
        const currVal = reportSel.value;
        reportSel.innerHTML = '<option value="">-- All Registered Vendors --</option>' +
          sorted.map(v => `<option value="${String(v.name || '').replace(/"/g, '&quot;')}">${optLabel(v)}</option>`).join('');
        if (currVal) reportSel.value = currVal;
      }

      // 4. Split-convert rows vendor selects (open dialog me values bachate hue)
      document.querySelectorAll('.convert-split-vendor').forEach(sel => {
        const cur = selectedVendor || sel.value || '';
        sel.innerHTML = '<option value="">-- Vendor --</option>' +
          sorted.map(v => `<option value="${String(v.name || '').replace(/"/g, '&quot;')}">${optLabel(v)}</option>`).join('');
        if (cur) sel.value = cur;
      });

      // 5. Staff Advance Receipt Vendor Select & Filter
      if (window.app && app.receipts && app.receipts.populateVendorSelect) {
        app.receipts.populateVendorSelect(selectedVendor);
      } else {
        const receiptSel = document.getElementById('receipt-name');
        if (receiptSel && receiptSel.tagName === 'SELECT') {
          const currVal = selectedVendor || receiptSel.value;
          receiptSel.innerHTML = '<option value="">-- Select Registered Vendor / Staff --</option>' +
            sorted.map(v => `<option value="${String(v.name || '').replace(/"/g, '&quot;')}">${optLabel(v)}</option>`).join('') +
            '<option disabled>──────────</option>' +
            '<option value="__NEW__">➕ + Register New Vendor / Staff...</option>' +
            '<option value="__CUSTOM__">✏️ Custom / Other Name...</option>';
          if (currVal) receiptSel.value = currVal;
        }
      }

      // 6. Populate recent vendor chips in Bill & Slip entry dialogs
      try {
        // Vendor suggestions disabled per user request
        const rv1 = document.getElementById('recent-vendors');
        if (rv1) rv1.innerHTML = '';
        const rv2 = document.getElementById('recent-slip-vendors');
        if (rv2) rv2.innerHTML = '';
      } catch(e) {}

      // 7. Update sidebar badge
      const badge = document.getElementById('nav-vendors-badge');
      if (badge) badge.textContent = sorted.length;
    },

    renderVendorsTable() {
      const tbody = document.getElementById('list-vendors');
      if (!tbody) return;

      const q = (document.getElementById('search-vendors')?.value || '').trim().toLowerCase();
      const sortVal = document.getElementById('sort-vendors')?.value || 'name_asc';

      let list = app.vendors.getUniqueVendors();

      // Calculate aggregates for each vendor — one pass over bills/slips instead
      // of filtering them once per vendor (that was O(vendors × bills) and made
      // the Vendors page slow with a big ledger).
      const vendorStats = new Map();
      let totalHospVol = 0;
      let totalMuhasibVol = 0;
      let totalSpendAll = 0;

      const statsByName = new Map();
      const statFor = (name) => {
        const k = String(name || '').trim().toLowerCase();
        let s = statsByName.get(k);
        if (!s) {
          s = { hospBillsCount: 0, hospAmt: 0, muBillsCount: 0, muAmt: 0, slipsCount: 0, slipAmt: 0 };
          statsByName.set(k, s);
        }
        return s;
      };
      (app.state.bills || []).forEach(b => {
        const s = statFor(b.vendor);
        const amt = Number(b.amount) || 0;
        if (b.expenseType === 'hospital') { s.hospBillsCount++; s.hospAmt += amt; }
        else if (b.expenseType === 'advance') { s.muBillsCount++; s.muAmt += amt; }
      });
      app.getActiveTemporarySlips().forEach(sl => {
        const s = statFor(sl.vendor);
        s.slipsCount++;
        s.slipAmt += Number(sl.amount) || 0;
      });

      list.forEach(v => {
        const s = statFor(v.name);
        const totalBillsCount = s.hospBillsCount + s.muBillsCount;
        const totalBillsAmt = s.hospAmt + s.muAmt;
        const totalSpend = totalBillsAmt + s.slipAmt;

        vendorStats.set(v.id, {
          hospBillsCount: s.hospBillsCount,
          hospAmt: s.hospAmt,
          muBillsCount: s.muBillsCount,
          muAmt: s.muAmt,
          slipsCount: s.slipsCount,
          slipAmt: s.slipAmt,
          totalBillsCount,
          totalBillsAmt,
          totalSpend
        });

        totalHospVol += s.hospAmt;
        totalMuhasibVol += s.muAmt;
        totalSpendAll += totalSpend;
      });

      // Update Header Summary Elements
      const kpiBadge = document.getElementById('kpi-total-vendors-badge');
      if (kpiBadge) kpiBadge.textContent = `Total: ${list.length} Vendors`;
      const kpiTotalSpend = document.getElementById('kpi-vendors-total-spend-text');
      if (kpiTotalSpend) kpiTotalSpend.textContent = app.ui.formatCurrency(totalSpendAll);

      // Filtering (Search query on name, vendor ID, phone, remarks)
      if (q) {
        list = list.filter(v =>
          (v.name || '').toLowerCase().includes(q) ||
          String(v.vendorCode || v.code || '').toLowerCase().includes(q) ||
          (v.phone || '').toLowerCase().includes(q) ||
          (v.remarks || '').toLowerCase().includes(q)
        );
      }

      // Sorting
      list.sort((a,b) => {
        const statsA = vendorStats.get(a.id) || { totalSpend: 0, totalBillsCount: 0 };
        const statsB = vendorStats.get(b.id) || { totalSpend: 0, totalBillsCount: 0 };
        if (sortVal === 'name_asc') return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
        if (sortVal === 'name_desc') return (b.name || '').localeCompare(a.name || '', undefined, { sensitivity: 'base' });
        if (sortVal === 'spend_desc') return statsB.totalSpend - statsA.totalSpend;
        if (sortVal === 'bills_desc') return statsB.totalBillsCount - statsA.totalBillsCount;
        return 0;
      });

      if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="8" class="text-center text-muted" style="padding: 2.5rem;">No vendors found matching your criteria. Click "+ Add New Vendor" to register one.</td></tr>`;
        return;
      }

      const pageMeta = app.ui.sliceList('vendors', list);
      const rowHtml = [];
      pageMeta.items.forEach((v, idx) => {
        const stats = vendorStats.get(v.id) || { totalBillsCount: 0, totalBillsAmt: 0, slipsCount: 0, slipAmt: 0, totalSpend: 0 };
        const vCode = String(v.vendorCode || v.code || '').trim();

        rowHtml.push(`
          <tr>
            <td class="text-center font-mono text-muted text-xs" style="opacity:0.7;">${pageMeta.start + idx + 1}</td>
            <td>
              <div class="vendor-name-cell">
                <span class="vendor-name-title">${app.ui.escapeHTML(v.name)}</span>
                ${v.remarks ? `<span class="vendor-remarks-sub">${app.ui.escapeHTML(v.remarks)}</span>` : ''}
              </div>
            </td>
            <td class="font-mono text-xs" style="font-weight:700;">
              ${vCode ? app.ui.escapeHTML(vCode) : '<span class="text-muted" style="opacity:0.4">-</span>'}
            </td>
            <td class="font-mono text-xs text-muted">
              ${v.phone ? app.ui.escapeHTML(v.phone) : '<span style="opacity:0.4">-</span>'}
            </td>
            <td class="num-val text-right">
              ${stats.totalBillsCount ? `<span class="font-bold">${stats.totalBillsCount}</span> <small class="text-muted">(${app.ui.formatCurrency(stats.totalBillsAmt)})</small>` : '<span class="text-muted" style="opacity:0.4">-</span>'}
            </td>
            <td class="num-val text-right">
              ${stats.slipsCount ? `<span class="badge badge-warning" style="font-size:0.72rem;padding:2px 6px;">${stats.slipsCount} slip${stats.slipsCount > 1 ? 's' : ''} (${app.ui.formatCurrency(stats.slipAmt)})</span>` : '<span class="text-muted" style="opacity:0.4">-</span>'}
            </td>
            <td class="num-val text-right font-bold text-success" style="font-size:0.92rem;">
              ${app.ui.formatCurrency(stats.totalSpend)}
            </td>
            <td class="text-center">
              <div class="table-actions" style="justify-content:center;gap:6px">
                <button type="button" class="btn btn-secondary btn-xs" title="View Full Vendor Statement" onclick="app.vendors.viewVendorReport('${String(v.name || '').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')" style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;font-size:0.75rem;font-weight:600;">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:12px;height:12px;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>
                  <span>Statement</span>
                </button>
                <button type="button" class="btn-action-icon" title="Edit Vendor" onclick="app.vendors.initiateEdit('${v.id}')" style="width:26px;height:26px;">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                </button>
                <button type="button" class="btn-action-icon text-error" title="Delete Vendor" onclick="app.vendors.deleteVendor('${v.id}')" style="width:26px;height:26px;">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
              </div>
            </td>
          </tr>
        `);
      });
      tbody.innerHTML = rowHtml.join('') + app.ui.pagerHTML('vendors', pageMeta, 8);
    },

    viewVendorReport(vendorName) {
      app.ui.switchTab('reports');
      const rSel = document.getElementById('report-select-type');
      if (rSel) {
        rSel.value = 'vendor';
        rSel.dispatchEvent(new Event('change'));
      }
      const vSel = document.getElementById('report-vendor-select');
      if (vSel) {
        vSel.value = vendorName;
        vSel.dispatchEvent(new Event('change'));
      }
    },

    // ===== Import vendors created from the standalone Bill Payment Request Form =====
    // The standalone form has no IndexedDB access, so manually typed vendor names
    // are queued in localStorage. Import them here (deduped by name) so a vendor
    // typed in the payment form becomes a real system vendor.
    async importQueuedVendors(opts = {}) {
      const KEY = 'noor_payment_form_new_vendors';
      let queue = [];
      try { queue = JSON.parse(localStorage.getItem(KEY) || '[]') || []; } catch (_) { queue = []; }
      if (!Array.isArray(queue) || !queue.length) return 0;

      const norm = s => String(s || '').trim().toLowerCase();
      const existing = new Set((app.state.vendors || []).map(v => norm(v && v.name)));
      const imported = [];

      for (const item of queue) {
        const name = String((item && item.name) || '').trim();
        const key = norm(name);
        if (!key) continue;
        if (existing.has(key)) continue;
        if (app.vendors.isVendorDeleted && app.vendors.isVendorDeleted(key)) continue;

        const now = new Date().toISOString();
        const rec = {
          name: name,
          vendorCode: String((item && item.vendorCode) || '').trim(),
          category: 'General',
          phone: '',
          remarks: 'Auto-created from Bill Payment Request Form',
          created_at: now,
          updated_at: now
        };
        const remoteId = item ? item.remoteId : null;
        try {
          if (remoteId !== undefined && remoteId !== null && remoteId !== '') {
            // The Bill Payment Request Form already created this vendor in
            // Supabase. Mirror that remote row locally (never insert it twice).
            rec.id = remoteId;
            const twin = (app.state.vendors || []).find(v =>
              v && norm(v.name) === key && String(v.id) !== String(remoteId)
            );
            if (twin) {
              try { await app.db.delete('vendors', twin.id, true); } catch (_) {}
            }
            await app.db.put('vendors', null, rec, true);
          } else {
            const newId = await app.db.add('vendors', rec);
            rec.id = newId;
          }
          app.state.vendors = (app.state.vendors || []).filter(v => norm(v && v.name) !== key);
          app.state.vendors.push(rec);
          existing.add(key);
          imported.push(name);
        } catch (err) {
          console.warn('Could not import vendor from Bill Payment Form:', name, err);
        }
      }

      if (imported.length) {
        try { app.vendors.populateVendorDropdowns(); } catch (_) {}
        try { app.vendors.renderVendorsTable(); } catch (_) {}
        try {
          const badge = document.getElementById('nav-vendors-badge');
          if (badge) badge.textContent = app.vendors.getUniqueVendors().length;
        } catch (_) {}
        // Keep the payload the standalone form reads next time up to date
        try {
          const vendors = app.vendors.getUniqueVendors().map(v => ({
            name: (v.name || '').trim(),
            id: String(v.vendorCode || v.code || '').trim()
          })).filter(v => v.name)
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
          localStorage.setItem('noor_payment_form_vendors', JSON.stringify({ updatedAt: Date.now(), vendors }));
        } catch (_) {}
        if (!opts.silent) {
          app.ui.showToast(
            imported.length === 1
              ? `Vendor "${imported[0]}" created from the Bill Payment Form.`
              : `${imported.length} vendors created from the Bill Payment Form.`,
            'success'
          );
        }
      }

      // Drop the processed entries; keep anything that still needs importing
      try {
        const left = (JSON.parse(localStorage.getItem(KEY) || '[]') || []).filter(q => !existing.has(norm(q && q.name)));
        if (left.length) localStorage.setItem(KEY, JSON.stringify(left));
        else localStorage.removeItem(KEY);
      } catch (_) {}

      return imported.length;
    },

    // ===== Apply custom Vendor IDs typed in the standalone payment form =====
    // The form saves them in Supabase itself; when it was offline (or the
    // vendor did not exist online yet) the pending { name, code } entries are
    // applied here — the normal local put → sync queue pushes them online.
    async importQueuedVendorCodes(opts = {}) {
      const KEY = 'noor_payment_form_vendor_codes';
      let list = [];
      try { list = JSON.parse(localStorage.getItem(KEY) || '[]') || []; } catch (_) { list = []; }
      if (!Array.isArray(list) || !list.length) return 0;

      const norm = s => String(s || '').trim().toLowerCase();
      const left = [];
      const changed = [];

      for (const item of list) {
        const name = String((item && item.name) || '').trim();
        const code = String((item && item.code) || '').trim();
        if (!name || !code) continue;

        const vendor = (app.state.vendors || []).find(v => v && norm(v.name) === norm(name));
        if (!vendor) { left.push(item); continue; } // may not be pulled yet — retry later
        if (String(vendor.vendorCode || '').trim() === code) { changed.push(name); continue; }

        const rec = { ...vendor, vendorCode: code, updated_at: new Date().toISOString() };
        try {
          await app.db.put('vendors', vendor.id, rec);
          const idx = (app.state.vendors || []).findIndex(v => v && v.id === vendor.id);
          if (idx !== -1) app.state.vendors[idx] = rec;
          changed.push(name);
        } catch (err) {
          console.warn('Could not apply vendor ID from Bill Payment Form:', name, err);
          left.push(item);
        }
      }

      try {
        if (left.length) localStorage.setItem(KEY, JSON.stringify(left));
        else localStorage.removeItem(KEY);
      } catch (_) {}

      if (changed.length) {
        try { app.vendors.populateVendorDropdowns(); } catch (_) {}
        try { app.vendors.renderVendorsTable(); } catch (_) {}
        if (!opts.silent) {
          app.ui.showToast(
            changed.length === 1
              ? `Vendor ID saved for "${changed[0]}".`
              : `Vendor IDs saved for ${changed.length} vendors.`,
            'success'
          );
        }
      }
      return changed.length;
    },

    // Opens the Bill Payment Request Form with the full system vendor list
    // (stored in localStorage) so multiple vendors can be added at once.
    openPaymentForm() {
      try {
        const vendors = app.vendors.getUniqueVendors().map(v => ({
          name: (v.name || '').trim(),
          id: String(v.vendorCode || v.code || '').trim()
        })).filter(v => v.name)
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
        localStorage.setItem('noor_payment_form_vendors', JSON.stringify({
          updatedAt: Date.now(),
          vendors
        }));
        const heads = (app.heads.getUniqueHeads() || []).map(h => (h.name || '').trim()).filter(Boolean);
        localStorage.setItem('noor_payment_form_heads', JSON.stringify(heads));
      } catch (_) {}
      window.open('bill-payment-request.html?v=20261223_5', '_blank');
    },

    // Opens the Bill Payment Request Form pre-filled with the bills currently
    // selected (checkboxes) in a bills panel. type: 'advance' | 'hospital'
    openBillPaymentFormFor(type, explicitList, pageKey) {
      const sel = (Array.isArray(explicitList) && explicitList.length)
        ? explicitList
        : (type === 'hospital' ? app.ui.getSelectedHospitalBills() : app.ui.getSelectedAdvanceBills());
      if (!sel || !sel.length) {
        app.ui.showToast('Please select at least one bill first (tick the checkboxes).', 'warning');
        return;
      }
      // Rows in the form must follow the register list sequence (filter + sort),
      // not the order the checkboxes happened to be ticked.
      let ordered = sel;
      try { ordered = app.ui.sortBillsLikeRegister(sel, pageKey || (type === 'hospital' ? 'bills' : 'advance-bills')); } catch (_) {}
      try {
        // Reuse the same vendor/heads payload as the standalone form
        const vendors = app.vendors.getUniqueVendors().map(v => ({
          name: (v.name || '').trim(),
          id: String(v.vendorCode || v.code || '').trim()
        })).filter(v => v.name)
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
        localStorage.setItem('noor_payment_form_vendors', JSON.stringify({ updatedAt: Date.now(), vendors }));
        const heads = (app.heads.getUniqueHeads() || []).map(h => (h.name || '').trim()).filter(Boolean);
        localStorage.setItem('noor_payment_form_heads', JSON.stringify(heads));
        const rows = ordered.map(b => ({
          vendor: (b.vendor || '').trim(),
          vendorId: (() => { try { return (app.vendors.getVendorCodeByName(b.vendor) || '').trim(); } catch (_) { return ''; } })(),
          head: (b.head || b.category || '').trim(),
          labelId: app.normalizeLabelId(b.labelId),
          billAmount: Number(b.amount) || 0
        }));
        localStorage.setItem('noor_payment_form_bills', JSON.stringify({ updatedAt: Date.now(), rows }));
      } catch (_) {}
      window.open('bill-payment-request.html?v=20261223_5', '_blank');
    },

    resetFilters() {
      const s = document.getElementById('search-vendors');
      if (s) s.value = '';
      const so = document.getElementById('sort-vendors');
      if (so) so.value = 'name_asc';
      app.vendors.renderVendorsTable();
    }
  },

  heads: {
    _returnContext: null,

    getDeletedHeads() {
      try {
        const list = JSON.parse(localStorage.getItem('noor_deleted_heads_v1') || '[]');
        if (!list.includes('TOTAL')) {
          list.push('TOTAL');
          try { localStorage.setItem('noor_deleted_heads_v1', JSON.stringify(list)); } catch (_) {}
        }
        return list;
      } catch (_) {
        return ['TOTAL'];
      }
    },

    markHeadDeleted(name) {
      if (!name) return;
      const norm = String(name).trim().toUpperCase();
      const list = app.heads.getDeletedHeads();
      if (!list.includes(norm)) {
        list.push(norm);
        try { localStorage.setItem('noor_deleted_heads_v1', JSON.stringify(list)); } catch (_) {}
      }
    },

    unmarkHeadDeleted(name) {
      if (!name) return;
      const norm = String(name).trim().toUpperCase();
      let list = app.heads.getDeletedHeads();
      if (list.includes(norm)) {
        list = list.filter(n => n !== norm);
        try { localStorage.setItem('noor_deleted_heads_v1', JSON.stringify(list)); } catch (_) {}
      }
    },

    isHeadDeleted(name) {
      if (!name) return false;
      const norm = String(name).trim().toUpperCase();
      return app.heads.getDeletedHeads().includes(norm);
    },

    getUniqueHeads() {
      const uniqueMap = new Map();
      (app.state.heads || []).forEach(h => {
        if (!h || !h.name) return;
        const norm = String(h.name).trim().toUpperCase();
        if (!norm) return;
        if (app.heads.isHeadDeleted && app.heads.isHeadDeleted(norm)) return;
        if (!uniqueMap.has(norm)) {
          uniqueMap.set(norm, { ...h, name: h.name.trim() });
        }
      });
      return Array.from(uniqueMap.values());
    },

    openAddHeadModal(initialName = '', returnContext = null) {
      app.heads._returnContext = returnContext;
      const form = document.getElementById('form-head-add');
      if (form) form.reset();
      const editId = document.getElementById('edit-head-id');
      if (editId) editId.value = '';
      const title = document.getElementById('dialog-head-title');
      if (title) title.innerText = 'Add New Head';
      const btn = document.getElementById('btn-save-head');
      if (btn) btn.innerText = 'Save Head';
      const nameInput = document.getElementById('head-name');
      if (nameInput) nameInput.value = initialName || '';
      app.ui.openModal('dialog-head-add');
      setTimeout(() => { if (nameInput) nameInput.focus(); }, 120);
    },
    async initiateEdit(id) {
      const head = (app.state.heads || []).find(h => String(h.id) === String(id));
      if (!head) { app.ui.showToast('Head not found.', 'error'); return; }
      app.heads._returnContext = null;
      document.getElementById('edit-head-id').value = head.id;
      document.getElementById('dialog-head-title').innerText = 'Edit Head';
      const btn = document.getElementById('btn-save-head');
      if (btn) btn.innerText = 'Update Head';
      document.getElementById('head-name').value = head.name || '';
      app.ui.openModal('dialog-head-add');
    },
    async saveHead(formData) {
      const name = (formData.name || '').trim().toUpperCase();
      if (!name) { app.ui.showToast('Head name is required.', 'warning'); return false; }
      // If user is intentionally creating or updating this head, unmark it from deleted list
      app.heads.unmarkHeadDeleted(name);
      const editId = formData.id ? parseInt(formData.id, 10) : null;
      const cleanList = app.heads.getUniqueHeads();
      const duplicate = cleanList.find(h => h.name && h.name.trim().toUpperCase() === name && h.id !== editId);
      if (duplicate) { app.ui.showToast(`Head "${name}" already exists!`, 'error'); return false; }
      if (editId) {
        const existing = (app.state.heads || []).find(h => h.id === editId);
        const oldName = existing ? (existing.name || '').trim() : '';
        const updated = { ...existing, name, updated_at: new Date().toISOString() };
        await app.db.put('heads', editId, updated);
        const idx = app.state.heads.findIndex(h => h.id === editId);
        if (idx !== -1) app.state.heads[idx] = updated;
        if (oldName && oldName.toUpperCase() !== name) {
          for (const b of (app.state.bills || [])) {
            const cur = (b.head || b.category || '').trim();
            if (cur.toUpperCase() === oldName.toUpperCase()) {
              b.head = name; b.category = name;
              try { await app.db.put('bills', b.id, b); } catch (_) {}
            }
          }
        }
        app.ui.showToast(`Head "${name}" updated!`, 'success');
      } else {
        const rec = { name, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
        const newId = await app.db.add('heads', rec);
        rec.id = newId;
        app.state.heads = (app.state.heads || []).filter(h => (h.name || '').trim().toUpperCase() !== name);
        app.state.heads.push(rec);
        app.ui.showToast(`Head "${name}" added!`, 'success');
      }
      app.ui.closeModal('dialog-head-add');
      app.heads.populateHeadDropdowns(name);
      app.heads.renderHeadsTable();
      if (app.heads._returnContext === 'bill') {
        const sel = document.getElementById('bill-head');
        if (sel) { sel.value = name; sel.dispatchEvent(new Event('change')); }
        const conv = document.getElementById('convert-bill-head');
        if (conv) conv.value = name;
      }
      app.heads._returnContext = null;
      return true;
    },
    async deleteHead(id) {
      const head = (app.state.heads || []).find(h => String(h.id) === String(id)) ||
                   (app.state.heads || []).find(h => String(h.name || '').trim().toUpperCase() === String(id).trim().toUpperCase());
      if (!head) {
        app.ui.showToast('Head not found.', 'warning');
        return;
      }
      const hName = (head.name || '').trim().toUpperCase();
      const linked = (app.state.bills || []).filter(b => ((b.head || b.category || '').trim().toUpperCase() === hName)).length;
      let msg = `Delete head "${head.name}"?`;
      if (linked > 0) msg += `\n\nNotice: ${linked} bill(s) use this head. Existing bills will keep the head name.`;
      if (!confirm(msg)) return;
      try {
        // 1. Mark head deleted in local storage so it is never re-seeded or restored
        app.heads.markHeadDeleted(head.name);

        // 2. Find all matching local heads (by ID or normalized name in case of twins)
        const matchingHeads = (app.state.heads || []).filter(h => 
          String(h.id) === String(id) || (h.name && String(h.name).trim().toUpperCase() === hName)
        );

        // 3. Delete from IndexedDB & queue sync delete for each ID
        for (const mh of matchingHeads) {
          if (mh.id != null) {
            await app.db.delete('heads', mh.id);
          }
        }

        // 4. Clean up any lingering IndexedDB entries with matching name or ID
        try {
          const allLocal = await app.db.getAll('heads');
          for (const lh of allLocal) {
            if (String(lh.id) === String(id) || (lh.name && String(lh.name).trim().toUpperCase() === hName)) {
              await app.db.delete('heads', lh.id, true);
            }
          }
        } catch (_) {}

        // 5. Direct Supabase delete by name if online and configured to ensure remote twin is removed
        if (app.supabase && app.supabase.isConfigured && app.supabase.isConfigured() && navigator.onLine) {
          try {
            await app.supabase.request('heads', 'DELETE', null, { name: `ilike.${head.name.trim()}` });
          } catch (_) {}
        }

        // 6. Update in-memory state
        app.state.heads = (app.state.heads || []).filter(h => 
          String(h.id) !== String(id) && (!h.name || String(h.name).trim().toUpperCase() !== hName)
        );

        app.heads.populateHeadDropdowns();
        app.heads.renderHeadsTable();
        const badge = document.getElementById('nav-heads-badge');
        if (badge) badge.textContent = app.heads.getUniqueHeads().length;
        app.ui.showToast(`Head "${head.name}" deleted.`, 'info');
      } catch (err) {
        console.error(err);
        app.ui.showToast('Failed to delete head.', 'error');
      }
    },
    populateHeadDropdowns(selected = '') {
      const sorted = app.heads.getUniqueHeads().sort((a,b) => (a.name||'').localeCompare(b.name||''));
      const opts = '<option value="">-- Select Head --</option>' + sorted.map(h => `<option value="${String(h.name).replace(/"/g,'&quot;')}">${String(h.name).replace(/</g,'&lt;')}</option>`).join('');
      const billSel = document.getElementById('bill-head');
      if (billSel) {
        const cur = selected || billSel.value || document.getElementById('bill-category')?.value || '';
        billSel.innerHTML = opts;
        if (cur) billSel.value = cur;
      }
      const convSel = document.getElementById('convert-bill-head');
      if (convSel) {
        const cur2 = convSel.value || '';
        convSel.innerHTML = opts;
        if (cur2) convSel.value = cur2;
      }
      document.querySelectorAll('.convert-split-head').forEach(sel => {
        const cur = sel.value || '';
        sel.innerHTML = '<option value="">-- Head --</option>' + sorted.map(h => `<option value="${String(h.name).replace(/"/g, '&quot;')}">${String(h.name).replace(/</g, '&lt;')}</option>`).join('');
        if (cur) sel.value = cur;
      });

      // Populate top used head chips in Bill entry dialog (most frequently used heads only)
      try {
        const headCounts = {};
        (app.state.bills || []).forEach(b => {
          const hd = String(b.head || b.category || '').trim();
          if (hd && hd.toUpperCase() !== 'GENERAL') {
            headCounts[hd] = (headCounts[hd] || 0) + 1;
          }
        });
        // Sort strictly by frequency of use descending
        const topHeads = Object.keys(headCounts)
          .filter(h => headCounts[h] > 0)
          .sort((a,b) => headCounts[b] - headCounts[a])
          .slice(0, 4);

        const rhEl = document.getElementById('recent-heads');
        if (rhEl) {
          if (topHeads.length === 0) {
            rhEl.innerHTML = '';
          } else {
            rhEl.innerHTML = topHeads.map(h =>
              `<button type="button" class="recent-vendor-chip" data-head="${app.ui.escapeHTML(h)}" title="${headCounts[h]} bills">🔥 ${app.ui.escapeHTML(h)}</button>`
            ).join('');
          }
        }
      } catch(e) {}

      const badge = document.getElementById('nav-heads-badge');
      if (badge) badge.textContent = sorted.length;
    },
    renderHeadsTable() {
      const tbody = document.getElementById('list-heads');
      if (!tbody) return;
      const q = (document.getElementById('search-heads')?.value || '').trim().toLowerCase();
      let list = app.heads.getUniqueHeads().sort((a,b) => (a.name||'').localeCompare(b.name||''));
      if (q) list = list.filter(h => (h.name||'').toLowerCase().includes(q));
      const badge = document.getElementById('kpi-total-heads-badge');
      if (badge) badge.textContent = `Total: ${list.length} Heads`;
      const nb = document.getElementById('nav-heads-badge');
      if (nb) nb.textContent = app.heads.getUniqueHeads().length;
      if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted" style="padding:2rem;">No heads found. Click "+ Add New Head".</td></tr>`;
        return;
      }
      tbody.innerHTML = '';
      list.forEach((h, idx) => {
        const hn = (h.name||'').trim();
        const hnAttr = app.ui.escapeHTML(hn);
        const bills = (app.state.bills||[]).filter(b => ((b.head||b.category||'').trim().toUpperCase() === hn.toUpperCase()));
        const amt = bills.reduce((s,x) => s + (Number(x.amount)||0), 0);
        const usageHtml = bills.length
          ? `<button type="button" class="head-usage-btn" data-head="${hnAttr}" title="View all bills under ${hnAttr}" onclick="event.stopPropagation(); app.heads.openHeadBills(this.getAttribute('data-head'))">
               <span class="head-usage-count">${bills.length}</span>
               <span class="head-usage-amt">(${app.ui.formatCurrency(amt)})</span>
               <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
             </button>`
          : '<span class="text-muted" style="opacity:0.4">-</span>';
        tbody.innerHTML += `<tr class="head-row-clickable" data-head="${hnAttr}" title="Click to view bills under ${hnAttr}" onclick="app.heads.openHeadBills(this.getAttribute('data-head'))">
          <td class="text-center font-mono text-muted text-xs" style="opacity:0.7;">${idx+1}</td>
          <td class="text-bold">${hnAttr}</td>
          <td class="num-val text-right">${usageHtml}</td>
          <td class="text-center"><div class="table-actions" style="justify-content:center;gap:6px">
            <button type="button" class="btn-action-icon" title="Edit Head" onclick="event.stopPropagation(); app.heads.initiateEdit('${h.id}')" style="width:26px;height:26px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
            <button type="button" class="btn-action-icon text-error" title="Delete Head" onclick="event.stopPropagation(); app.heads.deleteHead('${h.id}')" style="width:26px;height:26px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
          </div></td>
        </tr>`;
      });
      // Keep the head-bills modal fresh if a background sync updates bills while it is open
      const hbDialog = document.getElementById('dialog-head-bills');
      if (hbDialog && hbDialog.open && app.heads._activeHead) app.heads.renderHeadBillsModal();
    },

    /* ===== Expense Head -> Bills under that head with current status (read-only) ===== */
    _activeHead: '',
    _headBillsFilter: 'all',

    billStatusInfo(bill) {
      const type = String(bill.expenseType || '').toLowerCase().trim() === 'hospital' ? 'hospital' : 'advance';
      const cleared = type === 'hospital' ? bill.status === 'hosp_cleared' : bill.status === 'adv_cleared';
      if (cleared) {
        return {
          key: 'sayer',
          type,
          label: type === 'hospital' ? 'Hospital Bill Sayer' : 'Muhasib Bill Sayer',
          cls: type === 'hospital' ? 'is-hosp-sayer' : 'is-adv-sayer',
          batch: String(bill.clearBatch || '').trim(),
          clearedAt: bill.clearedAt || ''
        };
      }
      return {
        key: 'current',
        type,
        label: type === 'hospital' ? 'Hospital Current Bill' : 'Muhasib Current Bill',
        cls: 'is-current',
        batch: '',
        clearedAt: ''
      };
    },

    openHeadBills(headName) {
      const name = String(headName || '').trim();
      if (!name) return;
      app.heads._activeHead = name;
      app.heads._headBillsFilter = 'all';
      app.heads.renderHeadBillsModal();
      app.ui.openModal('dialog-head-bills');
    },

    setHeadBillsFilter(filter) {
      app.heads._headBillsFilter = filter || 'all';
      app.heads.renderHeadBillsModal();
    },

    renderHeadBillsModal() {
      const name = String(app.heads._activeHead || '').trim();
      if (!name) return;
      const norm = name.toUpperCase();
      const titleEl = document.getElementById('head-bills-title');
      const subtitleEl = document.getElementById('head-bills-subtitle');
      const summaryEl = document.getElementById('head-bills-summary');
      const filtersEl = document.getElementById('head-bills-filters');
      const tbody = document.getElementById('head-bills-tbody');
      const footEl = document.getElementById('head-bills-footnote');
      if (!tbody) return;

      const items = (app.state.bills || [])
        .filter(b => String(b.head || b.category || '').trim().toUpperCase() === norm)
        .map(b => ({ bill: b, info: app.heads.billStatusInfo(b) }));

      // Newest date first, then newest entry first
      items.sort((a, b) => {
        const da = String(a.bill.date || '');
        const db = String(b.bill.date || '');
        if (da !== db) return db.localeCompare(da);
        return (Number(b.bill.id) || 0) - (Number(a.bill.id) || 0);
      });

      const sumAmt = (arr) => arr.reduce((s, it) => s + (Number(it.bill.amount) || 0), 0);
      const advSayerItems = items.filter(it => it.info.key === 'sayer' && it.info.type === 'advance');
      const hospSayerItems = items.filter(it => it.info.key === 'sayer' && it.info.type === 'hospital');
      const currentItems = items.filter(it => it.info.key === 'current');

      if (titleEl) titleEl.textContent = `Head: ${name}`;
      if (subtitleEl) subtitleEl.textContent = 'All bills under this expense head with their current status';

      if (summaryEl) {
        summaryEl.innerHTML = `
          <div class="hbs-sum-card is-total">
            <div class="hbs-sum-label">Total Bills</div>
            <div class="hbs-sum-value">${items.length}</div>
            <div class="hbs-sum-sub">${app.ui.formatCurrency(sumAmt(items))}</div>
          </div>
          <div class="hbs-sum-card is-adv-sayer">
            <div class="hbs-sum-label">Muhasib Bill Sayer</div>
            <div class="hbs-sum-value">${advSayerItems.length}</div>
            <div class="hbs-sum-sub">${app.ui.formatCurrency(sumAmt(advSayerItems))}</div>
          </div>
          <div class="hbs-sum-card is-hosp-sayer">
            <div class="hbs-sum-label">Hospital Bill Sayer</div>
            <div class="hbs-sum-value">${hospSayerItems.length}</div>
            <div class="hbs-sum-sub">${app.ui.formatCurrency(sumAmt(hospSayerItems))}</div>
          </div>
          <div class="hbs-sum-card is-current">
            <div class="hbs-sum-label">Current Bills</div>
            <div class="hbs-sum-value">${currentItems.length}</div>
            <div class="hbs-sum-sub">${app.ui.formatCurrency(sumAmt(currentItems))}</div>
          </div>
        `;
      }

      const rawFilter = app.heads._headBillsFilter || 'all';
      const filter = ['all', 'adv_sayer', 'hosp_sayer', 'current'].includes(rawFilter) ? rawFilter : 'all';
      if (filtersEl) {
        const defs = [
          { key: 'all', label: 'All Bills', count: items.length },
          { key: 'adv_sayer', label: 'Muhasib Bill Sayer', count: advSayerItems.length },
          { key: 'hosp_sayer', label: 'Hospital Bill Sayer', count: hospSayerItems.length },
          { key: 'current', label: 'Current Bills', count: currentItems.length }
        ];
        filtersEl.innerHTML = defs.map(d =>
          `<button type="button" class="hbs-filter-btn${filter === d.key ? ' active' : ''}" onclick="app.heads.setHeadBillsFilter('${d.key}')">${d.label} <span>(${d.count})</span></button>`
        ).join('');
      }

      const visible = filter === 'adv_sayer' ? advSayerItems
        : filter === 'hosp_sayer' ? hospSayerItems
        : filter === 'current' ? currentItems
        : items;

      if (!items.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="hbs-empty">No bills found under this expense head yet.</td></tr>`;
      } else if (!visible.length) {
        const emptyLabel = filter === 'adv_sayer' ? 'Muhasib Bill Sayer'
          : filter === 'hosp_sayer' ? 'Hospital Bill Sayer'
          : 'Current Bills';
        tbody.innerHTML = `<tr><td colspan="6" class="hbs-empty">No ${emptyLabel} bills under this head.</td></tr>`;
      } else {
        tbody.innerHTML = visible.map(({ bill, info }) => {
          const billNo = app.ui.escapeHTML(bill.billNumber || '-');
          const subParts = [];
          if (bill.labelId) subParts.push(app.ui.escapeHTML(bill.labelId));
          subParts.push(!bill.slipId ? 'Direct' : 'From Slip');
          let metaHtml = '';
          if (info.key === 'sayer') {
            const lines = [];
            if (info.batch) lines.push(app.ui.escapeHTML(`${app.ui.isBillLocked(bill) ? '🔒 ' : ''}Batch: ${info.batch}`));
            if (info.clearedAt) lines.push(`Cleared: <span style="white-space:nowrap">${app.ui.escapeHTML(app.ui.formatDate(info.clearedAt))}</span>`);
            metaHtml = lines.length ? lines.join('<br>') : 'In Bill Sayer';
          } else {
            metaHtml = info.type === 'hospital' ? 'Pending in Hospital Bills' : 'Pending in Muhasib Bills';
          }
          return `<tr>
            <td class="hbs-date">${app.ui.formatDate(bill.date)}</td>
            <td>
              <span class="hbs-bill-no">${billNo}</span>
              <span class="hbs-bill-sub">${subParts.join(' • ')}</span>
            </td>
            <td class="hbs-vendor">${app.ui.escapeHTML(bill.vendor || '-')}</td>
            <td><span class="hbs-type-tag ${info.type === 'hospital' ? 'is-hospital' : 'is-advance'}">${info.type === 'hospital' ? 'Hospital' : 'Muhasib'}</span></td>
            <td class="hbs-amt">${app.ui.formatCurrency(bill.amount)}</td>
            <td>
              <span class="hbs-status-pill ${info.cls}">${app.ui.escapeHTML(info.label)}</span>
              <span class="hbs-status-meta">${metaHtml}</span>
            </td>
          </tr>`;
        }).join('');
      }

      if (footEl) {
        footEl.textContent = items.length
          ? `Showing ${visible.length} of ${items.length} bill${items.length === 1 ? '' : 's'} • Read-only`
          : 'Read-only view';
      }
    },
    resetFilters() {
      const s = document.getElementById('search-heads');
      if (s) s.value = '';
      app.heads.renderHeadsTable();
    }
  },

  // ==========================================
  // UPI TRANSACTION RECONCILIATION & MONTHLY COMPARISON
  // ==========================================
  upiReconciliation: {
    activeTab: 'daily',
    selectedMonthA: null,
    selectedMonthB: null,

    init() {
      const today = new Date().toISOString().split('T')[0];
      const qDate = document.getElementById('quick-upi-date');
      if (qDate && !qDate.value) qDate.value = today;
      const mDate = document.getElementById('upi-date');
      if (mDate && !mDate.value) mDate.value = today;

      app.upiReconciliation.setupLiveCalculators();
      app.upiReconciliation.populateDailyMonthDropdown();

      const searchInput = document.getElementById('search-upi');
      if (searchInput) {
        searchInput.addEventListener('input', () => app.upiReconciliation.renderTable());
      }
      const fromInput = document.getElementById('filter-upi-from');
      if (fromInput) {
        fromInput.addEventListener('change', () => app.upiReconciliation.renderTable());
      }
      const toInput = document.getElementById('filter-upi-to');
      if (toInput) {
        toInput.addEventListener('change', () => app.upiReconciliation.renderTable());
      }
    },

    populateDailyMonthDropdown() {
      const select = document.getElementById('filter-upi-month');
      if (!select) return;

      const currentVal = select.value || document.getElementById('filter-upi-month-picker')?.value || '';
      const list = app.state.upiReconciliations || [];
      const monthsSet = new Set();

      list.forEach(r => {
        if (r.date && r.date.length >= 7) {
          monthsSet.add(r.date.substring(0, 7));
        }
      });

      const currentMonthKey = new Date().toISOString().substring(0, 7);
      monthsSet.add(currentMonthKey);
      if (currentVal && currentVal.length === 7) monthsSet.add(currentVal);

      const sortedMonths = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
      const newSignature = sortedMonths.map(mKey => `${mKey}:${list.filter(r => r.date && r.date.startsWith(mKey)).length}`).join('|');

      if (select._lastSignature === newSignature && select.value === currentVal) {
        return;
      }
      select._lastSignature = newSignature;

      let html = '<option value="">All Months</option>';
      sortedMonths.forEach(mKey => {
        const [y, m] = mKey.split('-');
        const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
        const mName = dateObj.toLocaleString('en-IN', { month: 'short', year: 'numeric' });
        const count = list.filter(r => r.date && r.date.startsWith(mKey)).length;
        html += `<option value="${mKey}">${mName}${count > 0 ? ` (${count})` : ''}</option>`;
      });

      select.innerHTML = html;
      select.value = currentVal;
    },

    handleDailyMonthChange(val) {
      const select = document.getElementById('filter-upi-month');
      const picker = document.getElementById('filter-upi-month-picker');
      if (select) {
        if ([...select.options].some(o => o.value === val)) {
          select.value = val;
        } else if (!val) {
          select.value = '';
        } else {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = val;
          select.appendChild(opt);
          select.value = val;
        }
      }
      if (picker) {
        picker.value = val || '';
      }
      if (val) {
        const fromInput = document.getElementById('filter-upi-from');
        const toInput = document.getElementById('filter-upi-to');
        if (fromInput) fromInput.value = '';
        if (toInput) toInput.value = '';
      }
      app.upiReconciliation.renderTable();
    },

    setupLiveCalculators() {
      const qHosp = document.getElementById('quick-upi-hospital');
      const qBank = document.getElementById('quick-upi-bank');
      const qDiff = document.getElementById('quick-upi-diff-display');
      const updateQuickDiff = () => {
        const hVal = parseFloat(qHosp?.value) || 0;
        const bVal = parseFloat(qBank?.value) || 0;
        const diff = Math.round((hVal - bVal) * 100) / 100;
        if (!qDiff) return;
        qDiff.className = 'upi-diff-chip';
        if (hVal === 0 && bVal === 0 && !qHosp?.value && !qBank?.value) {
          qDiff.innerText = 'Diff: ₹0.00';
          qDiff.title = 'Difference Preview';
        } else if (diff === 0) {
          qDiff.classList.add('matched');
          qDiff.innerText = '✓ Matched (₹0.00)';
          qDiff.title = 'Reconciled: Hospital and Bank statements match exactly.';
        } else if (diff > 0) {
          qDiff.classList.add('mismatch-hosp');
          qDiff.innerText = `Hospital -${app.ui.formatCurrency(diff)}`;
          qDiff.title = `Hospital statement exceeds bank by ${app.ui.formatCurrency(diff)} (Hospital Excess / Bank Deficit)`;
        } else {
          qDiff.classList.add('mismatch-bank');
          qDiff.innerText = `Bank +${app.ui.formatCurrency(Math.abs(diff))}`;
          qDiff.title = `Bank statement exceeds hospital by ${app.ui.formatCurrency(Math.abs(diff))} (Bank Excess / Hospital Deficit)`;
        }
      };
      if (qHosp) qHosp.addEventListener('input', updateQuickDiff);
      if (qBank) qBank.addEventListener('input', updateQuickDiff);

      const mHosp = document.getElementById('upi-hospital-amount');
      const mBank = document.getElementById('upi-bank-amount');
      const mDiff = document.getElementById('modal-upi-diff-display');
      const updateModalDiff = () => {
        const hVal = parseFloat(mHosp?.value) || 0;
        const bVal = parseFloat(mBank?.value) || 0;
        const diff = Math.round((hVal - bVal) * 100) / 100;
        if (!mDiff) return;
        mDiff.className = 'upi-diff-chip';
        mDiff.style.width = '100%';
        mDiff.style.justifyContent = 'flex-start';
        mDiff.style.height = '38px';
        mDiff.style.fontSize = '0.85rem';
        if (hVal === 0 && bVal === 0 && !mHosp?.value && !mBank?.value) {
          mDiff.innerText = 'Diff: ₹0.00';
        } else if (diff === 0) {
          mDiff.classList.add('matched');
          mDiff.innerText = '✓ Reconciled (Matched - ₹0.00 Difference)';
        } else if (diff > 0) {
          mDiff.classList.add('mismatch-hosp');
          mDiff.innerText = `⚠️ Hospital Excess: -${app.ui.formatCurrency(diff)} (Bank Deficit)`;
        } else {
          mDiff.classList.add('mismatch-bank');
          mDiff.innerText = `⚠️ Bank Excess: +${app.ui.formatCurrency(Math.abs(diff))} (Hospital Deficit)`;
        }
      };
      if (mHosp) mHosp.addEventListener('input', updateModalDiff);
      if (mBank) mBank.addEventListener('input', updateModalDiff);
    },

    switchSubView(view) {
      app.upiReconciliation.activeTab = view;
      const btnDaily = document.getElementById('btn-subnav-daily');
      const btnMonthly = document.getElementById('btn-subnav-monthly');
      const btnReport = document.getElementById('btn-subnav-monthly-report');
      const viewDaily = document.getElementById('upi-view-daily');
      const viewMonthly = document.getElementById('upi-view-monthly');
      const viewReport = document.getElementById('upi-view-monthly-report');

      if (btnDaily) btnDaily.classList.toggle('active', view === 'daily');
      if (btnMonthly) btnMonthly.classList.toggle('active', view === 'monthly');
      if (btnReport) btnReport.classList.toggle('active', view === 'monthly-report');

      if (viewDaily) viewDaily.style.display = view === 'daily' ? 'block' : 'none';
      if (viewMonthly) viewMonthly.style.display = view === 'monthly' ? 'block' : 'none';
      if (viewReport) viewReport.style.display = view === 'monthly-report' ? 'block' : 'none';

      if (view === 'daily') {
        app.upiReconciliation.renderTable();
      } else if (view === 'monthly') {
        app.upiReconciliation.renderMonthlyComparison();
      } else if (view === 'monthly-report') {
        app.upiReconciliation.renderMonthlyReport();
      }
    },

    openAddModal(defaultDate = '') {
      const form = document.getElementById('form-upi-add');
      if (form) form.reset();
      const editId = document.getElementById('edit-upi-id');
      if (editId) editId.value = '';
      const title = document.getElementById('dialog-upi-title');
      if (title) title.innerText = 'Add UPI Daily Reconciliation';
      const btn = document.getElementById('btn-save-upi');
      if (btn) btn.innerText = 'Save Entry';

      const dateInput = document.getElementById('upi-date');
      const today = new Date().toISOString().split('T')[0];
      if (dateInput) dateInput.value = defaultDate || today;

      const mDiff = document.getElementById('modal-upi-diff-display');
      if (mDiff) {
        mDiff.className = 'upi-diff-chip';
        mDiff.style.width = '100%';
        mDiff.style.justifyContent = 'flex-start';
        mDiff.style.height = '38px';
        mDiff.style.fontSize = '0.85rem';
        mDiff.innerText = 'Diff: ₹0.00';
      }

      app.ui.openModal('dialog-upi-add');
      setTimeout(() => {
        const hospInput = document.getElementById('upi-hospital-amount');
        if (hospInput) hospInput.focus();
      }, 120);
    },

    async initiateEdit(id) {
      const record = (app.state.upiReconciliations || []).find(r => r.id === id);
      if (!record) {
        app.ui.showToast('Reconciliation entry not found.', 'error');
        return;
      }
      document.getElementById('edit-upi-id').value = record.id;
      document.getElementById('dialog-upi-title').innerText = 'Edit UPI Reconciliation';
      const btn = document.getElementById('btn-save-upi');
      if (btn) btn.innerText = 'Update Entry';

      document.getElementById('upi-date').value = record.date || '';
      document.getElementById('upi-hospital-amount').value = record.hospital_upi !== undefined ? record.hospital_upi : '';
      document.getElementById('upi-bank-amount').value = record.bank_upi !== undefined ? record.bank_upi : '';
      document.getElementById('upi-remarks').value = record.remarks || '';

      const mHosp = document.getElementById('upi-hospital-amount');
      if (mHosp) mHosp.dispatchEvent(new Event('input'));

      app.ui.openModal('dialog-upi-add');
      setTimeout(() => {
        if (mHosp) mHosp.focus();
      }, 120);
    },

    async quickSaveInline() {
      const date = document.getElementById('quick-upi-date')?.value;
      const hospVal = parseFloat(document.getElementById('quick-upi-hospital')?.value);
      const bankVal = parseFloat(document.getElementById('quick-upi-bank')?.value);
      const remarks = (document.getElementById('quick-upi-remarks')?.value || '').trim();

      if (!date) {
        app.ui.showToast('Please select a date.', 'warning');
        return;
      }
      if (isNaN(hospVal) || hospVal < 0) {
        app.ui.showToast('Please enter a valid Hospital Statement UPI amount.', 'warning');
        document.getElementById('quick-upi-hospital')?.focus();
        return;
      }
      if (isNaN(bankVal) || bankVal < 0) {
        app.ui.showToast('Please enter a valid Bank UPI Statement amount.', 'warning');
        document.getElementById('quick-upi-bank')?.focus();
        return;
      }

      await app.upiReconciliation.save({
        date,
        hospital_upi: hospVal,
        bank_upi: bankVal,
        remarks
      });

      const qHosp = document.getElementById('quick-upi-hospital');
      const qBank = document.getElementById('quick-upi-bank');
      const qRemarks = document.getElementById('quick-upi-remarks');
      if (qHosp) qHosp.value = '';
      if (qBank) qBank.value = '';
      if (qRemarks) qRemarks.value = '';
      const qDiff = document.getElementById('quick-upi-diff-display');
      if (qDiff) {
        qDiff.className = 'upi-diff-chip';
        qDiff.innerText = 'Diff: ₹0.00';
        qDiff.title = 'Difference Preview';
      }
      setTimeout(() => {
        if (qHosp) qHosp.focus();
      }, 50);
    },

    async handleModalSubmit() {
      const editId = document.getElementById('edit-upi-id')?.value;
      const date = document.getElementById('upi-date')?.value;
      const hospVal = parseFloat(document.getElementById('upi-hospital-amount')?.value);
      const bankVal = parseFloat(document.getElementById('upi-bank-amount')?.value);
      const remarks = (document.getElementById('upi-remarks')?.value || '').trim();

      if (!date) {
        app.ui.showToast('Please select a date.', 'warning');
        return;
      }
      if (isNaN(hospVal) || hospVal < 0) {
        app.ui.showToast('Please enter a valid Hospital Statement UPI amount.', 'warning');
        return;
      }
      if (isNaN(bankVal) || bankVal < 0) {
        app.ui.showToast('Please enter a valid Bank UPI Statement amount.', 'warning');
        return;
      }

      const success = await app.upiReconciliation.save({
        id: editId ? parseInt(editId, 10) : null,
        date,
        hospital_upi: hospVal,
        bank_upi: bankVal,
        remarks
      });

      if (success) {
        app.ui.closeModal('dialog-upi-add');
      }
    },

    async save(data) {
      const editId = data.id || null;
      const hospital_upi = Math.round((Number(data.hospital_upi) || 0) * 100) / 100;
      const bank_upi = Math.round((Number(data.bank_upi) || 0) * 100) / 100;
      const difference = Math.round((hospital_upi - bank_upi) * 100) / 100;
      const status = difference === 0 ? 'matched' : 'mismatched';
      const remarks = (data.remarks || '').trim();
      const date = data.date;

      try {
        if (editId) {
          const existing = (app.state.upiReconciliations || []).find(r => r.id === editId);
          const updated = {
            ...existing,
            date,
            hospital_upi,
            bank_upi,
            difference,
            status,
            remarks,
            updated_at: new Date().toISOString()
          };
          await app.db.put('upi_reconciliations', editId, updated);
          const idx = app.state.upiReconciliations.findIndex(r => r.id === editId);
          if (idx !== -1) app.state.upiReconciliations[idx] = updated;
          app.ui.showToast(`Reconciliation for ${app.ui.formatDate(date)} updated!`, 'success');
        } else {
          const newRecord = {
            date,
            hospital_upi,
            bank_upi,
            difference,
            status,
            remarks,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          };
          const newId = await app.db.add('upi_reconciliations', newRecord);
          newRecord.id = newId;
          if (!app.state.upiReconciliations) app.state.upiReconciliations = [];
          app.state.upiReconciliations.push(newRecord);
          app.ui.showToast(`Reconciliation for ${app.ui.formatDate(date)} saved!`, 'success');
        }

        app.upiReconciliation.renderTable();
        app.upiReconciliation.renderKPIs();
        if (app.upiReconciliation.activeTab === 'monthly') {
          app.upiReconciliation.renderMonthlyComparison();
        } else if (app.upiReconciliation.activeTab === 'monthly-report') {
          app.upiReconciliation.renderMonthlyReport();
        }
        return true;
      } catch (err) {
        console.error('Failed to save UPI reconciliation:', err);
        app.ui.showToast('Failed to save entry: ' + err.message, 'error');
        return false;
      }
    },

    async delete(id) {
      const record = (app.state.upiReconciliations || []).find(r => r.id === id);
      if (!record) return;

      const confirmMsg = `Delete reconciliation entry for ${app.ui.formatDate(record.date)}?\n\nHospital UPI: ${app.ui.formatCurrency(record.hospital_upi)}\nBank UPI: ${app.ui.formatCurrency(record.bank_upi)}`;
      if (!confirm(confirmMsg)) return;

      try {
        await app.db.delete('upi_reconciliations', id);
        app.state.upiReconciliations = (app.state.upiReconciliations || []).filter(r => r.id !== id);
        app.ui.showToast(`Entry for ${app.ui.formatDate(record.date)} deleted.`, 'info');
        app.upiReconciliation.renderTable();
        app.upiReconciliation.renderKPIs();
        if (app.upiReconciliation.activeTab === 'monthly') {
          app.upiReconciliation.renderMonthlyComparison();
        } else if (app.upiReconciliation.activeTab === 'monthly-report') {
          app.upiReconciliation.renderMonthlyReport();
        }
      } catch (err) {
        console.error('Failed to delete UPI reconciliation:', err);
        app.ui.showToast('Failed to delete entry: ' + err.message, 'error');
      }
    },

    getFilteredList() {
      let list = [...(app.state.upiReconciliations || [])];
      const q = (document.getElementById('search-upi')?.value || '').trim().toLowerCase();
      const month = document.getElementById('filter-upi-month')?.value || document.getElementById('filter-upi-month-picker')?.value || '';
      const from = document.getElementById('filter-upi-from')?.value;
      const to = document.getElementById('filter-upi-to')?.value;
      const statusFilter = document.getElementById('filter-upi-status')?.value || 'all';
      const sortBy = document.getElementById('sort-upi')?.value || 'date_desc';

      if (q) {
        list = list.filter(r => {
          const rDate = String(r.date || '').toLowerCase();
          const rRemarks = String(r.remarks || '').toLowerCase();
          return rDate.includes(q) || rRemarks.includes(q);
        });
      }

      if (month) {
        list = list.filter(r => r.date && r.date.startsWith(month));
      }

      if (from) {
        list = list.filter(r => r.date >= from);
      }
      if (to) {
        list = list.filter(r => r.date <= to);
      }

      if (statusFilter === 'matched') {
        list = list.filter(r => (Number(r.difference) || 0) === 0);
      } else if (statusFilter === 'mismatched') {
        list = list.filter(r => (Number(r.difference) || 0) !== 0);
      }

      list.sort((a, b) => {
        if (sortBy === 'date_asc') return (a.date || '').localeCompare(b.date || '');
        if (sortBy === 'date_desc') return (b.date || '').localeCompare(a.date || '');
        if (sortBy === 'diff_desc') return Math.abs(Number(b.difference) || 0) - Math.abs(Number(a.difference) || 0);
        if (sortBy === 'hosp_desc') return (Number(b.hospital_upi) || 0) - (Number(a.hospital_upi) || 0);
        if (sortBy === 'bank_desc') return (Number(b.bank_upi) || 0) - (Number(a.bank_upi) || 0);
        return (b.date || '').localeCompare(a.date || '');
      });

      return list;
    },

    renderMonthSummary() {
      const box = document.getElementById('upi-month-summary');
      if (!box) return;
      const month = document.getElementById('filter-upi-month')?.value || document.getElementById('filter-upi-month-picker')?.value || '';
      if (!month || month.length !== 7) {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
      }
      const rows = (app.state.upiReconciliations || []).filter(r => r.date && r.date.startsWith(month));
      const hosp = rows.reduce((s, r) => s + (Number(r.hospital_upi) || 0), 0);
      const bank = rows.reduce((s, r) => s + (Number(r.bank_upi) || 0), 0);
      const diff = Math.round((hosp - bank) * 100) / 100;
      const matched = rows.filter(r => Math.round(((Number(r.hospital_upi) || 0) - (Number(r.bank_upi) || 0)) * 100) / 100 === 0).length;
      let mName = month;
      try {
        const parts = month.split('-');
        mName = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
      } catch (e) {}
      const diffHtml = diff === 0
        ? `<span class="upi-ms-diff ok">✓ Matched (₹0.00)</span>`
        : (diff > 0
          ? `<span class="upi-ms-diff hosp">Hospital -${app.ui.formatCurrency(diff)}</span>`
          : `<span class="upi-ms-diff bank">Bank +${app.ui.formatCurrency(Math.abs(diff))}</span>`);
      box.innerHTML = `<span class="upi-ms-month">${mName}</span>` +
        `<span class="upi-ms-item">Hospital <strong>${app.ui.formatCurrency(hosp)}</strong></span>` +
        `<span class="upi-ms-sep">−</span>` +
        `<span class="upi-ms-item">Bank <strong>${app.ui.formatCurrency(bank)}</strong></span>` +
        `<span class="upi-ms-sep">=</span>` +
        diffHtml +
        `<span class="upi-ms-count">${rows.length} day(s) • ${matched} matched</span>`;
      box.style.display = 'flex';
    },

    renderTable() {
      app.upiReconciliation.populateDailyMonthDropdown();
      try { app.upiReconciliation.renderMonthSummary(); } catch (e) { console.error(e); }
      const tbody = document.getElementById('list-upi-reconciliation');
      const mobileList = document.getElementById('mobile-list-upi-reconciliation');
      const badge = document.getElementById('total-upi-badge');
      const list = app.upiReconciliation.getFilteredList();

      if (badge) badge.textContent = `Total: ${list.length} Day(s)`;

      if (!tbody) return;

      if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted" style="padding: 2.5rem;">
          <div style="display:flex;flex-direction:column;align-items:center;gap:0.5rem;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="width:36px;height:36px;opacity:0.5;"><rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01M9 6h6M9 10h6"/></svg>
            <span>No reconciliation entries found for the selected criteria.</span>
            <button type="button" class="btn btn-secondary btn-sm" onclick="app.upiReconciliation.openAddModal()" style="margin-top:0.3rem;">+ Add Daily Entry</button>
          </div>
        </td></tr>`;
        if (mobileList) mobileList.innerHTML = `<div class="text-center text-muted" style="padding:2rem;">No entries found.</div>`;
        return;
      }

      tbody.innerHTML = '';
      if (mobileList) mobileList.innerHTML = '';

      list.forEach((r, idx) => {
        const hosp = Number(r.hospital_upi) || 0;
        const bank = Number(r.bank_upi) || 0;
        const diff = Math.round((hosp - bank) * 100) / 100;

        let diffBadge = '';
        if (diff === 0) {
          diffBadge = `<span class="badge-matched" style="display:inline-flex;align-items:center;gap:4px;padding:3px 9px;font-size:0.76rem;">✓ Matched</span>`;
        } else if (diff > 0) {
          diffBadge = `<span class="badge-mismatch-hosp" style="display:inline-flex;align-items:center;gap:4px;padding:3px 9px;font-size:0.76rem;" title="Hospital statement exceeds bank (Hospital Excess)">-${app.ui.formatCurrency(diff)} Hosp Excess</span>`;
        } else {
          diffBadge = `<span class="badge-mismatch-bank" style="display:inline-flex;align-items:center;gap:4px;padding:3px 9px;font-size:0.76rem;" title="Bank statement exceeds hospital (Bank Excess)">+${app.ui.formatCurrency(Math.abs(diff))} Bank Excess</span>`;
        }

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="text-center font-mono text-muted text-xs" style="opacity:0.7;">${idx + 1}</td>
          <td class="font-semibold" style="white-space:nowrap;">${app.ui.formatDate(r.date)}</td>
          <td class="num-val text-right font-bold" style="color:#0284c7;white-space:nowrap;">${app.ui.formatCurrency(hosp)}</td>
          <td class="num-val text-right font-bold" style="color:#8b5cf6;white-space:nowrap;">${app.ui.formatCurrency(bank)}</td>
          <td class="text-center" style="white-space:nowrap;">${diffBadge}</td>
          <td class="text-sm text-muted" style="max-width:260px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${app.ui.escapeHTML(r.remarks || '')}">
            ${r.remarks ? app.ui.escapeHTML(r.remarks) : '<span style="opacity:0.35;">-</span>'}
          </td>
          <td class="text-center">
            <div class="table-actions" style="justify-content:center; gap:6px;">
              <button type="button" class="btn-action-icon" title="Quick Edit" onclick="app.upiReconciliation.initiateEdit(${r.id})" style="width:28px;height:28px;">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
              </button>
              <button type="button" class="btn-action-icon text-error" title="Delete Entry" onclick="app.upiReconciliation.delete(${r.id})" style="width:28px;height:28px;">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              </button>
            </div>
          </td>
        `;
        tbody.appendChild(tr);

        if (mobileList) {
          const mCard = document.createElement('div');
          mCard.className = 'mobile-record-card';
          mCard.style.borderLeft = diff === 0 ? '4px solid #10b981' : (diff > 0 ? '4px solid #f59e0b' : '4px solid #ef4444');
          mCard.innerHTML = `
            <div class="mobile-record-header">
              <span class="mobile-record-title">${app.ui.formatDate(r.date)}</span>
              ${diffBadge}
            </div>
            <div class="mobile-record-body" style="display:grid; grid-template-columns:1fr 1fr; gap:0.5rem; margin:0.5rem 0;">
              <div>
                <span class="text-xs text-muted" style="display:block;">Hospital Statement:</span>
                <span class="font-bold font-mono" style="color:#0284c7;">${app.ui.formatCurrency(hosp)}</span>
              </div>
              <div>
                <span class="text-xs text-muted" style="display:block;">Bank Statement:</span>
                <span class="font-bold font-mono" style="color:#8b5cf6;">${app.ui.formatCurrency(bank)}</span>
              </div>
            </div>
            ${r.remarks ? `<div class="text-xs text-muted" style="margin-bottom:0.5rem;"><strong>Note:</strong> ${app.ui.escapeHTML(r.remarks)}</div>` : ''}
            <div class="mobile-record-actions" style="display:flex; justify-content:flex-end; gap:0.5rem;">
              <button type="button" class="btn btn-secondary btn-sm" onclick="app.upiReconciliation.initiateEdit(${r.id})">Edit</button>
              <button type="button" class="btn btn-secondary btn-sm text-error" onclick="app.upiReconciliation.delete(${r.id})">Delete</button>
            </div>
          `;
          mobileList.appendChild(mCard);
        }
      });
    },

    renderKPIs() {
      const list = app.state.upiReconciliations || [];
      const totalHosp = list.reduce((sum, r) => sum + (Number(r.hospital_upi) || 0), 0);
      const totalBank = list.reduce((sum, r) => sum + (Number(r.bank_upi) || 0), 0);
      const netDiff = Math.round((totalHosp - totalBank) * 100) / 100;

      const matchedCount = list.filter(r => (Number(r.difference) || 0) === 0).length;
      const mismatchCount = list.length - matchedCount;

      const elHosp = document.getElementById('kpi-upi-hospital');
      if (elHosp) elHosp.textContent = app.ui.formatCurrency(totalHosp);

      const elBank = document.getElementById('kpi-upi-bank');
      if (elBank) elBank.textContent = app.ui.formatCurrency(totalBank);

      const elDiff = document.getElementById('kpi-upi-diff');
      const elDiffSub = document.getElementById('kpi-upi-diff-sub');
      if (elDiff) {
        if (netDiff === 0) {
          elDiff.innerHTML = `${app.ui.formatCurrency(0)} <span style="font-size:0.75rem; font-weight:700; color:var(--success); background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.3); padding:2px 7px; border-radius:999px; vertical-align:middle; display:inline-block; margin-left:4px; font-family:var(--font-sans);">Reconciled</span>`;
          elDiff.style.color = 'var(--success)';
          if (elDiffSub) elDiffSub.innerHTML = '<span style="color:var(--success); font-weight:700;">✓ Perfectly Reconciled (Hospital = Bank)</span>';
        } else if (netDiff > 0) {
          elDiff.innerHTML = `-${app.ui.formatCurrency(netDiff)} <span style="font-size:0.75rem; font-weight:700; color:#0284c7; background:rgba(2,132,199,0.12); border:1px solid rgba(2,132,199,0.3); padding:2px 7px; border-radius:999px; vertical-align:middle; display:inline-block; margin-left:4px; font-family:var(--font-sans);">Hospital Excess</span>`;
          elDiff.style.color = '#0284c7';
          if (elDiffSub) elDiffSub.innerHTML = '<span style="color:#0284c7; font-weight:700;">Hospital statement has excess</span> &bull; Bank deficit';
        } else {
          const absDiff = Math.abs(netDiff);
          elDiff.innerHTML = `+${app.ui.formatCurrency(absDiff)} <span style="font-size:0.75rem; font-weight:700; color:#8b5cf6; background:rgba(139,92,246,0.12); border:1px solid rgba(139,92,246,0.3); padding:2px 7px; border-radius:999px; vertical-align:middle; display:inline-block; margin-left:4px; font-family:var(--font-sans);">Bank Excess</span>`;
          elDiff.style.color = '#8b5cf6';
          if (elDiffSub) elDiffSub.innerHTML = '<span style="color:#8b5cf6; font-weight:700;">Bank statement has excess</span> &bull; Hospital deficit';
        }
      }

      const elStatus = document.getElementById('kpi-upi-status');
      const elStatusSub = document.getElementById('kpi-upi-status-sub');
      if (elStatus) {
        if (!list.length) {
          elStatus.innerHTML = '<span class="text-muted text-sm">No Entries</span>';
        } else if (mismatchCount === 0) {
          elStatus.innerHTML = `<span class="badge-matched">✓ 100% Reconciled</span>`;
        } else {
          elStatus.innerHTML = `<span class="badge-mismatch-bank">⚠️ ${mismatchCount} Discrepanc${mismatchCount === 1 ? 'y' : 'ies'}</span>`;
        }
      }
      if (elStatusSub) {
        elStatusSub.textContent = `${list.length} Day(s) • ${matchedCount} Matched`;
      }

      const sbBadge = document.getElementById('sidebar-upi-badge');
      if (sbBadge) {
        sbBadge.textContent = mismatchCount > 0 ? mismatchCount : list.length;
        if (mismatchCount > 0) {
          sbBadge.style.background = 'rgba(239, 68, 68, 0.2)';
          sbBadge.style.color = '#ef4444';
          sbBadge.title = `${mismatchCount} Discrepancy Day(s)`;
        } else {
          sbBadge.style.background = 'rgba(14, 165, 233, 0.15)';
          sbBadge.style.color = '#0284c7';
          sbBadge.title = `${list.length} Reconciled Day(s)`;
        }
      }

      // Keep Overview Dashboard UPI cards in sync whenever UPI KPIs update
      try {
        const dH = document.getElementById('dash-upi-hospital');
        if (dH) dH.textContent = app.ui.formatCurrency(totalHosp);
        const dB = document.getElementById('dash-upi-bank');
        if (dB) dB.textContent = app.ui.formatCurrency(totalBank);
        const dD = document.getElementById('dash-upi-diff');
        if (dD) {
          dD.textContent = netDiff === 0 ? app.ui.formatCurrency(0) : ((netDiff > 0 ? '-' : '+') + app.ui.formatCurrency(Math.abs(netDiff)));
          dD.style.color = netDiff === 0 ? 'var(--success)' : (netDiff > 0 ? '#0284c7' : '#8b5cf6');
        }
        const dDS = document.getElementById('dash-upi-diff-sub');
        if (dDS) {
          if (netDiff === 0) dDS.textContent = list.length ? `Reconciled • ${list.length} day(s)` : 'Hospital UPI − Bank UPI';
          else if (netDiff > 0) dDS.textContent = 'Hospital excess • Bank deficit';
          else dDS.textContent = 'Bank excess • Hospital deficit';
        }
      } catch (e) { /* dashboard sync optional */ }
    },

    getMonthlyRollup() {
      const list = app.state.upiReconciliations || [];
      const groups = {};

      list.forEach(r => {
        if (!r.date) return;
        const monthKey = r.date.substring(0, 7);
        if (!groups[monthKey]) {
          groups[monthKey] = {
            monthKey,
            daysCount: 0,
            hospital_upi: 0,
            bank_upi: 0,
            difference: 0,
            matchedDays: 0,
            mismatchedDays: 0
          };
        }
        groups[monthKey].daysCount++;
        const hosp = Number(r.hospital_upi) || 0;
        const bank = Number(r.bank_upi) || 0;
        groups[monthKey].hospital_upi += hosp;
        groups[monthKey].bank_upi += bank;
        const diff = Math.round((hosp - bank) * 100) / 100;
        if (diff === 0) {
          groups[monthKey].matchedDays++;
        } else {
          groups[monthKey].mismatchedDays++;
        }
      });

      const sortedKeys = Object.keys(groups).sort((a, b) => b.localeCompare(a));
      const result = sortedKeys.map((k, index) => {
        const item = groups[k];
        item.difference = Math.round((item.hospital_upi - item.bank_upi) * 100) / 100;

        if (item.hospital_upi > 0) {
          item.variancePercent = Math.round(((item.bank_upi - item.hospital_upi) / item.hospital_upi) * 10000) / 100;
          item.matchRate = Math.max(0, Math.round((1 - (Math.abs(item.difference) / item.hospital_upi)) * 10000) / 100);
        } else if (item.bank_upi === 0) {
          item.variancePercent = 0;
          item.matchRate = 100;
        } else {
          item.variancePercent = 100;
          item.matchRate = 0;
        }

        const [y, m] = k.split('-');
        const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
        item.monthName = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });

        return item;
      });

      return result;
    },

    renderMonthlyComparison() {
      const monthlyData = app.upiReconciliation.getMonthlyRollup();
      const selA = document.getElementById('compare-month-a');
      const selB = document.getElementById('compare-month-b');
      const tbody = document.getElementById('list-upi-monthly');

      if (!monthlyData.length) {
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding: 2.5rem;">No monthly data available yet. Please add daily reconciliation records first.</td></tr>`;
        }
        const container = document.getElementById('month-compare-results-container');
        if (container) {
          container.innerHTML = `<div class="card" style="padding:2rem;text-align:center;color:var(--text-muted);">Please add daily reconciliation records to compare months.</div>`;
        }
        return;
      }

      const currentValA = selA ? selA.value : '';
      const currentValB = selB ? selB.value : '';

      const optionsHtml = monthlyData.map(m => `<option value="${m.monthKey}">${m.monthName} (${m.daysCount} days)</option>`).join('');
      if (selA) {
        selA.innerHTML = optionsHtml;
        if (currentValA && monthlyData.some(m => m.monthKey === currentValA)) {
          selA.value = currentValA;
        } else {
          selA.value = monthlyData[0].monthKey;
        }
      }
      if (selB) {
        selB.innerHTML = optionsHtml;
        if (currentValB && monthlyData.some(m => m.monthKey === currentValB)) {
          selB.value = currentValB;
        } else if (monthlyData.length > 1) {
          selB.value = monthlyData[1].monthKey;
        } else {
          selB.value = monthlyData[0].monthKey;
        }
      }

      app.upiReconciliation.handleMonthCompareChange();

      if (tbody) {
        tbody.innerHTML = '';
        monthlyData.forEach(m => {
          let statusBadge = '';
          if (m.difference === 0) {
            statusBadge = `<span class="badge-matched" style="white-space:nowrap;">✓ Matched</span>`;
          } else if (m.difference > 0) {
            statusBadge = `<span class="badge-mismatch-hosp" style="white-space:nowrap;" title="Hospital statement exceeds bank (Hospital Excess)">Hospital -${app.ui.formatCurrency(m.difference)} (Hospital Excess)</span>`;
          } else {
            statusBadge = `<span class="badge-mismatch-bank" style="white-space:nowrap;" title="Bank statement exceeds hospital (Bank Excess)">Bank +${app.ui.formatCurrency(Math.abs(m.difference))} (Bank Excess)</span>`;
          }

          const tr = document.createElement('tr');
          tr.innerHTML = `
            <td class="font-bold" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${m.monthName}</td>
            <td class="text-center font-mono" style="white-space:nowrap;">${m.daysCount}</td>
            <td class="num-val text-right font-bold" style="color:#0284c7;white-space:nowrap;">${app.ui.formatCurrency(m.hospital_upi)}</td>
            <td class="num-val text-right font-bold" style="color:#8b5cf6;white-space:nowrap;">${app.ui.formatCurrency(m.bank_upi)}</td>
            <td class="num-val text-center font-bold" style="white-space:nowrap;${m.difference === 0 ? 'color:var(--success);' : (m.difference > 0 ? 'color:#0284c7;' : 'color:#8b5cf6;')}">
              ${m.difference === 0 ? app.ui.formatCurrency(0) : ((m.difference > 0 ? '-' : '+') + app.ui.formatCurrency(Math.abs(m.difference)))}
              <div class="text-xs" style="font-size:0.7rem; font-weight:600; white-space:nowrap; color:${m.difference === 0 ? 'var(--success)' : (m.difference > 0 ? '#0284c7' : '#8b5cf6')};">
                ${m.difference === 0 ? 'Reconciled' : (m.difference > 0 ? 'Hospital Excess' : 'Bank Excess')}
              </div>
            </td>
            <td class="text-center" style="white-space:nowrap;">${statusBadge}</td>
          `;
          tbody.appendChild(tr);
        });
      }
    },

    handleMonthCompareChange() {
      const selA = document.getElementById('compare-month-a');
      const selB = document.getElementById('compare-month-b');
      const container = document.getElementById('month-compare-results-container');
      if (!container || !selA || !selB) return;

      const monthlyData = app.upiReconciliation.getMonthlyRollup();
      const monthA = monthlyData.find(m => m.monthKey === selA.value);
      const monthB = monthlyData.find(m => m.monthKey === selB.value);

      if (!monthA || !monthB) {
        container.innerHTML = '';
        return;
      }

      const diffHosp = Math.round((monthA.hospital_upi - monthB.hospital_upi) * 100) / 100;
      const absDiffHosp = Math.abs(diffHosp);

      let pctHosp = 0;
      const baseHosp = Math.min(monthA.hospital_upi, monthB.hospital_upi);
      if (baseHosp > 0) {
        pctHosp = Math.round((absDiffHosp / baseHosp) * 1000) / 10;
      }

      let resultBanner = '';
      if (monthA.monthKey === monthB.monthKey) {
        resultBanner = `
          <div class="month-highlight-banner" style="background: var(--bg-app); border: 1px solid var(--border-color); padding: 0.85rem 1rem;">
            <div style="font-size: 1.25rem;">ℹ️</div>
            <div class="month-highlight-text">
              Please select two different months above to compare.
            </div>
          </div>
        `;
      } else if (monthA.hospital_upi > monthB.hospital_upi) {
        resultBanner = `
          <div class="month-highlight-banner" style="background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.35); padding: 0.85rem 1rem;">
            <div style="font-size: 1.5rem; line-height: 1;">🟢</div>
            <div class="month-highlight-text" style="font-size: 0.95rem;">
              <strong>${monthA.monthName}</strong> has <strong>HIGHER</strong> UPI collection than <strong>${monthB.monthName}</strong> by <strong>+${app.ui.formatCurrency(diffHosp)}</strong>${pctHosp > 0 ? ` (+${pctHosp}%)` : ''}.
            </div>
          </div>
        `;
      } else if (monthB.hospital_upi > monthA.hospital_upi) {
        resultBanner = `
          <div class="month-highlight-banner" style="background: rgba(14, 165, 233, 0.1); border: 1px solid rgba(14, 165, 233, 0.35); padding: 0.85rem 1rem;">
            <div style="font-size: 1.5rem; line-height: 1;">🔵</div>
            <div class="month-highlight-text" style="font-size: 0.95rem;">
              <strong>${monthB.monthName}</strong> has <strong>HIGHER</strong> UPI collection than <strong>${monthA.monthName}</strong> by <strong>+${app.ui.formatCurrency(absDiffHosp)}</strong>${pctHosp > 0 ? ` (+${pctHosp}%)` : ''}.
            </div>
          </div>
        `;
      } else {
        resultBanner = `
          <div class="month-highlight-banner" style="background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.35); padding: 0.85rem 1rem;">
            <div style="font-size: 1.5rem; line-height: 1;">🟡</div>
            <div class="month-highlight-text" style="font-size: 0.95rem;">
              Both <strong>${monthA.monthName}</strong> and <strong>${monthB.monthName}</strong> have the <strong>EXACT SAME</strong> UPI collection (${app.ui.formatCurrency(monthA.hospital_upi)}).
            </div>
          </div>
        `;
      }

      const cardA = `
        <div class="month-compare-card" style="border-top: 4px solid #0284c7; background: var(--bg-card);">
          <div style="display:flex; justify-content:space-between; align-items:center; padding-bottom: 0.5rem; border-bottom: 1px solid var(--border-color);">
            <div style="font-size: 1.05rem; font-weight: 800; color: #0284c7;">${monthA.monthName}</div>
            <span class="badge" style="background: rgba(14, 165, 233, 0.12); color:#0284c7; font-weight:700;">${monthA.daysCount} Days</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.5rem;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span class="text-sm text-muted">Hospital UPI Total:</span>
              <span class="num-val font-bold" style="font-size: 1.15rem; color: #0284c7;">${app.ui.formatCurrency(monthA.hospital_upi)}</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span class="text-sm text-muted">Bank UPI Total:</span>
              <span class="num-val font-bold" style="font-size: 1.15rem; color: #8b5cf6;">${app.ui.formatCurrency(monthA.bank_upi)}</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; padding-top: 0.4rem; border-top: 1px dashed var(--border-color);">
              <span class="text-sm text-muted font-semibold">Difference:</span>
              <span>${monthA.difference === 0 ? '<span class="badge-matched">✓ Matched (₹0.00)</span>' : (monthA.difference > 0 ? `<span class="badge-mismatch-hosp">Hospital -${app.ui.formatCurrency(monthA.difference)} (Hospital Excess)</span>` : `<span class="badge-mismatch-bank">Bank +${app.ui.formatCurrency(Math.abs(monthA.difference))} (Bank Excess)</span>`)}</span>
            </div>
          </div>
        </div>
      `;

      const cardB = `
        <div class="month-compare-card" style="border-top: 4px solid #8b5cf6; background: var(--bg-card);">
          <div style="display:flex; justify-content:space-between; align-items:center; padding-bottom: 0.5rem; border-bottom: 1px solid var(--border-color);">
            <div style="font-size: 1.05rem; font-weight: 800; color: #8b5cf6;">${monthB.monthName}</div>
            <span class="badge" style="background: rgba(139, 92, 246, 0.12); color:#8b5cf6; font-weight:700;">${monthB.daysCount} Days</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.5rem;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span class="text-sm text-muted">Hospital UPI Total:</span>
              <span class="num-val font-bold" style="font-size: 1.15rem; color: #0284c7;">${app.ui.formatCurrency(monthB.hospital_upi)}</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span class="text-sm text-muted">Bank UPI Total:</span>
              <span class="num-val font-bold" style="font-size: 1.15rem; color: #8b5cf6;">${app.ui.formatCurrency(monthB.bank_upi)}</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; padding-top: 0.4rem; border-top: 1px dashed var(--border-color);">
              <span class="text-sm text-muted font-semibold">Difference:</span>
              <span>${monthB.difference === 0 ? '<span class="badge-matched">✓ Matched (₹0.00)</span>' : (monthB.difference > 0 ? `<span class="badge-mismatch-hosp">Hospital -${app.ui.formatCurrency(monthB.difference)} (Hospital Excess)</span>` : `<span class="badge-mismatch-bank">Bank +${app.ui.formatCurrency(Math.abs(monthB.difference))} (Bank Excess)</span>`)}</span>
            </div>
          </div>
        </div>
      `;

      container.innerHTML = `
        ${resultBanner}
        <div class="month-compare-cards-grid" style="grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));">
          ${cardA}
          ${cardB}
        </div>
      `;
    },

    resetFilters() {
      const search = document.getElementById('search-upi');
      if (search) search.value = '';
      const month = document.getElementById('filter-upi-month');
      if (month) month.value = '';
      const monthPicker = document.getElementById('filter-upi-month-picker');
      if (monthPicker) monthPicker.value = '';
      const from = document.getElementById('filter-upi-from');
      if (from) from.value = '';
      const to = document.getElementById('filter-upi-to');
      if (to) to.value = '';
      const status = document.getElementById('filter-upi-status');
      if (status) status.value = 'all';
      const sort = document.getElementById('sort-upi');
      if (sort) sort.value = 'date_desc';
      app.upiReconciliation.renderTable();
    },

    exportExcel(mode = 'daily') {
      if (typeof XLSX === 'undefined') {
        app.ui.showToast('Excel library not loaded.', 'error');
        return;
      }

      if (mode === 'daily') {
        const list = app.upiReconciliation.getFilteredList();
        if (!list.length) {
          app.ui.showToast('No entries to export.', 'warning');
          return;
        }

        const data = list.map((r, i) => ({
          '#': i + 1,
          'Date': r.date,
          'Hospital Statement UPI': Number(r.hospital_upi) || 0,
          'Bank UPI Statement': Number(r.bank_upi) || 0,
          'Difference (Bank - Hospital: Bank Excess +, Hospital Excess -)': Math.round((-(Number(r.difference) || 0)) * 100) / 100,
          'Status': r.status === 'matched' ? 'Matched' : 'Discrepancy',
          'Remarks': r.remarks || ''
        }));

        const ws = XLSX.utils.json_to_sheet(data);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Daily_UPI_Reconciliation');
        XLSX.writeFile(wb, `NoorHospital_UPI_Reconciliation_${new Date().toISOString().split('T')[0]}.xlsx`);
        app.ui.showToast('Daily reconciliation exported to Excel!', 'success');
      } else {
        const monthly = app.upiReconciliation.getMonthlyRollup();
        if (!monthly.length) {
          app.ui.showToast('No monthly data to export.', 'warning');
          return;
        }

        const data = monthly.map(m => ({
          'Month': m.monthName,
          'Days Reconciled': m.daysCount,
          'Hospital UPI Total': m.hospital_upi,
          'Bank UPI Total': m.bank_upi,
          'Difference (Bank - Hospital: Bank Excess +, Hospital Excess -)': Math.round((-m.difference) * 100) / 100,
          'Status': m.difference === 0 ? 'Matched' : 'Discrepancy'
        }));

        const ws = XLSX.utils.json_to_sheet(data);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Monthly_UPI_Comparison');
        XLSX.writeFile(wb, `NoorHospital_UPI_Monthly_Comparison_${new Date().toISOString().split('T')[0]}.xlsx`);
        app.ui.showToast('Monthly comparison exported to Excel!', 'success');
      }
    },

    printReport(mode = 'daily') {
      const w = window.open('', '_blank');
      if (!w) {
        app.ui.showToast('Please allow popups to print report.', 'warning');
        return;
      }

      if (mode === 'daily') {
        const _list = app.upiReconciliation.getFilteredList();
        // PRINT: older-first starting April (01-04-2026) — ascending by date
        const list = [..._list].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        const totalHosp = list.reduce((s, r) => s + (Number(r.hospital_upi) || 0), 0);
        const totalBank = list.reduce((s, r) => s + (Number(r.bank_upi) || 0), 0);
        const totalDiff = Math.round((totalHosp - totalBank) * 100) / 100;

        const rowsHtml = list.map((r, i) => `
          <tr>
            <td style="text-align:center;">${i + 1}</td>
            <td style="white-space:nowrap;">${app.ui.formatDate(r.date)}</td>
            <td style="text-align:right;white-space:nowrap;">₹${(Number(r.hospital_upi) || 0).toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
            <td style="text-align:right;white-space:nowrap;">₹${(Number(r.bank_upi) || 0).toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
            <td style="text-align:center; font-weight:bold; white-space:nowrap; color:${(Number(r.difference)||0)===0 ? '#059669' : '#dc2626'};">
              ${(() => { const _d = Number(r.difference) || 0; if (_d === 0) return '₹' + (0).toLocaleString('en-IN', {minimumFractionDigits:2}); return (_d > 0 ? '-₹' : '+₹') + Math.abs(_d).toLocaleString('en-IN', {minimumFractionDigits:2}); })()}
            </td>
            <td>${r.remarks ? app.ui.escapeHTML(r.remarks) : '-'}</td>
          </tr>
        `).join('');

        w.document.write(`
          <!DOCTYPE html>
          <html>
          <head>
            <title>UPI Transaction Daily Reconciliation Report - Noor Hospital</title>
            <style>
              body { font-family: system-ui, -apple-system, sans-serif; padding: 25px; color: #111; }
              .header { text-align: center; border-bottom: 2px solid #0284c7; padding-bottom: 12px; margin-bottom: 20px; }
              .header h1 { margin: 0; font-size: 22px; color: #0284c7; }
              .header p { margin: 4px 0 0; font-size: 13px; color: #555; }
              .summary-box { display: flex; justify-content: space-around; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; margin-bottom: 20px; }
              .summary-item { text-align: center; }
              .summary-item .val { font-size: 16px; font-weight: bold; }
              .summary-item .lbl { font-size: 11px; color: #64748b; text-transform: uppercase; }
              table { width: 100%; border-collapse: collapse; font-size: 12px; }
              th, td { border: 1px solid #cbd5e1; padding: 8px 10px; }
              th { background: #f1f5f9; text-align: left; }
              .footer { margin-top: 40px; display: flex; justify-content: space-between; font-size: 12px; color: #64748b; }
            </style>
          </head>
          <body>
            <div class="header">
              <h1>NOOR HOSPITAL</h1>
              <p>Daily UPI Transaction Reconciliation Report • Generated: ${new Date().toLocaleString()}</p>
            </div>
            <div class="summary-box">
              <div class="summary-item"><div class="val">₹${totalHosp.toLocaleString('en-IN', {minimumFractionDigits:2})}</div><div class="lbl">Hospital Statement UPI</div></div>
              <div class="summary-item"><div class="val">₹${totalBank.toLocaleString('en-IN', {minimumFractionDigits:2})}</div><div class="lbl">Bank UPI Statement</div></div>
              <div class="summary-item"><div class="val" style="color:${totalDiff === 0 ? '#059669' : '#dc2626'};white-space:nowrap;">${totalDiff === 0 ? '₹' + (0).toLocaleString('en-IN', {minimumFractionDigits:2}) : ((totalDiff > 0 ? '-₹' : '+₹') + Math.abs(totalDiff).toLocaleString('en-IN', {minimumFractionDigits:2}))}</div><div class="lbl">Net Difference</div></div>
              <div class="summary-item"><div class="val">${list.length} Days</div><div class="lbl">Total Days</div></div>
            </div>
            <table>
              <thead>
                <tr>
                  <th style="width:30px; text-align:center;">#</th>
                  <th>Date</th>
                  <th style="text-align:right;">Hospital Statement UPI</th>
                  <th style="text-align:right;">Bank UPI Statement</th>
                  <th style="text-align:center;">Difference</th>
                  <th>Remarks</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
          </body>
          </html>
        `);
      } else {
        const _monthly = app.upiReconciliation.getMonthlyRollup();
        // PRINT: older-first starting April — ascending by monthKey
        const monthly = [..._monthly].sort((a, b) => (a.monthKey || '').localeCompare(b.monthKey || ''));
        const rowsHtml = monthly.map((m, i) => `
          <tr>
            <td><strong>${m.monthName}</strong></td>
            <td style="text-align:center;">${m.daysCount}</td>
            <td style="text-align:right;">₹${m.hospital_upi.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
            <td style="text-align:right;">₹${m.bank_upi.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
            <td style="text-align:center; font-weight:bold; white-space:nowrap; color:${m.difference === 0 ? '#059669' : '#dc2626'};">
              ${m.difference === 0 ? '₹' + (0).toLocaleString('en-IN', {minimumFractionDigits:2}) : ((m.difference > 0 ? '-₹' : '+₹') + Math.abs(m.difference).toLocaleString('en-IN', {minimumFractionDigits:2}))}
            </td>
            <td style="text-align:center;">${m.difference === 0 ? '✓ Matched' : 'Discrepancy'}</td>
          </tr>
        `).join('');

        w.document.write(`
          <!DOCTYPE html>
          <html>
          <head>
            <title>UPI Monthly Comparison Report - Noor Hospital</title>
            <style>
              body { font-family: system-ui, -apple-system, sans-serif; padding: 25px; color: #111; }
              .header { text-align: center; border-bottom: 2px solid #8b5cf6; padding-bottom: 12px; margin-bottom: 20px; }
              .header h1 { margin: 0; font-size: 22px; color: #8b5cf6; }
              .header p { margin: 4px 0 0; font-size: 13px; color: #555; }
              table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 15px; }
              th, td { border: 1px solid #cbd5e1; padding: 8px 10px; }
              th { background: #f1f5f9; text-align: left; }
              .footer { margin-top: 40px; display: flex; justify-content: space-between; font-size: 12px; color: #64748b; }
            </style>
          </head>
          <body>
            <div class="header">
              <h1>NOOR HOSPITAL</h1>
              <p>Monthly UPI Reconciliation & Comparison Statement • Generated: ${new Date().toLocaleString()}</p>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th style="text-align:center;">Days</th>
                  <th style="text-align:right;">Hospital UPI Total</th>
                  <th style="text-align:right;">Bank UPI Total</th>
                  <th style="text-align:center;">Difference</th>
                  <th style="text-align:center;">Status</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
          </body>
          </html>
        `);
      }

      w.document.close();
      setTimeout(() => {
        w.print();
      }, 300);
    },

    selectedReportMonth: '',
    selectedReportMonths: [],
    reportMode: 'single',

    setReportMode(mode = 'single') {
      app.upiReconciliation.reportMode = mode;
      const btnSingle = document.getElementById('btn-report-mode-single');
      const btnMulti = document.getElementById('btn-report-mode-multi');
      const ctrlSingle = document.getElementById('upi-report-controls-single');
      const ctrlMulti = document.getElementById('upi-report-controls-multi');
      const cardMulti = document.getElementById('card-multi-month-summary');

      if (btnSingle) btnSingle.classList.toggle('active', mode === 'single');
      if (btnMulti) btnMulti.classList.toggle('active', mode === 'multiple');

      if (ctrlSingle) ctrlSingle.style.display = mode === 'single' ? 'flex' : 'none';
      if (ctrlMulti) ctrlMulti.style.display = mode === 'multiple' ? 'flex' : 'none';
      if (cardMulti) cardMulti.style.display = mode === 'multiple' ? 'block' : 'none';

      if (mode === 'multiple' && (!app.upiReconciliation.selectedReportMonths || !app.upiReconciliation.selectedReportMonths.length)) {
        app.upiReconciliation.populateMultiMonthCheckboxes();
      }

      app.upiReconciliation.renderMonthlyReport();
    },

    populateMonthlyReportDropdown() {
      const select = document.getElementById('report-upi-month-select');
      const picker = document.getElementById('report-upi-month-picker');
      if (!select) return;

      const list = app.state.upiReconciliations || [];
      const monthsSet = new Set();
      list.forEach(r => {
        if (r.date && r.date.length >= 7) {
          monthsSet.add(r.date.substring(0, 7));
        }
      });

      // Always ensure current month is in set
      const currentMonthKey = new Date().toISOString().substring(0, 7);
      monthsSet.add(currentMonthKey);

      const sortedMonths = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
      
      if (!app.upiReconciliation.selectedReportMonth || !monthsSet.has(app.upiReconciliation.selectedReportMonth)) {
        app.upiReconciliation.selectedReportMonth = sortedMonths[0];
      }

      select.innerHTML = sortedMonths.map(mKey => {
        const [y, m] = mKey.split('-');
        const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
        const mName = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
        const count = list.filter(r => r.date && r.date.startsWith(mKey)).length;
        return `<option value="${mKey}">${mName} (${count} Day${count === 1 ? '' : 's'})</option>`;
      }).join('');

      select.value = app.upiReconciliation.selectedReportMonth;
      if (picker) picker.value = app.upiReconciliation.selectedReportMonth;
    },

    populateMultiMonthCheckboxes() {
      const container = document.getElementById('report-upi-months-checkboxes');
      const fromInput = document.getElementById('report-upi-range-from');
      const toInput = document.getElementById('report-upi-range-to');

      const list = app.state.upiReconciliations || [];
      const monthsSet = new Set();
      list.forEach(r => {
        if (r.date && r.date.length >= 7) {
          monthsSet.add(r.date.substring(0, 7));
        }
      });
      const currentMonthKey = new Date().toISOString().substring(0, 7);
      monthsSet.add(currentMonthKey);

      const sortedMonths = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));

      if (!app.upiReconciliation.selectedReportMonths || !app.upiReconciliation.selectedReportMonths.length) {
        // Default to last 3 available months
        app.upiReconciliation.selectedReportMonths = sortedMonths.slice(0, 3);
      }

      if (fromInput && !fromInput.value && sortedMonths.length > 0) {
        fromInput.value = sortedMonths[sortedMonths.length - 1];
      }
      if (toInput && !toInput.value && sortedMonths.length > 0) {
        toInput.value = sortedMonths[0];
      }

      if (!container) return;

      container.innerHTML = sortedMonths.map(mKey => {
        const [y, m] = mKey.split('-');
        const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
        const mName = dateObj.toLocaleString('en-IN', { month: 'short', year: 'numeric' });
        const count = list.filter(r => r.date && r.date.startsWith(mKey)).length;
        const isChecked = app.upiReconciliation.selectedReportMonths.includes(mKey);

        return `
          <label class="upi-month-chip ${isChecked ? 'active' : ''}" style="display:inline-flex; align-items:center; gap:0.35rem; padding:0.35rem 0.65rem; border-radius:999px; border:1px solid ${isChecked ? '#0284c7' : 'var(--border-color)'}; background:${isChecked ? 'rgba(2,132,199,0.15)' : 'var(--bg-app)'}; font-size:0.8rem; font-weight:700; color:${isChecked ? '#0284c7' : 'var(--text-main)'}; cursor:pointer; user-select:none; transition:all 0.15s ease;">
            <input type="checkbox" value="${mKey}" ${isChecked ? 'checked' : ''} onchange="app.upiReconciliation.toggleReportMonth('${mKey}')" style="accent-color:#0284c7; width:14px; height:14px; cursor:pointer;">
            <span>${mName}</span>
            <span style="font-size:0.7rem; opacity:0.75; font-family:var(--font-mono);">(${count})</span>
          </label>
        `;
      }).join('');
    },

    toggleReportMonth(monthKey) {
      if (!app.upiReconciliation.selectedReportMonths) app.upiReconciliation.selectedReportMonths = [];
      const idx = app.upiReconciliation.selectedReportMonths.indexOf(monthKey);
      if (idx !== -1) {
        app.upiReconciliation.selectedReportMonths.splice(idx, 1);
      } else {
        app.upiReconciliation.selectedReportMonths.push(monthKey);
        app.upiReconciliation.selectedReportMonths.sort((a, b) => b.localeCompare(a));
      }
      app.upiReconciliation.populateMultiMonthCheckboxes();
      app.upiReconciliation.renderMonthlyReport();
    },

    setMultiMonthPreset(preset = 'all') {
      const list = app.state.upiReconciliations || [];
      const monthsSet = new Set();
      list.forEach(r => {
        if (r.date && r.date.length >= 7) monthsSet.add(r.date.substring(0, 7));
      });
      monthsSet.add(new Date().toISOString().substring(0, 7));
      const sortedMonths = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));

      if (preset === 'all') {
        app.upiReconciliation.selectedReportMonths = [...sortedMonths];
      } else if (preset === 'last3') {
        app.upiReconciliation.selectedReportMonths = sortedMonths.slice(0, 3);
      } else if (preset === 'last6') {
        app.upiReconciliation.selectedReportMonths = sortedMonths.slice(0, 6);
      } else if (preset === 'clear') {
        app.upiReconciliation.selectedReportMonths = [];
      }

      app.upiReconciliation.populateMultiMonthCheckboxes();
      app.upiReconciliation.renderMonthlyReport();
    },

    applyMonthRange() {
      let from = document.getElementById('report-upi-range-from')?.value;
      let to = document.getElementById('report-upi-range-to')?.value;

      if (!from || !to) {
        app.ui.showToast('Please select both From and To months.', 'warning');
        return;
      }

      if (from > to) {
        const tmp = from;
        from = to;
        to = tmp;
        const fromEl = document.getElementById('report-upi-range-from');
        const toEl = document.getElementById('report-upi-range-to');
        if (fromEl) fromEl.value = from;
        if (toEl) toEl.value = to;
      }

      // Generate all YYYY-MM months between from and to
      const [fromY, fromM] = from.split('-').map(Number);
      const [toY, toM] = to.split('-').map(Number);
      const selected = [];

      let curY = fromY;
      let curM = fromM;

      while (curY < toY || (curY === toY && curM <= toM)) {
        const mKey = `${curY}-${String(curM).padStart(2, '0')}`;
        selected.push(mKey);
        curM++;
        if (curM > 12) {
          curM = 1;
          curY++;
        }
      }

      selected.sort((a, b) => b.localeCompare(a));
      app.upiReconciliation.selectedReportMonths = selected;
      app.upiReconciliation.populateMultiMonthCheckboxes();
      app.upiReconciliation.renderMonthlyReport();
      app.ui.showToast(`Applied range: ${selected.length} month(s) selected!`, 'success');
    },

    handleReportMonthChange(source = 'dropdown') {
      const select = document.getElementById('report-upi-month-select');
      const picker = document.getElementById('report-upi-month-picker');
      let targetMonth = '';

      if (source === 'dropdown' && select) {
        targetMonth = select.value;
        if (picker) picker.value = targetMonth;
      } else if (source === 'picker' && picker) {
        targetMonth = picker.value;
        if (select) {
          let opt = Array.from(select.options).find(o => o.value === targetMonth);
          if (!opt && targetMonth) {
            const [y, m] = targetMonth.split('-');
            const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
            const mName = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
            const newOpt = document.createElement('option');
            newOpt.value = targetMonth;
            newOpt.textContent = `${mName} (0 Days)`;
            select.insertBefore(newOpt, select.firstChild);
          }
          select.value = targetMonth;
        }
      }

      if (targetMonth) {
        app.upiReconciliation.selectedReportMonth = targetMonth;
        app.upiReconciliation.renderMonthlyReport();
      }
    },

    setReportMonthQuick(type = 'current') {
      const now = new Date();
      let targetMonth = '';

      if (type === 'current') {
        targetMonth = now.toISOString().substring(0, 7);
      } else if (type === 'previous') {
        const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const y = prev.getFullYear();
        const m = String(prev.getMonth() + 1).padStart(2, '0');
        targetMonth = `${y}-${m}`;
      }

      const select = document.getElementById('report-upi-month-select');
      const picker = document.getElementById('report-upi-month-picker');
      if (select) {
        let opt = Array.from(select.options).find(o => o.value === targetMonth);
        if (!opt && targetMonth) {
          const [y, m] = targetMonth.split('-');
          const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
          const mName = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
          const newOpt = document.createElement('option');
          newOpt.value = targetMonth;
          newOpt.textContent = `${mName} (0 Days)`;
          select.insertBefore(newOpt, select.firstChild);
        }
        select.value = targetMonth;
      }
      if (picker) picker.value = targetMonth;

      app.upiReconciliation.selectedReportMonth = targetMonth;
      app.upiReconciliation.renderMonthlyReport();
    },

    renderMonthlyReport() {
      const mode = app.upiReconciliation.reportMode || 'single';
      let targetMonths = [];

      if (mode === 'single') {
        app.upiReconciliation.populateMonthlyReportDropdown();
        if (app.upiReconciliation.selectedReportMonth) {
          targetMonths = [app.upiReconciliation.selectedReportMonth];
        }
      } else {
        app.upiReconciliation.populateMultiMonthCheckboxes();
        targetMonths = app.upiReconciliation.selectedReportMonths || [];
      }

      const targetSet = new Set(targetMonths);
      const allList = (app.state.upiReconciliations || []).filter(r => r.date && targetSet.has(r.date.substring(0, 7)));

      // Title & Label
      let displayTitle = '';
      if (mode === 'single') {
        if (targetMonths[0]) {
          const [y, m] = targetMonths[0].split('-');
          const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
          displayTitle = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
        } else {
          displayTitle = 'No Month Selected';
        }
      } else {
        displayTitle = targetMonths.length ? `${targetMonths.length} Months Selected` : 'No Months Selected';
      }

      // Calculate combined KPIs
      const monthHosp = allList.reduce((sum, r) => sum + (Number(r.hospital_upi) || 0), 0);
      const monthBank = allList.reduce((sum, r) => sum + (Number(r.bank_upi) || 0), 0);
      const monthDiff = Math.round((monthHosp - monthBank) * 100) / 100;
      const matchedCount = allList.filter(r => (Number(r.difference) || 0) === 0).length;
      const mismatchCount = allList.length - matchedCount;
      const matchRate = allList.length > 0 ? Math.round((matchedCount / allList.length) * 1000) / 10 : 100;

      // Update KPIs
      const elTitle = document.getElementById('kpi-report-month-title');
      if (elTitle) elTitle.textContent = displayTitle;

      const elHosp = document.getElementById('kpi-report-hospital');
      if (elHosp) elHosp.textContent = app.ui.formatCurrency(monthHosp);

      const elBank = document.getElementById('kpi-report-bank');
      if (elBank) elBank.textContent = app.ui.formatCurrency(monthBank);

      const elDiff = document.getElementById('kpi-report-diff');
      const elDiffSub = document.getElementById('kpi-report-diff-sub');
      if (elDiff) {
        if (monthDiff === 0) {
          elDiff.innerHTML = `${app.ui.formatCurrency(0)} <span style="font-size:0.75rem; font-weight:700; color:var(--success); background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.3); padding:2px 7px; border-radius:999px; vertical-align:middle; display:inline-block; margin-left:4px; font-family:var(--font-sans);">Reconciled</span>`;
          elDiff.style.color = 'var(--success)';
          if (elDiffSub) elDiffSub.innerHTML = '<span style="color:var(--success); font-weight:700;">✓ Perfectly Reconciled (Hospital = Bank)</span>';
        } else if (monthDiff > 0) {
          elDiff.innerHTML = `-${app.ui.formatCurrency(monthDiff)} <span style="font-size:0.75rem; font-weight:700; color:#0284c7; background:rgba(2,132,199,0.12); border:1px solid rgba(2,132,199,0.3); padding:2px 7px; border-radius:999px; vertical-align:middle; display:inline-block; margin-left:4px; font-family:var(--font-sans);">Hospital Excess</span>`;
          elDiff.style.color = '#0284c7';
          if (elDiffSub) elDiffSub.innerHTML = '<span style="color:#0284c7; font-weight:700;">Hospital statement has excess</span> &bull; Bank deficit';
        } else {
          const absDiff = Math.abs(monthDiff);
          elDiff.innerHTML = `+${app.ui.formatCurrency(absDiff)} <span style="font-size:0.75rem; font-weight:700; color:#8b5cf6; background:rgba(139,92,246,0.12); border:1px solid rgba(139,92,246,0.3); padding:2px 7px; border-radius:999px; vertical-align:middle; display:inline-block; margin-left:4px; font-family:var(--font-sans);">Bank Excess</span>`;
          elDiff.style.color = '#8b5cf6';
          if (elDiffSub) elDiffSub.innerHTML = '<span style="color:#8b5cf6; font-weight:700;">Bank statement has excess</span> &bull; Hospital deficit';
        }
      }

      const elStatus = document.getElementById('kpi-report-status');
      const elStatusSub = document.getElementById('kpi-report-status-sub');
      if (elStatus) {
        if (!allList.length) {
          elStatus.innerHTML = '<span class="text-muted text-sm">No Entries</span>';
        } else if (mismatchCount === 0) {
          elStatus.innerHTML = `<span class="badge-matched">✓ 100% Reconciled</span>`;
        } else {
          elStatus.innerHTML = `<span class="badge-mismatch-bank">⚠️ ${mismatchCount} Discrepanc${mismatchCount === 1 ? 'y' : 'ies'}</span>`;
        }
      }
      if (elStatusSub) {
        elStatusSub.textContent = allList.length ? `${allList.length} Day(s) • ${matchedCount} Matched (${matchRate}%)` : (targetMonths.length ? '0 entries in selected period' : 'Select at least 1 month');
      }

      // Build Month-by-Month Summaries for all target months
      const monthSummaries = targetMonths.map(mKey => {
        const [y, m] = mKey.split('-');
        const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
        const mName = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });

        const mEntries = (app.state.upiReconciliations || []).filter(r => r.date && r.date.startsWith(mKey));
        const mHosp = mEntries.reduce((s, r) => s + (Number(r.hospital_upi) || 0), 0);
        const mBank = mEntries.reduce((s, r) => s + (Number(r.bank_upi) || 0), 0);
        const mDiff = Math.round((mHosp - mBank) * 100) / 100;
        const mMatched = mEntries.filter(r => (Number(r.difference) || 0) === 0).length;
        const mMismatch = mEntries.length - mMatched;

        return {
          monthKey: mKey,
          monthName: mName,
          entries: mEntries,
          daysCount: mEntries.length,
          hospital_upi: mHosp,
          bank_upi: mBank,
          difference: mDiff,
          matchedDays: mMatched,
          mismatchDays: mMismatch
        };
      });

      // Filter by status for Month-Wise display
      const statusFilter = document.getElementById('filter-upi-report-status')?.value || 'all';
      let displayMonths = [...monthSummaries];
      if (statusFilter === 'matched') {
        displayMonths = displayMonths.filter(m => m.difference === 0 && m.mismatchDays === 0);
      } else if (statusFilter === 'mismatched') {
        displayMonths = displayMonths.filter(m => m.difference !== 0 || m.mismatchDays > 0);
      }

      // Update Discrepancy Alert / Highlights Box
      const alertContainer = document.getElementById('upi-report-discrepancy-alert');
      if (alertContainer) {
        if (!allList.length) {
          alertContainer.innerHTML = '';
        } else if (mismatchCount === 0) {
          alertContainer.innerHTML = `
            <div class="month-highlight-banner" style="background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.35); padding: 0.85rem 1rem; border-radius: var(--radius-md); display: flex; align-items: center; gap: 0.75rem;">
              <div style="font-size: 1.5rem; line-height: 1;">🟢</div>
              <div>
                <div style="font-weight: 800; color: var(--success); font-size: 0.95rem;">Perfect Reconciliation for ${displayTitle}</div>
                <div class="text-xs text-muted" style="margin-top: 2px;">All ${allList.length} daily entries match completely between Hospital statement and Bank UPI (Difference: ₹0.00).</div>
              </div>
            </div>
          `;
        } else {
          const discrepancies = allList.filter(r => (Number(r.difference) || 0) !== 0);
          const discRows = discrepancies.map(r => {
            const d = Number(r.difference) || 0;
            const diffText = d > 0 ? `Hospital Excess: -${app.ui.formatCurrency(d)} (Bank Deficit)` : `Bank Excess: +${app.ui.formatCurrency(Math.abs(d))} (Hospital Deficit)`;
            return `
              <li style="display:flex; justify-content:space-between; align-items:center; padding: 0.5rem 0; border-bottom: 1px dashed rgba(239,68,68,0.2); flex-wrap:wrap; gap:0.4rem;">
                <div>
                  <strong>${app.ui.formatDate(r.date)}:</strong>
                  <span style="color:#0284c7; margin-left: 6px; font-weight:600;">Hosp: ${app.ui.formatCurrency(r.hospital_upi)}</span>
                  <span style="color:#8b5cf6; margin-left: 6px; font-weight:600;">Bank: ${app.ui.formatCurrency(r.bank_upi)}</span>
                  <span class="${d > 0 ? 'badge-mismatch-hosp' : 'badge-mismatch-bank'}" style="margin-left: 8px;">${diffText}</span>
                  ${r.remarks ? `<span class="text-xs text-muted" style="margin-left: 6px;">(${app.ui.escapeHTML(r.remarks)})</span>` : ''}
                </div>
                <div style="display:flex; align-items:center; gap: 0.5rem;">
                  <span style="font-weight:700; font-family:var(--font-mono); color:${d > 0 ? '#0284c7' : '#8b5cf6'};">
                    ${d === 0 ? app.ui.formatCurrency(0) : ((d > 0 ? '-' : '+') + app.ui.formatCurrency(Math.abs(d)))}
                  </span>
                  <button type="button" class="btn btn-secondary btn-sm" onclick="app.upiReconciliation.initiateEdit(${r.id})" style="padding: 2px 8px; font-size: 0.75rem;">Edit</button>
                </div>
              </li>
            `;
          }).join('');

          alertContainer.innerHTML = `
            <div class="month-highlight-banner" style="background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.3); padding: 0.85rem 1rem; border-radius: var(--radius-md);">
              <div style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem;">
                <span style="font-size: 1.25rem;">⚠️</span>
                <strong style="color: #ef4444; font-size: 0.95rem;">${mismatchCount} Discrepancy Day${mismatchCount === 1 ? '' : 's'} in ${displayTitle}:</strong>
              </div>
              <ul style="list-style: none; padding: 0; margin: 0; font-size: 0.82rem;">
                ${discRows}
              </ul>
            </div>
          `;
        }
      }

      // Update table header elements
      const nameEl = document.getElementById('report-table-month-name');
      if (nameEl) nameEl.textContent = `${displayTitle} (Month-Wise)`;
      const badgeEl = document.getElementById('report-table-count-badge');
      if (badgeEl) badgeEl.textContent = `${displayMonths.length} Month${displayMonths.length === 1 ? '' : 's'}`;

      const tbody = document.getElementById('list-upi-monthly-report');
      const tfoot = document.getElementById('foot-upi-monthly-report');
      const mobileList = document.getElementById('mobile-list-upi-monthly-report');

      if (!tbody) return;

      if (!displayMonths.length) {
        tbody.innerHTML = `<tr><td colspan="9" class="text-center text-muted" style="padding: 2.5rem;">
          <div style="display:flex;flex-direction:column;align-items:center;gap:0.5rem;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="width:36px;height:36px;opacity:0.5;"><rect width="18" height="18" x="3" y="4" rx="2" ry="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/></svg>
            <span>No monthly statement records match for ${displayTitle} (${statusFilter === 'all' ? 'no data in selected period' : 'no months match status filter'}).</span>
          </div>
        </td></tr>`;
        if (tfoot) tfoot.innerHTML = '';
        if (mobileList) mobileList.innerHTML = `<div class="text-center text-muted" style="padding:2rem;">No months found for ${displayTitle}.</div>`;
        return;
      }

      tbody.innerHTML = '';
      if (mobileList) mobileList.innerHTML = '';

      let aggHosp = 0;
      let aggBank = 0;
      let aggDays = 0;
      let aggMatched = 0;
      let aggMismatch = 0;

      displayMonths.forEach((m, idx) => {
        aggHosp += m.hospital_upi;
        aggBank += m.bank_upi;
        aggDays += m.daysCount;
        aggMatched += m.matchedDays;
        aggMismatch += m.mismatchDays;

        let statusBadge = '';
        if (!m.daysCount) {
          statusBadge = '<span class="text-muted text-xs">No Data</span>';
        } else if (m.difference === 0 && m.mismatchDays === 0) {
          statusBadge = '<span class="badge-matched">✓ 100% Reconciled</span>';
        } else if (m.difference > 0) {
          statusBadge = `<span class="badge-mismatch-hosp" title="Hospital statement exceeds bank (Hospital Excess)">Hospital -${app.ui.formatCurrency(m.difference)} (Hospital Excess)</span>`;
        } else {
          statusBadge = `<span class="badge-mismatch-bank" title="Bank statement exceeds hospital (Bank Excess)">Bank +${app.ui.formatCurrency(Math.abs(m.difference))} (Bank Excess)</span>`;
        }

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="text-center font-mono text-muted text-xs" style="opacity:0.7;">${idx + 1}</td>
          <td>
            <div style="font-weight:700; font-size:0.95rem; color:var(--text-main);">${m.monthName}</div>
            <div class="text-xs text-muted font-mono">${m.monthKey}</div>
          </td>
          <td class="text-center font-mono font-semibold">${m.daysCount} Day(s)</td>
          <td class="num-val text-right font-bold" style="color:#0284c7;">${app.ui.formatCurrency(m.hospital_upi)}</td>
          <td class="num-val text-right font-bold" style="color:#8b5cf6;">${app.ui.formatCurrency(m.bank_upi)}</td>
          <td class="num-val text-center font-bold" style="${m.difference === 0 ? 'color:var(--success);' : (m.difference > 0 ? 'color:#0284c7;' : 'color:#8b5cf6;')}">
            ${m.difference === 0 ? app.ui.formatCurrency(0) : ((m.difference > 0 ? '-' : '+') + app.ui.formatCurrency(Math.abs(m.difference)))}
            <div class="text-xs" style="font-size:0.7rem; font-weight:600; color:${m.difference === 0 ? 'var(--success)' : (m.difference > 0 ? '#0284c7' : '#8b5cf6')};">
              ${m.difference === 0 ? 'Reconciled' : (m.difference > 0 ? 'Hospital Excess' : 'Bank Excess')}
            </div>
          </td>
          <td class="text-center font-mono text-xs">
            <span style="color:var(--success); font-weight:700;">${m.matchedDays} Matched</span>
            ${m.mismatchDays > 0 ? ` &bull; <span style="color:#ef4444; font-weight:700;">${m.mismatchDays} Disc.</span>` : ''}
          </td>
          <td class="text-center">${statusBadge}</td>
          <td class="text-center">
            <button type="button" class="btn btn-secondary btn-sm" onclick="app.upiReconciliation.showMonthDaysBreakdown('${m.monthKey}')" title="View daily entries of ${m.monthName}" style="padding: 3px 8px; font-size: 0.75rem; white-space: nowrap;">
              👁️ View Days
            </button>
          </td>
        `;
        tbody.appendChild(tr);

        if (mobileList) {
          const mCard = document.createElement('div');
          mCard.className = 'mobile-record-card';
          mCard.style.borderLeft = m.difference === 0 ? '4px solid #10b981' : (m.difference > 0 ? '4px solid #0284c7' : '4px solid #8b5cf6');
          mCard.innerHTML = `
            <div class="mobile-record-header">
              <span class="mobile-record-title">${m.monthName}</span>
              ${statusBadge}
            </div>
            <div class="mobile-record-body" style="display:grid; grid-template-columns:1fr 1fr; gap:0.5rem; margin:0.5rem 0;">
              <div>
                <span class="text-xs text-muted" style="display:block;">Hospital UPI Total:</span>
                <span class="font-bold font-mono" style="color:#0284c7;">${app.ui.formatCurrency(m.hospital_upi)}</span>
              </div>
              <div>
                <span class="text-xs text-muted" style="display:block;">Bank UPI Total:</span>
                <span class="font-bold font-mono" style="color:#8b5cf6;">${app.ui.formatCurrency(m.bank_upi)}</span>
              </div>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:0.4rem; padding-top:0.4rem; border-top:1px dashed var(--border-color); font-size:0.8rem;">
              <span>Net Difference: <strong style="color:${m.difference === 0 ? 'var(--success)' : (m.difference > 0 ? '#0284c7' : '#8b5cf6')}">${m.difference === 0 ? app.ui.formatCurrency(0) : ((m.difference > 0 ? '-' : '+') + app.ui.formatCurrency(Math.abs(m.difference)))}</strong></span>
              <span class="text-xs text-muted font-mono">${m.daysCount} Days (${m.matchedDays} M / ${m.mismatchDays} D)</span>
            </div>
            <div class="mobile-record-actions" style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:0.5rem;">
              <button type="button" class="btn btn-secondary btn-sm" onclick="app.upiReconciliation.showMonthDaysBreakdown('${m.monthKey}')">👁️ View Days (${m.daysCount})</button>
            </div>
          `;
          mobileList.appendChild(mCard);
        }
      });

      // Update table footer
      const aggDiff = Math.round((aggHosp - aggBank) * 100) / 100;
      if (tfoot) {
        tfoot.innerHTML = `
          <tr>
            <td colspan="2" style="padding: 10px 12px; font-weight: 800;">
              TOTAL (${displayMonths.length} Month${displayMonths.length === 1 ? '' : 's'})
            </td>
            <td class="text-center font-mono font-bold" style="padding: 10px 12px;">${aggDays} Days</td>
            <td class="num-val text-right font-bold" style="color:#0284c7; padding: 10px 12px; font-size: 1rem;">
              ${app.ui.formatCurrency(aggHosp)}
            </td>
            <td class="num-val text-right font-bold" style="color:#8b5cf6; padding: 10px 12px; font-size: 1rem;">
              ${app.ui.formatCurrency(aggBank)}
            </td>
            <td class="num-val text-center font-bold" style="padding: 10px 12px; color:${aggDiff === 0 ? 'var(--success)' : (aggDiff > 0 ? '#0284c7' : '#8b5cf6')};">
              ${aggDiff === 0 ? app.ui.formatCurrency(0) : ((aggDiff > 0 ? '-' : '+') + app.ui.formatCurrency(Math.abs(aggDiff)))}
              <div class="text-xs" style="font-size:0.72rem; font-weight:700; color:${aggDiff === 0 ? 'var(--success)' : (aggDiff > 0 ? '#0284c7' : '#8b5cf6')};">
                ${aggDiff === 0 ? 'Reconciled' : (aggDiff > 0 ? 'Hospital Excess' : 'Bank Excess')}
              </div>
            </td>
            <td class="text-center text-xs" style="padding: 10px 12px;">
              ${aggMatched} Matched &bull; ${aggMismatch} Disc.
            </td>
            <td class="text-center" style="padding: 10px 12px;">
              ${aggDiff === 0 ? '<span class="badge-matched">✓ Reconciled</span>' : (aggDiff > 0 ? `<span class="badge-mismatch-hosp">Hospital Excess (-${app.ui.formatCurrency(aggDiff)})</span>` : `<span class="badge-mismatch-bank">Bank Excess (+${app.ui.formatCurrency(Math.abs(aggDiff))})</span>`)}
            </td>
            <td></td>
          </tr>
        `;
      }
    },

    showMonthDaysBreakdown(mKey) {
      const card = document.getElementById('card-day-wise-breakdown');
      if (!card) return;

      const [y, m] = mKey.split('-');
      const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
      const mName = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });

      const label = document.getElementById('day-breakdown-month-label');
      if (label) label.textContent = mName;

      const entries = (app.state.upiReconciliations || [])
        .filter(r => r.date && r.date.startsWith(mKey))
        .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

      const tbody = document.getElementById('list-upi-day-breakdown');
      const tfoot = document.getElementById('foot-upi-day-breakdown');
      const mobileList = document.getElementById('mobile-list-upi-day-breakdown');

      if (tbody) {
        if (!entries.length) {
          tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted" style="padding:1.5rem;">No daily entries found for ${mName}.</td></tr>`;
          if (tfoot) tfoot.innerHTML = '';
        } else {
          tbody.innerHTML = '';
          if (mobileList) mobileList.innerHTML = '';
          let sumHosp = 0;
          let sumBank = 0;

          entries.forEach((r, idx) => {
            const hosp = Number(r.hospital_upi) || 0;
            const bank = Number(r.bank_upi) || 0;
            const diff = Math.round((hosp - bank) * 100) / 100;
            sumHosp += hosp;
            sumBank += bank;

            let diffBadge = '';
            if (diff === 0) {
              diffBadge = `<span class="badge-matched">✓ Matched (₹0.00)</span>`;
            } else if (diff > 0) {
              diffBadge = `<span class="badge-mismatch-hosp" title="Hospital statement exceeds bank (Hospital Excess)">Hospital -${app.ui.formatCurrency(diff)} (Hospital Excess)</span>`;
            } else {
              diffBadge = `<span class="badge-mismatch-bank" title="Bank statement exceeds hospital (Bank Excess)">Bank +${app.ui.formatCurrency(Math.abs(diff))} (Bank Excess)</span>`;
            }

            const dObj = new Date(r.date + 'T00:00:00');
            const weekday = isNaN(dObj.getTime()) ? '' : dObj.toLocaleDateString('en-IN', { weekday: 'short' });

            const tr = document.createElement('tr');
            tr.innerHTML = `
              <td class="text-center font-mono text-muted text-xs">${idx + 1}</td>
              <td>
                <div style="font-weight:600;">${app.ui.formatDate(r.date)}</div>
                <div class="text-xs text-muted font-mono">${weekday}</div>
              </td>
              <td class="num-val text-right font-bold" style="color:#0284c7;">${app.ui.formatCurrency(hosp)}</td>
              <td class="num-val text-right font-bold" style="color:#8b5cf6;">${app.ui.formatCurrency(bank)}</td>
              <td class="text-center">${diffBadge}</td>
              <td class="text-sm text-muted" style="max-width:240px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${app.ui.escapeHTML(r.remarks || '')}">
                ${r.remarks ? app.ui.escapeHTML(r.remarks) : '<span style="opacity:0.35;">-</span>'}
              </td>
              <td class="text-center">
                <div class="table-actions" style="justify-content:center; gap:6px;">
                  <button type="button" class="btn-action-icon" title="Quick Edit" onclick="app.upiReconciliation.initiateEdit(${r.id})" style="width:28px;height:28px;">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                  </button>
                  <button type="button" class="btn-action-icon text-error" title="Delete Entry" onclick="app.upiReconciliation.delete(${r.id})" style="width:28px;height:28px;">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                  </button>
                </div>
              </td>
            `;
            tbody.appendChild(tr);

            if (mobileList) {
              const mCard = document.createElement('div');
              mCard.className = 'mobile-record-card';
              mCard.style.borderLeft = diff === 0 ? '4px solid #10b981' : (diff > 0 ? '4px solid #0284c7' : '4px solid #8b5cf6');
              mCard.innerHTML = `
                <div class="mobile-record-header">
                  <span class="mobile-record-title">${app.ui.formatDate(r.date)} (${weekday})</span>
                  ${diffBadge}
                </div>
                <div class="mobile-record-body" style="display:grid; grid-template-columns:1fr 1fr; gap:0.5rem; margin:0.5rem 0;">
                  <div>
                    <span class="text-xs text-muted" style="display:block;">Hospital Statement:</span>
                    <span class="font-bold font-mono" style="color:#0284c7;">${app.ui.formatCurrency(hosp)}</span>
                  </div>
                  <div>
                    <span class="text-xs text-muted" style="display:block;">Bank Statement:</span>
                    <span class="font-bold font-mono" style="color:#8b5cf6;">${app.ui.formatCurrency(bank)}</span>
                  </div>
                </div>
                ${r.remarks ? `<div class="text-xs text-muted" style="margin-bottom:0.5rem;"><strong>Note:</strong> ${app.ui.escapeHTML(r.remarks)}</div>` : ''}
                <div class="mobile-record-actions" style="display:flex; justify-content:flex-end; gap:0.5rem;">
                  <button type="button" class="btn btn-secondary btn-sm" onclick="app.upiReconciliation.initiateEdit(${r.id})">Edit</button>
                  <button type="button" class="btn btn-secondary btn-sm text-error" onclick="app.upiReconciliation.delete(${r.id})">Delete</button>
                </div>
              `;
              mobileList.appendChild(mCard);
            }
          });

          const totalDiff = Math.round((sumHosp - sumBank) * 100) / 100;
          if (tfoot) {
            tfoot.innerHTML = `
              <tr>
                <td colspan="2" style="padding: 8px 12px; font-weight: 800;">TOTAL (${entries.length} Days)</td>
                <td class="num-val text-right font-bold" style="color:#0284c7; padding: 8px 12px;">${app.ui.formatCurrency(sumHosp)}</td>
                <td class="num-val text-right font-bold" style="color:#8b5cf6; padding: 8px 12px;">${app.ui.formatCurrency(sumBank)}</td>
                <td class="num-val text-center font-bold" style="padding: 8px 12px; color:${totalDiff === 0 ? 'var(--success)' : (totalDiff > 0 ? '#0284c7' : '#8b5cf6')}">
                  ${totalDiff === 0 ? app.ui.formatCurrency(0) : ((totalDiff > 0 ? '-' : '+') + app.ui.formatCurrency(Math.abs(totalDiff)))}
                </td>
                <td colspan="2" class="text-center text-xs" style="padding: 8px 12px;">
                  ${totalDiff === 0 ? '<span class="badge-matched">✓ Reconciled</span>' : (totalDiff > 0 ? `<span class="badge-mismatch-hosp">Hospital Excess: -${app.ui.formatCurrency(totalDiff)}</span>` : `<span class="badge-mismatch-bank">Bank Excess: +${app.ui.formatCurrency(Math.abs(totalDiff))}</span>`)}
                </td>
              </tr>
            `;
          }
        }
      }

      card.style.display = 'block';
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },

    toggleDayBreakdown(force) {
      const card = document.getElementById('card-day-wise-breakdown');
      if (!card) return;
      const show = typeof force === 'boolean' ? force : card.style.display === 'none';
      card.style.display = show ? 'block' : 'none';
    },

    exportMonthlyReportExcel() {
      if (typeof XLSX === 'undefined') {
        app.ui.showToast('Excel library not loaded.', 'error');
        return;
      }

      const mode = app.upiReconciliation.reportMode || 'single';
      let targetMonths = [];
      let reportTitle = '';

      if (mode === 'single') {
        const monthKey = app.upiReconciliation.selectedReportMonth;
        if (!monthKey) {
          app.ui.showToast('Please select a month first.', 'warning');
          return;
        }
        targetMonths = [monthKey];
        const [y, m] = monthKey.split('-');
        const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
        reportTitle = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
      } else {
        targetMonths = app.upiReconciliation.selectedReportMonths || [];
        if (!targetMonths.length) {
          app.ui.showToast('Please select at least one month.', 'warning');
          return;
        }
        reportTitle = `${targetMonths.length}_Months_Reconciliation`;
      }

      const targetSet = new Set(targetMonths);
      const list = (app.state.upiReconciliations || [])
        .filter(r => r.date && targetSet.has(r.date.substring(0, 7)))
        .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

      if (!list.length) {
        app.ui.showToast(`No reconciliation entries found for ${reportTitle}.`, 'warning');
        return;
      }

      const totalHosp = list.reduce((s, r) => s + (Number(r.hospital_upi) || 0), 0);
      const totalBank = list.reduce((s, r) => s + (Number(r.bank_upi) || 0), 0);
      const totalDiff = Math.round((totalHosp - totalBank) * 100) / 100;
      const matchedDays = list.filter(r => (Number(r.difference) || 0) === 0).length;
      const mismatchDays = list.length - matchedDays;

      const wb = XLSX.utils.book_new();

      // Month-Wise Summary Sheet (Always sheet 1)
      const summaryRows = [
        ['NOOR HOSPITAL - MONTH-WISE UPI STATEMENT & SUMMARY'],
        [`Period: ${reportTitle}`, `Generated: ${new Date().toLocaleString()}`, `Device: ${app.getDeviceId()}`],
        [],
        ['Month', 'Days Reconciled', 'Hospital UPI Total', 'Bank UPI Total', 'Net Difference', 'Difference Detail', 'Matched Days', 'Discrepancy Days', 'Status']
      ];

      targetMonths.forEach(mKey => {
        const [y, m] = mKey.split('-');
        const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
        const mName = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });

        const mEntries = list.filter(r => r.date && r.date.startsWith(mKey));
        const mHosp = mEntries.reduce((s, r) => s + (Number(r.hospital_upi) || 0), 0);
        const mBank = mEntries.reduce((s, r) => s + (Number(r.bank_upi) || 0), 0);
        const mDiff = Math.round((mHosp - mBank) * 100) / 100;
        const mMatch = mEntries.filter(r => (Number(r.difference) || 0) === 0).length;
        const mDisc = mEntries.length - mMatch;
        const diffDetail = mDiff === 0 ? 'Reconciled (Matched)' : (mDiff > 0 ? `Hospital Excess: -₹${mDiff} (Bank Deficit)` : `Bank Excess: +₹${Math.abs(mDiff)} (Hospital Deficit)`);

        summaryRows.push([
          mName,
          mEntries.length,
          mHosp,
          mBank,
          Math.round((-mDiff) * 100) / 100,
          diffDetail,
          mMatch,
          mDisc,
          mDiff === 0 ? 'Matched' : 'Discrepancy'
        ]);
      });

      const aggDiffDetail = totalDiff === 0 ? 'Reconciled (Matched)' : (totalDiff > 0 ? `Hospital Excess: -₹${totalDiff}` : `Bank Excess: +₹${Math.abs(totalDiff)}`);
      summaryRows.push([]);
      summaryRows.push(['TOTAL', list.length, totalHosp, totalBank, Math.round((-totalDiff) * 100) / 100, aggDiffDetail, matchedDays, mismatchDays, totalDiff === 0 ? 'Matched' : 'Discrepancy']);

      const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
      XLSX.utils.book_append_sheet(wb, wsSummary, 'Month_Wise_Statement');

      // Day-Wise Ledger Sheet (Sheet 2)
      const totalDiffDetail = totalDiff === 0 ? 'Reconciled (Matched)' : (totalDiff > 0 ? `Hospital Excess: -₹${totalDiff} (Bank Deficit)` : `Bank Excess: +₹${Math.abs(totalDiff)} (Hospital Deficit)`);
      const ledgerRows = [
        [`NOOR HOSPITAL - ${mode === 'multiple' ? 'MULTI-MONTH' : 'MONTHLY'} UPI DAILY AUDIT LEDGER`],
        [`Report: ${reportTitle}`, `Generated: ${new Date().toLocaleString()}`, `Device: ${app.getDeviceId()}`],
        [],
        ['SUMMARY KPI', 'VALUE', 'DETAIL'],
        ['Total Days Reconciled', list.length, ''],
        ['Hospital Statement UPI Total', totalHosp, ''],
        ['Bank UPI Statement Total', totalBank, ''],
        ['Net Difference (Bank - Hospital: Bank Excess +, Hospital Excess -)', Math.round((-totalDiff) * 100) / 100, totalDiffDetail],
        ['Matched Days (₹0 Difference)', matchedDays, ''],
        ['Discrepancy Days', mismatchDays, ''],
        [],
        ['#', 'Date', 'Day', 'Hospital UPI', 'Bank UPI', 'Difference', 'Difference Detail', 'Status', 'Remarks']
      ];

      list.forEach((r, idx) => {
        const hosp = Number(r.hospital_upi) || 0;
        const bank = Number(r.bank_upi) || 0;
        const diff = Number(r.difference) || 0;
        const dObj = new Date(r.date + 'T00:00:00');
        const dayName = isNaN(dObj.getTime()) ? '' : dObj.toLocaleDateString('en-IN', { weekday: 'short' });
        const rowDiffDetail = diff === 0 ? 'Matched' : (diff > 0 ? `Hospital -₹${diff} (Hospital Excess)` : `Bank +₹${Math.abs(diff)} (Bank Excess)`);

        ledgerRows.push([
          idx + 1,
          app.ui.formatDate(r.date),
          dayName,
          hosp,
          bank,
          Math.round((-diff) * 100) / 100,
          rowDiffDetail,
          diff === 0 ? 'Matched' : (diff > 0 ? 'Hospital Excess' : 'Bank Excess'),
          r.remarks || ''
        ]);
      });

      ledgerRows.push([]);
      ledgerRows.push([
        'TOTAL',
        `${list.length} Days`,
        '',
        totalHosp,
        totalBank,
        Math.round((-totalDiff) * 100) / 100,
        totalDiffDetail,
        totalDiff === 0 ? 'Matched' : 'Discrepancy',
        ''
      ]);

      const wsLedger = XLSX.utils.aoa_to_sheet(ledgerRows);
      XLSX.utils.book_append_sheet(wb, wsLedger, 'Daily_Ledger');

      XLSX.writeFile(wb, `NoorHospital_UPI_Report_${reportTitle.replace(/[^a-zA-Z0-9_]/g, '_')}_${new Date().toISOString().split('T')[0]}.xlsx`);
      app.ui.showToast(`UPI Report for ${reportTitle} exported to Excel!`, 'success');
    },

    printMonthlyReportPDF() {
      const mode = app.upiReconciliation.reportMode || 'single';
      let targetMonths = [];
      let reportTitle = '';

      if (mode === 'single') {
        const monthKey = app.upiReconciliation.selectedReportMonth;
        if (!monthKey) {
          app.ui.showToast('Please select a month first.', 'warning');
          return;
        }
        targetMonths = [monthKey];
        const [y, m] = monthKey.split('-');
        const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
        reportTitle = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
      } else {
        targetMonths = [...(app.upiReconciliation.selectedReportMonths || [])].sort((a, b) => a.localeCompare(b));
        if (!targetMonths.length) {
          app.ui.showToast('Please select at least one month.', 'warning');
          return;
        }
        reportTitle = `${targetMonths.length} Months Consolidated (${targetMonths.join(', ')})`;
      }

      const targetSet = new Set(targetMonths);
      // PRINT: older-first starting April — daily ledger ascending by date
      const list = (app.state.upiReconciliations || [])
        .filter(r => r.date && targetSet.has(r.date.substring(0, 7)))
        .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

      if (!list.length) {
        app.ui.showToast(`No reconciliation entries found for ${reportTitle}.`, 'warning');
        return;
      }

      const totalHosp = list.reduce((s, r) => s + (Number(r.hospital_upi) || 0), 0);
      const totalBank = list.reduce((s, r) => s + (Number(r.bank_upi) || 0), 0);
      const totalDiff = Math.round((totalHosp - totalBank) * 100) / 100;
      const matchedCount = list.filter(r => (Number(r.difference) || 0) === 0).length;
      const mismatchCount = list.length - matchedCount;

      const w = window.open('', '_blank');
      if (!w) {
        app.ui.showToast('Please allow popups to print report.', 'warning');
        return;
      }

      // Build month-by-month table HTML (Always displayed for Month-Wise statement)
      const rows = targetMonths.map(mKey => {
        const [y, m] = mKey.split('-');
        const dateObj = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
        const mName = dateObj.toLocaleString('en-IN', { month: 'long', year: 'numeric' });

        const mEntries = list.filter(r => r.date && r.date.startsWith(mKey));
        const mHosp = mEntries.reduce((s, r) => s + (Number(r.hospital_upi) || 0), 0);
        const mBank = mEntries.reduce((s, r) => s + (Number(r.bank_upi) || 0), 0);
        const mDiff = Math.round((mHosp - mBank) * 100) / 100;
        const mMatch = mEntries.filter(r => (Number(r.difference) || 0) === 0).length;
        const mMismatch = mEntries.length - mMatch;

        return `
          <tr>
            <td><strong>${mName}</strong></td>
            <td style="text-align:center;">${mEntries.length}</td>
            <td style="text-align:right; font-weight:bold; color:#0284c7;">₹${mHosp.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
            <td style="text-align:right; font-weight:bold; color:#8b5cf6;">₹${mBank.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
            <td style="text-align:center; font-weight:bold; white-space:nowrap; color:${mDiff === 0 ? '#059669' : (mDiff > 0 ? '#0284c7' : '#8b5cf6')};">
              ${mDiff === 0 ? '₹' + (0).toLocaleString('en-IN', {minimumFractionDigits:2}) : ((mDiff > 0 ? '-₹' : '+₹') + Math.abs(mDiff).toLocaleString('en-IN', {minimumFractionDigits:2}))}
              <div style="font-size:10px; font-weight:600;">${mDiff === 0 ? 'Reconciled' : (mDiff > 0 ? 'Hospital Excess' : 'Bank Excess')}</div>
            </td>
            <td style="text-align:center;">${mMatch} Matched &bull; ${mMismatch} Disc.</td>
            <td style="text-align:center;">${mDiff === 0 ? '✓ Reconciled' : (mDiff > 0 ? 'Hospital Excess' : 'Bank Excess')}</td>
          </tr>
        `;
      }).join('');

      const multiMonthHtml = `
        <h3 style="margin-top:20px; font-size:14px; text-transform:uppercase; color:#334155;">Month-by-Month Statement Summary</h3>
        <table>
          <thead>
            <tr>
              <th>Month</th>
              <th style="text-align:center;">Days</th>
              <th style="text-align:right;">Hospital UPI Total</th>
              <th style="text-align:right;">Bank UPI Total</th>
              <th style="text-align:center;">Net Difference</th>
              <th style="text-align:center;">Reconciliation Status</th>
              <th style="text-align:center;">Status</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
          </tbody>
          <tfoot>
            <tr>
              <td>TOTAL (${targetMonths.length} Months)</td>
              <td style="text-align:center;">${list.length} Days</td>
              <td style="text-align:right; color:#0284c7;">₹${totalHosp.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
              <td style="text-align:right; color:#8b5cf6;">₹${totalBank.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
              <td style="text-align:center; white-space:nowrap; color:${totalDiff === 0 ? '#059669' : (totalDiff > 0 ? '#0284c7' : '#8b5cf6')};">
                ${totalDiff === 0 ? '₹' + (0).toLocaleString('en-IN', {minimumFractionDigits:2}) : ((totalDiff > 0 ? '-₹' : '+₹') + Math.abs(totalDiff).toLocaleString('en-IN', {minimumFractionDigits:2}))}
                <div style="font-size:10px; font-weight:600;">${totalDiff === 0 ? 'Reconciled' : (totalDiff > 0 ? 'Hospital Excess' : 'Bank Excess')}</div>
              </td>
              <td style="text-align:center;">${matchedCount} Matched &bull; ${mismatchCount} Disc.</td>
              <td style="text-align:center;">${totalDiff === 0 ? '✓ Reconciled' : (totalDiff > 0 ? 'Hospital Excess' : 'Bank Excess')}</td>
            </tr>
          </tfoot>
        </table>
      `;

      const rowsHtml = list.map((r, i) => {
        const hosp = Number(r.hospital_upi) || 0;
        const bank = Number(r.bank_upi) || 0;
        const diff = Number(r.difference) || 0;
        const dObj = new Date(r.date + 'T00:00:00');
        const weekday = isNaN(dObj.getTime()) ? '' : dObj.toLocaleDateString('en-IN', { weekday: 'short' });

        return `
          <tr style="${diff !== 0 ? 'background: #fff1f2;' : ''}">
            <td style="text-align:center;">${i + 1}</td>
            <td style="white-space:nowrap;"><strong>${app.ui.formatDate(r.date)}</strong> <span style="color:#64748b; font-size:11px;white-space:nowrap;">(${weekday})</span></td>
            <td style="text-align:right; font-weight:bold; white-space:nowrap; color:#0284c7;">₹${hosp.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
            <td style="text-align:right; font-weight:bold; white-space:nowrap; color:#8b5cf6;">₹${bank.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
            <td style="text-align:center; font-weight:bold; white-space:nowrap; color:${diff === 0 ? '#059669' : '#dc2626'};">
              ${diff === 0 ? '₹' + (0).toLocaleString('en-IN', {minimumFractionDigits:2}) : ((diff > 0 ? '-₹' : '+₹') + Math.abs(diff).toLocaleString('en-IN', {minimumFractionDigits:2}))}
            </td>
            <td style="text-align:center; font-size:11px; font-weight:600; color:${diff === 0 ? '#059669' : '#dc2626'};">
              ${diff === 0 ? '✓ Matched' : (diff > 0 ? 'Hospital Excess' : 'Bank Excess')}
            </td>
            <td>${r.remarks ? app.ui.escapeHTML(r.remarks) : '<span style="color:#cbd5e1;">-</span>'}</td>
          </tr>
        `;
      }).join('');

      w.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>UPI Statement - ${reportTitle} - Noor Hospital</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; padding: 25px; color: #0f172a; font-size: 12px; }
            .header { text-align: center; border-bottom: 2px solid #0284c7; padding-bottom: 12px; margin-bottom: 18px; }
            .header h1 { margin: 0; font-size: 24px; color: #0284c7; letter-spacing: -0.02em; }
            .header h2 { margin: 4px 0 0; font-size: 16px; color: #334155; font-weight: 600; }
            .header p { margin: 4px 0 0; font-size: 11px; color: #64748b; }
            .summary-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
            .summary-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; text-align: center; }
            .summary-box .val { font-size: 17px; font-weight: 800; font-family: monospace; }
            .summary-box .lbl { font-size: 10px; color: #64748b; text-transform: uppercase; font-weight: 700; margin-top: 2px; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; }
            th, td { border: 1px solid #cbd5e1; padding: 7px 10px; }
            th { background: #f1f5f9; text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; }
            tfoot td { background: #f8fafc; font-weight: bold; border-top: 2px solid #0f172a; }
            @media print {
              body { padding: 0; }
              @page { margin: 15mm; size: A4 portrait; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>NOOR HOSPITAL</h1>
            <h2>${mode === 'multiple' ? 'CONSOLIDATED MULTI-MONTH' : 'MONTHLY'} UPI TRANSACTION RECONCILIATION STATEMENT</h2>
            <p>Statement Period: <strong>${reportTitle}</strong> &bull; Generated: ${new Date().toLocaleString()} &bull; User: ${app.auth.getUsername()}</p>
          </div>

          <div class="summary-grid">
            <div class="summary-box">
              <div class="val" style="color:#0284c7;">₹${totalHosp.toLocaleString('en-IN', {minimumFractionDigits:2})}</div>
              <div class="lbl">Hospital Statement UPI</div>
            </div>
            <div class="summary-box">
              <div class="val" style="color:#8b5cf6;">₹${totalBank.toLocaleString('en-IN', {minimumFractionDigits:2})}</div>
              <div class="lbl">Bank UPI Statement</div>
            </div>
            <div class="summary-box">
              <div class="val" style="color:${totalDiff === 0 ? '#059669' : (totalDiff > 0 ? '#0284c7' : '#8b5cf6')};white-space:nowrap;">
                ${totalDiff === 0 ? '₹' + (0).toLocaleString('en-IN', {minimumFractionDigits:2}) : ((totalDiff > 0 ? '-₹' : '+₹') + Math.abs(totalDiff).toLocaleString('en-IN', {minimumFractionDigits:2}))}
              </div>
              <div class="lbl">
                Net Difference: ${totalDiff === 0 ? 'Matched (₹0.00)' : (totalDiff > 0 ? 'Hospital Excess' : 'Bank Excess')}
              </div>
            </div>
            <div class="summary-box">
              <div class="val">${list.length} Days</div>
              <div class="lbl">${matchedCount} Matched &bull; ${mismatchCount} Discrepant</div>
            </div>
          </div>

          ${multiMonthHtml}

          <h3 style="margin-top:20px; font-size:14px; text-transform:uppercase; color:#334155;">Itemized Daily Reconciliation Ledger</h3>
          <table>
            <thead>
              <tr>
                <th style="width:30px; text-align:center;">#</th>
                <th>Date</th>
                <th style="text-align:right;">Hospital Statement UPI</th>
                <th style="text-align:right;">Bank UPI Statement</th>
                <th style="text-align:center;">Difference</th>
                <th style="text-align:center;">Status</th>
                <th>Remarks</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="2" style="text-align:left;">TOTAL (${list.length} Days)</td>
                <td style="text-align:right; color:#0284c7;">₹${totalHosp.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
                <td style="text-align:right; color:#8b5cf6;">₹${totalBank.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
                <td style="text-align:center; white-space:nowrap; color:${totalDiff === 0 ? '#059669' : (totalDiff > 0 ? '#0284c7' : '#8b5cf6')};">
                  ${totalDiff === 0 ? '₹' + (0).toLocaleString('en-IN', {minimumFractionDigits:2}) : ((totalDiff > 0 ? '-₹' : '+₹') + Math.abs(totalDiff).toLocaleString('en-IN', {minimumFractionDigits:2}))}
                  <div style="font-size:10px; font-weight:600;">${totalDiff === 0 ? 'Reconciled' : (totalDiff > 0 ? 'Hospital Excess' : 'Bank Excess')}</div>
                </td>
                <td style="text-align:center;">${totalDiff === 0 ? '✓ Reconciled' : (totalDiff > 0 ? 'Hospital Excess' : 'Bank Excess')}</td>
                <td>-</td>
              </tr>
            </tfoot>
          </table>
        </body>
        </html>
      `);

      w.document.close();
      setTimeout(() => {
        w.print();
      }, 300);
    }
  },

  // ==========================================
  // REPORTS CENTRE & PRINT/EXPORT PIPELINES
  // ==========================================
  reports: {
    /**
     * Generates itemized accounting rows for the Comprehensive Statement of Cash Flows & Reconciled Balances.
     * Itemizes all inflows (collections, float additions) and outflows (hospital bills, muhasib bills,
     * active temporary slips, deposits, accounts transfers) and calculates the net closing balance.
     */
    generateBalanceSheetTableRows(options = {}) {
      const filterStart = options.startDate || '';
      const filterEnd = options.endDate || '';
      const inRange = (d) => {
        if (!d) return true;
        if (filterStart && d < filterStart) return false;
        if (filterEnd && d > filterEnd) return false;
        return true;
      };

      let html = '';

      // ----------------------------------------------------
      // PART I: CASH INFLOWS & RECEIPTS (Dr)
      // ----------------------------------------------------
      html += `
        <tr class="bs-part-header" style="background:var(--bg-secondary); font-weight:800; border-top:2px solid var(--border-color); border-bottom:1px solid var(--border-color);">
          <td colspan="2" style="color:var(--primary); padding:9px 12px; font-size:0.84rem; letter-spacing:0.04em;">
            <span style="display:inline-block; width:8px; height:8px; background:var(--primary); border-radius:50%; margin-right:6px;"></span>
            PART I: CASH INFLOWS & RECEIPTS (Dr)
          </td>
          <td class="text-right" style="color:var(--primary); font-weight:800; padding:9px 12px;">Inflow Dr (+)</td>
          <td class="text-right" style="color:var(--text-muted); font-weight:800; padding:9px 12px;">-</td>
        </tr>
      `;

      // 1. Opening Cash Floats
      html += `
        <tr style="background:var(--bg-app);">
          <td style="padding-left:18px;"><strong>Opening Muhasib Float</strong> (Initial Imprest Float)</td>
          <td><span class="source-tag">Opening Float</span></td>
          <td class="num-val text-right text-success">+${app.ui.formatCurrency(app.state.openingAdvanceCash)}</td>
          <td class="num-val text-right text-muted">-</td>
        </tr>
        <tr style="background:var(--bg-app);">
          <td style="padding-left:18px;"><strong>Opening Hospital Cash</strong> (Initial Till Float)</td>
          <td><span class="source-tag">Opening Float</span></td>
          <td class="num-val text-right text-success">+${app.ui.formatCurrency(app.state.openingHospitalCash)}</td>
          <td class="num-val text-right text-muted">-</td>
        </tr>
      `;

      // 2. Hospital Collections (Itemized)
      const hospEntries = (app.state.hospitalCashEntries || [])
        .filter(e => inRange(e.date))
        .sort((a,b) => new Date(a.date) - new Date(b.date));
      let subtotalHospColl = hospEntries.reduce((s,e) => s + (e.amount || 0), 0);

      html += `
        <tr class="bs-section-subhead" style="font-weight:700; color:var(--text-muted); font-size:0.75rem; text-transform:uppercase; background:rgba(16,185,129,0.06);">
          <td colspan="4" style="padding:6px 12px 6px 18px;">Hospital Cash Collections (${hospEntries.length} entries)</td>
        </tr>
      `;
      if (hospEntries.length === 0) {
        html += `<tr><td colspan="4" style="padding-left:26px; color:var(--text-muted); font-size:0.75rem;">No hospital collections recorded in period.</td></tr>`;
      } else {
        hospEntries.forEach(e => {
          html += `
            <tr>
              <td style="padding-left:26px;">
                <span class="num-val" style="margin-right:8px; color:var(--text-muted);">${app.ui.formatDate(e.date)}</span>
                Hospital Collection: ${e.remarks || 'Daily collections'}
              </td>
              <td><span class="source-tag">${e.source || 'Hospital'}</span></td>
              <td class="num-val text-right text-success">+${app.ui.formatCurrency(e.amount)}</td>
              <td class="num-val text-right text-muted">-</td>
            </tr>
          `;
        });
      }
      html += `
        <tr class="bs-subtotal-row" style="background:var(--bg-card); font-weight:700; border-top:1px dashed var(--border-color);">
          <td colspan="2" style="padding-left:18px; color:var(--text-muted);">Subtotal: Hospital Collections</td>
          <td class="num-val text-right text-success">+${app.ui.formatCurrency(subtotalHospColl)}</td>
          <td class="num-val text-right text-muted">-</td>
        </tr>
      `;

      // 3. Muhasib Float Additions (Itemized)
      const advEntries = (app.state.advanceCashEntries || [])
        .filter(e => inRange(e.date))
        .sort((a,b) => new Date(a.date) - new Date(b.date));
      let subtotalAdvAdd = advEntries.reduce((s,e) => s + (e.amount || 0), 0);

      html += `
        <tr class="bs-section-subhead" style="font-weight:700; color:var(--text-muted); font-size:0.75rem; text-transform:uppercase; background:rgba(99,102,241,0.06);">
          <td colspan="4" style="padding:6px 12px 6px 18px;">Muhasib Cash Float Additions (${advEntries.length} entries)</td>
        </tr>
      `;
      if (advEntries.length === 0) {
        html += `<tr><td colspan="4" style="padding-left:26px; color:var(--text-muted); font-size:0.75rem;">No additional float additions recorded in period.</td></tr>`;
      } else {
        advEntries.forEach(e => {
          html += `
            <tr>
              <td style="padding-left:26px;">
                <span class="num-val" style="margin-right:8px; color:var(--text-muted);">${app.ui.formatDate(e.date)}</span>
                Float Received: ${e.remarks || 'Muhasib top-up'}
              </td>
              <td><span class="source-tag">Muhasib Float</span></td>
              <td class="num-val text-right text-success">+${app.ui.formatCurrency(e.amount)}</td>
              <td class="num-val text-right text-muted">-</td>
            </tr>
          `;
        });
      }
      html += `
        <tr class="bs-subtotal-row" style="background:var(--bg-card); font-weight:700; border-top:1px dashed var(--border-color);">
          <td colspan="2" style="padding-left:18px; color:var(--text-muted);">Subtotal: Muhasib Float Additions</td>
          <td class="num-val text-right text-success">+${app.ui.formatCurrency(subtotalAdvAdd)}</td>
          <td class="num-val text-right text-muted">-</td>
        </tr>
      `;

      const grossInflows = (app.state.openingAdvanceCash || 0) + (app.state.openingHospitalCash || 0) + subtotalHospColl + subtotalAdvAdd;
      html += `
        <tr class="bs-grandtotal-row" style="background:var(--bg-secondary); font-weight:800; border-top:2px solid var(--border-color); border-bottom:2px solid var(--border-color);">
          <td colspan="2" style="font-size:0.86rem; color:var(--text-main);">TOTAL GROSS CASH INFLOWS (PART I)</td>
          <td class="num-val text-right text-success" style="font-size:0.92rem;">+${app.ui.formatCurrency(grossInflows)}</td>
          <td class="num-val text-right text-muted">-</td>
        </tr>
      `;

      // ----------------------------------------------------
      // PART II: DISBURSEMENTS & CASH OUTFLOWS (Cr)
      // ----------------------------------------------------
      html += `
        <tr class="bs-part-header" style="background:var(--bg-secondary); font-weight:800; border-top:2px solid var(--border-color); border-bottom:1px solid var(--border-color);">
          <td colspan="2" style="color:var(--error); padding:9px 12px; font-size:0.84rem; letter-spacing:0.04em;">
            <span style="display:inline-block; width:8px; height:8px; background:var(--error); border-radius:50%; margin-right:6px;"></span>
            PART II: CASH OUTFLOWS & DISBURSEMENTS (Cr)
          </td>
          <td class="text-right" style="color:var(--text-muted); font-weight:800; padding:9px 12px;">-</td>
          <td class="text-right" style="color:var(--error); font-weight:800; padding:9px 12px;">Outflow Cr (-)</td>
        </tr>
      `;

      // 1. Hospital Direct Bills
      const hospBills = (app.state.bills || [])
        .filter(b => b.expenseType === 'hospital' && inRange(b.date))
        .sort((a,b) => new Date(a.date) - new Date(b.date));
      let subtotalHospBills = hospBills.reduce((s,b) => s + (b.amount || 0), 0);

      html += `
        <tr class="bs-section-subhead" style="font-weight:700; color:var(--text-muted); font-size:0.75rem; text-transform:uppercase; background:rgba(239,68,68,0.06);">
          <td colspan="4" style="padding:6px 12px 6px 18px;">Hospital Purchase Bills Paid (${hospBills.length} bills)</td>
        </tr>
      `;
      if (hospBills.length === 0) {
        html += `<tr><td colspan="4" style="padding-left:26px; color:var(--text-muted); font-size:0.75rem;">No hospital bills recorded in period.</td></tr>`;
      } else {
        hospBills.forEach(b => {
          html += `
            <tr>
              <td style="padding-left:26px;">
                <span class="num-val" style="margin-right:8px; color:var(--text-muted);">${app.ui.formatDate(b.date)}</span>
                Bill #${b.billNumber || '-'}: ${b.vendor || '-'} ${b.remarks ? '('+b.remarks+')' : ''}
              </td>
              <td><span class="source-tag">Hospital Bill</span></td>
              <td class="num-val text-right text-muted">-</td>
              <td class="num-val text-right text-error">-${app.ui.formatCurrency(b.amount)}</td>
            </tr>
          `;
        });
      }
      html += `
        <tr class="bs-subtotal-row" style="background:var(--bg-card); font-weight:700; border-top:1px dashed var(--border-color);">
          <td colspan="2" style="padding-left:18px; color:var(--text-muted);">Subtotal: Hospital Bills</td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right text-error">-${app.ui.formatCurrency(subtotalHospBills)}</td>
        </tr>
      `;

      // 2. Muhasib Bills
      const advBills = (app.state.bills || [])
        .filter(b => b.expenseType === 'advance' && inRange(b.date))
        .sort((a,b) => new Date(a.date) - new Date(b.date));
      let subtotalAdvBills = advBills.reduce((s,b) => s + (b.amount || 0), 0);

      html += `
        <tr class="bs-section-subhead" style="font-weight:700; color:var(--text-muted); font-size:0.75rem; text-transform:uppercase; background:rgba(245,158,11,0.06);">
          <td colspan="4" style="padding:6px 12px 6px 18px;">Muhasib Advance Bills Paid (${advBills.length} bills)</td>
        </tr>
      `;
      if (advBills.length === 0) {
        html += `<tr><td colspan="4" style="padding-left:26px; color:var(--text-muted); font-size:0.75rem;">No Muhasib bills recorded in period.</td></tr>`;
      } else {
        advBills.forEach(b => {
          html += `
            <tr>
              <td style="padding-left:26px;">
                <span class="num-val" style="margin-right:8px; color:var(--text-muted);">${app.ui.formatDate(b.date)}</span>
                Bill #${b.billNumber || '-'}: ${b.vendor || '-'} ${b.remarks ? '('+b.remarks+')' : ''}
              </td>
              <td><span class="source-tag">Muhasib Bill</span></td>
              <td class="num-val text-right text-muted">-</td>
              <td class="num-val text-right text-error">-${app.ui.formatCurrency(b.amount)}</td>
            </tr>
          `;
        });
      }
      html += `
        <tr class="bs-subtotal-row" style="background:var(--bg-card); font-weight:700; border-top:1px dashed var(--border-color);">
          <td colspan="2" style="padding-left:18px; color:var(--text-muted);">Subtotal: Muhasib Bills</td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right text-error">-${app.ui.formatCurrency(subtotalAdvBills)}</td>
        </tr>
      `;

      // 3. Active Temporary Slips (Float Committed/In Circulation)
      const activeSlips = app.getActiveTemporarySlips()
        .filter(s => inRange(s.date))
        .sort((a,b) => new Date(a.date) - new Date(b.date));
      let subtotalActiveSlips = activeSlips.reduce((s,sItem) => s + (sItem.amount || 0), 0);

      html += `
        <tr class="bs-section-subhead" style="font-weight:700; color:var(--text-muted); font-size:0.75rem; text-transform:uppercase; background:rgba(217,119,6,0.06);">
          <td colspan="4" style="padding:6px 12px 6px 18px;">Active Temporary Slips (Float Committed) (${activeSlips.length} slips)</td>
        </tr>
      `;
      if (activeSlips.length === 0) {
        html += `<tr><td colspan="4" style="padding-left:26px; color:var(--text-muted); font-size:0.75rem;">No pending temporary slips currently outstanding.</td></tr>`;
      } else {
        activeSlips.forEach(s => {
          html += `
            <tr>
              <td style="padding-left:26px;">
                <span class="num-val" style="margin-right:8px; color:var(--text-muted);">${app.ui.formatDate(s.date)}</span>
                Slip #${s.slipNumber || '-'}: ${s.vendor || '-'} ${s.remarks ? '('+s.remarks+')' : ''}
              </td>
              <td><span class="source-tag">${s.expenseType === 'advance' ? 'Adv Slip' : 'Hosp Slip'}</span></td>
              <td class="num-val text-right text-muted">-</td>
              <td class="num-val text-right text-error">-${app.ui.formatCurrency(s.amount)}</td>
            </tr>
          `;
        });
      }
      html += `
        <tr class="bs-subtotal-row" style="background:var(--bg-card); font-weight:700; border-top:1px dashed var(--border-color);">
          <td colspan="2" style="padding-left:18px; color:var(--text-muted);">Subtotal: Active Temporary Slips</td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right text-error">-${app.ui.formatCurrency(subtotalActiveSlips)}</td>
        </tr>
      `;

      // 4. Hospital Cash Deposits to Muhasib
      const deps = (app.state.hospitalDeposits || [])
        .filter(d => inRange(d.date))
        .sort((a,b) => new Date(a.date) - new Date(b.date));
      let subtotalDeps = deps.reduce((s,d) => s + (d.amount || 0), 0);

      html += `
        <tr class="bs-section-subhead" style="font-weight:700; color:var(--text-muted); font-size:0.75rem; text-transform:uppercase; background:rgba(99,102,241,0.06);">
          <td colspan="4" style="padding:6px 12px 6px 18px;">Hospital Cash Deposits to Muhasib (${deps.length} deposits)</td>
        </tr>
      `;
      if (deps.length === 0) {
        html += `<tr><td colspan="4" style="padding-left:26px; color:var(--text-muted); font-size:0.75rem;">No hospital deposits recorded in period.</td></tr>`;
      } else {
        deps.forEach(d => {
          html += `
            <tr>
              <td style="padding-left:26px;">
                <span class="num-val" style="margin-right:8px; color:var(--text-muted);">${app.ui.formatDate(d.date)}</span>
                Deposit: Rcpt #${d.receiptNumber || '-'} ${d.remarks ? '('+d.remarks+')' : ''}
              </td>
              <td><span class="source-tag">Muhasib Remittance</span></td>
              <td class="num-val text-right text-muted">-</td>
              <td class="num-val text-right text-error">-${app.ui.formatCurrency(d.amount)}</td>
            </tr>
          `;
        });
      }
      html += `
        <tr class="bs-subtotal-row" style="background:var(--bg-card); font-weight:700; border-top:1px dashed var(--border-color);">
          <td colspan="2" style="padding-left:18px; color:var(--text-muted);">Subtotal: Deposits Remitted</td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right text-error">-${app.ui.formatCurrency(subtotalDeps)}</td>
        </tr>
      `;

      // 5. Sent to Accounts Department
      const accHospital = (app.state.accountsRegister || [])
        .filter(a => a.billType === 'hospital' && inRange(a.dateSent || a.date))
        .sort((a,b) => new Date(a.dateSent || a.date) - new Date(b.dateSent || b.date));
      let subtotalAcc = accHospital.reduce((s,a) => s + (a.amount || 0), 0);

      html += `
        <tr class="bs-section-subhead" style="font-weight:700; color:var(--text-muted); font-size:0.75rem; text-transform:uppercase; background:rgba(14,165,233,0.06);">
          <td colspan="4" style="padding:6px 12px 6px 18px;">Transferred to Accounts Department (${accHospital.length} entries)</td>
        </tr>
      `;
      if (accHospital.length === 0) {
        html += `<tr><td colspan="4" style="padding-left:26px; color:var(--text-muted); font-size:0.75rem;">No records sent to Accounts Department in period.</td></tr>`;
      } else {
        accHospital.forEach(a => {
          html += `
            <tr>
              <td style="padding-left:26px;">
                <span class="num-val" style="margin-right:8px; color:var(--text-muted);">${app.ui.formatDate(a.dateSent || a.date)}</span>
                Accounts Reg: Ref #${a.referenceNo || '-'} ${a.remarks ? '('+a.remarks+')' : ''}
              </td>
              <td><span class="source-tag">Accounts Reg</span></td>
              <td class="num-val text-right text-muted">-</td>
              <td class="num-val text-right text-error">-${app.ui.formatCurrency(a.amount)}</td>
            </tr>
          `;
        });
      }
      html += `
        <tr class="bs-subtotal-row" style="background:var(--bg-card); font-weight:700; border-top:1px dashed var(--border-color);">
          <td colspan="2" style="padding-left:18px; color:var(--text-muted);">Subtotal: Sent to Accounts Dept</td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right text-error">-${app.ui.formatCurrency(subtotalAcc)}</td>
        </tr>
      `;

      const grossOutflows = subtotalHospBills + subtotalAdvBills + subtotalActiveSlips + subtotalDeps + subtotalAcc;
      html += `
        <tr class="bs-grandtotal-row" style="background:var(--bg-secondary); font-weight:800; border-top:2px solid var(--border-color); border-bottom:2px solid var(--border-color);">
          <td colspan="2" style="font-size:0.86rem; color:var(--text-main);">TOTAL GROSS CASH OUTFLOWS (PART II)</td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right text-error" style="font-size:0.92rem;">-${app.ui.formatCurrency(grossOutflows)}</td>
        </tr>
      `;

      // ----------------------------------------------------
      // PART III: NET RECONCILED CASH CLOSING & AUDIT POSITION
      // ----------------------------------------------------
      html += `
        <tr class="bs-part-header" style="background:var(--bg-secondary); font-weight:800; border-top:2px solid var(--border-color); border-bottom:1px solid var(--border-color);">
          <td colspan="2" style="color:var(--secondary); padding:9px 12px; font-size:0.84rem; letter-spacing:0.04em;">
            <span style="display:inline-block; width:8px; height:8px; background:var(--secondary); border-radius:50%; margin-right:6px;"></span>
            PART III: NET CLOSING & RECONCILED AUDIT POSITION
          </td>
          <td class="text-right" style="color:var(--text-muted); font-weight:800; padding:9px 12px;">-</td>
          <td class="text-right" style="color:var(--secondary); font-weight:800; padding:9px 12px;">Net Balance</td>
        </tr>
      `;

      html += `
        <tr style="background:var(--bg-app); font-weight:700;">
          <td style="padding-left:18px;">Muhasib Cash Float in Hand Available</td>
          <td><span class="source-tag">Cash In Hand</span></td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right">${app.ui.formatCurrency(app.state.advanceCashAvailable)}</td>
        </tr>
        <tr style="background:var(--bg-app); font-weight:700;">
          <td style="padding-left:18px;">Hospital Cash Collections in Hand Available</td>
          <td><span class="source-tag">Cash In Hand</span></td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right">${app.ui.formatCurrency(app.state.hospitalCashAvailable)}</td>
        </tr>
        <tr class="bs-grandtotal-row" style="background:rgba(16,185,129,0.12); font-weight:900; border-top:2px solid var(--border-color); border-bottom:2px solid var(--border-color);">
          <td colspan="2" style="font-size:0.92rem; color:var(--text-main);">
            NET RECONCILED CASH WITH ME (IN HAND) [PART I - PART II]
          </td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right text-success" style="font-size:1.05rem;">
            ${app.ui.formatCurrency(app.state.totalCashWithMe)}
          </td>
        </tr>
        <tr style="background:var(--bg-app);">
          <td style="padding-left:18px; color:var(--text-muted);">Total Outstanding Bills Pending Settlement (Advance + Hospital)</td>
          <td><span class="status-pill pending">Pending Settlement</span></td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right text-warning">${app.ui.formatCurrency(app.state.totalPendingBills)}</td>
        </tr>
        <tr style="background:var(--bg-app);">
          <td style="padding-left:18px; color:var(--text-muted);">Total Settled via Verification Transfers (Amanat + Imprest)</td>
          <td><span class="status-pill verified">Settled</span></td>
          <td class="num-val text-right text-muted">-</td>
          <td class="num-val text-right text-success">${app.ui.formatCurrency(app.state.totalTransferred)}</td>
        </tr>
      `;

      return html;
    },

    /**
     * Renders statement table into the specified tbody element.
     */
    renderBalanceSheetStatementTable(targetTbodyId = 'bs-statement-tbody') {
      const tbody = document.getElementById(targetTbodyId);
      if (!tbody) return;
      tbody.innerHTML = app.reports.generateBalanceSheetTableRows();
    },

    /**
     * Renders filtered datasets inside the Reports Centre viewport.
     */
    renderReportView() {
      const type = document.getElementById('report-select-type').value;
      const startVal = document.getElementById('report-date-start').value;
      const endVal = document.getElementById('report-date-end').value;

      const titleDisplay = document.getElementById('report-title-display');
      const metaDisplay = document.getElementById('report-meta-display');
      const thead = document.getElementById('report-thead');
      const tbody = document.getElementById('report-tbody');
      const bsPlaceholder = document.getElementById('report-balance-sheet-placeholder');

      // Date Range Filter Logic
      const filterByDateRange = (list) => {
        return list.filter(item => {
          if (!item.date) return true;
          if (startVal && item.date < startVal) return false;
          if (endVal && item.date > endVal) return false;
          return true;
        });
      };

      // Set ranges meta text
      let dateMetaText = 'All Records';
      if (startVal || endVal) {
        dateMetaText = `Range: ${startVal || 'Start'} to ${endVal || 'End'}`;
      }
      metaDisplay.innerText = dateMetaText;

      // Toggle vendor selection field visibility
      const vGrp = document.getElementById('report-vendor-group');
      if (vGrp) {
        vGrp.style.display = (type === 'vendor') ? 'block' : 'none';
      }

      // Hide balance sheet print layout by default
      bsPlaceholder.classList.add('hidden');
      thead.classList.remove('hidden');
      tbody.classList.remove('hidden');

      if (type === 'advance') {
        titleDisplay.innerText = 'Muhasib Cash Ledger Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Amount</th>
            <th>Remarks</th>
            <th class="text-right">Running Balance</th>
          </tr>
        `;
        tbody.innerHTML = '';
        
        let running = app.state.openingAdvanceCash;
        const sorted = [...app.state.advanceCashEntries].sort((a,b) => new Date(a.date) - new Date(b.date));
        
        // Since running balance is calculation-sensitive, we must compute running balance BEFORE filtering, 
        // but only render elements within range
        sorted.forEach(entry => {
          running += entry.amount;
          if (startVal && entry.date < startVal) return;
          if (endVal && entry.date > endVal) return;

          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(entry.date)}</td>
              <td class="num-val text-success">+${app.ui.formatCurrency(entry.amount)}</td>
              <td>${entry.remarks}</td>
              <td class="num-val text-right">${app.ui.formatCurrency(running)}</td>
            </tr>
          `;
        });
        if (!tbody.children.length) {
          tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'hospital') {
        titleDisplay.innerText = 'Hospital Cash Collection Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Source</th>
            <th>Amount</th>
            <th>Remarks</th>
            <th class="text-right">Running Balance</th>
          </tr>
        `;
        tbody.innerHTML = '';

        let running = app.state.openingHospitalCash;
        const sorted = [...app.state.hospitalCashEntries].sort((a,b) => new Date(a.date) - new Date(b.date));

        sorted.forEach(entry => {
          running += entry.amount;
          if (startVal && entry.date < startVal) return;
          if (endVal && entry.date > endVal) return;

          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(entry.date)}</td>
              <td><span class="source-tag">${entry.source}</span></td>
              <td class="num-val text-success">+${app.ui.formatCurrency(entry.amount)}</td>
              <td>${entry.remarks || '-'}</td>
              <td class="num-val text-right">${app.ui.formatCurrency(running)}</td>
            </tr>
          `;
        });
        if (!tbody.children.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'slips') {
        titleDisplay.innerText = 'Temporary Slips Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Vendor / Person</th>
            <th>Amount</th>
            <th>Status</th>
            <th>Remarks</th>
          </tr>
        `;
        
        const filtered = filterByDateRange(app.getActiveTemporarySlips());
        tbody.innerHTML = '';
        
        filtered.forEach(slip => {
          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(slip.date)}</td>
              <td>${slip.vendor}</td>
              <td class="num-val text-error">-${app.ui.formatCurrency(slip.amount)}</td>
              <td><span class="status-pill ${slip.status}">${slip.status}</span></td>
              <td>${slip.remarks || '-'}</td>
            </tr>
          `;
        });
        if (!filtered.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'muhasib_slips') {
        titleDisplay.innerText = 'Muhasib Temp Slip Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Vendor / Person</th>
            <th>Amount</th>
            <th>Status</th>
            <th>Remarks</th>
          </tr>
        `;
        const filtered = filterByDateRange(app.getActiveTemporarySlips().filter(s => s.expenseType === 'advance'));
        tbody.innerHTML = '';
        filtered.forEach(slip => {
          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(slip.date)}</td>
              <td>${slip.vendor}</td>
              <td class="num-val text-error">-${app.ui.formatCurrency(slip.amount)}</td>
              <td><span class="status-pill ${slip.status}">${slip.status}</span></td>
              <td>${slip.remarks || '-'}</td>
            </tr>
          `;
        });
        if (!filtered.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'hospital_slips') {
        titleDisplay.innerText = 'Hospital Temp Slip Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Vendor / Person</th>
            <th>Amount</th>
            <th>Status</th>
            <th>Remarks</th>
          </tr>
        `;
        const filtered = filterByDateRange(app.getActiveTemporarySlips().filter(s => s.expenseType === 'hospital'));
        tbody.innerHTML = '';
        filtered.forEach(slip => {
          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(slip.date)}</td>
              <td>${slip.vendor}</td>
              <td class="num-val text-error">-${app.ui.formatCurrency(slip.amount)}</td>
              <td><span class="status-pill ${slip.status}">${slip.status}</span></td>
              <td>${slip.remarks || '-'}</td>
            </tr>
          `;
        });
        if (!filtered.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'muhasib_bills') {
        titleDisplay.innerText = 'Muhasib Bill Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Bill Number</th>
            <th>Vendor Name</th>
            <th>Amount</th>
            <th>Remarks</th>
          </tr>
        `;
        const filtered = app.ui.sortBillsLikeRegister(filterByDateRange(app.state.bills.filter(b=>b.expenseType==='advance')), 'advance-bills');
        tbody.innerHTML = '';
        filtered.forEach(bill => {
          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(bill.date)}</td>
              <td class="num-val">${bill.billNumber}</td>
              <td>${bill.vendor}</td>
              <td class="num-val text-error">-${app.ui.formatCurrency(bill.amount)}</td>
              <td>${bill.remarks || '-'}</td>
            </tr>
          `;
        });
        if (!filtered.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">No records found.</td></tr>`;
        }
      } else if (type === 'hospital_bills') {
        titleDisplay.innerText = 'Hospital Bill Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Bill Number</th>
            <th>Vendor Name</th>
            <th>Amount</th>
            <th>Remarks</th>
          </tr>
        `;
        const filtered = app.ui.sortBillsLikeRegister(filterByDateRange(app.state.bills.filter(b=>b.expenseType==='hospital')), 'bills');
        tbody.innerHTML = '';
        filtered.forEach(bill => {
          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(bill.date)}</td>
              <td class="num-val">${bill.billNumber}</td>
              <td>${bill.vendor}</td>
              <td class="num-val text-error">-${app.ui.formatCurrency(bill.amount)}</td>
              <td>${bill.remarks || '-'}</td>
            </tr>
          `;
        });
        if (!filtered.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">No records found.</td></tr>`;
        }
      } else if (type === 'bills') {
        titleDisplay.innerText = 'All Bills Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Bill Number</th>
            <th>Vendor Name</th>
            <th>Amount</th>
            <th>Remarks</th>
          </tr>
        `;
        
        const filtered = app.ui.sortBillsLikeRegister(filterByDateRange(app.state.bills), 'bills');
        tbody.innerHTML = '';

        filtered.forEach(bill => {
          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(bill.date)}</td>
              <td class="num-val">${bill.billNumber}</td>
              <td>${bill.vendor}</td>
              <td class="num-val text-error">-${app.ui.formatCurrency(bill.amount)}</td>
              <td>${bill.remarks || '-'}</td>
            </tr>
          `;
        });
        if (!filtered.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'accounts_register') {
        titleDisplay.innerText = 'Accounts Department Register Report';
        thead.innerHTML = `
          <tr>
            <th>Date Sent</th>
            <th>Bill Type</th>
            <th>Amount</th>
            <th>Reference No</th>
            <th>Remarks</th>
          </tr>
        `;
        
        const filtered = filterByDateRange(app.state.accountsRegister);
        tbody.innerHTML = '';

        filtered.forEach(acc => {
          const typeLabel = acc.billType === 'advance' ? 'Muhasib Cash Bills' : 'Hospital Cash Bills';
          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(acc.dateSent)}</td>
              <td>${typeLabel}</td>
              <td class="num-val text-error">${app.ui.formatCurrency(acc.amount)}</td>
              <td>${acc.referenceNo || '-'}</td>
              <td>${acc.remarks || '-'}</td>
            </tr>
          `;
        });
        if (!filtered.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'transfers') {
        titleDisplay.innerText = 'Verification & Transfer Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Type</th>
            <th>Amount</th>
            <th>Remarks</th>
          </tr>
        `;
        
        const filtered = filterByDateRange(app.state.transfers);
        tbody.innerHTML = '';

        filtered.forEach(trans => {
          const typeLabel = trans.type === 'amanat' ? 'Amanat Noor Hospital' : 'Imprest Noor Hospital';
          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(trans.date)}</td>
              <td>${typeLabel}</td>
              <td class="num-val text-success">${app.ui.formatCurrency(trans.amount)}</td>
              <td>${trans.remarks}</td>
            </tr>
          `;
        });
        if (!filtered.length) {
          tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'deposit_history') {
        titleDisplay.innerText = 'Hospital Cash Deposits Report';
        thead.innerHTML = `
          <tr>
            <th>Date</th>
            <th>Receipt / Voucher No</th>
            <th>Amount</th>
            <th>Attachment Available</th>
            <th>Attachment File Name</th>
            <th>Remarks</th>
          </tr>
        `;
        
        const filtered = filterByDateRange(app.state.hospitalDeposits);
        tbody.innerHTML = '';
        let totalDeposited = 0;

        filtered.forEach(dep => {
          totalDeposited += dep.amount;
          const attachAvailable = dep.attachmentUrl ? 'Yes' : 'No';
          const attachName = dep.attachmentUrl ? (dep.fileName || 'receipt') : '-';
          
          tbody.innerHTML += `
            <tr>
              <td class="num-val">${app.ui.formatDate(dep.date)}</td>
              <td class="num-val text-bold">${dep.receiptNumber}</td>
              <td class="num-val text-error">-${app.ui.formatCurrency(dep.amount)}</td>
              <td>${attachAvailable}</td>
              <td class="font-mono text-xs">${attachName}</td>
              <td>${dep.remarks || '-'}</td>
            </tr>
          `;
        });

        if (filtered.length) {
          tbody.innerHTML += `
            <tr class="total-row" style="font-weight:bold; border-top: 2px solid var(--border-color);">
              <td colspan="2">Total Deposited</td>
              <td class="num-val text-error">-${app.ui.formatCurrency(totalDeposited)}</td>
              <td colspan="3"></td>
            </tr>
          `;
        } else {
          tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'monthly_deposit_summary') {
        titleDisplay.innerText = 'Monthly Hospital Deposits Summary';
        thead.innerHTML = `
          <tr>
            <th>Month</th>
            <th>Number of Deposits</th>
            <th class="text-right">Total Deposited</th>
          </tr>
        `;

        const filtered = filterByDateRange(app.state.hospitalDeposits);
        tbody.innerHTML = '';

        // Group by Month-Year (YYYY-MM)
        const groups = {};
        filtered.forEach(dep => {
          if (!dep.date) return;
          const month = dep.date.substring(0, 7); // "YYYY-MM"
          if (!groups[month]) {
            groups[month] = { count: 0, sum: 0 };
          }
          groups[month].count += 1;
          groups[month].sum += dep.amount;
        });

        const sortedMonths = Object.keys(groups).sort().reverse(); // descending order of months
        let grandTotal = 0;

        sortedMonths.forEach(month => {
          const group = groups[month];
          grandTotal += group.sum;
          
          // Format month to more readable format, e.g. June 2026
          let formattedMonth = month;
          try {
            const date = new Date(month + '-02'); // Avoid local timezone shift day drop
            formattedMonth = date.toLocaleDateString('en-US', { year: 'numeric', month: 'long' });
          } catch(e) {}

          tbody.innerHTML += `
            <tr>
              <td class="text-bold">${formattedMonth}</td>
              <td class="num-val">${group.count}</td>
              <td class="num-val text-right text-error">-${app.ui.formatCurrency(group.sum)}</td>
            </tr>
          `;
        });

        if (sortedMonths.length) {
          tbody.innerHTML += `
            <tr class="total-row" style="font-weight:bold; border-top: 2px solid var(--border-color);">
              <td>Grand Total</td>
              <td class="num-val">${filtered.length}</td>
              <td class="num-val text-right text-error">-${app.ui.formatCurrency(grandTotal)}</td>
            </tr>
          `;
        } else {
          tbody.innerHTML = `<tr><td colspan="3" class="text-center text-muted">No records found.</td></tr>`;
        }

      } else if (type === 'advance_bills') {
        titleDisplay.innerText = 'Muhasib Cash + Advance Bills + Temp Slips Report (Against Muhasib Cash)';
        thead.classList.add('hidden');
        tbody.classList.add('hidden');
        bsPlaceholder.classList.remove('hidden');
        const advList = filterByDateRange(app.state.advanceCashEntries);
        const billList = filterByDateRange(app.state.bills.filter(b => b.expenseType === 'advance'));
        const slipList = filterByDateRange(app.getActiveTemporarySlips().filter(s => s.expenseType === 'advance'));
        const combined = [];
        // Show one consolidated total for Muhasib Cash received (instead of a
        // separate ledger row for every cash entry), matching the Hospital
        // Cash ledger style.
        const totalAdvCashAmt = advList.reduce((s, x) => s + (Number(x.amount) || 0), 0);
        if (advList.length) {
          const latestCashDate = advList.reduce((m, x) => (x.date && x.date > m ? x.date : m), advList[0].date || '');
          combined.push({
            date: latestCashDate,
            type: 'cash',
            remarks: `Total Muhasib Cash Received (${advList.length} entries)`,
            dr: totalAdvCashAmt,
            cr: 0,
            sortDate: latestCashDate,
            badge: 'Muhasib Cash - Total'
          });
        }
        const billListPending = billList.filter(b => b.status !== 'adv_cleared');
        const billListSayer = billList.filter(b => b.status === 'adv_cleared');
        const totalBillPendingAmt = billListPending.reduce((s, x) => s + x.amount, 0);
        const totalBillSayerAmt = billListSayer.reduce((s, x) => s + x.amount, 0);
        if (billListPending.length) {
          combined.push({
            date: billListPending[billListPending.length - 1].date,
            type: 'bill',
            remarks: `Total Muhasib Bills (${billListPending.length} bills)`,
            dr: 0,
            cr: totalBillPendingAmt,
            sortDate: billListPending[billListPending.length - 1].date,
            badge: 'Muhasib Bills - Total'
          });
        }
        if (billListSayer.length) {
          combined.push({
            date: billListSayer[billListSayer.length - 1].date,
            type: 'sayer',
            remarks: `Total Muhasib Bill Sayer (${billListSayer.length} bills)`,
            dr: 0,
            cr: totalBillSayerAmt,
            sortDate: billListSayer[billListSayer.length - 1].date,
            badge: 'Muhasib Bill Sayer - Total'
          });
        }
        // Show one consolidated total for active Muhasib Temp Slips (instead of
        // a separate row for every slip), matching the total-only report style.
        const totalSlipAmt = slipList.reduce((s, x) => s + (Number(x.amount) || 0), 0);
        if (slipList.length) {
          const latestSlipDate = slipList.reduce((m, x) => (x.date && x.date > m ? x.date : m), slipList[0].date || '');
          combined.push({
            date: latestSlipDate,
            type: 'slip',
            remarks: `Total Temp Slips (${slipList.length} slips)`,
            dr: 0,
            cr: totalSlipAmt,
            sortDate: latestSlipDate,
            badge: 'Muhasib Temp Slips - Total'
          });
        }
        combined.sort((a,b) => new Date(a.sortDate) - new Date(b.sortDate));
        let runningBal = app.state.openingAdvanceCash;
        let totalDr = 0;
        let totalCr = 0;
        let rowsHtml = `<tr style="background:var(--bg-secondary); font-weight:700;"><td class="num-val">-</td><td>Opening Balance (Muhasib Cash)</td><td class="num-val text-right"></td><td class="num-val text-right"></td><td class="num-val text-right">${app.ui.formatCurrency(runningBal)}</td></tr>`;
        combined.forEach(row => {
          if(row.dr) { totalDr += row.dr; runningBal += row.dr; }
          if(row.cr) { totalCr += row.cr; runningBal -= row.cr; }
          const drTxt = row.dr ? app.ui.formatCurrency(row.dr) : '-';
          const crTxt = row.cr ? app.ui.formatCurrency(row.cr) : '-';
          let badge = '';
          if (row.badge && row.type === 'sayer') {
            badge = `<span class="source-tag" style="background:rgba(16,185,129,0.12);color:var(--success);border:1px solid rgba(16,185,129,0.3);font-weight:700;">${row.badge}</span>`;
          } else if (row.badge && row.type === 'cash') {
            badge = `<span class="source-tag" style="background:var(--success-light);color:var(--success);border:1px solid rgba(16,185,129,0.3);font-weight:700;">${row.badge}</span>`;
          } else if (row.badge && row.type === 'slip') {
            badge = `<span class="source-tag" style="background:var(--tertiary-light);color:var(--tertiary);border:1px solid rgba(168,85,247,0.35);font-weight:700;">${row.badge}</span>`;
          } else if (row.badge) {
            badge = `<span class="source-tag" style="background:var(--error-light);color:var(--error);border:1px solid rgba(239,68,68,0.3);font-weight:700;">${row.badge}</span>`;
          } else if (row.type === 'cash') {
            badge = '<span class="source-tag" style="background:var(--success-light);color:var(--success)">Cash Received</span>';
          } else if (row.type === 'bill') {
            badge = '<span class="source-tag" style="background:var(--error-light);color:var(--error)">Muhasib Bills - Total</span>';
          } else if (row.type === 'slip') {
            badge = '<span class="source-tag" style="background:var(--tertiary-light);color:var(--tertiary);border:1px solid rgba(168,85,247,0.3)">Muhasib Temp Slip</span>';
          }
          rowsHtml += `<tr><td class="num-val">${app.ui.formatDate(row.date)}</td><td>${row.remarks} ${badge}</td><td class="num-val text-right ${row.dr?'text-success':''}">${drTxt}</td><td class="num-val text-right ${row.cr?'text-error':''}">${crTxt}</td><td class="num-val text-right" style="font-weight:600">${app.ui.formatCurrency(runningBal)}</td></tr>`;
        });
        if(!combined.length) rowsHtml += `<tr><td colspan="5" class="text-center text-muted">No records in selected date range.</td></tr>`;
        const closingBal = app.state.openingAdvanceCash + totalDr - totalCr;
        rowsHtml += `<tr class="total-row" style="font-weight:800; border-top:2px solid var(--border-color); background:var(--bg-secondary);"><td colspan="2">TOTAL</td><td class="num-val text-right text-success">${app.ui.formatCurrency(totalDr)}</td><td class="num-val text-right text-error">${app.ui.formatCurrency(totalCr)}</td><td class="num-val text-right">${app.ui.formatCurrency(closingBal)}</td></tr>`;
        bsPlaceholder.innerHTML = `
          <div style="display:flex; flex-direction:column; gap:1rem; padding:1rem 0;">
            <div class="card" style="padding:0; overflow:hidden;">
              <div style="padding:0.85rem 1.1rem; border-bottom:1px solid var(--border-color); font-weight:800; background:var(--bg-secondary); display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
                <span>Muhasib Cash - Dr / Cr Ledger</span><span style="font-size:12px; font-weight:600; color:var(--text-muted)">Dr = Cash In &nbsp;|&nbsp; Cr = Bills & Temp Slips (Less) &nbsp;|&nbsp; Balance = Running</span>
              </div>
              <div style="overflow-x:auto;">
                <table class="data-table"><thead><tr><th>Date</th><th>Particulars</th><th class="text-right">Dr (Cash In)</th><th class="text-right">Cr (Bills & Temp Slips)</th><th class="text-right">Balance</th></tr></thead><tbody>${rowsHtml}</tbody></table>
              </div>
            </div>
            <div class="card" style="padding:1rem 1.1rem; background:var(--bg-secondary); display:flex; flex-wrap:wrap; gap:1.25rem; justify-content:space-between; font-weight:700; font-size:13px;">
              <span>Opening: ${app.ui.formatCurrency(app.state.openingAdvanceCash)}</span>
              <span>Total Dr: <span class="text-success">${app.ui.formatCurrency(totalDr)}</span></span>
              <span>Total Cr: <span class="text-error">${app.ui.formatCurrency(totalCr)}</span></span>
              <span>Closing Balance: ${app.ui.formatCurrency(closingBal)}</span>
            </div>
          </div>
        `;
      } else if (type === 'hospital_combined') {
        titleDisplay.innerText = 'Hospital Cash Ledger';
        thead.classList.add('hidden');
        tbody.classList.add('hidden');
        bsPlaceholder.classList.remove('hidden');
        const hospCashList = filterByDateRange(app.state.hospitalCashEntries);
        const hospBillList = filterByDateRange(app.state.bills.filter(b => b.expenseType === 'hospital'));
        const hospSlipList = filterByDateRange(app.getActiveTemporarySlips().filter(s => s.expenseType === 'hospital'));
        const depList = filterByDateRange(app.state.hospitalDeposits);
        const accList = app.state.accountsRegister.filter(a => {
          if (a.billType !== 'hospital') return false;
          const d = a.dateSent || a.date || '';
          if (startVal && d < startVal) return false;
          if (endVal && d > endVal) return false;
          return true;
        });
        const combined = [];
        const totalCashAmt = hospCashList.reduce((s,x)=>s+x.amount,0);
        if(hospCashList.length) combined.push({ date: hospCashList[hospCashList.length-1].date, remarks: `Total Cash Collection (${hospCashList.length} entries)`, dr: totalCashAmt, cr: 0, sortDate: hospCashList[hospCashList.length-1].date, badge: 'Cash Collection - Total', badgeColor: 'var(--primary)' });
        const hospBillPending = hospBillList.filter(b => b.status !== 'hosp_cleared');
        const hospBillSayer = hospBillList.filter(b => b.status === 'hosp_cleared');
        const totalBillPendingAmt = hospBillPending.reduce((s,x)=>s+x.amount,0);
        const totalBillSayerAmt = hospBillSayer.reduce((s,x)=>s+x.amount,0);
        if(hospBillPending.length) combined.push({ date: hospBillPending[hospBillPending.length-1].date, remarks: `Total Hospital Bills (${hospBillPending.length} bills)`, dr: 0, cr: totalBillPendingAmt, sortDate: hospBillPending[hospBillPending.length-1].date, badge: 'Hospital Bills - Total', badgeColor: 'var(--error)' });
        if(hospBillSayer.length) combined.push({ date: hospBillSayer[hospBillSayer.length-1].date, remarks: `Total Hospital Bill Sayer (${hospBillSayer.length} bills)`, dr: 0, cr: totalBillSayerAmt, sortDate: hospBillSayer[hospBillSayer.length-1].date, badge: 'Hospital Bill Sayer - Total', badgeColor: 'var(--success)' });
        const totalSlipAmt = hospSlipList.reduce((s,x)=>s+x.amount,0);
        if(hospSlipList.length) combined.push({ date: hospSlipList[hospSlipList.length-1].date, remarks: `Total Temp Slips (${hospSlipList.length} slips)`, dr: 0, cr: totalSlipAmt, sortDate: hospSlipList[hospSlipList.length-1].date, badge: 'Temp Slips - Total', badgeColor: 'var(--accent)' });
        const totalDepAmt = depList.reduce((s,x)=>s+x.amount,0);
        if(depList.length) combined.push({ date: depList[depList.length-1].date, remarks: `Total Deposited to Muhasib (${depList.length} deposits)`, dr: 0, cr: totalDepAmt, sortDate: depList[depList.length-1].date, badge: 'Deposits - Total', badgeColor: 'var(--secondary)' });
        const totalAccAmt = accList.reduce((s,x)=>s+x.amount,0);
        if(accList.length) combined.push({ date: accList[accList.length-1].dateSent || accList[accList.length-1].date, remarks: `Total Sent To Accounts (${accList.length} entries)`, dr: 0, cr: totalAccAmt, sortDate: accList[accList.length-1].dateSent || accList[accList.length-1].date, badge: 'Accounts Dept - Total', badgeColor: 'var(--primary)' });
        combined.sort((a,b) => new Date(a.sortDate) - new Date(b.sortDate));
        let runningBal = app.state.openingHospitalCash;
        let totalDr = 0;
        let totalCr = 0;
        let rowsHtml = `<tr style="background:var(--bg-elevated); font-weight:700;"><td class="num-val" style="color:var(--text-muted);">-</td><td style="color:var(--text-main); font-weight:700;">Opening Balance (Hospital Cash)</td><td class="num-val text-right"></td><td class="num-val text-right"></td><td class="num-val text-right" style="color:var(--text-main); font-weight:700;">${app.ui.formatCurrency(runningBal)}</td></tr>`;
        combined.forEach(row => {
          if(row.dr) { totalDr += row.dr; runningBal += row.dr; }
          if(row.cr) { totalCr += row.cr; runningBal -= row.cr; }
          const drTxt = row.dr ? app.ui.formatCurrency(row.dr) : '-';
          const crTxt = row.cr ? app.ui.formatCurrency(row.cr) : '-';
          const badge = `<span class="source-tag" style="background:var(--bg-input);color:${row.badgeColor};border-color:${row.badgeColor};font-weight:700;">${row.badge}</span>`;
          rowsHtml += `<tr><td class="num-val" style="color:var(--text-muted); font-weight:600;">${app.ui.formatDate(row.date)}</td><td style="color:var(--text-main); font-weight:600;">${row.remarks} ${badge}</td><td class="num-val text-right ${row.dr?'text-success':''}" style="${!row.dr?'color:var(--text-muted);':''}">${drTxt}</td><td class="num-val text-right ${row.cr?'text-error':''}" style="${!row.cr?'color:var(--text-muted);':''}">${crTxt}</td><td class="num-val text-right" style="font-weight:700; color:var(--text-main);">${app.ui.formatCurrency(runningBal)}</td></tr>`;
        });
        if(!combined.length) rowsHtml += `<tr><td colspan="5" class="text-center text-muted" style="padding:20px; color:var(--text-muted);">No records in selected date range.</td></tr>`;
        const closingBal = app.state.openingHospitalCash + totalDr - totalCr;
        rowsHtml += `<tr class="total-row" style="font-weight:800; border-top:2px solid var(--border-color); background:var(--bg-elevated); color:var(--text-main);"><td colspan="2" style="color:var(--text-main); font-weight:800;">TOTAL</td><td class="num-val text-right text-success" style="font-weight:800;">${app.ui.formatCurrency(totalDr)}</td><td class="num-val text-right text-error" style="font-weight:800;">${app.ui.formatCurrency(totalCr)}</td><td class="num-val text-right" style="color:var(--primary); font-weight:800;">${app.ui.formatCurrency(closingBal)}</td></tr>`;
        bsPlaceholder.innerHTML = `
          <div style="display:flex; flex-direction:column; gap:1rem; padding:1rem 0;">
            <div class="card" style="padding:0; overflow:hidden; border:1px solid var(--border-color);">
              <div style="padding:0.85rem 1.1rem; border-bottom:1px solid var(--border-color); font-weight:800; background:var(--bg-elevated); display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; color:var(--text-main);">
                <span style="color:var(--text-main); font-size:14px;">Hospital Cash Ledger</span><span style="font-size:12px; font-weight:600; color:var(--text-muted);">Dr = Collections &nbsp;|&nbsp; Cr = Bills / Slips / Deposits / Accounts &nbsp;|&nbsp; Balance = Running</span>
              </div>
              <div style="overflow-x:auto;">
                <table class="data-table"><thead><tr><th style="color:var(--text-muted);">Date</th><th style="color:var(--text-muted);">Particulars</th><th class="text-right" style="color:var(--text-muted);">Dr (Collection)</th><th class="text-right" style="color:var(--text-muted);">Cr (Expense/Deposit)</th><th class="text-right" style="color:var(--text-muted);">Balance</th></tr></thead><tbody>${rowsHtml}</tbody></table>
              </div>
            </div>
            <div class="card" style="padding:1rem 1.1rem; background:var(--bg-card); border:1px solid var(--border-color); display:flex; flex-wrap:wrap; gap:1.25rem; justify-content:space-between; font-weight:700; font-size:13px; color:var(--text-main);">
              <span>Opening: <strong style="color:var(--text-main);">${app.ui.formatCurrency(app.state.openingHospitalCash)}</strong></span>
              <span>Total Dr: <strong class="text-success">${app.ui.formatCurrency(totalDr)}</strong></span>
              <span>Total Cr: <strong class="text-error">${app.ui.formatCurrency(totalCr)}</strong></span>
              <span>Closing Balance: <strong style="color:var(--primary);">${app.ui.formatCurrency(closingBal)}</strong></span>
            </div>
          </div>
        `;
      } else if (type === 'vendor') {
        const selVendor = (document.getElementById('report-vendor-select')?.value || '').trim();

        if (selVendor) {
          titleDisplay.innerText = `Vendor Comprehensive Statement: ${selVendor}`;
          
          const vBills = (app.state.bills || []).filter(b => (b.vendor || '').trim().toLowerCase() === selVendor.toLowerCase());
          const vSlips = app.getActiveTemporarySlips().filter(s => (s.vendor || '').trim().toLowerCase() === selVendor.toLowerCase());

          const combined = [];
          vBills.forEach(b => {
            combined.push({
              date: b.date,
              token: b.labelId || '-',
              type: b.expenseType === 'advance' ? 'Muhasib Bill' : 'Hospital Bill',
              isMuhasib: b.expenseType === 'advance',
              docNo: b.billNumber || '-',
              status: b.status || 'pending',
              attachmentUrl: b.attachmentUrl,
              fileName: b.fileName,
              remarks: b.remarks || '-',
              amount: b.amount,
              isBill: true
            });
          });

          vSlips.forEach(s => {
            combined.push({
              date: s.date,
              token: s.tokenNumber || '-',
              type: s.expenseType === 'advance' ? 'Muhasib Temp Slip' : 'Hospital Temp Slip',
              isMuhasib: s.expenseType === 'advance',
              docNo: 'Slip #' + (s.tokenNumber || s.id),
              status: s.status || 'pending',
              attachmentUrl: s.attachmentUrl,
              fileName: s.fileName,
              remarks: s.remarks || '-',
              amount: s.amount,
              isBill: false
            });
          });

          const filtered = filterByDateRange(combined);
          filtered.sort((a,b) => new Date(a.date) - new Date(b.date));

          const hospBillsAmt = filtered.filter(x => x.isBill && !x.isMuhasib).reduce((s,x)=>s+x.amount, 0);
          const muBillsAmt = filtered.filter(x => x.isBill && x.isMuhasib).reduce((s,x)=>s+x.amount, 0);
          const slipsAmt = filtered.filter(x => !x.isBill).reduce((s,x)=>s+x.amount, 0);
          const grandTotal = filtered.reduce((s,x)=>s+x.amount, 0);

          metaDisplay.innerHTML = `
            <span>Vendor: <strong>${selVendor}</strong></span> &nbsp;•&nbsp; 
            <span>${dateMetaText}</span> &nbsp;•&nbsp; 
            <span>${filtered.length} Total Records</span> &nbsp;•&nbsp; 
            <span class="text-success font-bold">Total Spend: ${app.ui.formatCurrency(grandTotal)}</span>
          `;

          thead.innerHTML = `
            <tr>
              <th>Date</th>
              <th>Label ID / Token</th>
              <th>Ledger / Entry Type</th>
              <th>Bill / Ref No</th>
              <th>Remarks / Particulars</th>
              <th>Status</th>
              <th>Attachment</th>
              <th class="text-right">Amount</th>
            </tr>
          `;

          tbody.innerHTML = '';
          filtered.forEach(row => {
            const badgeStyle = row.isMuhasib ? 'background:var(--tertiary-light);color:var(--tertiary);border:1px solid rgba(168,85,247,0.3)' : 'background:rgba(16,185,129,0.12);color:var(--accent);border:1px solid rgba(16,185,129,0.3)';
            const attachAvailable = row.attachmentUrl ? 'Yes' : 'No';
            const attachName = row.attachmentUrl ? (row.fileName || 'document') : '-';

            tbody.innerHTML += `
              <tr>
                <td class="num-val">${app.ui.formatDate(row.date)}</td>
                <td><span class="source-tag font-mono" style="font-size:0.72rem;letter-spacing:0.5px">${row.token}</span></td>
                <td><span class="source-tag" style="${badgeStyle}">${row.type}</span></td>
                <td class="font-mono text-xs">${row.docNo}</td>
                <td>
                  ${row.remarks && row.remarks !== '-' ? `<div style="font-weight:600;">${row.remarks}</div>` : '<span class="text-muted">-</span>'}
                </td>
                <td><span class="status-pill ${row.status}">${row.status}</span></td>
                <td class="text-xs font-mono">${attachAvailable === 'Yes' ? `<a href="${row.attachmentUrl}" target="_blank" class="text-accent underline" style="text-decoration:underline;">${attachName}</a>` : '<span class="text-muted">-</span>'}</td>
                <td class="num-val text-right text-error font-bold">-${app.ui.formatCurrency(row.amount)}</td>
              </tr>
            `;
          });

          if (!filtered.length) {
            tbody.innerHTML = `<tr><td colspan="8" class="text-center text-muted" style="padding:2rem;">No transactions recorded for vendor "${selVendor}" in selected date range.</td></tr>`;
          } else {
            tbody.innerHTML += `
              <tr style="background:var(--bg-elevated);border-top:2px solid var(--border-color);font-weight:bold;">
                <td colspan="4" class="text-muted text-xs" style="vertical-align:middle;">
                  Hospital Bills: ${app.ui.formatCurrency(hospBillsAmt)} &nbsp;|&nbsp; Muhasib Bills: ${app.ui.formatCurrency(muBillsAmt)} &nbsp;|&nbsp; Slips: ${app.ui.formatCurrency(slipsAmt)}
                </td>
                <td colspan="3" class="text-right" style="vertical-align:middle;font-size:0.9rem;">TOTAL VENDOR EXPENDITURE:</td>
                <td class="num-val text-right text-error" style="font-size:1.05rem;font-weight:900;">-${app.ui.formatCurrency(grandTotal)}</td>
              </tr>
            `;
          }
        } else {
          // Master Vendor Summary Table
          titleDisplay.innerText = 'Master Vendor Financial Summary';
          const sorted = app.vendors.getUniqueVendors().sort((a,b) => (a.name||'').localeCompare(b.name||''));
          metaDisplay.innerText = `${sorted.length} Registered Vendors • All Ledgers (Hospital & Muhasib)`;

          thead.innerHTML = `
            <tr>
              <th>Vendor / Supplier Name</th>
              <th class="text-right">Hospital Bills (₹)</th>
              <th class="text-right">Muhasib Bills (₹)</th>
              <th class="text-right">Active Slips (₹)</th>
              <th class="text-right">Total Combined (₹)</th>
              <th class="text-center">Action</th>
            </tr>
          `;
          tbody.innerHTML = '';

          let gHosp = 0, gMu = 0, gSlips = 0, gAll = 0;

          sorted.forEach(v => {
            const norm = (v.name || '').trim().toLowerCase();
            const hAmt = filterByDateRange((app.state.bills || []).filter(b => b.expenseType === 'hospital' && (b.vendor||'').trim().toLowerCase() === norm)).reduce((s,x)=>s+x.amount, 0);
            const mAmt = filterByDateRange((app.state.bills || []).filter(b => b.expenseType === 'advance' && (b.vendor||'').trim().toLowerCase() === norm)).reduce((s,x)=>s+x.amount, 0);
            const sAmt = filterByDateRange(app.getActiveTemporarySlips().filter(s => (s.vendor||'').trim().toLowerCase() === norm)).reduce((s,x)=>s+x.amount, 0);
            const tot = hAmt + mAmt + sAmt;
            gHosp += hAmt; gMu += mAmt; gSlips += sAmt; gAll += tot;

            tbody.innerHTML += `
              <tr>
                <td class="font-bold">${v.name}</td>
                <td class="num-val text-right">${hAmt ? app.ui.formatCurrency(hAmt) : '<span class="text-muted">-</span>'}</td>
                <td class="num-val text-right">${mAmt ? app.ui.formatCurrency(mAmt) : '<span class="text-muted">-</span>'}</td>
                <td class="num-val text-right">${sAmt ? app.ui.formatCurrency(sAmt) : '<span class="text-muted">-</span>'}</td>
                <td class="num-val text-right font-bold ${tot ? 'text-success' : 'text-muted'}">${app.ui.formatCurrency(tot)}</td>
                <td class="text-center">
                  <button type="button" class="btn btn-secondary btn-xs" onclick="app.vendors.viewVendorReport('${v.name.replace(/'/g, "\\'")}')">View Details</button>
                </td>
              </tr>
            `;
          });

          if (!sorted.length) {
            tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding:2rem;">No registered vendors found.</td></tr>`;
          } else {
            tbody.innerHTML += `
              <tr style="background:var(--bg-elevated);border-top:2px solid var(--border-color);font-weight:bold;">
                <td>GRAND TOTAL:</td>
                <td class="num-val text-right">${app.ui.formatCurrency(gHosp)}</td>
                <td class="num-val text-right">${app.ui.formatCurrency(gMu)}</td>
                <td class="num-val text-right">${app.ui.formatCurrency(gSlips)}</td>
                <td class="num-val text-right text-success" style="font-size:1.05rem;font-weight:900;">${app.ui.formatCurrency(gAll)}</td>
                <td></td>
              </tr>
            `;
          }
        }
      } else if (type === 'balance_sheet') {
        titleDisplay.innerText = 'Cash Balance Sheet Statement';
        thead.classList.add('hidden');
        tbody.classList.add('hidden');
        bsPlaceholder.classList.remove('hidden');
        
        const statementRows = app.reports.generateBalanceSheetTableRows({
          startDate: startVal,
          endDate: endVal
        });

        bsPlaceholder.innerHTML = `
          <div class="balance-sheet-container" style="padding: 1rem 0; width: 100%;">
            <div class="balance-grid" style="display:grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; margin-bottom: 1.25rem;">
              
              <div class="card" style="padding: 14px; background: var(--bg-card); border: 1px solid var(--border-color);">
                <h3 style="font-size: 0.9rem; font-weight: 800; color: var(--text-main); border-bottom: 1px solid var(--border-color); padding-bottom: 6px; margin-bottom: 8px;">Cash Position</h3>
                <div class="balance-item" style="display:flex; justify-content:space-between; padding:5px 0; font-size:0.85rem;">
                  <span>Muhasib Cash Available</span>
                  <span class="num-val">${app.ui.formatCurrency(app.state.advanceCashAvailable)}</span>
                </div>
                <div class="balance-item border-bottom-subtle" style="display:flex; justify-content:space-between; padding:5px 0; font-size:0.85rem; border-bottom:1px dashed var(--border-color);">
                  <span>Hospital Cash Available</span>
                  <span class="num-val">${app.ui.formatCurrency(app.state.hospitalCashAvailable)}</span>
                </div>
                <div class="balance-item total-item" style="display:flex; justify-content:space-between; padding:7px 0 2px; font-size:0.95rem; font-weight:800; color:var(--primary);">
                  <span>Total Cash With Me</span>
                  <span class="num-val">${app.ui.formatCurrency(app.state.totalCashWithMe)}</span>
                </div>
              </div>

              <div class="card" style="padding: 14px; background: var(--bg-card); border: 1px solid var(--border-color);">
                <h3 style="font-size: 0.9rem; font-weight: 800; color: var(--text-main); border-bottom: 1px solid var(--border-color); padding-bottom: 6px; margin-bottom: 8px;">Bills Position</h3>
                <div class="balance-item" style="display:flex; justify-content:space-between; padding:5px 0; font-size:0.85rem;">
                  <span>Muhasib Bills Pending</span>
                  <span class="num-val">${app.ui.formatCurrency(app.state.advanceBillsPending)}</span>
                </div>
                <div class="balance-item border-bottom-subtle" style="display:flex; justify-content:space-between; padding:5px 0; font-size:0.85rem; border-bottom:1px dashed var(--border-color);">
                  <span>Hospital Bills Pending</span>
                  <span class="num-val">${app.ui.formatCurrency(app.state.hospitalBillsPending)}</span>
                </div>
                <div class="balance-item total-item" style="display:flex; justify-content:space-between; padding:7px 0 2px; font-size:0.95rem; font-weight:800; color:var(--warning);">
                  <span>Total Pending Bills</span>
                  <span class="num-val">${app.ui.formatCurrency(app.state.totalPendingBills)}</span>
                </div>
              </div>

              <div class="card" style="padding: 14px; background: var(--bg-card); border: 1px solid var(--border-color);">
                <h3 style="font-size: 0.9rem; font-weight: 800; color: var(--text-main); border-bottom: 1px solid var(--border-color); padding-bottom: 6px; margin-bottom: 8px;">Transfer Position</h3>
                <div class="balance-item" style="display:flex; justify-content:space-between; padding:5px 0; font-size:0.85rem;">
                  <span>Amanat Received</span>
                  <span class="num-val">${app.ui.formatCurrency(app.state.amanatReceived)}</span>
                </div>
                <div class="balance-item border-bottom-subtle" style="display:flex; justify-content:space-between; padding:5px 0; font-size:0.85rem; border-bottom:1px dashed var(--border-color);">
                  <span>Imprest Received</span>
                  <span class="num-val">${app.ui.formatCurrency(app.state.imprestReceived)}</span>
                </div>
                <div class="balance-item total-item" style="display:flex; justify-content:space-between; padding:7px 0 2px; font-size:0.95rem; font-weight:800; color:var(--secondary);">
                  <span>Total Transferred</span>
                  <span class="num-val">${app.ui.formatCurrency(app.state.totalTransferred)}</span>
                </div>
              </div>
            </div>

            </div>
          </div>
        `;
      }
    },

    /**
     * Export reports dynamically as Multi-Tab Excel Book.
     */
    exportToExcel() {
      if (typeof XLSX === 'undefined') {
        app.ui.showToast('Excel exporter library loading...', 'error');
        return;
      }

      const selType = document.getElementById('report-select-type') ? document.getElementById('report-select-type').value : '';
      const sVal = document.getElementById('report-date-start') ? document.getElementById('report-date-start').value : '';
      const eVal = document.getElementById('report-date-end') ? document.getElementById('report-date-end').value : '';
      const inRange = (d) => { if(!d) return true; if(sVal && d < sVal) return false; if(eVal && d > eVal) return false; return true; };
      if (selType === 'vendor') {
        const selVendor = (document.getElementById('report-vendor-select')?.value || '').trim();
        const wbSingle = XLSX.utils.book_new();

        if (selVendor) {
          const vBills = (app.state.bills || []).filter(b => (b.vendor || '').trim().toLowerCase() === selVendor.toLowerCase() && inRange(b.date));
          const vSlips = app.getActiveTemporarySlips().filter(s => (s.vendor || '').trim().toLowerCase() === selVendor.toLowerCase() && inRange(s.date));
          const rows = [
            [`Noor Hospital - Vendor Ledger Statement: ${selVendor}`],
            ['Report Date Range', sVal || 'Start', 'to', eVal || 'End'],
            ['Generated On', new Date().toLocaleString('en-IN')],
            [],
            ['Date', 'Label ID / Token', 'Entry / Ledger Type', 'Bill / Invoice #', 'Status', 'Remarks', 'Amount (₹)']
          ];
          const combined = [];
          vBills.forEach(b => combined.push({
            date: b.date,
            token: b.labelId || '-',
            type: b.expenseType === 'advance' ? 'Muhasib Purchase Bill' : 'Hospital Purchase Bill',
            docNo: b.billNumber || '-',
            status: b.status || 'pending',
            remarks: b.remarks || '-',
            amount: b.amount
          }));
          vSlips.forEach(s => combined.push({
            date: s.date,
            token: s.tokenNumber || '-',
            type: s.expenseType === 'advance' ? 'Muhasib Temp Slip' : 'Hospital Temp Slip',
            docNo: 'Slip #' + (s.tokenNumber || s.id),
            status: s.status || 'pending',
            remarks: s.remarks || '-',
            amount: s.amount
          }));
          combined.sort((a,b) => new Date(a.date) - new Date(b.date));
          combined.forEach(r => {
            rows.push([app.ui.formatDate(r.date), r.token, r.type, r.docNo, r.status, r.remarks, r.amount]);
          });
          if (!combined.length) rows.push(['No transactions recorded in selected range', '', '', '', '', '', '']);
          const totalAmt = combined.reduce((s, r) => s + (r.amount || 0), 0);
          rows.push([]);
          rows.push(['GRAND TOTAL', '', '', '', '', '', totalAmt]);
          const ws = XLSX.utils.aoa_to_sheet(rows);
          ws['!cols'] = [{wch:13},{wch:14},{wch:24},{wch:18},{wch:14},{wch:30},{wch:16}];
          ws['!merges'] = [{s:{r:0,c:0},e:{r:0,c:6}}];
          XLSX.utils.book_append_sheet(wbSingle, ws, 'Vendor Statement');
          XLSX.writeFile(wbSingle, `NoorHospital_Vendor_${selVendor.replace(/[^a-z0-9]/gi, '_')}_Statement.xlsx`);
          app.ui.showToast(`Vendor statement for "${selVendor}" exported.`);
        } else {
          const rows = [
            ['Noor Hospital - Master Vendor Directory & Financial Summary'],
            ['Generated On', new Date().toLocaleString('en-IN')],
            [],
            ['Vendor Name', 'Phone', 'Hospital Bills (₹)', 'Muhasib Bills (₹)', 'Temp Slips (₹)', 'Total Volume (₹)']
          ];
          app.vendors.getUniqueVendors().forEach(v => {
            const vName = (v.name || '').trim().toLowerCase();
            const hAmt = (app.state.bills || []).filter(b => b.expenseType === 'hospital' && (b.vendor || '').trim().toLowerCase() === vName && inRange(b.date)).reduce((s,x)=>s+x.amount, 0);
            const mAmt = (app.state.bills || []).filter(b => b.expenseType === 'advance' && (b.vendor || '').trim().toLowerCase() === vName && inRange(b.date)).reduce((s,x)=>s+x.amount, 0);
            const sAmt = app.getActiveTemporarySlips().filter(s => (s.vendor || '').trim().toLowerCase() === vName && inRange(s.date)).reduce((s,x)=>s+x.amount, 0);
            rows.push([v.name, v.phone || '-', hAmt, mAmt, sAmt, hAmt + mAmt + sAmt]);
          });
          const ws = XLSX.utils.aoa_to_sheet(rows);
          ws['!cols'] = [{wch:28},{wch:18},{wch:18},{wch:18},{wch:18},{wch:20}];
          ws['!merges'] = [{s:{r:0,c:0},e:{r:0,c:5}}];
          XLSX.utils.book_append_sheet(wbSingle, ws, 'All Vendors Summary');
          XLSX.writeFile(wbSingle, `NoorHospital_All_Vendors_Summary.xlsx`);
          app.ui.showToast('Master vendor summary exported.');
        }
        return;
      }
      if (selType === 'advance_bills') {
        const wbSingle = XLSX.utils.book_new();
        const rows = [
          ['Noor Hospital - Muhasib Cash Dr / Cr Ledger (Against Advance)'],
          ['Report Date Range', sVal || 'Start', 'to', eVal || 'End'],
          ['Generated On', new Date().toLocaleString('en-IN')],
          ['Opening Muhasib Cash Balance', app.state.openingAdvanceCash],
          [],
          ['Date', 'Particulars', 'Voucher Type', 'Dr - Cash In (₹)', 'Cr - Bill Expense / Temp Slip (₹)', 'Balance (₹)']
        ];
        let bal = app.state.openingAdvanceCash;
        const comb = [];
        const _advCash = app.state.advanceCashEntries.filter(e => inRange(e.date));
        if (_advCash.length) {
          const _latestCashDate = _advCash.reduce((m, x) => (x.date && x.date > m ? x.date : m), _advCash[0].date || '');
          comb.push({
            date: _latestCashDate,
            particulars: `Total Muhasib Cash Received (${_advCash.length} entries)`,
            vType: 'Muhasib Cash - Total',
            dr: _advCash.reduce((s, x) => s + (Number(x.amount) || 0), 0),
            cr: 0
          });
        }
        const _advBills = app.state.bills.filter(b=>b.expenseType==='advance' && inRange(b.date));
        const _advBillsPending = _advBills.filter(b=>b.status!=='adv_cleared');
        const _advBillsSayer = _advBills.filter(b=>b.status==='adv_cleared');
        if(_advBillsPending.length) comb.push({date:_advBillsPending[_advBillsPending.length-1].date, particulars:`Total Muhasib Bills (${_advBillsPending.length} bills)`, vType:'Muhasib Bills - Total', dr:0, cr:_advBillsPending.reduce((s,x)=>s+x.amount,0)});
        if(_advBillsSayer.length) comb.push({date:_advBillsSayer[_advBillsSayer.length-1].date, particulars:`Total Muhasib Bill Sayer (${_advBillsSayer.length} bills)`, vType:'Muhasib Bill Sayer - Total', dr:0, cr:_advBillsSayer.reduce((s,x)=>s+x.amount,0)});
        const _advSlips = app.getActiveTemporarySlips().filter(s=>s.expenseType==='advance' && inRange(s.date));
        if (_advSlips.length) {
          const _latestSlipDate = _advSlips.reduce((m, x) => (x.date && x.date > m ? x.date : m), _advSlips[0].date || '');
          comb.push({
            date: _latestSlipDate,
            particulars: `Total Temp Slips (${_advSlips.length} slips)`,
            vType: 'Muhasib Temp Slips - Total',
            dr: 0,
            cr: _advSlips.reduce((s, x) => s + (Number(x.amount) || 0), 0)
          });
        }
        comb.sort((a,b)=> new Date(a.date)-new Date(b.date));
        rows.push(['', 'Opening Balance', '', '', '', bal]);
        comb.forEach(r=>{ if(r.dr) bal+=r.dr; if(r.cr) bal-=r.cr; rows.push([app.ui.formatDate(r.date), r.particulars, r.vType, r.dr||'', r.cr||'', bal]); });
        if(!comb.length) rows.push(['', 'No records in selected range', '', '', '', '']);
        const tDr = comb.reduce((s,r)=>s+r.dr,0);
        const tCr = comb.reduce((s,r)=>s+r.cr,0);
        rows.push([]);
        rows.push(['TOTAL', '', '', tDr, tCr, app.state.openingAdvanceCash + tDr - tCr]);
        const wsSingle = XLSX.utils.aoa_to_sheet(rows);
        wsSingle['!cols'] = [{wch:13},{wch:44},{wch:18},{wch:18},{wch:20},{wch:18}];
        wsSingle['!merges'] = [{s:{r:0,c:0},e:{r:0,c:5}}];
        wsSingle['!autofilter'] = { ref: `A6:F6` };
        wsSingle['!freeze'] = { xSplit: 0, ySplit: 6, topLeftCell: 'A7', activePane: 'bottomLeft' };
        const rangeS = XLSX.utils.decode_range(wsSingle['!ref']);
        for(let C=rangeS.s.c; C<=rangeS.e.c; ++C){ const addr = XLSX.utils.encode_cell({r:5,c:C}); if(wsSingle[addr]) wsSingle[addr].s = { font:{bold:true, color:{rgb:"FFFFFF"}}, fill:{fgColor:{rgb:"1F4E79"}}, alignment:{horizontal:"center", vertical:"center", wrapText:true}, border:{top:{style:"thin",color:{rgb:"000000"}},bottom:{style:"thin",color:{rgb:"000000"}},left:{style:"thin",color:{rgb:"000000"}},right:{style:"thin",color:{rgb:"000000"}}} }; }
        wsSingle['A1'].s = { font:{bold:true, sz:14, color:{rgb:"1F4E79"}}, alignment:{horizontal:"center", vertical:"center"} };
        XLSX.utils.book_append_sheet(wbSingle, wsSingle, 'Adv DrCr Ledger');
        XLSX.writeFile(wbSingle, `NoorHospital_Adv_DrCr_${sVal||'all'}_to_${eVal||'all'}.xlsx`);
        app.ui.showToast('Dr/Cr Advance Ledger exported (filtered).');
        return;
      }
      if (selType === 'hospital_combined') {
        const wbSingle = XLSX.utils.book_new();
        const rows = [
          ['Noor Hospital - Hospital Cash Ledger'],
          ['Report Date Range', sVal || 'Start', 'to', eVal || 'End'],
          ['Generated On', new Date().toLocaleString('en-IN')],
          ['Opening Hospital Cash Balance', app.state.openingHospitalCash],
          [],
          ['Date', 'Particulars', 'Voucher Type', 'Dr - Collection (₹)', 'Cr - Expense/Deposit (₹)', 'Balance (₹)']
        ];
        let bal = app.state.openingHospitalCash;
        const comb = [];
        const _hCash = app.state.hospitalCashEntries.filter(e=>inRange(e.date));
        if(_hCash.length) comb.push({date:_hCash[_hCash.length-1].date, particulars:`Total Cash Collection (${_hCash.length} entries)`, vType:'Cash Collection - Total', dr:_hCash.reduce((s,x)=>s+x.amount,0), cr:0});
        const _hBills = app.state.bills.filter(b=>b.expenseType==='hospital' && inRange(b.date));
        const _hBillsPending = _hBills.filter(b=>b.status!=='hosp_cleared');
        const _hBillsSayer = _hBills.filter(b=>b.status==='hosp_cleared');
        if(_hBillsPending.length) comb.push({date:_hBillsPending[_hBillsPending.length-1].date, particulars:`Total Hospital Bills (${_hBillsPending.length} bills)`, vType:'Hospital Bills - Total', dr:0, cr:_hBillsPending.reduce((s,x)=>s+x.amount,0)});
        if(_hBillsSayer.length) comb.push({date:_hBillsSayer[_hBillsSayer.length-1].date, particulars:`Total Hospital Bill Sayer (${_hBillsSayer.length} bills)`, vType:'Hospital Bill Sayer - Total', dr:0, cr:_hBillsSayer.reduce((s,x)=>s+x.amount,0)});
        const _hSlips = app.getActiveTemporarySlips().filter(s=>s.expenseType==='hospital' && inRange(s.date));
        if(_hSlips.length) comb.push({date:_hSlips[_hSlips.length-1].date, particulars:`Total Active Temp Slips (${_hSlips.length} slips)`, vType:'Temp Slips - Total', dr:0, cr:_hSlips.reduce((s,x)=>s+x.amount,0)});
        const _hDeps = app.state.hospitalDeposits.filter(d=>inRange(d.date));
        if(_hDeps.length) comb.push({date:_hDeps[_hDeps.length-1].date, particulars:`Total Deposited to Muhasib (${_hDeps.length} deposits)`, vType:'Deposits - Total', dr:0, cr:_hDeps.reduce((s,x)=>s+x.amount,0)});
        const _inAccRange = (a) => { if (a.billType !== 'hospital') return false; const d = a.dateSent || a.date || ''; if(sVal && d < sVal) return false; if(eVal && d > eVal) return false; return true; };
        const _hAcc = app.state.accountsRegister.filter(a=>_inAccRange(a));
        if(_hAcc.length) comb.push({date:_hAcc[_hAcc.length-1].dateSent || _hAcc[_hAcc.length-1].date, particulars:`Total Sent To Accounts (${_hAcc.length} entries)`, vType:'Accounts Dept - Total', dr:0, cr:_hAcc.reduce((s,x)=>s+x.amount,0)});
        comb.sort((a,b)=> new Date(a.date)-new Date(b.date));
        rows.push(['', 'Opening Balance', '', '', '', bal]);
        comb.forEach(r=>{ if(r.dr) bal+=r.dr; if(r.cr) bal-=r.cr; rows.push([app.ui.formatDate(r.date), r.particulars, r.vType, r.dr||'', r.cr||'', bal]); });
        if(!comb.length) rows.push(['', 'No records in selected range', '', '', '', '']);
        const tDr = comb.reduce((s,r)=>s+r.dr,0);
        const tCr = comb.reduce((s,r)=>s+r.cr,0);
        rows.push([]);
        rows.push(['TOTAL', '', '', tDr, tCr, app.state.openingHospitalCash + tDr - tCr]);
        const wsSingle = XLSX.utils.aoa_to_sheet(rows);
        wsSingle['!cols'] = [{wch:13},{wch:44},{wch:18},{wch:18},{wch:18},{wch:18}];
        wsSingle['!merges'] = [{s:{r:0,c:0},e:{r:0,c:5}}];
        wsSingle['!autofilter'] = { ref: `A6:F6` };
        wsSingle['!freeze'] = { xSplit: 0, ySplit: 6, topLeftCell: 'A7', activePane: 'bottomLeft' };
        const rangeH = XLSX.utils.decode_range(wsSingle['!ref']);
        for(let C=rangeH.s.c; C<=rangeH.e.c; ++C){ const addr = XLSX.utils.encode_cell({r:5,c:C}); if(wsSingle[addr]) wsSingle[addr].s = { font:{bold:true, color:{rgb:"FFFFFF"}}, fill:{fgColor:{rgb:"1F4E79"}}, alignment:{horizontal:"center", vertical:"center", wrapText:true}, border:{top:{style:"thin",color:{rgb:"000000"}},bottom:{style:"thin",color:{rgb:"000000"}},left:{style:"thin",color:{rgb:"000000"}},right:{style:"thin",color:{rgb:"000000"}}} }; }
        wsSingle['A1'].s = { font:{bold:true, sz:14, color:{rgb:"1F4E79"}}, alignment:{horizontal:"center", vertical:"center"} };
        XLSX.utils.book_append_sheet(wbSingle, wsSingle, 'Hosp DrCr Ledger');
        XLSX.writeFile(wbSingle, `NoorHospital_Hosp_DrCr_${sVal||'all'}_to_${eVal||'all'}.xlsx`);
        app.ui.showToast('Dr/Cr Hospital Ledger exported (filtered).');
        return;
      }
      if(selType==='muhasib_bills' || selType==='hospital_bills' || selType==='bills'){
        const isMu=selType==='muhasib_bills', isHosp=selType==='hospital_bills';
        const rawBills = isMu ? app.state.bills.filter(b=>b.expenseType==='advance'&&inRange(b.date)) : isHosp ? app.state.bills.filter(b=>b.expenseType==='hospital'&&inRange(b.date)) : app.state.bills.filter(b=>inRange(b.date));
        // Keep the exported rows in the same order as the register page
        const filterBills = app.ui.sortBillsLikeRegister(rawBills, isMu ? 'advance-bills' : 'bills');
        const title = isMu ? 'Muhasib Bill Report' : isHosp ? 'Hospital Bill Report' : 'All Bills Report';
        const wbS=XLSX.utils.book_new();
        const rows=[ [title], ['Date Range', sVal||'Start','to',eVal||'End'], ['Generated On', new Date().toLocaleString('en-IN')], [], ['Date','Label ID','Bill Number','Vendor','Amount','Remarks'] ];
        filterBills.forEach(b=> rows.push([app.ui.formatDate(b.date), b.labelId||'-', b.billNumber, b.vendor, b.amount, b.remarks||'-']));
        if(!filterBills.length) rows.push(['No records in selected range','','','','','']);
        rows.push([]); rows.push(['Total Bills', filterBills.length, '', '', filterBills.reduce((s,b)=>s+b.amount,0)]);
        const ws=XLSX.utils.aoa_to_sheet(rows); ws['!cols']=[{wch:13},{wch:14},{wch:16},{wch:20},{wch:14},{wch:30}]; ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:5}}]; ws['A1'].s={font:{bold:true,sz:13,color:{rgb:"1F4E79"}},alignment:{horizontal:"center"}};
        XLSX.utils.book_append_sheet(wbS, ws, title.substring(0,31));
        XLSX.writeFile(wbS, `NoorHospital_${selType}_${sVal||'all'}_to_${eVal||'all'}.xlsx`);
        app.ui.showToast(title+' exported!');
        return;
      }
      const wb = XLSX.utils.book_new();

      // 1. Sheet: Dashboard Summary
      const dashRows = [
        ['Noor Hospital Cash Management System - Dashboard Overview'],
        ['Date Generated', app.ui.formatDate(new Date().toISOString().split('T')[0])],
        [],
        ['Indicator Title', 'Amount (₹)', 'Calculation Math / Description'],
        ['Muhasib Cash Available', app.state.advanceCashAvailable, 'Opening Advance + Advance Entries - Advance Expenses'],
        ['Hospital Cash Available', app.state.hospitalCashAvailable, 'Opening Hospital + Collections - Hospital Expenses - Deposits to Muhasib - Sent To Accounts (Hospital)'],
        ['Total Cash With Me', app.state.totalCashWithMe, 'Muhasib Cash Available + Hospital Cash Available'],
        [],
        ['Muhasib Bills Pending', app.state.advanceBillsPending, 'Muhasib Bills - Imprest Transfers'],
        ['Hospital Bills Pending', app.state.hospitalBillsPending, 'Hospital Bills - Amanat Transfers'],
        ['Total Pending Bills', app.state.totalPendingBills, 'Muhasib Bills Pending + Hospital Bills Pending'],
        [],
        ['Amanat Received', app.state.amanatReceived, 'Transferred / Settled Hospital Bills'],
        ['Imprest Received', app.state.imprestReceived, 'Transferred / Settled Advance Bills'],
        ['Total Transferred', app.state.totalTransferred, 'Amanat Received + Imprest Received'],
        [],
        ['Temporary Slips Pending Count', app.state.temporarySlipsPending, 'Emergency Slips awaiting final billing'],
        ['Temporary Slips Pending Amount', app.state.temporarySlipsPendingAmount, 'Emergency cash values outstanding']
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(dashRows), 'Dashboard');

      // 2. Sheet: Muhasib Cash Ledger
      const advRows = [
        ['Muhasib Cash Ledger Inflows'],
        ['Opening Muhasib Cash Balance', app.state.openingAdvanceCash],
        [],
        ['Date', 'Cash Inflow Amount (₹)', 'Remarks', 'Running Balance']
      ];
      let runningAdv = app.state.openingAdvanceCash;
      [...app.state.advanceCashEntries].sort((a,b) => new Date(a.date) - new Date(b.date)).forEach(e => {
        runningAdv += e.amount;
        advRows.push([app.ui.formatDate(e.date), e.amount, e.remarks, runningAdv]);
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(advRows), 'Muhasib Cash');

      // 3. Sheet: Hospital Cash Ledger
      const hospRows = [
        ['Hospital Cash collections Ledger'],
        ['Opening Hospital Cash Balance', app.state.openingHospitalCash],
        [],
        ['Date', 'Source Category', 'Collection Amount (₹)', 'Remarks', 'Running Balance']
      ];
      let runningHosp = app.state.openingHospitalCash;
      [...app.state.hospitalCashEntries].sort((a,b) => new Date(a.date) - new Date(b.date)).forEach(e => {
        runningHosp += e.amount;
        hospRows.push([app.ui.formatDate(e.date), e.source, e.amount, e.remarks, runningHosp]);
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(hospRows), 'Hospital Cash');

      // 4. Sheet: Temporary Slips
      const slipRows = [
        ['Temporary Slips Register'],
        [],
        ['Date', 'Vendor / Person', 'Amount (₹)', 'Status', 'Attachment Available', 'Attachment File Name', 'Remarks']
      ];
      app.state.temporarySlips.forEach(s => {
        const attachAvailable = s.attachmentUrl ? 'Yes' : 'No';
        const attachName = s.attachmentUrl ? (s.fileName || 'document') : '-';
        slipRows.push([
          app.ui.formatDate(s.date),
          s.vendor,
          s.amount,
          s.status,
          attachAvailable,
          attachName,
          s.remarks || ''
        ]);
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(slipRows), 'Temporary Slips');

      // 5. Sheet: Bills
      const billRows = [
        ['Bills Register'],
        [],
        ['Date', 'Bill Number', 'Vendor Name', 'Head', 'Amount (₹)', 'Attachment Available', 'Attachment File Name', 'Remarks']
      ];
      app.state.bills.forEach(b => {
        const attachAvailable = b.attachmentUrl ? 'Yes' : 'No';
        const attachName = b.attachmentUrl ? (b.fileName || 'document') : '-';
        billRows.push([
          app.ui.formatDate(b.date),
          b.billNumber,
          b.vendor,
          b.head || b.category || '-',
          b.amount,
          attachAvailable,
          attachName,
          b.remarks || ''
        ]);
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(billRows), 'Bills');

      // 5.5 Sheet: Accounts Register
      const accRows = [
        ['Accounts Department Register'],
        [],
        ['Date Sent', 'Bill Type', 'Amount (₹)', 'Reference No', 'Remarks']
      ];
      app.state.accountsRegister.forEach(a => {
        accRows.push([
          app.ui.formatDate(a.dateSent),
          a.billType === 'advance' ? 'Muhasib Cash Bills' : 'Hospital Cash Bills',
          a.amount,
          a.referenceNo || '',
          a.remarks || ''
        ]);
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(accRows), 'Accounts Register');

      // 6. Sheet: Transfers
      const transRows = [
        ['Verification & Transfers History'],
        [],
        ['Date', 'Transfer Type', 'Amount (₹)', 'Remarks']
      ];
      app.state.transfers.forEach(t => {
        transRows.push([app.ui.formatDate(t.date), t.type === 'imprest' ? 'Imprest Noor Hospital' : 'Amanat Noor Hospital', t.amount, t.remarks || '']);
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(transRows), 'Transfers');

      // 7. Sheet: Balance Sheet
      const bsRows = [
        ['Noor Hospital Cash Balance Sheet Statement'],
        ['As of Date', app.ui.formatDate(new Date().toISOString().split('T')[0])],
        [],
        ['Section / Group', 'Item Name', 'Amount (₹)'],
        ['Cash Position', 'Muhasib Cash Available', app.state.advanceCashAvailable],
        ['Cash Position', 'Hospital Cash Available', app.state.hospitalCashAvailable],
        ['Cash Position', 'Total Cash With Me', app.state.totalCashWithMe],
        [],
        ['Bills Position', 'Muhasib Bills Pending', app.state.advanceBillsPending],
        ['Bills Position', 'Hospital Bills Pending', app.state.hospitalBillsPending],
        ['Bills Position', 'Total Pending Bills', app.state.totalPendingBills],
        [],
        ['Transfer Position', 'Amanat Received', app.state.amanatReceived],
        ['Transfer Position', 'Imprest Received', app.state.imprestReceived],
        ['Transfer Position', 'Total Transferred', app.state.totalTransferred]
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(bsRows), 'Balance Sheet');

      // 8. Sheet: Hospital Deposits
      const depRows = [
        ['Hospital Cash Deposits to Muhasib Register'],
        [],
        ['Date', 'Receipt / Voucher No', 'Amount (₹)', 'Attachment Available', 'Attachment File Name', 'Remarks']
      ];
      app.state.hospitalDeposits.forEach(d => {
        const attachAvailable = d.attachmentUrl ? 'Yes' : 'No';
        const attachName = d.attachmentUrl ? (d.fileName || 'receipt') : '-';
        depRows.push([
          app.ui.formatDate(d.date),
          d.receiptNumber,
          d.amount,
          attachAvailable,
          attachName,
          d.remarks || ''
        ]);
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(depRows), 'Hospital Deposits');

      const drCrRows = [
        ['Muhasib Cash - Dr / Cr Ledger (Against Muhasib Cash)'],
        ['Opening Muhasib Cash Balance', app.state.openingAdvanceCash],
        [],
        ['Date', 'Particulars', 'Voucher Type', 'Dr - Cash In (₹)', 'Cr - Bill Expense (₹)', 'Balance (₹)']
      ];
      let runningDrCr = app.state.openingAdvanceCash;
      const drCrCombined = [];
      app.state.advanceCashEntries.forEach(e => drCrCombined.push({ date: e.date, particulars: e.remarks || '-', vType: 'Cash Received', dr: e.amount, cr: 0 }));
      app.state.bills.filter(b => b.expenseType === 'advance').forEach(b => drCrCombined.push({ date: b.date, particulars: `${b.vendor || '-'}${b.billNumber ? ' ('+b.billNumber+')' : ''}`, vType: 'Advance Bill', dr: 0, cr: b.amount }));
      drCrCombined.sort((a,b) => new Date(a.date) - new Date(b.date));
      drCrCombined.forEach(r => {
        if (r.dr) runningDrCr += r.dr;
        if (r.cr) runningDrCr -= r.cr;
        drCrRows.push([app.ui.formatDate(r.date), r.particulars, r.vType, r.dr || '', r.cr || '', runningDrCr]);
      });
      const tDr = drCrCombined.reduce((s,r)=>s+r.dr,0);
      const tCr = drCrCombined.reduce((s,r)=>s+r.cr,0);
      drCrRows.push([]);
      drCrRows.push(['TOTAL', '', '', tDr, tCr, app.state.openingAdvanceCash + tDr - tCr]);
      const wsDrCr = XLSX.utils.aoa_to_sheet(drCrRows);
      wsDrCr['!cols'] = [{wch:13},{wch:44},{wch:16},{wch:18},{wch:18},{wch:18}];
      wsDrCr['!merges'] = [{s:{r:0,c:0},e:{r:0,c:5}}];
      wsDrCr['!autofilter'] = { ref: `A4:F4` };
      wsDrCr['!freeze'] = { xSplit: 0, ySplit: 4, topLeftCell: 'A5', activePane: 'bottomLeft' };
      try{ const rg = XLSX.utils.decode_range(wsDrCr['!ref']); for(let C=rg.s.c;C<=rg.e.c;++C){ const a=XLSX.utils.encode_cell({r:3,c:C}); if(wsDrCr[a]) wsDrCr[a].s={font:{bold:true,color:{rgb:"FFFFFF"}},fill:{fgColor:{rgb:"1F4E79"}},alignment:{horizontal:"center",vertical:"center",wrapText:true},border:{top:{style:"thin",color:{rgb:"000000"}},bottom:{style:"thin",color:{rgb:"000000"}},left:{style:"thin",color:{rgb:"000000"}},right:{style:"thin",color:{rgb:"000000"}}}}; } wsDrCr['A1'].s={font:{bold:true,sz:14,color:{rgb:"1F4E79"}},alignment:{horizontal:"center"}}; }catch(e){}
      XLSX.utils.book_append_sheet(wb, wsDrCr, 'Adv DrCr Ledger');

      // Trigger download
      XLSX.writeFile(wb, `NoorHospital_CashReport_${new Date().toISOString().split('T')[0]}.xlsx`);
      app.ui.showToast('Multi-sheet report downloaded.');
    },
    exportPage(page){
      if(typeof XLSX==='undefined'){ app.ui.showToast('Excel library loading...','error'); return; }
      const wb=XLSX.utils.book_new();
      let rows=[], sheetName=page, fileName=`NoorHospital_${page}_${new Date().toISOString().split('T')[0]}.xlsx`;
      const filtered=(list,pg)=>app.ui.getFiltered(list,pg);
      if(page==='advance'){
        const d=filtered(app.state.advanceCashEntries,'advance');
        rows=[['Muhasib Cash Ledger (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Amount (₹)','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.amount,e.remarks||'-']));
        if(!d.length) rows.push(['No records']);
        sheetName='Muhasib Cash';
      } else if(page==='hospital'){
        const d=filtered(app.state.hospitalCashEntries,'hospital');
        rows=[['Hospital Cash Collections (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Source','Amount (₹)','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.source,e.amount,e.remarks||'-']));
        if(!d.length) rows.push(['No records']);
        sheetName='Hospital Cash';
      } else if(page==='deposits'){
        const d=filtered(app.state.hospitalDeposits,'deposits');
        rows=[['Hospital Deposits (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Receipt No','Amount (₹)','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.receiptNumber,e.amount,e.remarks||'-']));
        sheetName='Deposits';
      } else if(page==='slips'){
        const d=filtered(app.getActiveTemporarySlips(),'slips').filter(s=>s.expenseType==='hospital');
        rows=[['Hospital Temporary Slips (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Token No','Vendor','Amount (₹)','Status','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.tokenNumber||'-',e.vendor,e.amount,e.status,e.remarks||'-']));
        sheetName='Hospital Temp Slips';
      } else if(page==='advance-slips'){
        const d=filtered(app.getActiveTemporarySlips(),'advance-slips').filter(s=>s.expenseType==='advance');
        rows=[['Muhasib Temporary Slips (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Token No','Vendor','Amount (₹)','Status','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.tokenNumber||'-',e.vendor,e.amount,e.status,e.remarks||'-']));
        sheetName='Muhasib Temp Slips';
      } else if(page==='advance-bills'){
        const d=filtered(app.state.bills,'advance-bills').filter(b=>b.expenseType==='advance' && b.status!=='adv_cleared');
        rows=[['Muhasib Bills (Advance) (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Label ID','Bill No','Vendor','Head','Amount (₹)','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.labelId||'-',e.billNumber,e.vendor,e.head||e.category||'-',e.amount,e.remarks||'-']));
        sheetName='Muhasib Bills';
      } else if(page==='advance-cleared'){
        const d=filtered(app.state.bills,'advance-cleared').filter(b=>b.expenseType==='advance' && b.status==='adv_cleared');
        rows=[['Muhasib Bill Sayer (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Label ID','Bill No','Vendor','Head','Batch','Amount (₹)','Cleared At','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.labelId||'-',e.billNumber,e.vendor,e.head||e.category||'-',e.clearBatch||'-',e.amount,e.clearedAt?app.ui.formatDate(String(e.clearedAt).split('T')[0]):'-',e.remarks||'-']));
        sheetName='Muhasib Bill Sayer';
      } else if(page==='bills'){
        const d=filtered(app.state.bills,'bills').filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared');
        rows=[['Hospital Bills (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Label ID','Bill No','Vendor','Head','Amount (₹)','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.labelId||'-',e.billNumber,e.vendor,e.head||e.category||'-',e.amount,e.remarks||'-']));
        sheetName='Hospital Bills';
      } else if(page==='hospital-cleared'){
        const d=filtered(app.state.bills,'hospital-cleared').filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared');
        rows=[['Hospital Bill Sayer (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Label ID','Bill No','Vendor','Head','Batch','Amount (₹)','Cleared At','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.labelId||'-',e.billNumber,e.vendor,e.head||e.category||'-',e.clearBatch||'-',e.amount,e.clearedAt?app.ui.formatDate(String(e.clearedAt).split('T')[0]):'-',e.remarks||'-']));
        sheetName='Hospital Bill Sayer';
      } else if(page==='accounts'){
        const d=filtered(app.state.accountsRegister,'accounts');
        rows=[['Accounts Register (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date Sent','Bill Type','Amount (₹)','Reference No','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.dateSent),e.billType,e.amount,e.referenceNo||'-',e.remarks||'-']));
        sheetName='Accounts';
      } else if(page==='transfers'){
        const d=filtered(app.state.transfers,'transfers');
        rows=[['Transfers (Filtered)'],['Export Date',new Date().toLocaleString('en-IN')],['Total',d.reduce((s,e)=>s+e.amount,0),`Records: ${d.length}`],[],['Date','Type','Amount (₹)','Remarks']];
        d.forEach(e=>rows.push([app.ui.formatDate(e.date),e.type,e.amount,e.remarks||'-']));
        sheetName='Transfers';
      }
      const ws=XLSX.utils.aoa_to_sheet(rows);
      ws['!cols']=rows[4]?rows[4].map(()=>({wch:18})): [{wch:18}];
      XLSX.utils.book_append_sheet(wb,ws,sheetName);
      XLSX.writeFile(wb,fileName);
      app.ui.showToast(`${sheetName} exported (${rows.length-5} rows)`);
    },

    _billPrintPendingType: null,
    _getBillPrintOpts(){
      const g=id=>{ const el=document.getElementById(id); return el?String(el.value||'').trim():''; };
      return {
        deptName: g('print-dept-name') || 'NOOR HOSPITAL',
        budgetId: g('print-budget-id') || '73',
        mode: g('print-mode') || 'Cash',
        detailNote: g('print-detail-note') || ''
      };
    },
    _billPrintHeaderHtml(opts, subLine){
      const esc=s=>app.ui.escapeHTML(s==null?'':String(s));
      const printDate=new Date().toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'});
      return `<h1>CASH ADVANCE ADJUSTMENT FORM</h1>`
      + (subLine?`<div class="sub">${esc(subLine)}</div>`:'')
      + `<div class="rule"></div>`
      + `<div class="meta-grid">`
      + `<div class="meta-box"><span class="meta-label">Dept Name</span><span class="meta-val">${esc(opts.deptName)}</span></div>`
      + `<div class="meta-box"><span class="meta-label">Dept Budget ID</span><span class="meta-val">${esc(opts.budgetId)}</span></div>`
      + `<div class="meta-box"><span class="meta-label">Mode</span><span class="meta-val">${esc(opts.mode)}</span></div>`
      + `<div class="meta-box"><span class="meta-label">Date</span><span class="meta-val">${esc(printDate)}</span></div>`
      + `</div>`;
    },
    _billPrintFooterHtml(opts){
      const esc=s=>app.ui.escapeHTML(s==null?'':String(s)).replace(/\n/g,'<br>');
      const noteHtml=opts.detailNote?esc(opts.detailNote):'<span class="empty-hint">&nbsp;</span>';
      return `<div class="pay-note"><div class="pay-note-title">Detail of Payment</div><div class="pay-note-box">${noteHtml}</div></div>`
      + `<div class="sign-row">`
      + `<div class="sign-box"><div class="sign-line"></div><div class="sign-label">Signature of Nazir / Office with Stamp</div></div>`
      + `<div class="sign-box"><div class="sign-line"></div><div class="sign-label">Signature of Naib Nazir / Senior Karkun</div></div>`
      + `</div>`;
    },
    _billPrintCss(){
      return `@page{size:A4 portrait;margin:12mm 14mm;}
*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}
body{font-family:'Times New Roman',Times,serif;color:#111;background:#fff;padding:24px 10px;}
h1{font-size:24px;font-weight:800;text-align:center;letter-spacing:.02em;margin-bottom:4px;color:#111;text-transform:uppercase;}
.sub{text-align:center;color:#555;margin-bottom:8px;font-size:13px;}
.rule{height:2px;background:#111;margin:0 auto 14px;max-width:100%;}
.meta-grid{display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:8px;margin-bottom:14px;}
.meta-box{border:1px solid #111;padding:7px 10px;background:#f8fafc;}
.meta-label{display:block;font-size:10.5px;font-weight:700;color:#555;text-transform:uppercase;letter-spacing:.04em;margin-bottom:2px;}
.meta-val{display:block;font-size:14px;font-weight:800;color:#111;}
table{width:100%;border-collapse:collapse;font-size:13.5px;}
thead th{background:#111!important;color:#fff!important;font-weight:700;font-size:13px;padding:10px 12px;border:1px solid #111;text-align:left;}
thead th.c,tbody td.c{text-align:center;}
thead th.r,tbody td.r{text-align:right;}
tbody td{border:1px solid #d1d5db;padding:9px 12px;color:#111;}
tbody tr:nth-child(even){background:#f8fafc;}
tbody tr.batch-row td{background:#ede9fe!important;font-weight:800;border:1px solid #8b5cf6;color:#5b21b6;}
tfoot td{border:1px solid #111;padding:11px 12px;font-weight:800;font-size:14.5px;background:#f1f5f9;}
tfoot .r{text-align:right;}
.pay-note{margin-top:18px;}
.pay-note-title{font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.03em;margin-bottom:6px;}
.pay-note-box{border:1px solid #111;min-height:70px;padding:10px 12px;font-size:12px;line-height:1.5;font-weight:600;white-space:pre-wrap;background:#fff;overflow-wrap:break-word;}
.pay-note-box .empty-hint{font-size:12px;}
.sign-row{display:flex;justify-content:space-between;gap:40px;margin-top:56px;}
.sign-box{flex:1;text-align:center;}
.sign-line{border-top:1.5px solid #111;margin-bottom:8px;height:1px;}
.sign-label{font-size:12px;font-weight:700;color:#111;}
@media print{body{padding:0;}.meta-box{background:#f8fafc!important;}}</style>`;
    },
    _resolvePrintVendorId(vendorName, fallback){
      if (fallback && String(fallback).trim()) return String(fallback).trim();
      try {
        const c = app.vendors.getVendorCodeByName(vendorName);
        return c || '-';
      } catch (_) { return '-'; }
    },
    _sortPrintItems(items, sort){
      const arr=[...items];
      const s=String(sort||'');
      const key=(x,k)=>String(x&&x[k]!=null&&x[k]!==''?x[k]:'');
      const headOf=x=>key(x,'head')||key(x,'category');
      // Second priority on every printed bill list: Label ID (blank ids last)
      const labelCmp=(a,b)=>app.ui.compareLabelId(a,b);
      const cmpHead=(a,b)=>headOf(a).localeCompare(headOf(b))||labelCmp(a,b)||key(a,'vendor').localeCompare(key(b,'vendor'));
      if(s==='date_asc') arr.sort((a,b)=>new Date(a.date||0)-new Date(b.date||0)||labelCmp(a,b));
      else if(s==='date_desc') arr.sort((a,b)=>new Date(b.date||0)-new Date(a.date||0)||labelCmp(a,b));
      else if(s==='amount_asc') arr.sort((a,b)=>(Number(a.amount)||0)-(Number(b.amount)||0)||labelCmp(a,b));
      else if(s==='amount_desc') arr.sort((a,b)=>(Number(b.amount)||0)-(Number(a.amount)||0)||labelCmp(a,b));
      else if(s==='alpha_asc') arr.sort((a,b)=>key(a,'vendor').localeCompare(key(b,'vendor'))||labelCmp(a,b));
      else if(s==='alpha_desc') arr.sort((a,b)=>key(b,'vendor').localeCompare(key(a,'vendor'))||labelCmp(a,b));
      else if(s==='head_asc') arr.sort(cmpHead);
      else if(s==='head_desc') arr.sort((a,b)=>cmpHead(b,a));
      else arr.sort(cmpHead);
      return arr;
    },
    _printBillDetailList(list,numLabel,headLabel,opts){
      if(!list.length){ app.ui.showToast('No records to print.','warning'); return; }
      const o=opts||app.reports._getBillPrintOpts();
      const items=app.reports._sortPrintItems(list, o.sort);
      const total=items.reduce((s,e)=>s+(Number(e.amount)||0),0);
      const fmt=n=>new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
      const esc=s=>app.ui.escapeHTML(s==null?'':String(s));
      const showHead=!!headLabel;
      const showLabelId=items.some(x=>String(x.labelId||'').trim()!=='');
      const rows=items.map((b,i)=>{
        const vid=app.reports._resolvePrintVendorId(b.vendor, b.vendorId);
        return `<tr><td class="c">${i+1}</td><td>${esc(b.vendor||'-')}</td><td class="c">${esc(vid)}</td><td class="c">${esc(b.num||'-')}</td>${showLabelId?`<td class="c">${esc(b.labelId||'-')}</td>`:''}${showHead?`<td>${esc(b.head||'-')}</td>`:''}<td class="r">₹${fmt(Number(b.amount)||0)}</td></tr>`;
      }).join('');
      const html=`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Cash Advance Adjustment Form</title><style>`
      + app.reports._billPrintCss()
      + `</head><body>`
      + app.reports._billPrintHeaderHtml(o, `Total: ₹${fmt(total)} (${list.length} bills)`)
      + `<table><thead><tr><th class="c" style="width:50px">S.No</th><th>Vendor Name</th><th class="c" style="width:110px">Vendor ID</th><th class="c" style="width:140px">${esc(numLabel||'Bill Number')}</th>${showLabelId?'<th class="c" style="width:110px">Label ID</th>':''}${showHead?'<th style="width:160px">Head</th>':''}<th class="r" style="width:140px">Amount</th></tr></thead>`
      + `<tbody>${rows}</tbody>`
      + `<tfoot><tr><td colspan="${4+(showLabelId?1:0)+(showHead?1:0)}" style="text-align:right">Total</td><td class="r">₹${fmt(total)}</td></tr></tfoot></table>`
      + app.reports._billPrintFooterHtml(o)
      + `</body></html>`;
      app.reports._printHtmlViaIframe(html);
    },
    _printBatchDetailList(list, title, opts){
      if(!list.length){ app.ui.showToast('No records to print.','warning'); return; }
      const o=opts||app.reports._getBillPrintOpts();
      const total=list.reduce((s,e)=>s+(Number(e.amount)||0),0);
      const fmt=n=>new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
      const esc=s2=>app.ui.escapeHTML(s2==null?'':String(s2));
      const showLabelId=list.some(x=>String(x.labelId||'').trim()!=='');
      const batches=new Map();
      list.forEach(b=>{ const k=String(b.batch||''); if(!batches.has(k)) batches.set(k,[]); batches.get(k).push(b); });
      const batchKeys=[...batches.keys()].sort((a,b)=>a.localeCompare(b));
      let html_rows=''; let idx=0;
      batchKeys.forEach(k=>{
        html_rows+=`<tr class="batch-row"><td colspan="${showLabelId?7:6}">Batch: ${esc(k||'-')}</td></tr>`;
        app.reports._sortPrintItems(batches.get(k), o.sort).forEach(b=>{
          idx++;
          const vid=app.reports._resolvePrintVendorId(b.vendor, b.vendorId);
          html_rows+=`<tr><td class="c">${idx}</td><td>${esc(b.vendor||'-')}</td><td class="c">${esc(vid)}</td><td class="c">${esc(b.num||'-')}</td>${showLabelId?`<td class="c">${esc(b.labelId||'-')}</td>`:''}<td>${esc(b.head||'-')}</td><td class="r">\u20B9${fmt(Number(b.amount)||0)}</td></tr>`;
        });
      });
      const sortedCount=list.length;
      const subTitle=title||'Batch Detail';
      const html=`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Cash Advance Adjustment Form</title><style>`
      + app.reports._billPrintCss()
      + `</head><body>`
      + app.reports._billPrintHeaderHtml(o, `${subTitle} • Bills grouped by batch • Total: \u20B9${fmt(total)} (${sortedCount} bills)`)
      + `<table><thead><tr><th class="c" style="width:50px">S.No</th><th>Vendor Name</th><th class="c" style="width:110px">Vendor ID</th><th class="c" style="width:130px">Bill Number</th>${showLabelId?'<th class="c" style="width:110px">Label ID</th>':''}<th style="width:140px">Head</th><th class="r" style="width:130px">Amount</th></tr></thead>`
      + `<tbody>${html_rows}</tbody>`
      + `<tfoot><tr><td colspan="${showLabelId?6:5}" style="text-align:right">Total</td><td class="r">\u20B9${fmt(total)}</td></tr></tfoot></table>`
      + app.reports._billPrintFooterHtml(o)
      + `</body></html>`;
      app.reports._printHtmlViaIframe(html);
    },
    openBillPrintOptions(type){
      app.reports._billPrintPendingType=type;
      const dn=document.getElementById('print-dept-name'); if(dn && !dn.value) dn.value='NOOR HOSPITAL';
      const bi=document.getElementById('print-budget-id'); if(bi && !bi.value) bi.value='73';
      try{ app.ui.openModal('dialog-print-options'); }
      catch(e){ const d=document.getElementById('dialog-print-options'); if(d && d.showModal){ try{d.showModal();}catch(_){} } }
    },
    confirmBillPrintOptions(ev){
      if(ev) ev.preventDefault();
      const type=app.reports._billPrintPendingType;
      const opts=app.reports._getBillPrintOpts();
      try{ app.ui.closeModal('dialog-print-options'); }catch(_){}
      app.reports._executeBillPrint(type, opts);
      return false;
    },
    _executeBillPrint(type, opts){
      const vIdOf=name=>{ try{ return app.vendors.getVendorCodeByName(name) || '-'; }catch(_){ return '-'; } };
      const pageOf={'advance-bills':'advance-bills','advance-cleared':'advance-cleared','hospital-bills':'bills','hospital-cleared':'hospital-cleared','advance-slips':'advance-slips','hospital-slips':'slips'};
      opts=Object.assign({}, opts||{}, {sort:(app.ui.filters[pageOf[type]]||{}).sort||''});
      if(type==='advance-bills'){
        const list=app.ui.getFiltered(app.state.bills,'advance-bills').filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status!=='adv_cleared').map(b=>({vendor:b.vendor,vendorId:b.vendorId||vIdOf(b.vendor),num:b.billNumber,labelId:b.labelId||'',head:b.head||b.category||'-',date:b.date,amount:b.amount}));
        app.reports._printBillDetailList(list,'Bill Number','Head',opts);
      } else if(type==='advance-cleared'){
        const list=app.ui.getFiltered(app.state.bills,'advance-cleared').filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status==='adv_cleared').map(b=>({vendor:b.vendor,vendorId:b.vendorId||vIdOf(b.vendor),num:b.billNumber,labelId:b.labelId||'',head:b.head||b.category||'-',batch:b.clearBatch||'-',date:b.date,amount:b.amount}));
        app.reports._printBatchDetailList(list,'Muhasib Bill Sayer - Batch Detail',opts);
      } else if(type==='hospital-bills'){
        const list=app.ui.getFiltered(app.state.bills,'bills').filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared').map(b=>({vendor:b.vendor,vendorId:b.vendorId||vIdOf(b.vendor),num:b.billNumber,labelId:b.labelId||'',head:b.head||b.category||'-',date:b.date,amount:b.amount}));
        app.reports._printBillDetailList(list,'Bill Number','Head',opts);
      } else if(type==='hospital-cleared'){
        const list=app.ui.getFiltered(app.state.bills,'hospital-cleared').filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared').map(b=>({vendor:b.vendor,vendorId:b.vendorId||vIdOf(b.vendor),num:b.billNumber,labelId:b.labelId||'',head:b.head||b.category||'-',batch:b.clearBatch||'-',date:b.date,amount:b.amount}));
        app.reports._printBatchDetailList(list,'Hospital Bill Sayer - Batch Detail',opts);
      } else if(type==='advance-slips'){
        const active=app.getActiveTemporarySlips().filter(s=>s.expenseType==='advance');
        const list=app.ui.getFiltered(active,'advance-slips').map(s=>({vendor:s.vendor,vendorId:s.vendorId||vIdOf(s.vendor),num:s.tokenNumber,date:s.date,amount:s.amount}));
        app.reports._printBillDetailList(list,'Token No',null,opts);
      } else if(type==='hospital-slips'){
        const active=app.getActiveTemporarySlips().filter(s=>s.expenseType==='hospital');
        const list=app.ui.getFiltered(active,'slips').map(s=>({vendor:s.vendor,vendorId:s.vendorId||vIdOf(s.vendor),num:s.tokenNumber,date:s.date,amount:s.amount}));
        app.reports._printBillDetailList(list,'Token No',null,opts);
      }
    },
    printAdvanceBillsDetail(){
      app.reports.openBillPrintOptions('advance-bills');
    },
    printAdvanceClearedDetail(){
      app.reports.openBillPrintOptions('advance-cleared');
    },
    printHospitalBillsDetail(){
      app.reports.openBillPrintOptions('hospital-bills');
    },
    printHospitalClearedDetail(){
      app.reports.openBillPrintOptions('hospital-cleared');
    },
    printAdvanceSlipsDetail(){
      app.reports.openBillPrintOptions('advance-slips');
    },
    printHospitalSlipsDetail(){
      app.reports.openBillPrintOptions('hospital-slips');
    },

    _previewHtml: '',

    /**
     * Prints an HTML document using a hidden iframe.
     * Bypasses mobile popup blockers (iOS Safari, Android Chrome) and directly triggers
     * the system native print sheet / Save as PDF.
     */
    _printHtmlViaIframe(html) {
      if (!html) return;

      // Check if user is on iOS / Safari mobile
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

      // Method A: Direct window print attempt if opened via direct preview tab
      let printSuccess = false;

      // Method B: Blob URL window for mobile devices (avoids iframe restrictions in Safari/Chrome Mobile)
      if (isIOS) {
        try {
          const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
          const blobUrl = URL.createObjectURL(blob);
          const printWindow = window.open(blobUrl, '_blank');
          if (printWindow) {
            printWindow.focus();
            setTimeout(() => {
              try {
                printWindow.print();
              } catch (e) {
                console.warn('Direct blob window print failed:', e);
              }
            }, 600);
            return;
          }
        } catch (e) {
          console.warn('Blob window creation failed:', e);
        }
      }

      // Method C: Robust hidden iframe with onload handler
      try {
        let iframe = document.getElementById('nh-report-print-frame');
        if (iframe) {
          try { iframe.remove(); } catch (_) {}
        }
        iframe = document.createElement('iframe');
        iframe.id = 'nh-report-print-frame';
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '10px';
        iframe.style.height = '10px';
        iframe.style.opacity = '0.01';
        iframe.style.border = '0';
        iframe.style.pointerEvents = 'none';
        iframe.title = 'Noor Hospital Report Print Frame';
        document.body.appendChild(iframe);

        const frameDoc = iframe.contentWindow.document;
        frameDoc.open();
        frameDoc.write(html);
        frameDoc.close();

        const triggerPrint = () => {
          if (printSuccess) return;
          printSuccess = true;
          try {
            iframe.contentWindow.focus();
            iframe.contentWindow.print();
          } catch (err) {
            console.warn('Iframe print call failed, falling back to window.open:', err);
            try {
              const pWin = window.open('', '_blank');
              if (pWin) {
                pWin.document.write(html);
                pWin.document.close();
                pWin.focus();
                setTimeout(() => { pWin.print(); }, 400);
              } else {
                window.print();
              }
            } catch (_) {
              window.print();
            }
          }
        };

        iframe.onload = () => {
          setTimeout(triggerPrint, 300);
        };

        // Safety fallback timer
        setTimeout(triggerPrint, 600);
      } catch (err) {
        console.warn('Iframe print error, falling back to window.print():', err);
        window.print();
      }
    },

    /**
     * Generates a complete standalone printable/saveable HTML document for current report.
     */
    generateCurrentReportHtml() {
      const titleEl = document.getElementById('report-title-display');
      const metaEl = document.getElementById('report-meta-display');
      const container = document.getElementById('report-display-container');
      const title = titleEl ? titleEl.innerText : 'Report';
      const printTitle = (title.includes('Muhasib Cash + Advance Bills') || title.includes('Muhasib Adv')) ? 'Muhasib Adv Report' : title;
      const meta = metaEl ? metaEl.innerText : '';
      const now = new Date().toLocaleString('en-IN', { dateStyle: 'long', timeStyle: 'short' });
      const content = container ? container.innerHTML : '';
      const printContent = printTitle !== title ? content.split(title).join(printTitle) : content;
      const reportRef = 'NH-AUD-' + Date.now().toString().slice(-6);

      const styleBlock = `
        @page { size: A4 portrait; margin: 10mm 12mm 12mm 12mm; }
        * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body { font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; background: #fff; font-size: 10.5px; line-height: 1.4; padding: 14px; }
        .hospital-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px; }
        .brand-left { display: flex; gap: 10px; align-items: center; }
        .hospital-emblem { width: 42px; height: 42px; border-radius: 8px; background: #0f172a; color: #38bdf8; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 20px; border: 1px solid #1e293b; }
        .brand-info h1 { font-size: 17px; font-weight: 900; color: #0f172a; letter-spacing: -0.01em; margin-bottom: 2px; text-transform: uppercase; }
        .brand-info .sub-dept { font-size: 9px; font-weight: 700; letter-spacing: 0.08em; color: #0284c7; text-transform: uppercase; }
        .brand-info .address { font-size: 8.5px; color: #64748b; margin-top: 1px; }
        .brand-right { text-align: right; font-size: 8.5px; color: #475569; }
        .voucher-pill { display: inline-block; padding: 3px 8px; border: 1px solid #cbd5e1; border-radius: 4px; font-size: 8.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.06em; background: #f8fafc; color: #0f172a; margin-bottom: 4px; }
        .statement-meta-bar { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 12px; margin-bottom: 14px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
        .meta-item { display: flex; flex-direction: column; gap: 2px; }
        .meta-label { font-size: 7.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; }
        .meta-val { font-size: 10px; font-weight: 700; color: #0f172a; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 9.5px; }
        thead th { background: #0f172a !important; color: #ffffff !important; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; font-size: 8px; padding: 6px 8px; border: 1px solid #0f172a; text-align: left; }
        tbody tr:nth-child(even) { background: #f8fafc; }
        tbody td { border: 1px solid #e2e8f0; padding: 5px 8px; vertical-align: middle; color: #1e293b; }
        .text-right { text-align: right; font-family: 'JetBrains Mono', SFMono-Regular, Consolas, monospace; font-variant-numeric: tabular-nums; font-weight: 600; }
        .source-tag { display: inline-block; padding: 1px 5px; border-radius: 3px; font-size: 7.5px; font-weight: 700; border: 1px solid #cbd5e1; background: #f1f5f9; color: #334155; }
        .status-pill { display: inline-block; padding: 2px 6px; border-radius: 3px; font-size: 7.5px; font-weight: 700; }
        .status-pill.verified { background: #ecfdf5; color: #059669; }
        .status-pill.pending { background: #fffbeb; color: #d97706; }
        .text-success { color: #059669 !important; }
        .text-error { color: #dc2626 !important; }
        .text-warning { color: #d97706 !important; }
        .report-footer { margin-top: 18px; border-top: 1px dashed #cbd5e1; padding-top: 6px; display: flex; justify-content: space-between; font-size: 7.5px; color: #94a3b8; }
        .report-header-preview { display: none !important; }
        .hidden { display: none !important; }
        @media print { body { padding: 0; } }
      `;

      const documentBody = `
        <div class="hospital-header">
          <div class="brand-left">
            <div class="hospital-emblem">+</div>
            <div class="brand-info">
              <h1>Noor Hospital</h1>
              <div class="sub-dept">Treasury & Accounts Reconciliation Division</div>
              <div class="address">Qadian, Punjab • Internal Financial Control & Audit</div>
            </div>
          </div>
          <div class="brand-right">
            <div class="voucher-pill">Official Ledger Voucher</div>
            <div><strong>Ref:</strong> ${reportRef}</div>
            <div><strong>Status:</strong> System Verified</div>
          </div>
        </div>

        <div class="statement-meta-bar">
          <div class="meta-item">
            <span class="meta-label">Document Title</span>
            <span class="meta-val">${printTitle}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Period / Filter</span>
            <span class="meta-val">${meta || 'Complete Ledger Records'}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Generated Timestamp</span>
            <span class="meta-val">${now}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Reporting Incharge</span>
            <span class="meta-val">Treasury Muhasib</span>
          </div>
        </div>

        <div class="report-content-body">
          ${printContent}
        </div>

        <div class="report-footer">
          <span>Confidential — Internal Noor Hospital Financial Record. Unauthorized duplication is strictly prohibited.</span>
          <span>NH-CMS v2.4 • Offline Reconciled</span>
        </div>
      `;

      return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Noor Hospital - ${printTitle}</title><style>${styleBlock}</style></head><body>${documentBody}</body></html>`;
    },

    printCurrentReport() {
      const html = app.reports.generateCurrentReportHtml();
      app.reports._previewHtml = html;
      if (!html) {
        app.ui.showToast('No report content to print.', 'warning');
        return;
      }
      app.reports._printHtmlViaIframe(html);
    },

    doPrintFromPreview() {
      const html = app.reports._previewHtml || app.reports.generateCurrentReportHtml();
      if (!html) {
        app.ui.showToast('No report content to print.', 'warning');
        return;
      }
      app.reports._printHtmlViaIframe(html);
    },

    /**
     * Direct file download for reports. Saves standalone HTML file that can be opened
     * in any browser on mobile/desktop and saved to PDF or shared via WhatsApp/email.
     */
    downloadReportPdfFile(htmlContent, customName) {
      let html = htmlContent || app.reports._previewHtml;
      if (!html) {
        html = app.reports.generateCurrentReportHtml();
      }
      if (!html) {
        app.ui.showToast('No report content available to save.', 'warning');
        return;
      }
      const titleEl = document.getElementById('report-title-display');
      const baseName = (customName || (titleEl ? titleEl.innerText : 'Financial_Report')).replace(/[^a-zA-Z0-9_-]/g, '_');
      const dateStamp = new Date().toISOString().split('T')[0];
      const fileName = `NoorHospital_${baseName}_${dateStamp}.html`;

      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 200);
      app.ui.showToast(`Report saved as "${fileName}". Open to print or save as PDF!`, 'success');
    },

    /**
     * Generates a complete standalone printable/saveable HTML document for Cash Balance Sheet Statement.
     * Strictly matches what is shown on screen in the Cash Position Balance Sheet (nothing extra).
     */
    generateBalanceSheetPrintHtml() {
      const now = new Date().toLocaleString('en-IN', { dateStyle: 'long', timeStyle: 'short' });
      const todayDate = app.ui.formatDate(new Date().toISOString().split('T')[0]);
      const reportRef = 'NH-BS-' + Date.now().toString().slice(-6);

      const styleBlock = `
        @page { size: A4 portrait; margin: 12mm 14mm 12mm 14mm; }
        * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body { font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; background: #fff; font-size: 11px; line-height: 1.4; padding: 12px; }
        .hospital-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
        .brand-left { display: flex; gap: 10px; align-items: center; }
        .hospital-emblem { width: 44px; height: 44px; border-radius: 8px; background: #0f172a; color: #38bdf8; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 22px; border: 1px solid #1e293b; }
        .brand-info h1 { font-size: 18px; font-weight: 900; color: #0f172a; letter-spacing: -0.01em; margin-bottom: 2px; text-transform: uppercase; }
        .brand-info .sub-dept { font-size: 9.5px; font-weight: 700; letter-spacing: 0.08em; color: #0284c7; text-transform: uppercase; }
        .brand-info .address { font-size: 9px; color: #64748b; margin-top: 1px; }
        .brand-right { text-align: right; font-size: 9px; color: #475569; }
        .voucher-pill { display: inline-block; padding: 3px 8px; border: 1px solid #cbd5e1; border-radius: 4px; font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.06em; background: #f8fafc; color: #0f172a; margin-bottom: 4px; }
        .statement-meta-bar { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 12px; margin-bottom: 14px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
        .meta-item { display: flex; flex-direction: column; gap: 2px; }
        .meta-label { font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; }
        .meta-val { font-size: 11px; font-weight: 700; color: #0f172a; }
        .bs-summary-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 16px; }
        .bs-summary-card { border: 1.5px solid #cbd5e1; background: #f8fafc; border-radius: 8px; padding: 10px 12px; }
        .bs-summary-card h4 { font-size: 11px; font-weight: 800; color: #0f172a; border-bottom: 1.5px solid #e2e8f0; padding-bottom: 5px; margin-bottom: 8px; text-transform: uppercase; }
        .bs-summary-card .row { display: flex; justify-content: space-between; font-size: 9.5px; margin-bottom: 5px; color: #334155; }
        .bs-summary-card .row .num-val { font-family: 'JetBrains Mono', monospace; font-weight: 700; }
        .bs-summary-card .row.total { font-weight: 800; font-size: 11px; border-top: 1.5px dashed #cbd5e1; padding-top: 6px; margin-top: 6px; color: #0284c7; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 10px; }
        thead th { background: #0f172a !important; color: #ffffff !important; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; font-size: 9px; padding: 8px 10px; border: 1px solid #0f172a; text-align: left; }
        tbody tr:nth-child(even) { background: #f8fafc; }
        tbody td { border: 1px solid #e2e8f0; padding: 7px 10px; vertical-align: middle; color: #1e293b; }
        .text-right { text-align: right; font-family: 'JetBrains Mono', SFMono-Regular, Consolas, monospace; font-variant-numeric: tabular-nums; font-weight: 600; }
        .text-success { color: #059669 !important; font-weight: 700; }
        .text-error { color: #dc2626 !important; font-weight: 700; }
        .text-warning { color: #d97706 !important; font-weight: 700; }
        .report-footer { margin-top: 22px; border-top: 1px dashed #cbd5e1; padding-top: 6px; display: flex; justify-content: space-between; font-size: 8px; color: #94a3b8; }
        @media print { body { padding: 0; } }
      `;

      return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Noor Hospital - Cash Balance Sheet Statement</title><style>${styleBlock}</style></head><body>
        <div class="hospital-header">
          <div class="brand-left">
            <div class="hospital-emblem">+</div>
            <div class="brand-info">
              <h1>Noor Hospital</h1>
              <div class="sub-dept">Treasury & Financial Audit Reconciliation Division</div>
              <div class="address">Qadian, Punjab • Cash Position Balance Sheet Statement</div>
            </div>
          </div>
          <div class="brand-right">
            <div class="voucher-pill">Audit Balance Sheet</div>
            <div><strong>Ref:</strong> ${reportRef}</div>
            <div><strong>Status:</strong> Reconciled & Verified</div>
          </div>
        </div>

        <div class="statement-meta-bar">
          <div class="meta-item">
            <span class="meta-label">Document Type</span>
            <span class="meta-val">Cash Position Balance Sheet</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">As On Date</span>
            <span class="meta-val">${todayDate}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Generated Timestamp</span>
            <span class="meta-val">${now}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Reporting Incharge</span>
            <span class="meta-val">Treasury Muhasib Incharge</span>
          </div>
        </div>

        <div class="bs-summary-grid">
          <div class="bs-summary-card">
            <h4>Cash Position</h4>
            <div class="row"><span>Muhasib Cash Float:</span><span class="num-val">${app.ui.formatCurrency(app.state.advanceCashAvailable)}</span></div>
            <div class="row"><span>Hospital Cash Collections:</span><span class="num-val">${app.ui.formatCurrency(app.state.hospitalCashAvailable)}</span></div>
            <div class="row total"><span>Total Cash With Me:</span><span class="num-val">${app.ui.formatCurrency(app.state.totalCashWithMe)}</span></div>
          </div>
          <div class="bs-summary-card">
            <h4>Bills Position</h4>
            <div class="row"><span>Muhasib Bills Pending:</span><span class="num-val">${app.ui.formatCurrency(app.state.advanceBillsPending)}</span></div>
            <div class="row"><span>Hospital Bills Pending:</span><span class="num-val">${app.ui.formatCurrency(app.state.hospitalBillsPending)}</span></div>
            <div class="row total" style="color:#d97706;"><span>Total Pending Bills:</span><span class="num-val">${app.ui.formatCurrency(app.state.totalPendingBills)}</span></div>
          </div>
          <div class="bs-summary-card">
            <h4>Transfer Position</h4>
            <div class="row"><span>Amanat Received:</span><span class="num-val">${app.ui.formatCurrency(app.state.amanatReceived)}</span></div>
            <div class="row"><span>Imprest Received:</span><span class="num-val">${app.ui.formatCurrency(app.state.imprestReceived)}</span></div>
            <div class="row total" style="color:#4f46e5;"><span>Total Settled:</span><span class="num-val">${app.ui.formatCurrency(app.state.totalTransferred)}</span></div>
          </div>
        </div>

        <table class="data-table" style="margin-top:10px;">
          <thead>
            <tr>
              <th style="width:32%;">Position Category</th>
              <th style="width:42%;">Treasury Metric / Register Breakdown</th>
              <th class="text-right" style="width:26%;">Amount (₹)</th>
            </tr>
          </thead>
          <tbody>
            <!-- 1. Cash Position -->
            <tr style="background:#f8fafc; font-weight:800;">
              <td rowspan="3" style="vertical-align:middle; font-weight:800; border-right:1.5px solid #cbd5e1; background:#f8fafc; color:#0284c7; font-size:10.5px;">
                1. CASH IN HAND<br><span style="font-size:8px; font-weight:600; color:#64748b;">Physical Cash Float & Collections</span>
              </td>
              <td style="color:#334155; font-weight:600;">Muhasib Cash Float (Available in Hand)</td>
              <td class="text-right" style="font-weight:700;">${app.ui.formatCurrency(app.state.advanceCashAvailable)}</td>
            </tr>
            <tr style="background:#fff;">
              <td style="color:#334155; font-weight:600;">Hospital Cash Collections (Counter Cash in Hand)</td>
              <td class="text-right" style="font-weight:700;">${app.ui.formatCurrency(app.state.hospitalCashAvailable)}</td>
            </tr>
            <tr style="background:#f0fdfa; font-weight:800; border-top:1px dashed #cbd5e1;">
              <td style="color:#0f766e;">TOTAL CASH WITH ME</td>
              <td class="text-right text-success" style="font-size:11px; font-weight:800;">${app.ui.formatCurrency(app.state.totalCashWithMe)}</td>
            </tr>

            <!-- 2. Bills Position -->
            <tr style="background:#f8fafc; font-weight:800;">
              <td rowspan="3" style="vertical-align:middle; font-weight:800; border-right:1.5px solid #cbd5e1; background:#f8fafc; color:#d97706; font-size:10.5px;">
                2. BILLS POSITION<br><span style="font-size:8px; font-weight:600; color:#64748b;">Pending Verification & Settlement</span>
              </td>
              <td style="color:#334155; font-weight:600;">Advance / Muhasib Bills Pending</td>
              <td class="text-right" style="font-weight:700;">${app.ui.formatCurrency(app.state.advanceBillsPending)}</td>
            </tr>
            <tr style="background:#fff;">
              <td style="color:#334155; font-weight:600;">Hospital Purchase Bills Pending</td>
              <td class="text-right" style="font-weight:700;">${app.ui.formatCurrency(app.state.hospitalBillsPending)}</td>
            </tr>
            <tr style="background:#fffbeb; font-weight:800; border-top:1px dashed #cbd5e1;">
              <td style="color:#b45309;">TOTAL PENDING BILLS</td>
              <td class="text-right text-warning" style="font-size:11px; font-weight:800;">${app.ui.formatCurrency(app.state.totalPendingBills)}</td>
            </tr>

            <!-- 3. Transfer Position -->
            <tr style="background:#f8fafc; font-weight:800;">
              <td rowspan="3" style="vertical-align:middle; font-weight:800; border-right:1.5px solid #cbd5e1; background:#f8fafc; color:#4f46e5; font-size:10.5px;">
                3. SETTLEMENT POSITION<br><span style="font-size:8px; font-weight:600; color:#64748b;">Verified Internal Transfers</span>
              </td>
              <td style="color:#334155; font-weight:600;">Amanat Received (Hospital Collections Settled)</td>
              <td class="text-right" style="font-weight:700;">${app.ui.formatCurrency(app.state.amanatReceived)}</td>
            </tr>
            <tr style="background:#fff;">
              <td style="color:#334155; font-weight:600;">Imprest Received (Advance Float Recouped)</td>
              <td class="text-right" style="font-weight:700;">${app.ui.formatCurrency(app.state.imprestReceived)}</td>
            </tr>
            <tr style="background:#eef2ff; font-weight:800; border-top:1px dashed #cbd5e1;">
              <td style="color:#4338ca;">TOTAL SETTLED BY TRANSFERS</td>
              <td class="text-right" style="color:#4338ca; font-size:11px; font-weight:800;">${app.ui.formatCurrency(app.state.totalTransferred)}</td>
            </tr>

            <!-- Summary Footprint -->
            <tr style="background:#0f172a; color:#ffffff; font-weight:800; font-size:11px;">
              <td colspan="2" style="color:#ffffff; padding:10px 12px;">NET CASH BALANCE (Total Cash With Me - Pending Bills)</td>
              <td class="text-right" style="color:#38bdf8; font-size:13px; font-weight:800; padding:10px 12px;">${app.ui.formatCurrency(app.state.totalCashWithMe - app.state.totalPendingBills)}</td>
            </tr>
          </tbody>
        </table>

        <div class="report-footer">
          <span>Official Treasury Statement • Confidential Noor Hospital Financial Record</span>
          <span>NH-CMS v2.4 • System Reconciled</span>
        </div>
      </body></html>`;
    },

    printCurrentReport() {
      const html = app.reports.generateCurrentReportHtml();
      app.reports._previewHtml = html;
      if (!html) {
        app.ui.showToast('No report content to print.', 'warning');
        return;
      }
      app.reports._printHtmlViaIframe(html);
    },

    printBalanceSheetStatement() {
      const html = app.reports.generateBalanceSheetPrintHtml();
      app.reports._previewHtml = html;
      if (!html) {
        app.ui.showToast('No balance sheet content to print.', 'warning');
        return;
      }
      app.reports._printHtmlViaIframe(html);
    },

    downloadBalanceSheetFile() {
      const html = app.reports.generateBalanceSheetPrintHtml();
      app.reports.downloadReportPdfFile(html, 'Cash_Balance_Sheet_Audit_Statement');
    },

    exportBalanceSheetExcel() {
      if (typeof XLSX === 'undefined') {
        app.ui.showToast('Excel exporter library loading...', 'error');
        return;
      }

      const wb = XLSX.utils.book_new();
      const dateStr = app.ui.formatDate(new Date().toISOString().split('T')[0]);
      const nowStr = new Date().toLocaleString('en-IN');

      const rows = [
        ['Noor Hospital - Comprehensive Cash Balance Sheet Statement'],
        ['As on Date', dateStr],
        ['Generated On', nowStr],
        [],
        ['1. TREASURY SUMMARY POSITION'],
        ['Category', 'Metric', 'Amount (₹)'],
        ['Cash Position', 'Muhasib Cash Available in Hand', app.state.advanceCashAvailable || 0],
        ['Cash Position', 'Hospital Cash Collections in Hand', app.state.hospitalCashAvailable || 0],
        ['Cash Position', 'Total Cash With Me', app.state.totalCashWithMe || 0],
        ['Bills Position', 'Muhasib Bills Pending Settlement', app.state.advanceBillsPending || 0],
        ['Bills Position', 'Hospital Bills Pending Settlement', app.state.hospitalBillsPending || 0],
        ['Bills Position', 'Total Pending Bills', app.state.totalPendingBills || 0],
        ['Settlement Position', 'Amanat Received (Hospital)', app.state.amanatReceived || 0],
        ['Settlement Position', 'Imprest Received (Advance)', app.state.imprestReceived || 0],
        ['Settlement Position', 'Total Settled by Transfers', app.state.totalTransferred || 0],
        [],
        ['2. DETAILED STATEMENT OF CASH FLOWS & RECONCILIATION'],
        ['Section', 'Accounting Particulars', 'Category / Store', 'Inflow Dr (+) (₹)', 'Outflow Cr (-) (₹)', 'Net Balance (₹)']
      ];

      // Part I Inflows
      rows.push(['PART I: INFLOWS', 'Opening Muhasib Cash Float', 'Opening Float', app.state.openingAdvanceCash || 0, '', '']);
      rows.push(['PART I: INFLOWS', 'Opening Hospital Cash Float', 'Opening Float', app.state.openingHospitalCash || 0, '', '']);
      
      (app.state.hospitalCashEntries || []).forEach(e => {
        rows.push(['PART I: INFLOWS', `Hospital Collection: ${e.remarks || 'Daily collections'}`, e.source || 'Hospital', e.amount || 0, '', '']);
      });
      const subtotalHosp = (app.state.hospitalCashEntries || []).reduce((s,e) => s + (e.amount || 0), 0);
      rows.push(['PART I: INFLOWS', 'Subtotal: Hospital Collections', '', subtotalHosp, '', '']);

      (app.state.advanceCashEntries || []).forEach(e => {
        rows.push(['PART I: INFLOWS', `Muhasib Float Addition: ${e.remarks || 'Cash Float'}`, 'Muhasib Float', e.amount || 0, '', '']);
      });
      const subtotalAdv = (app.state.advanceCashEntries || []).reduce((s,e) => s + (e.amount || 0), 0);
      rows.push(['PART I: INFLOWS', 'Subtotal: Muhasib Float Additions', '', subtotalAdv, '', '']);

      const totalInflows = (app.state.openingAdvanceCash || 0) + (app.state.openingHospitalCash || 0) + subtotalHosp + subtotalAdv;
      rows.push(['PART I: INFLOWS', 'TOTAL GROSS CASH INFLOWS (A)', '', totalInflows, '', '']);
      rows.push([]);

      // Part II Outflows
      const hospBills = (app.state.bills || []).filter(b => b.expenseType === 'hospital');
      hospBills.forEach(b => {
        rows.push(['PART II: OUTFLOWS', `Hospital Bill #${b.billNumber || '-'}: ${b.vendor || '-'}`, 'Hospital Bill', '', b.amount || 0, '']);
      });
      const subtotalHospBills = hospBills.reduce((s,b) => s + (b.amount || 0), 0);
      rows.push(['PART II: OUTFLOWS', 'Subtotal: Hospital Bills Paid', '', '', subtotalHospBills, '']);

      const advBills = (app.state.bills || []).filter(b => b.expenseType === 'advance');
      advBills.forEach(b => {
        rows.push(['PART II: OUTFLOWS', `Muhasib Bill #${b.billNumber || '-'}: ${b.vendor || '-'}`, 'Muhasib Bill', '', b.amount || 0, '']);
      });
      const subtotalAdvBills = advBills.reduce((s,b) => s + (b.amount || 0), 0);
      rows.push(['PART II: OUTFLOWS', 'Subtotal: Muhasib Bills Paid', '', '', subtotalAdvBills, '']);

      const activeSlips = app.getActiveTemporarySlips();
      activeSlips.forEach(s => {
        rows.push(['PART II: OUTFLOWS', `Active Temp Slip #${s.slipNumber || '-'}: ${s.vendor || '-'}`, s.expenseType === 'advance' ? 'Adv Slip' : 'Hosp Slip', '', s.amount || 0, '']);
      });
      const subtotalSlips = activeSlips.reduce((s,sItem) => s + (sItem.amount || 0), 0);
      rows.push(['PART II: OUTFLOWS', 'Subtotal: Active Temporary Slips', '', '', subtotalSlips, '']);

      (app.state.hospitalDeposits || []).forEach(d => {
        rows.push(['PART II: OUTFLOWS', `Deposit to Muhasib: Rcpt #${d.receiptNumber || '-'}`, 'Muhasib Remittance', '', d.amount || 0, '']);
      });
      const subtotalDeps = (app.state.hospitalDeposits || []).reduce((s,d) => s + (d.amount || 0), 0);
      rows.push(['PART II: OUTFLOWS', 'Subtotal: Deposits to Muhasib', '', '', subtotalDeps, '']);

      const accHospital = (app.state.accountsRegister || []).filter(a => a.billType === 'hospital');
      accHospital.forEach(a => {
        rows.push(['PART II: OUTFLOWS', `Transferred to Accounts: Ref #${a.referenceNo || '-'}`, 'Accounts Reg', '', a.amount || 0, '']);
      });
      const subtotalAcc = accHospital.reduce((s,a) => s + (a.amount || 0), 0);
      rows.push(['PART II: OUTFLOWS', 'Subtotal: Sent to Accounts Dept', '', '', subtotalAcc, '']);

      const totalOutflows = subtotalHospBills + subtotalAdvBills + subtotalSlips + subtotalDeps + subtotalAcc;
      rows.push(['PART II: OUTFLOWS', 'TOTAL GROSS CASH OUTFLOWS (B)', '', '', totalOutflows, '']);
      rows.push([]);

      // Part III Reconciliation
      rows.push(['PART III: NET POSITION', 'Muhasib Cash Float in Hand Available', 'Cash in Hand', '', '', app.state.advanceCashAvailable || 0]);
      rows.push(['PART III: NET POSITION', 'Hospital Cash Collections in Hand Available', 'Cash in Hand', '', '', app.state.hospitalCashAvailable || 0]);
      rows.push(['PART III: NET POSITION', 'NET RECONCILED CASH WITH ME (A - B)', 'Reconciled Cash', '', '', app.state.totalCashWithMe || 0]);
      rows.push(['PART III: NET POSITION', 'Total Outstanding Pending Bills', 'Pending Bills', '', '', app.state.totalPendingBills || 0]);
      rows.push(['PART III: NET POSITION', 'Total Settled via Verification Transfers', 'Transfers Settled', '', '', app.state.totalTransferred || 0]);

      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{wch: 22}, {wch: 46}, {wch: 20}, {wch: 18}, {wch: 18}, {wch: 18}];
      ws['!merges'] = [{s:{r:0,c:0}, e:{r:0,c:5}}];
      XLSX.utils.book_append_sheet(wb, ws, 'Balance Sheet Statement');
      XLSX.writeFile(wb, `NoorHospital_BalanceSheet_Statement_${new Date().toISOString().split('T')[0]}.xlsx`);
      app.ui.showToast('Comprehensive Balance Sheet Statement exported to Excel!', 'success');
    }
  },

  // ==========================================
  // BILL ATTACHMENT SYSTEM
  // ==========================================
  attachments: {
    stagedSlipAttachment: null,
    stagedBillAttachment: null,
    stagedConvertAttachment: null,
    stagedDepositAttachment: null,
    activeViewedStore: null,
    activeViewedRecord: null,

    // Tracks 'supabase' or 'gdrive' per upload context
    activeSources: {
      slip: 'supabase',
      convert: 'supabase',
      bill: 'supabase',
      deposit: 'supabase'
    },

    /**
     * Toggle upload source between 'supabase' (file upload) and 'gdrive' (URL paste).
     */
    setUploadSource(prefix, source) {
      app.attachments.activeSources[prefix] = source;

      const supabaseBtn = document.getElementById(`${prefix}-source-supabase`);
      const gdriveBtn   = document.getElementById(`${prefix}-source-gdrive`);
      const uploadZone  = document.getElementById(`${prefix}-upload-zone`);
      const gdriveZone  = document.getElementById(`${prefix}-gdrive-zone`);
      const previewZone = document.getElementById(`${prefix}-upload-preview`);

      if (source === 'gdrive') {
        if (supabaseBtn) supabaseBtn.classList.remove('active');
        if (gdriveBtn)   gdriveBtn.classList.add('active');
        if (uploadZone)  uploadZone.classList.add('hidden');
        if (previewZone) previewZone.classList.add('hidden');
        if (gdriveZone)  gdriveZone.classList.remove('hidden');

        // Populate the "Open Folder" link from saved state
        let folderUrl;
        let folderLabel;
        if (prefix === 'bill') {
          const expType = document.getElementById('bill-exp-type')?.value;
          folderUrl = expType === 'hospital' ? app.state.gdriveHospitalBills : app.state.gdriveAdvanceBills;
          folderLabel = expType === 'hospital' ? 'Open Hospital Bills Folder' : 'Open Advance Bills Folder';
        } else if (prefix === 'convert') {
          const expType = document.getElementById('convert-slip-exptype')?.value;
          folderUrl = expType === 'hospital' ? app.state.gdriveHospitalBills : app.state.gdriveAdvanceBills;
          folderLabel = expType === 'hospital' ? 'Open Hospital Bills Folder' : 'Open Advance Bills Folder';
        } else if (prefix === 'slip') {
          folderUrl = app.state.gdriveTempSlips;
        } else if (prefix === 'deposit') {
          folderUrl = app.state.gdriveMuhasibDeposits;
        }
        const folderLink = document.getElementById(`${prefix}-gdrive-folder-link`);
        if (folderLink) {
          if (folderUrl) folderLink.href = folderUrl;
          if (folderLabel) {
            const span = folderLink.querySelector('span');
            if (span) span.textContent = folderLabel;
          }
        }
      } else {
        if (supabaseBtn) supabaseBtn.classList.add('active');
        if (gdriveBtn)   gdriveBtn.classList.remove('active');
        if (gdriveZone)  gdriveZone.classList.add('hidden');
        // Show upload zone only if no preview is staged
        const hasPreview = previewZone && !previewZone.classList.contains('hidden') && previewZone.innerHTML.trim() !== '';
        if (!hasPreview && uploadZone) uploadZone.classList.remove('hidden');
      }
    },

    /**
     * Retrieve Supabase configuration settings.
     */
    async getCredentials() {
      if (app.supabase.url && app.supabase.key && app.supabase.bucket) {
        return { 
          url: app.supabase.url, 
          key: app.supabase.key, 
          bucket: app.supabase.bucket 
        };
      }
      const url = localStorage.getItem('noor_supabase_url') || await app.db.getSetting('supabaseUrl', '');
      const key = localStorage.getItem('noor_supabase_key') || await app.db.getSetting('supabaseKey', '');
      const bucket = localStorage.getItem('noor_supabase_bucket') || await app.db.getSetting('supabaseBucket', '');
      if (url && key && bucket) {
        return { url, key, bucket };
      }
      return null;
    },

    /**
     * Client-side Image Optimization (max width 1600px, WebP format, 70% quality).
     */
    optimizeImage(file) {
      return new Promise((resolve) => {
        if (!file.type.startsWith('image/')) {
          resolve({ file, fileName: file.name, fileType: file.type });
          return;
        }
        const img = new Image();
        img.src = URL.createObjectURL(file);
        img.onload = () => {
          URL.revokeObjectURL(img.src);
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          if (width > 1600) {
            height = Math.round(height * (1600 / width));
            width = 1600;
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob((blob) => {
            if (!blob) {
              resolve({ file, fileName: file.name, fileType: file.type });
              return;
            }
            let name = file.name;
            const lastDot = name.lastIndexOf('.');
            if (lastDot !== -1) {
              name = name.substring(0, lastDot) + '.webp';
            } else {
              name = name + '.webp';
            }
            resolve({
              file: blob,
              fileName: name,
              fileType: 'image/webp'
            });
          }, 'image/webp', 0.7);
        };
        img.onerror = () => {
          resolve({ file, fileName: file.name, fileType: file.type });
        };
      });
    },

    /**
     * Binds events to file inputs, camera triggers, and drag & drop zones.
     */
    bindUploadEvents(prefix) {
      const zone = document.getElementById(`${prefix}-upload-zone`);
      const fileInput = document.getElementById(`${prefix}-attachment-input`);
      const cameraInput = document.getElementById(`${prefix}-camera-input`);
      const fileTrigger = document.getElementById(`${prefix}-file-trigger`);
      const cameraTrigger = document.getElementById(`${prefix}-camera-trigger`);
      
      if (!zone || !fileInput) return;

      const handleFileSelection = async (file) => {
        const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];
        if (!validTypes.includes(file.type)) {
          app.ui.showToast('Unsupported file type! Please upload JPG, PNG, WEBP, or PDF.', 'error');
          return;
        }

        if (file.type === 'application/pdf' && file.size > 2 * 1024 * 1024) {
          app.ui.showToast('PDF is larger than 2MB. Consider compressing for faster uploads.', 'warning');
        }
        
        app.ui.showToast('Processing file...', 'info');
        const optimized = await app.attachments.optimizeImage(file);
        
        const reader = new FileReader();
        reader.onload = (e) => {
          const staged = {
            file: optimized.file,
            fileName: optimized.fileName,
            fileType: optimized.fileType,
            dataUrl: e.target.result
          };
          if (prefix === 'slip') app.attachments.stagedSlipAttachment = staged;
          else if (prefix === 'convert') app.attachments.stagedConvertAttachment = staged;
          else if (prefix === 'bill') app.attachments.stagedBillAttachment = staged;
          else if (prefix === 'deposit') app.attachments.stagedDepositAttachment = staged;
          
          app.attachments.renderPreview(prefix, staged);
        };
        reader.readAsDataURL(optimized.file);
      };

      fileTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        fileInput.click();
      });

      cameraTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        cameraInput.click();
      });

      fileInput.addEventListener('change', () => {
        if (fileInput.files.length) handleFileSelection(fileInput.files[0]);
      });

      cameraInput.addEventListener('change', () => {
        if (cameraInput.files.length) handleFileSelection(cameraInput.files[0]);
      });

      // Drag and Drop
      ['dragenter', 'dragover'].forEach(name => {
        zone.addEventListener(name, (e) => {
          e.preventDefault();
          zone.classList.add('dragover');
        });
      });

      ['dragleave', 'drop'].forEach(name => {
        zone.addEventListener(name, (e) => {
          e.preventDefault();
          zone.classList.remove('dragover');
        });
      });

      zone.addEventListener('drop', (e) => {
        const files = e.dataTransfer.files;
        if (files.length) handleFileSelection(files[0]);
      });

      zone.addEventListener('click', (e) => {
        if (e.target !== cameraTrigger && !cameraTrigger.contains(e.target) &&
            e.target !== fileTrigger && !fileTrigger.contains(e.target)) {
          fileInput.click();
        }
      });
    },

    /**
     * Clear the staged attachment for a given form context.
     */
    clearStagedFile(prefix) {
      if (prefix === 'slip') app.attachments.stagedSlipAttachment = null;
      else if (prefix === 'convert') {
        app.attachments.stagedConvertAttachment = { removed: true };
      } else if (prefix === 'bill') app.attachments.stagedBillAttachment = null;
      else if (prefix === 'deposit') app.attachments.stagedDepositAttachment = null;

      const fileInput = document.getElementById(`${prefix}-attachment-input`);
      const cameraInput = document.getElementById(`${prefix}-camera-input`);
      if (fileInput) fileInput.value = '';
      if (cameraInput) cameraInput.value = '';

      app.attachments.renderPreview(prefix, null);
    },

    /**
     * Triggers replacement input programmatically.
     */
    triggerReplace(prefix) {
      const fileInput = document.getElementById(`${prefix}-attachment-input`);
      if (fileInput) fileInput.click();
    },

    /**
     * Render preview card inside modals.
     */
    renderPreview(prefix, staged) {
      const preview = document.getElementById(`${prefix}-upload-preview`);
      const zone = document.getElementById(`${prefix}-upload-zone`);
      if (!preview || !zone) return;

      if (!staged || staged.removed) {
        preview.innerHTML = '';
        preview.classList.add('hidden');
        zone.classList.remove('hidden');
        return;
      }

      zone.classList.add('hidden');
      preview.classList.remove('hidden');

      let mediaHtml = '';
      if (staged.fileType.startsWith('image/')) {
        mediaHtml = `<img src="${staged.dataUrl}" alt="Preview" class="preview-thumbnail">`;
      } else {
        mediaHtml = `
          <div class="preview-file-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>
          </div>
        `;
      }

      const isOnline = navigator.onLine;
      const statusClass = isOnline ? 'synced' : 'pending';
      const statusLabel = isOnline ? 'Ready' : 'Pending';

      preview.innerHTML = `
        <div class="preview-info">
          ${mediaHtml}
          <div class="preview-details">
            <span class="preview-name">${staged.fileName}</span>
            <div class="preview-size-status">
              <span class="preview-size">${(staged.file.size / 1024).toFixed(1)} KB</span>
              <span class="preview-status ${statusClass}">${statusLabel}</span>
            </div>
          </div>
        </div>
        <div class="preview-actions">
          <button type="button" class="btn btn-secondary btn-sm" onclick="app.attachments.triggerReplace('${prefix}')">Replace</button>
          <button type="button" class="btn btn-secondary btn-sm text-error" onclick="app.attachments.clearStagedFile('${prefix}')">Remove</button>
        </div>
      `;
    },

    /**
     * Upload binary blob to Supabase Storage.
     */
    async uploadToSupabase(fileBlob, uniqueName, fileType, credentials) {
      const { url, key, bucket } = credentials;
      const uploadUrl = `${url.replace(/\/$/, '')}/storage/v1/object/${bucket}/${uniqueName}`;
      
      const headers = {
        'Authorization': `Bearer ${key}`,
        'apikey': key,
        'Content-Type': fileType
      };

      const response = await fetch(uploadUrl, {
        method: 'POST',
        headers: headers,
        body: fileBlob
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Supabase upload failed: ${response.statusText}. ${errorText}`);
      }

      return `${url.replace(/\/$/, '')}/storage/v1/object/public/${bucket}/${uniqueName}`;
    },

    /**
     * Delete file from Supabase Storage.
     */
    async deleteFromSupabase(uniqueName, credentials) {
      const { url, key, bucket } = credentials;
      const deleteUrl = `${url.replace(/\/$/, '')}/storage/v1/object/${bucket}/${uniqueName}`;
      
      const headers = {
        'Authorization': `Bearer ${key}`,
        'apikey': key
      };

      const response = await fetch(deleteUrl, {
        method: 'DELETE',
        headers: headers
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`Failed to delete from Supabase: ${errorText}`);
      }
    },

    /**
     * Delete attachment of a record from storage if exists.
     */
    async deleteRecordAttachment(record) {
      if (record && record.attachmentUrl && record.attachmentUrl !== 'local') {
        try {
          const credentials = await app.attachments.getCredentials();
          if (credentials) {
            const parts = record.attachmentUrl.split('/');
            const uniqueName = parts[parts.length - 1];
            await app.attachments.deleteFromSupabase(uniqueName, credentials);
          }
        } catch (err) {
          console.error('Failed to delete attachment from storage:', err);
        }
      }
    },

    /**
     * Handle attachment save process (local or supabase).
     */
    async processSave(staged) {
      const credentials = await app.attachments.getCredentials();
      const isOnline = navigator.onLine;
      if (isOnline && credentials) {
        try {
          const ext = staged.fileName.split('.').pop();
          const uniqueName = `doc_${Date.now()}_${Math.random().toString(36).substr(2, 9)}.${ext}`;
          const publicUrl = await app.attachments.uploadToSupabase(staged.file, uniqueName, staged.fileType, credentials);
          return {
            attachmentUrl: publicUrl,
            fileName: staged.fileName,
            fileType: staged.fileType,
            uploadDate: new Date().toISOString(),
            pendingUpload: false,
            localAttachmentData: null
          };
        } catch (err) {
          console.error(err);
          app.ui.showToast('Supabase upload failed, saving attachment locally.', 'warning');
        }
      }
      return {
        attachmentUrl: 'local',
        fileName: staged.fileName,
        fileType: staged.fileType,
        uploadDate: new Date().toISOString(),
        pendingUpload: true,
        localAttachmentData: staged.dataUrl
      };
    },

    /**
     * Open attachment in full-screen document viewer.
     * For Google Drive URLs, opens in a new tab directly instead of the viewer.
     */
    async viewAttachment(storeName, id) {
      try {
        const records = await app.db.getAll(storeName);
        const record = records.find(r => r.id === id);
        
        if (!record || !record.attachmentUrl) {
          app.ui.showToast('No attachment found.', 'error');
          return;
        }

        app.attachments.activeViewedStore = storeName;
        app.attachments.activeViewedRecord = record;

        // Google Drive links: open in new tab directly
        if (record.fileType === 'url/gdrive' || record.attachmentUrl.includes('drive.google.com') || record.attachmentUrl.includes('docs.google.com')) {
          window.open(record.attachmentUrl, '_blank', 'noopener,noreferrer');
          return;
        }
        
        const titleEl = document.getElementById('viewer-title');
        let viewerTitle = '';
        if (storeName === 'bills') {
          viewerTitle = `Bill Attachment (${record.billNumber || 'Direct'})`;
        } else if (storeName === 'temporary_slips') {
          viewerTitle = `Temporary Slip Attachment (${record.vendor})`;
        } else if (storeName === 'hospital_deposits') {
          viewerTitle = `Hospital Deposit Receipt (${record.receiptNumber})`;
        }
        titleEl.innerText = viewerTitle;
        
        const fileNameEl = document.getElementById('viewer-file-name');
        fileNameEl.innerText = record.fileName || 'attachment';
        
        const contentEl = document.getElementById('viewer-content');
        contentEl.innerHTML = '';
        
        const fileUrl = (record.pendingUpload || record.attachmentUrl === 'local') ? record.localAttachmentData : record.attachmentUrl;
        
        if (record.fileType && record.fileType.startsWith('image/')) {
          contentEl.innerHTML = `<img src="${fileUrl}" alt="Attachment Image" style="max-width:100%; max-height:70vh; object-fit:contain; border-radius:6px; border:1px solid var(--border-color);">`;
        } else if (record.fileType === 'application/pdf') {
          contentEl.innerHTML = `<iframe src="${fileUrl}" style="width:100%; height:70vh; border:none; border-radius:6px; background-color:white;"></iframe>`;
        } else {
          contentEl.innerHTML = `<div class="text-center text-muted">Preview not available. Click download to view.</div>`;
        }
        
        const downloadLink = document.getElementById('viewer-download-link');
        downloadLink.href = fileUrl;
        downloadLink.download = record.fileName || 'download';
        
        app.ui.openModal('dialog-viewer');
      } catch (err) {
        console.error(err);
        app.ui.showToast('Failed to load attachment: ' + err.message, 'error');
      }
    },

    /**
     * Helper to convert base64 Data URL to binary Blob.
     */
    dataURLtoBlob(dataurl) {
      const arr = dataurl.split(',');
      const mime = arr[0].match(/:(.*?);/)[1];
      const bstr = atob(arr[1]);
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
      }
      return new Blob([u8arr], { type: mime });
    },

    /**
     * Sync local attachments queue to Supabase when online.
     */
    async runSyncQueue() {
      const credentials = await app.attachments.getCredentials();
      if (!credentials) return;

      let syncedAny = false;
      const stores = ['temporary_slips', 'bills', 'hospital_deposits'];
      
      for (const storeName of stores) {
        try {
          const records = await app.db.getAll(storeName);
          const pending = records.filter(r => r.pendingUpload && r.localAttachmentData);
          
          for (const record of pending) {
            try {
              const fileBlob = app.attachments.dataURLtoBlob(record.localAttachmentData);
              const ext = record.fileName.split('.').pop();
              const uniqueName = `doc_${Date.now()}_${Math.random().toString(36).substr(2, 9)}.${ext}`;
              
              const publicUrl = await app.attachments.uploadToSupabase(fileBlob, uniqueName, record.fileType, credentials);
              
              record.attachmentUrl = publicUrl;
              record.pendingUpload = false;
              record.localAttachmentData = null;
              
              await app.db.put(storeName, record.id, record);
              syncedAny = true;
            } catch (err) {
              console.error(`Error syncing record ${record.id} in store ${storeName}:`, err);
            }
          }
        } catch (err) {
          console.error(`Error listing pending items in store ${storeName}:`, err);
        }
      }

      if (syncedAny) {
        app.ui.showToast('Pending attachments successfully synced to Supabase Storage!');
        app.syncState();
      }
    }
  },

  // ==========================================
  // MOBILE OPTIMIZATION MODULE
  // ==========================================
  mobile: {
    /**
     * Returns true if the viewport is mobile-sized.
     */
    isMobile() {
      return window.innerWidth <= 768;
    },

    /**
     * Initialize mobile-specific behaviors: bottom nav, submenu, resize.
     */
    init() {
      // Bottom Navigation Bar click handlers
      const bottomNavItems = document.querySelectorAll('.bottom-nav-item');
      bottomNavItems.forEach(btn => {
        btn.addEventListener('click', () => {
          const navTarget = btn.getAttribute('data-nav');
          app.mobile.handleBottomNav(navTarget);
        });
      });

      // Mobile Sub-Menu item handlers (delegated for robust click handling)
      document.addEventListener('click', (e) => {
        const itemBtn = e.target.closest('.mobile-submenu-item');
        if (itemBtn) {
          const panelId = itemBtn.getAttribute('data-panel');
          if (panelId) {
            app.ui.switchTab(panelId);
          }
        }
      });

      // Close submenus when tapping on overlay backdrop
      document.querySelectorAll('.mobile-submenu-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
          if (e.target === overlay) {
            overlay.classList.remove('active');
          }
        });
      });

      // Close submenus when clicking outside
      document.addEventListener('click', (e) => {
        const ledgerSub = document.getElementById('mobile-ledger-submenu');
        const billsSub = document.getElementById('mobile-bills-submenu');
        const reportsSub = document.getElementById('mobile-reports-submenu');
        const ledgerBtn = document.querySelector('.bottom-nav-item[data-nav="ledgers"]');
        const billsBtn = document.querySelector('.bottom-nav-item[data-nav="bills"]');
        const reportsBtn = document.querySelector('.bottom-nav-item[data-nav="reports"]');

        if (ledgerSub && ledgerSub.classList.contains('active')) {
          if (!ledgerSub.querySelector('.mobile-submenu-card')?.contains(e.target) && !ledgerBtn?.contains(e.target)) {
            ledgerSub.classList.remove('active');
          }
        }
        if (billsSub && billsSub.classList.contains('active')) {
          if (!billsSub.querySelector('.mobile-submenu-card')?.contains(e.target) && !billsBtn?.contains(e.target)) {
            billsSub.classList.remove('active');
          }
        }
        if (reportsSub && reportsSub.classList.contains('active')) {
          if (!reportsSub.querySelector('.mobile-submenu-card')?.contains(e.target) && !reportsBtn?.contains(e.target)) {
            reportsSub.classList.remove('active');
          }
        }
      });

      // Global Escape handler for mobile submenus, drawers & open modals
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          const activeSubmenu = document.querySelector('.mobile-submenu-overlay.active');
          if (activeSubmenu) {
            activeSubmenu.classList.remove('active');
            return;
          }
          const sidebar = document.getElementById('sidebar');
          if (sidebar && sidebar.classList.contains('mobile-open')) {
            sidebar.classList.remove('mobile-open');
            const sbBackdrop = document.getElementById('sidebar-backdrop');
            if (sbBackdrop) sbBackdrop.classList.remove('active');
            return;
          }
        }
      });

      // Resize listener for orientation changes
      let resizeTimeout;
      window.addEventListener('resize', () => {
        clearTimeout(resizeTimeout);
        resizeTimeout = setTimeout(() => {
          app.mobile.renderAllMobileCards();
        }, 250);
      });
    },

    /**
     * Handle bottom navigation tap.
     */
    handleBottomNav(navTarget) {
      const ledgerSub = document.getElementById('mobile-ledger-submenu');
      const billsSub = document.getElementById('mobile-bills-submenu');
      const reportsSub = document.getElementById('mobile-reports-submenu');
      const closeAll = ()=>{ 
        if(ledgerSub) ledgerSub.classList.remove('active'); 
        if(billsSub) billsSub.classList.remove('active'); 
        if(reportsSub) reportsSub.classList.remove('active');
      };
      
      switch (navTarget) {
        case 'dashboard':
          closeAll();
          app.ui.switchTab('dashboard');
          break;
        case 'ledgers':
          if(billsSub) billsSub.classList.remove('active');
          if(reportsSub) reportsSub.classList.remove('active');
          if (ledgerSub) {
            ledgerSub.classList.toggle('active');
          }
          document.querySelectorAll('.bottom-nav-item').forEach(item => {
            item.classList.toggle('active', item.getAttribute('data-nav') === 'ledgers');
          });
          break;
        case 'bills':
          if(ledgerSub) ledgerSub.classList.remove('active');
          if(reportsSub) reportsSub.classList.remove('active');
          if (billsSub) {
            billsSub.classList.toggle('active');
          }
          document.querySelectorAll('.bottom-nav-item').forEach(item => {
            item.classList.toggle('active', item.getAttribute('data-nav') === 'bills');
          });
          break;
        case 'reports':
          if(ledgerSub) ledgerSub.classList.remove('active');
          if(billsSub) billsSub.classList.remove('active');
          if (reportsSub) {
            reportsSub.classList.toggle('active');
          } else {
            app.ui.switchTab('reports');
          }
          document.querySelectorAll('.bottom-nav-item').forEach(item => {
            item.classList.toggle('active', item.getAttribute('data-nav') === 'reports');
          });
          break;
        case 'settings':
          closeAll();
          app.ui.switchTab('settings');
          break;
      }
    },

    /**
     * Render all mobile card views (called from renderAll).
     */
    renderAllMobileCards(forceAll = false) {
      if (!forceAll && app.mobile.isMobile()) {
        const activePanel = document.querySelector('.panel.active');
        const activeId = activePanel ? activePanel.id : '';
        if (activeId === 'panel-advance-cash') {
          try{ app.mobile.renderAdvanceCards(); }catch(e){}
        } else if (activeId === 'panel-hospital-cash') {
          try{ app.mobile.renderHospitalCards(); }catch(e){}
        } else if (activeId === 'panel-hospital-deposits') {
          try{ app.mobile.renderDepositsCards(); }catch(e){}
        } else if (activeId === 'panel-temp-slips') {
          try{ app.mobile.renderSlipsCards(); }catch(e){}
        } else if (activeId === 'panel-advance-slips') {
          try{ app.mobile.renderAdvanceSlipsCards(); }catch(e){}
        } else if (activeId === 'panel-advance-bills') {
          try{ app.mobile.renderAdvanceBillsCards(); }catch(e){}
        } else if (activeId === 'panel-advance-cleared') {
          try{ app.mobile.renderAdvanceClearedCards(); }catch(e){}
        } else if (activeId === 'panel-bills') {
          try{ app.mobile.renderBillsCards(); }catch(e){}
        } else if (activeId === 'panel-hospital-cleared') {
          try{ app.mobile.renderHospitalClearedCards(); }catch(e){}
        } else if (activeId === 'panel-accounts') {
          try{ app.mobile.renderAccountsCards(); }catch(e){}
        } else if (activeId === 'panel-transfers') {
          try{ app.mobile.renderTransfersCards(); }catch(e){}
        }
      } else {
        try{ app.mobile.renderAdvanceCards(); }catch(e){}
        try{ app.mobile.renderHospitalCards(); }catch(e){}
        try{ app.mobile.renderDepositsCards(); }catch(e){}
        try{ app.mobile.renderSlipsCards(); }catch(e){}
        try{ app.mobile.renderAdvanceSlipsCards(); }catch(e){}
        try{ app.mobile.renderAdvanceBillsCards(); }catch(e){}
        try{ app.mobile.renderAdvanceClearedCards(); }catch(e){}
        try{ app.mobile.renderBillsCards(); }catch(e){}
        try{ app.mobile.renderHospitalClearedCards(); }catch(e){}
        try{ app.mobile.renderAccountsCards(); }catch(e){}
        try{ app.mobile.renderTransfersCards(); }catch(e){}
      }
      try{ app.mobile.updateMobileBadges(); }catch(e){}
    },

    /**
     * Update bottom nav and submenu badge counts.
     */
    updateMobileBadges() {
      // Bills badge on bottom nav
      const pendingBills = app.state.bills.filter(b => b.status === 'pending').length;
      const billsBadge = document.getElementById('bottom-nav-bills-badge');
      if (billsBadge) {
        if (pendingBills > 0) {
          billsBadge.textContent = pendingBills;
          billsBadge.style.display = 'flex';
        } else {
          billsBadge.style.display = 'none';
        }
      }

      // Slips badge in submenu
      const slipsBadge = document.getElementById('submenu-slips-badge');
      if (slipsBadge) {
        const hSlipsCount = app.state.hospitalSlipsPending !== undefined ? app.state.hospitalSlipsPending : app.state.temporarySlipsPending;
        slipsBadge.textContent = hSlipsCount;
        slipsBadge.style.display = hSlipsCount > 0 ? 'inline' : 'none';
      }
      const advSlipsBadge = document.getElementById('submenu-advance-slips-badge');
      if (advSlipsBadge) {
        const mSlipsCount = app.state.advanceSlipsPending || 0;
        advSlipsBadge.textContent = mSlipsCount;
        advSlipsBadge.style.display = mSlipsCount > 0 ? 'inline' : 'none';
      }
      const muhasibCount = app.state.bills.filter(b=>b.expenseType==='advance' && b.status!=='adv_cleared').length;
      const hospCount = app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared').length;
      ['submenu-advance-bills-badge','submenu-advance-bills-badge2'].forEach(id=>{ const el=document.getElementById(id); if(el){ el.textContent=muhasibCount; el.style.display=muhasibCount>0?'inline':'none'; } });
      ['submenu-bills-badge','submenu-bills-badge2'].forEach(id=>{ const el=document.getElementById(id); if(el){ el.textContent=hospCount; el.style.display=hospCount>0?'inline':'none'; } });
    },

    /**
     * Muhasib Cash mobile card list.
     */
    renderAdvanceCards() {
      const container = document.getElementById('mobile-list-advance');
      if (!container) return;
      const sorted = app.ui.getFiltered(app.state.advanceCashEntries,'advance');
      if (!sorted.length) {
        const f=app.ui.filters.advance; const isF=f.search||f.from||f.to;
        container.innerHTML = `<div class="mobile-card-empty">${isF?'No records match filter.':'No cash entry records found.'}</div>`;
        return;
      }
      const ascending = [...sorted].sort((a, b) => new Date(a.date) - new Date(b.date));
      const balanceMap = {};
      let running = app.state.openingAdvanceCash;
      ascending.forEach(entry => {
        running += entry.amount;
        balanceMap[entry.id] = running;
      });

      container.innerHTML = sorted.map(entry => `
        <div class="mobile-record-card">
          <div class="mobile-card-header">
            <div>
              <div class="mobile-card-date">${app.ui.formatDate(entry.date)}</div>
            </div>
            <div class="mobile-card-amount inflow">+${app.ui.formatCurrency(entry.amount)}</div>
          </div>
          ${entry.remarks ? `<div class="mobile-card-body">${entry.remarks}</div>` : ''}
          <div class="mobile-card-row">
            <span class="mobile-card-label">Running Balance</span>
            <span class="mobile-card-val">${app.ui.formatCurrency(balanceMap[entry.id] || 0)}</span>
          </div>
          <div class="mobile-card-footer">
            <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('advance_cash', ${entry.id})">
              Edit
            </button>
            <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('advance_cash', ${entry.id})">
              Delete
            </button>
          </div>
        </div>
      `).join('');
    },

    /**
     * Hospital Cash mobile card list.
     */
    renderHospitalCards() {
      const container = document.getElementById('mobile-list-hospital');
      if (!container) return;
      const sorted = app.ui.getFiltered(app.state.hospitalCashEntries,'hospital');
      if (!sorted.length) {
        const f=app.ui.filters.hospital; const isF=f.search||f.from||f.to;
        container.innerHTML = `<div class="mobile-card-empty">${isF?'No records match filter.':'No collections recorded yet.'}</div>`;
        return;
      }
      const ascending = [...sorted].sort((a, b) => new Date(a.date) - new Date(b.date));
      const balanceMap = {};
      let running = app.state.openingHospitalCash;
      ascending.forEach(entry => {
        running += entry.amount;
        balanceMap[entry.id] = running;
      });

      container.innerHTML = sorted.map(entry => `
        <div class="mobile-record-card">
          <div class="mobile-card-header">
            <div>
              <div class="mobile-card-date">${app.ui.formatDate(entry.date)}</div>
              <span class="source-tag" style="margin-top:0.25rem;display:inline-block;">${entry.source}</span>
            </div>
            <div class="mobile-card-amount inflow">+${app.ui.formatCurrency(entry.amount)}</div>
          </div>
          ${entry.remarks ? `<div class="mobile-card-body">${entry.remarks}</div>` : ''}
          <div class="mobile-card-row">
            <span class="mobile-card-label">Running Balance</span>
            <span class="mobile-card-val">${app.ui.formatCurrency(balanceMap[entry.id] || 0)}</span>
          </div>
          <div class="mobile-card-footer">
            <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('hospital_cash', ${entry.id})">
              Edit
            </button>
            <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('hospital_cash', ${entry.id})">
              Delete
            </button>
          </div>
        </div>
      `).join('');
    },

    /**
     * Temporary Slips mobile card list.
     */
    renderSlipsCards() {
      const container = document.getElementById('mobile-list-slips');
      if (!container) return;
      // Filter out converted slips and only show hospital temporary slips
      const activeSlips = app.state.temporarySlips.filter(s => s.status !== 'converted' && s.expenseType === 'hospital');
      const sorted = app.ui.getFiltered(activeSlips, 'slips');
      if (!sorted.length) {
        const f=app.ui.filters.slips; const isF=f.search||f.from||f.to;
        container.innerHTML = `<div class="mobile-card-empty">${isF?'No records match filter.':'No pending hospital temporary slips registered.'}</div>`;
        return;
      }

      container.innerHTML = sorted.map(slip => {
        const statusClass = slip.status === 'pending' ? 'pending' : 'converted';
        const typeLabel = 'Hospital Cash';
        
        let attachmentHtml = '';
        if (slip.attachmentUrl) {
          const syncClass = slip.pendingUpload ? 'pending-sync' : '';
          const label = slip.pendingUpload ? '⏳ Syncing' : (slip.fileType === 'application/pdf' ? '📄 PDF' : '📷 Image');
          attachmentHtml = `<span class="attachment-badge ${syncClass}" onclick="app.attachments.viewAttachment('temporary_slips', ${slip.id})" style="cursor:pointer;">${label}</span>`;
        }

        let actionBtns = '';
        if (slip.status === 'pending') {
          actionBtns = `
            <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('temporary_slips', ${slip.id})">
              Edit
            </button>
            <button class="btn btn-secondary btn-sm" onclick="app.ui.initiateSlipConversion(${slip.id}, '${slip.vendor.replace(/'/g, "\\'")}', ${slip.amount}, '${slip.expenseType}')">
              Convert to Bill
            </button>
            <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('temporary_slips', ${slip.id})">
              Delete
            </button>
          `;
        } else {
          actionBtns = `
            <span class="text-muted" style="font-size:0.78rem; flex:1; text-align:center;">Converted</span>
            <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('temporary_slips', ${slip.id})">
              Edit
            </button>
            <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('temporary_slips', ${slip.id})">
              Delete
            </button>
          `;
        }

        return `
          <div class="mobile-record-card">
            <div class="mobile-card-header">
              <div class="mobile-card-title">${slip.vendor}</div>
              <div class="mobile-card-amount outflow">-${app.ui.formatCurrency(slip.amount)}</div>
            </div>
            <div class="mobile-card-meta">
              <span class="mobile-card-date">${app.ui.formatDate(slip.date)}</span>
              ${slip.tokenNumber ? `<span class="source-tag font-mono" style="font-size:0.7rem;letter-spacing:0.5px">${slip.tokenNumber}</span>` : ''}
              <span class="status-pill ${statusClass}">${slip.status}</span>
              ${attachmentHtml}
            </div>
            ${slip.remarks ? `<div class="mobile-card-body">${slip.remarks}</div>` : ''}
            <div class="mobile-card-footer">
              ${actionBtns}
            </div>
          </div>
        `;
      }).join('');
    },

    renderAdvanceSlipsCards() {
      const container = document.getElementById('mobile-list-advance-slips');
      if (!container) return;
      // Filter out converted slips and only show muhasib temporary slips
      const activeSlips = app.state.temporarySlips.filter(s => s.status !== 'converted' && s.expenseType === 'advance');
      const sorted = app.ui.getFiltered(activeSlips, 'advance-slips');
      if (!sorted.length) {
        const f=app.ui.filters['advance-slips']||{}; const isF=f.search||f.from||f.to;
        container.innerHTML = `<div class="mobile-card-empty">${isF?'No records match filter.':'No pending muhasib temporary slips registered.'}</div>`;
        return;
      }

      container.innerHTML = sorted.map(slip => {
        const statusClass = slip.status === 'pending' ? 'pending' : 'converted';
        const typeLabel = 'Muhasib Cash';
        
        let attachmentHtml = '';
        if (slip.attachmentUrl) {
          const syncClass = slip.pendingUpload ? 'pending-sync' : '';
          const label = slip.pendingUpload ? '⏳ Syncing' : (slip.fileType === 'application/pdf' ? '📄 PDF' : '📷 Image');
          attachmentHtml = `<span class="attachment-badge ${syncClass}" onclick="app.attachments.viewAttachment('temporary_slips', ${slip.id})" style="cursor:pointer;">${label}</span>`;
        }

        let actionBtns = '';
        if (slip.status === 'pending') {
          actionBtns = `
            <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('temporary_slips', ${slip.id})">
              Edit
            </button>
            <button class="btn btn-secondary btn-sm" onclick="app.ui.initiateSlipConversion(${slip.id}, '${slip.vendor.replace(/'/g, "\\'")}', ${slip.amount}, '${slip.expenseType}')">
              Convert to Bill
            </button>
            <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('temporary_slips', ${slip.id})">
              Delete
            </button>
          `;
        } else {
          actionBtns = `
            <span class="text-muted" style="font-size:0.78rem; flex:1; text-align:center;">Converted</span>
            <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('temporary_slips', ${slip.id})">
              Edit
            </button>
            <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('temporary_slips', ${slip.id})">
              Delete
            </button>
          `;
        }

        return `
          <div class="mobile-record-card">
            <div class="mobile-card-header">
              <div class="mobile-card-title">${slip.vendor}</div>
              <div class="mobile-card-amount outflow">-${app.ui.formatCurrency(slip.amount)}</div>
            </div>
            <div class="mobile-card-meta">
              <span class="mobile-card-date">${app.ui.formatDate(slip.date)}</span>
              ${slip.tokenNumber ? `<span class="source-tag font-mono" style="font-size:0.7rem;letter-spacing:0.5px">${slip.tokenNumber}</span>` : ''}
              <span class="status-pill ${statusClass}">${slip.status}</span>
              ${attachmentHtml}
            </div>
            ${slip.remarks ? `<div class="mobile-card-body">${slip.remarks}</div>` : ''}
            <div class="mobile-card-footer">
              ${actionBtns}
            </div>
          </div>
        `;
      }).join('');
    },

    /**
     * Bills mobile card list.
     */
    renderAdvanceBillsCards() {
      const container=document.getElementById('mobile-list-advance-bills');
      if(!container) return;
      let all=app.ui.getFiltered(app.state.bills,'advance-bills');
      let filtered=all.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status!=='adv_cleared');
      if(!filtered.length && app.state.bills.length){
        const raw=app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status!=='adv_cleared');
        const fh=app.ui.filters['advance-bills'].head||'';
        if(!fh && raw.length) filtered = app.ui.filters['advance-bills'].search||app.ui.filters['advance-bills'].from||app.ui.filters['advance-bills'].to ? filtered : raw;
        if(!fh && !filtered.length && raw.length) filtered=raw;
      }
      if(!filtered.length){
        const f=app.ui.filters['advance-bills']; const isF=f.search||f.from||f.to||f.head;
        container.innerHTML=`<div class="mobile-card-empty">${isF?'No records match filter. <button class="btn btn-secondary btn-sm" onclick="app.ui.clearFilters(\'advance-bills\')">Clear Filter</button>':'No muhasib bills found.'} <small style="display:block;margin-top:4px;opacity:0.6">Total bills: ${app.state.bills.length}, Advance: ${app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance').length}</small></div>`;
        return;
      }
      container.innerHTML = filtered.map(bill=>{
        const note=!bill.slipId?'Direct':'From Slip';
        let attachmentHtml='';
        if(bill.attachmentUrl){
          const syncClass=bill.pendingUpload?'pending-sync':'';
          const label=bill.pendingUpload?'⏳ Syncing':(bill.fileType==='application/pdf'?'📄 PDF':'📷 Image');
          attachmentHtml=`<span class="attachment-badge ${syncClass}" onclick="app.attachments.viewAttachment('bills', ${bill.id})" style="cursor:pointer;">${label}</span>`;
        } else { attachmentHtml=`<span class="source-tag" style="opacity:0.6">No Attachment</span>`; }
        return `<div class="mobile-record-card ${app.ui.selectedAdvanceBills && app.ui.selectedAdvanceBills.has(bill.id)?'card-selected':''}" style="border-left:3px solid var(--tertiary)"><div style="display:flex;align-items:center;gap:0.6rem;padding:0.45rem 0.7rem;background:var(--bg-app);border-bottom:1px solid var(--border-color);border-radius:8px 8px 0 0"><label style="display:flex;align-items:center;gap:0.5rem;font-size:0.82rem;font-weight:600;cursor:pointer" onclick="event.stopPropagation()"><input type="checkbox" style="width:18px;height:18px;accent-color:#8b5cf6" ${app.ui.selectedAdvanceBills && app.ui.selectedAdvanceBills.has(bill.id)?'checked':''} onchange="app.ui.toggleAdvanceBillSelect(${bill.id},this.checked);app.ui.renderAdvanceBillsTable()"> Select for Batch</label><button type="button" class="btn btn-secondary btn-sm" style="margin-left:auto" onclick="app.ui.openBatchClearModal(${bill.id})">Move →</button></div><div class="mobile-card-header"><div style="min-width:0;flex:1"><div class="mobile-card-title" style="white-space:normal;word-break:break-word">${app.ui.escapeHTML(bill.vendor)}</div><div class="mobile-card-date">#${app.ui.escapeHTML(bill.billNumber)} • ${app.ui.formatDate(bill.date)}</div></div><div class="mobile-card-amount outflow" style="font-size:1rem">-${app.ui.formatCurrency(bill.amount)}</div></div><div class="mobile-card-meta" style="gap:0.4rem">${bill.labelId ? `<span class="source-tag font-mono" style="font-size:0.7rem;letter-spacing:0.5px">${app.ui.escapeHTML(bill.labelId)}</span>` : ''}<span class="source-tag">${note}</span>${attachmentHtml}</div><div style="display:flex;flex-direction:column;gap:0.35rem;background:var(--bg-app);border:1px solid var(--border-color);border-radius:8px;padding:0.6rem 0.7rem"><div class="mobile-card-row"><span class="mobile-card-label">Date</span><span class="mobile-card-val">${app.ui.formatDate(bill.date)}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Label ID</span><span class="mobile-card-val" style="font-size:0.8rem;font-family:monospace">${app.ui.escapeHTML(bill.labelId || '-')}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Vendor ID</span><span class="mobile-card-val" style="font-size:0.8rem;font-family:monospace">${app.ui.escapeHTML(app.ui.billVendorId(bill) || '-')}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Bill No</span><span class="mobile-card-val" style="font-size:0.8rem">${app.ui.escapeHTML(bill.billNumber)}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Vendor</span><span class="mobile-card-val" style="font-size:0.8rem;white-space:normal;text-align:right;max-width:55%">${app.ui.escapeHTML(bill.vendor)}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Head</span><span class="mobile-card-val" style="font-size:0.8rem;white-space:normal;text-align:right;max-width:55%">${app.ui.escapeHTML(bill.head||bill.category||'-')}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Amount</span><span class="mobile-card-val" style="color:var(--error)">${app.ui.formatCurrency(bill.amount)}</span></div>${bill.remarks?`<div style="border-top:1px dashed var(--border-color);padding-top:0.35rem;margin-top:0.15rem"><span class="mobile-card-label">Remarks</span><div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;white-space:normal;word-break:break-word">${app.ui.escapeHTML(bill.remarks)}</div></div>`:''}</div><div class="mobile-card-footer" style="flex-wrap:wrap"><button class="btn btn-secondary btn-sm" onclick="app.ui.clearAdvanceBill(${bill.id})" style="flex:1;border-color:rgba(16,185,129,0.4);color:var(--success);font-weight:700">✓ Clear</button><button class="btn btn-secondary btn-sm" onclick="app.ui.convertBill(${bill.id})" style="flex:1">→ Hosp</button><button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('bills', ${bill.id})" style="flex:1">Edit</button><button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('bills', ${bill.id})" style="flex:1">Delete</button></div></div>`;
      }).join('');
    },
    renderAdvanceClearedCards() {
      const container=document.getElementById('mobile-list-advance-cleared');
      if(!container) return;
      let all=app.ui.getFiltered(app.state.bills,'advance-cleared');
      let filtered=all.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='advance' && b.status==='adv_cleared');
      if(!filtered.length){
        const f=app.ui.filters['advance-cleared']; const isF=f&&(f.search||f.from||f.to||f.head||f.batch);
        container.innerHTML=`<div class="mobile-card-empty">${isF?'No records match filter.':'No cleared bills yet.'}</div>`;
        return;
      }
      container.innerHTML = filtered.map(bill=>{
        const note=!bill.slipId?'Direct':'From Slip';
        let attachmentHtml='';
        if(bill.attachmentUrl){
          const syncClass=bill.pendingUpload?'pending-sync':'';
          const label=bill.pendingUpload?'⏳ Syncing':(bill.fileType==='application/pdf'?'📄 PDF':'📷 Image');
          attachmentHtml=`<span class="attachment-badge ${syncClass}" onclick="app.attachments.viewAttachment('bills', ${bill.id})" style="cursor:pointer;">${label}</span>`;
        } else { attachmentHtml=`<span class="source-tag" style="opacity:0.6">No Attachment</span>`; }
        return `<div class="mobile-record-card ${app.ui.selectedAdvanceCleared && app.ui.selectedAdvanceCleared.has(bill.id)?'card-selected':''}" style="border-left:3px solid var(--success)"><div style="display:flex;align-items:center;gap:0.5rem;padding:0.35rem 0.7rem;background:#f0fdf4;border-bottom:1px solid #bbf7d0;font-size:0.78rem;font-weight:700;color:#15803d"><span style="cursor:pointer" onclick="app.ui.openRenameBatchModal('advance','${app.ui.escapeHTML(bill.clearBatch||'')}')" title="Click to rename batch">${bill.clearBatch ? `Batch: ${app.ui.escapeHTML(bill.clearBatch)} ✏️` : 'Without Batch 🏷️'}</span><label style="margin-left:auto;display:flex;align-items:center;gap:0.35rem;cursor:pointer" onclick="event.stopPropagation()"><input type="checkbox" style="width:16px;height:16px;accent-color:#16a34a" ${app.ui.selectedAdvanceCleared && app.ui.selectedAdvanceCleared.has(bill.id)?'checked':''} onchange="app.ui.toggleAdvanceClearedSelect(${bill.id},this.checked)"> Select</label></div><div class="mobile-card-header"><div style="min-width:0;flex:1"><div class="mobile-card-title" style="white-space:normal;word-break:break-word">${app.ui.escapeHTML(bill.vendor)}</div><div class="mobile-card-date">#${app.ui.escapeHTML(bill.billNumber)} • ${app.ui.formatDate(bill.date)}</div></div><div class="mobile-card-amount outflow" style="font-size:1rem">-${app.ui.formatCurrency(bill.amount)}</div></div><div class="mobile-card-meta" style="gap:0.4rem">${bill.labelId ? `<span class="source-tag font-mono" style="font-size:0.7rem;letter-spacing:0.5px">${app.ui.escapeHTML(bill.labelId)}</span>` : ''}<span class="source-tag">${note}</span><span class="source-tag" style="background:var(--success-light,#dcfce7);color:var(--success)">✓ Cleared</span>${attachmentHtml}</div><div style="display:flex;flex-direction:column;gap:0.35rem;background:var(--bg-app);border:1px solid var(--border-color);border-radius:8px;padding:0.6rem 0.7rem"><div class="mobile-card-row"><span class="mobile-card-label">Vendor</span><span class="mobile-card-val" style="font-size:0.8rem;white-space:normal;text-align:right;max-width:55%">${app.ui.escapeHTML(bill.vendor)}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Head</span><span class="mobile-card-val" style="font-size:0.8rem;white-space:normal;text-align:right;max-width:55%">${app.ui.escapeHTML(bill.head||bill.category||'-')}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Amount</span><span class="mobile-card-val" style="color:var(--error)">${app.ui.formatCurrency(bill.amount)}</span></div>${bill.remarks?`<div style="border-top:1px dashed var(--border-color);padding-top:0.35rem;margin-top:0.15rem"><span class="mobile-card-label">Remarks</span><div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;white-space:normal;word-break:break-word">${app.ui.escapeHTML(bill.remarks)}</div></div>`:''}</div><div class="mobile-card-footer" style="flex-wrap:wrap"><button class="btn btn-secondary btn-sm" onclick="app.ui.undoAdvanceClear(${bill.id})" style="flex:1">↩ Undo</button><button class="btn btn-secondary btn-sm" onclick="app.ui.openMoveBillBatchModal(${bill.id})" style="flex:1" title="Move to another batch">⇄ Move Batch</button><button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('bills', ${bill.id})" style="flex:1">Edit</button><button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('bills', ${bill.id})" style="flex:1">Delete</button></div></div>`;
      }).join('');
    },
    renderBillsCards() {
      const container=document.getElementById('mobile-list-bills');
      if(!container) return;
      let all=app.ui.getFiltered(app.state.bills,'bills');
      let filtered=all.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared');
      if(!filtered.length && app.state.bills.length){
        const raw=app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status!=='hosp_cleared');
        const fh=app.ui.filters.bills.head||'';
        if(!fh && raw.length) filtered = app.ui.filters.bills.search||app.ui.filters.bills.from||app.ui.filters.bills.to ? filtered : raw;
        if(!fh && !filtered.length && raw.length) filtered=raw;
      }
      if(!filtered.length){
        const f=app.ui.filters.bills; const isF=f.search||f.from||f.to||f.head;
        container.innerHTML=`<div class="mobile-card-empty">${isF?'No records match filter. <button class="btn btn-secondary btn-sm" onclick="app.ui.clearFilters(\'bills\')">Clear Filter</button>':'No hospital bills found.'} <small style="display:block;margin-top:4px;opacity:0.6">Total bills: ${app.state.bills.length}, Hospital: ${app.state.bills.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital').length}</small></div>`;
        return;
      }
      container.innerHTML = filtered.map(bill=>{
        const note=!bill.slipId?'Direct':'From Slip';
        let attachmentHtml='';
        if(bill.attachmentUrl){
          const syncClass=bill.pendingUpload?'pending-sync':'';
          const label=bill.pendingUpload?'⏳ Syncing':(bill.fileType==='application/pdf'?'📄 PDF':'📷 Image');
          attachmentHtml=`<span class="attachment-badge ${syncClass}" onclick="app.attachments.viewAttachment('bills', ${bill.id})" style="cursor:pointer;">${label}</span>`;
        } else { attachmentHtml=`<span class="source-tag" style="opacity:0.6">No Attachment</span>`; }
        return `<div class="mobile-record-card ${app.ui.selectedHospitalBills && app.ui.selectedHospitalBills.has(bill.id)?'card-selected':''}" style="border-left:3px solid var(--secondary)"><div style="display:flex;align-items:center;gap:0.6rem;padding:0.45rem 0.7rem;background:var(--bg-app);border-bottom:1px solid var(--border-color);border-radius:8px 8px 0 0"><label style="display:flex;align-items:center;gap:0.5rem;font-size:0.82rem;font-weight:600;cursor:pointer" onclick="event.stopPropagation()"><input type="checkbox" style="width:18px;height:18px;accent-color:#16a34a" ${app.ui.selectedHospitalBills && app.ui.selectedHospitalBills.has(bill.id)?'checked':''} onchange="app.ui.toggleHospitalBillSelect(${bill.id},this.checked);app.ui.renderBillsTable()"> Select for Batch</label><button type="button" class="btn btn-secondary btn-sm" style="margin-left:auto" onclick="app.ui.openHospitalBatchClearModal(${bill.id})">Move \u2192</button></div><div class="mobile-card-header"><div style="min-width:0;flex:1"><div class="mobile-card-title" style="white-space:normal;word-break:break-word">${app.ui.escapeHTML(bill.vendor)}</div><div class="mobile-card-date">#${app.ui.escapeHTML(bill.billNumber)} • ${app.ui.formatDate(bill.date)}</div></div><div class="mobile-card-amount outflow" style="font-size:1rem">-${app.ui.formatCurrency(bill.amount)}</div></div><div class="mobile-card-meta" style="gap:0.4rem">${bill.labelId ? `<span class="source-tag font-mono" style="font-size:0.7rem;letter-spacing:0.5px">${app.ui.escapeHTML(bill.labelId)}</span>` : ''}<span class="source-tag">${note}</span>${attachmentHtml}</div><div style="display:flex;flex-direction:column;gap:0.35rem;background:var(--bg-app);border:1px solid var(--border-color);border-radius:8px;padding:0.6rem 0.7rem"><div class="mobile-card-row"><span class="mobile-card-label">Date</span><span class="mobile-card-val">${app.ui.formatDate(bill.date)}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Label ID</span><span class="mobile-card-val" style="font-size:0.8rem;font-family:monospace">${app.ui.escapeHTML(bill.labelId || '-')}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Vendor ID</span><span class="mobile-card-val" style="font-size:0.8rem;font-family:monospace">${app.ui.escapeHTML(app.ui.billVendorId(bill) || '-')}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Bill No</span><span class="mobile-card-val" style="font-size:0.8rem">${app.ui.escapeHTML(bill.billNumber)}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Vendor</span><span class="mobile-card-val" style="font-size:0.8rem;white-space:normal;text-align:right;max-width:55%">${app.ui.escapeHTML(bill.vendor)}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Head</span><span class="mobile-card-val" style="font-size:0.8rem;white-space:normal;text-align:right;max-width:55%">${app.ui.escapeHTML(bill.head||bill.category||'-')}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Amount</span><span class="mobile-card-val" style="color:var(--error)">${app.ui.formatCurrency(bill.amount)}</span></div>${bill.remarks?`<div style="border-top:1px dashed var(--border-color);padding-top:0.35rem;margin-top:0.15rem"><span class="mobile-card-label">Remarks</span><div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;white-space:normal;word-break:break-word">${app.ui.escapeHTML(bill.remarks)}</div></div>`:''}</div><div class="mobile-card-footer" style="flex-wrap:wrap"><button class="btn btn-secondary btn-sm" onclick="app.ui.convertBill(${bill.id})" style="flex:1">→ Muhasib</button><button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('bills', ${bill.id})" style="flex:1">Edit</button><button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('bills', ${bill.id})" style="flex:1">Delete</button></div></div>`;
      }).join('');
    },
    renderHospitalClearedCards() {
      const container=document.getElementById('mobile-list-hospital-cleared');
      if(!container) return;
      let all=app.ui.getFiltered(app.state.bills,'hospital-cleared');
      let filtered=all.filter(b=>String(b.expenseType||'').toLowerCase().trim()==='hospital' && b.status==='hosp_cleared');
      if(!filtered.length){
        const f=app.ui.filters['hospital-cleared']; const isF=f&&(f.search||f.from||f.to||f.head||f.batch);
        container.innerHTML=`<div class="mobile-card-empty">${isF?'No records match filter.':'No cleared bills yet.'}</div>`;
        return;
      }
      container.innerHTML = filtered.map(bill=>{
        const note=!bill.slipId?'Direct':'From Slip';
        let attachmentHtml='';
        if(bill.attachmentUrl){
          const syncClass=bill.pendingUpload?'pending-sync':'';
          const label=bill.pendingUpload?'⏳ Syncing':(bill.fileType==='application/pdf'?'📄 PDF':'📷 Image');
          attachmentHtml=`<span class="attachment-badge ${syncClass}" onclick="app.attachments.viewAttachment('bills', ${bill.id})" style="cursor:pointer;">${label}</span>`;
        } else { attachmentHtml=`<span class="source-tag" style="opacity:0.6">No Attachment</span>`; }
        return `<div class="mobile-record-card ${app.ui.selectedHospitalCleared && app.ui.selectedHospitalCleared.has(bill.id)?'card-selected':''}" style="border-left:3px solid var(--success)"><div style="display:flex;align-items:center;gap:0.5rem;padding:0.35rem 0.7rem;background:#f0fdf4;border-bottom:1px solid #bbf7d0;font-size:0.78rem;font-weight:700;color:#15803d"><span style="cursor:pointer" onclick="app.ui.openRenameBatchModal('hospital','${app.ui.escapeHTML(bill.clearBatch||'')}')" title="Click to rename batch">${bill.clearBatch ? `Batch: ${app.ui.escapeHTML(bill.clearBatch)} ✏️` : 'Without Batch 🏷️'}</span><label style="margin-left:auto;display:flex;align-items:center;gap:0.35rem;cursor:pointer" onclick="event.stopPropagation()"><input type="checkbox" style="width:16px;height:16px;accent-color:#16a34a" ${app.ui.selectedHospitalCleared && app.ui.selectedHospitalCleared.has(bill.id)?'checked':''} onchange="app.ui.toggleHospitalClearedSelect(${bill.id},this.checked)"> Select</label></div><div class="mobile-card-header"><div style="min-width:0;flex:1"><div class="mobile-card-title" style="white-space:normal;word-break:break-word">${app.ui.escapeHTML(bill.vendor)}</div><div class="mobile-card-date">#${app.ui.escapeHTML(bill.billNumber)} • ${app.ui.formatDate(bill.date)}</div></div><div class="mobile-card-amount outflow" style="font-size:1rem">-${app.ui.formatCurrency(bill.amount)}</div></div><div class="mobile-card-meta" style="gap:0.4rem">${bill.labelId ? `<span class="source-tag font-mono" style="font-size:0.7rem;letter-spacing:0.5px">${app.ui.escapeHTML(bill.labelId)}</span>` : ''}<span class="source-tag">${note}</span><span class="source-tag" style="background:var(--success-light,#dcfce7);color:var(--success)">✓ Cleared</span>${attachmentHtml}</div><div style="display:flex;flex-direction:column;gap:0.35rem;background:var(--bg-app);border:1px solid var(--border-color);border-radius:8px;padding:0.6rem 0.7rem"><div class="mobile-card-row"><span class="mobile-card-label">Vendor</span><span class="mobile-card-val" style="font-size:0.8rem;white-space:normal;text-align:right;max-width:55%">${app.ui.escapeHTML(bill.vendor)}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Head</span><span class="mobile-card-val" style="font-size:0.8rem;white-space:normal;text-align:right;max-width:55%">${app.ui.escapeHTML(bill.head||bill.category||'-')}</span></div><div class="mobile-card-row"><span class="mobile-card-label">Amount</span><span class="mobile-card-val" style="color:var(--error)">${app.ui.formatCurrency(bill.amount)}</span></div>${bill.remarks?`<div style="border-top:1px dashed var(--border-color);padding-top:0.35rem;margin-top:0.15rem"><span class="mobile-card-label">Remarks</span><div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;white-space:normal;word-break:break-word">${app.ui.escapeHTML(bill.remarks)}</div></div>`:''}</div><div class="mobile-card-footer" style="flex-wrap:wrap"><button class="btn btn-secondary btn-sm" onclick="app.ui.undoHospitalClear(${bill.id})" style="flex:1">↩ Undo</button><button class="btn btn-secondary btn-sm" onclick="app.ui.openMoveBillBatchModal(${bill.id})" style="flex:1" title="Move to another batch">⇄ Move Batch</button><button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('bills', ${bill.id})" style="flex:1">Edit</button><button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('bills', ${bill.id})" style="flex:1">Delete</button></div></div>`;
      }).join('');
    },

    renderAccountsCards() {
      const container = document.getElementById('mobile-list-accounts');
      if (!container) return;
      const sorted = app.ui.getFiltered(app.state.accountsRegister,'accounts');

      if (!sorted.length) {
        const f=app.ui.filters.accounts; const isF=f.search||f.from||f.to;
        container.innerHTML = `<div class="mobile-card-empty">${isF?'No records match filter.':'No batches sent to accounts.'}</div>`;
        return;
      }
      container.innerHTML = sorted.map(acc => {
        const typeBadge = acc.billType === 'advance' 
          ? `<span class="badge badge-primary">Advance</span>` 
          : `<span class="badge badge-secondary">Hospital</span>`;
          
        return `
          <div class="mobile-card">
            <div class="mobile-card-header">
              <div class="font-bold">${app.ui.formatDate(acc.dateSent)}</div>
              ${typeBadge}
            </div>
            <div class="mobile-card-body">
              <div class="mobile-card-row">
                <span class="mobile-card-label">Amount Sent</span>
                <span class="mobile-card-value text-accent font-bold">${app.ui.formatCurrency(acc.amount)}</span>
              </div>
              ${acc.referenceNo ? `
              <div class="mobile-card-row">
                <span class="mobile-card-label">Reference</span>
                <span class="mobile-card-value">${app.ui.escapeHTML(acc.referenceNo)}</span>
              </div>` : ''}
              ${acc.remarks ? `
              <div class="mobile-card-row" style="flex-direction: column; align-items: flex-start; gap: 0.25rem; margin-top: 0.5rem; border-top: 1px dashed var(--border-color); padding-top: 0.5rem;">
                <span class="mobile-card-label">Remarks</span>
                <span class="mobile-card-value" style="font-size: 0.85rem; color: var(--text-muted);">${app.ui.escapeHTML(acc.remarks)}</span>
              </div>` : ''}
            </div>
            <div class="mobile-card-actions">
              <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('accounts_register', ${acc.id})">
                Edit
              </button>
              <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('accounts_register', ${acc.id})">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/></svg>
              </button>
            </div>
          </div>
        `;
      }).join('');
    },

    /**
     * Transfers mobile card list.
     */
    renderTransfersCards() {
      const container = document.getElementById('mobile-list-transfers');
      if (!container) return;
      const sorted = app.ui.getFiltered(app.state.transfers,'transfers');
      if (!sorted.length) {
        const f=app.ui.filters.transfers; const isF=f.search||f.from||f.to;
        container.innerHTML = `<div class="mobile-card-empty">${isF?'No records match filter.':'No transfers recorded.'}</div>`;
        return;
      }

      container.innerHTML = sorted.map(trans => {
        const typeLabel = trans.type === 'amanat' ? 'Amanat Noor Hospital' : 'Imprest Noor Hospital';
        return `
          <div class="mobile-record-card">
            <div class="mobile-card-header">
              <div class="mobile-card-title">${typeLabel}</div>
              <div class="mobile-card-amount inflow">${app.ui.formatCurrency(trans.amount)}</div>
            </div>
            <div class="mobile-card-meta">
              <span class="mobile-card-date">${app.ui.formatDate(trans.date)}</span>
              <span class="source-tag">${trans.type === 'amanat' ? 'Hospital → Amanat' : 'Advance → Imprest'}</span>
            </div>
            ${trans.remarks ? `<div class="mobile-card-body">${trans.remarks}</div>` : ''}
            <div class="mobile-card-footer">
              <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('transfers', ${trans.id})">
                Edit
              </button>
              <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('transfers', ${trans.id})">
                Delete
              </button>
            </div>
          </div>
        `;
      }).join('');
    },

    /**
     * Hospital Deposits mobile card list.
     */
    renderDepositsCards() {
      const container = document.getElementById('mobile-list-deposits');
      if (!container) return;
      const sorted = app.ui.getFiltered(app.state.hospitalDeposits,'deposits');
      if (!sorted.length) {
        const f=app.ui.filters.deposits; const isF=f.search||f.from||f.to;
        container.innerHTML = `<div class="mobile-card-empty">${isF?'No records match filter.':'No deposits to Muhasib recorded.'}</div>`;
        return;
      }

      container.innerHTML = sorted.map(deposit => {
        let attachmentHtml = '';
        if (deposit.attachmentUrl) {
          const syncClass = deposit.pendingUpload ? 'pending-sync' : '';
          const label = deposit.pendingUpload ? '⏳ Syncing' : (deposit.fileType === 'application/pdf' ? '📄 PDF' : '📷 Image');
          attachmentHtml = `<span class="attachment-badge ${syncClass}" onclick="app.attachments.viewAttachment('hospital_deposits', ${deposit.id})" style="cursor:pointer;">${label}</span>`;
        }

        return `
          <div class="mobile-record-card">
            <div class="mobile-card-header">
              <div>
                <div class="mobile-card-title">${deposit.receiptNumber}</div>
                <div class="mobile-card-date">${app.ui.formatDate(deposit.date)}</div>
              </div>
              <div class="mobile-card-amount outflow">-${app.ui.formatCurrency(deposit.amount)}</div>
            </div>
            <div class="mobile-card-meta">
              ${attachmentHtml}
            </div>
            ${deposit.remarks ? `<div class="mobile-card-body">${deposit.remarks}</div>` : ''}
            <div class="mobile-card-footer">
              <button class="btn btn-secondary btn-sm btn-edit-action" onclick="app.ui.initiateEdit('hospital_deposits', ${deposit.id})">
                Edit
              </button>
              <button class="btn btn-secondary btn-sm text-error" onclick="app.db.promptDelete('hospital_deposits', ${deposit.id})">
                Delete
              </button>
            </div>
          </div>
        `;
      }).join('');
    }
  },

  sidebarColors: {
    defaults: { muhasib: '#a855f7', hospital: '#6366f1', accounts: '#6366f1', transfers: '#10b981' },
    get() {
      try { return JSON.parse(localStorage.getItem('noor_sidebar_colors')) || app.sidebarColors.defaults; } catch(e) { return app.sidebarColors.defaults; }
    },
    save(c) { localStorage.setItem('noor_sidebar_colors', JSON.stringify(c)); },
    apply() {
      const c = app.sidebarColors.get();
      let s = document.getElementById('dynamic-sidebar-colors');
      if (!s) { s = document.createElement('style'); s.id = 'dynamic-sidebar-colors'; document.head.appendChild(s); }
      const hex = (col) => col;
      const light = (col) => col + '1A';
      const border = (col) => col + '33';
      s.textContent = `
:root {
  --color-muhasib: ${hex(c.muhasib)};
  --color-hospital: ${hex(c.hospital)};
  --color-transfers: ${hex(c.transfers)};
}

/* =========================================================
   SIDEBAR ONLY: Distinct Muhasib, Hospital & Transfers Colors
   ========================================================= */

/* 1. Muhasib Nav Items */
.nav-item[data-panel="advance-cash"],
.nav-item[data-panel="advance-bills"],
.nav-item[data-panel="advance-cleared"],
.nav-item[data-panel="advance-slips"] {
  background-color: ${light(hex(c.muhasib))} !important;
  color: ${hex(c.muhasib)} !important;
  border-left: 3px solid transparent !important;
}
.nav-item[data-panel="advance-cash"] svg,
.nav-item[data-panel="advance-bills"] svg,
.nav-item[data-panel="advance-cleared"] svg,
.nav-item[data-panel="advance-slips"] svg {
  color: ${hex(c.muhasib)} !important;
  stroke: ${hex(c.muhasib)} !important;
}
.nav-item[data-panel="advance-cash"]:hover,
.nav-item[data-panel="advance-bills"]:hover,
.nav-item[data-panel="advance-cleared"]:hover,
.nav-item[data-panel="advance-slips"]:hover {
  background-color: ${hex(c.muhasib)}2E !important;
  color: #ffffff !important;
}
.nav-item[data-panel="advance-cash"]:hover svg,
.nav-item[data-panel="advance-bills"]:hover svg,
.nav-item[data-panel="advance-cleared"]:hover svg,
.nav-item[data-panel="advance-slips"]:hover svg {
  color: #ffffff !important;
  stroke: #ffffff !important;
}
.nav-item[data-panel="advance-cash"].active,
.nav-item[data-panel="advance-bills"].active,
.nav-item[data-panel="advance-cleared"].active,
.nav-item[data-panel="advance-slips"].active {
  background-color: ${hex(c.muhasib)}33 !important;
  color: #ffffff !important;
  border-left: 4px solid ${hex(c.muhasib)} !important;
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.1), 0 2px 8px ${hex(c.muhasib)}25 !important;
}
.nav-item[data-panel="advance-cash"].active svg,
.nav-item[data-panel="advance-bills"].active svg,
.nav-item[data-panel="advance-cleared"].active svg,
.nav-item[data-panel="advance-slips"].active svg {
  color: #ffffff !important;
  stroke: #ffffff !important;
}
.nav-item[data-panel="advance-cash"] .badge,
.nav-item[data-panel="advance-bills"] .badge,
.nav-item[data-panel="advance-cleared"] .badge,
.nav-item[data-panel="advance-slips"] .badge {
  background: ${light(hex(c.muhasib))} !important;
  color: ${hex(c.muhasib)} !important;
  border: 1px solid ${border(hex(c.muhasib))} !important;
}

/* 1b. Advance Receipts (Standalone) — Normal / White */
.nav-item[data-panel="staff-receipts"] {
  background-color: transparent !important;
  color: #94a3b8 !important;
  border-left: 3px solid transparent !important;
}
.nav-item[data-panel="staff-receipts"] svg {
  color: #64748b !important;
  stroke: #64748b !important;
}
.nav-item[data-panel="staff-receipts"]:hover {
  background-color: rgba(255, 255, 255, 0.06) !important;
  color: #f8fafc !important;
}
.nav-item[data-panel="staff-receipts"]:hover svg {
  color: #cbd5e1 !important;
  stroke: #cbd5e1 !important;
}
.nav-item[data-panel="staff-receipts"].active {
  background-color: rgba(20, 184, 166, 0.14) !important;
  color: #ffffff !important;
  border-left: 4px solid #2dd4bf !important;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25), inset 0 1px 0 rgba(255,255,255,0.06) !important;
}
.nav-item[data-panel="staff-receipts"].active svg {
  color: #2dd4bf !important;
  stroke: #2dd4bf !important;
}
.nav-item[data-panel="staff-receipts"] .badge {
  background: rgba(255, 255, 255, 0.08) !important;
  color: #cbd5e1 !important;
  border: 1px solid rgba(255, 255, 255, 0.08) !important;
}

/* 1c. Advance Payments & UPI Reconciliation — Normal / White (same as Advance Receipts) */
.nav-item[data-panel="advance-payments"],
.nav-item[data-panel="upi-reconciliation"] {
  background-color: transparent !important;
  color: #94a3b8 !important;
  border-left: 3px solid transparent !important;
}
.nav-item[data-panel="advance-payments"] svg,
.nav-item[data-panel="upi-reconciliation"] svg {
  color: #64748b !important;
  stroke: #64748b !important;
}
.nav-item[data-panel="advance-payments"]:hover,
.nav-item[data-panel="upi-reconciliation"]:hover {
  background-color: rgba(255, 255, 255, 0.06) !important;
  color: #f8fafc !important;
}
.nav-item[data-panel="advance-payments"]:hover svg,
.nav-item[data-panel="upi-reconciliation"]:hover svg {
  color: #cbd5e1 !important;
  stroke: #cbd5e1 !important;
}
.nav-item[data-panel="advance-payments"].active,
.nav-item[data-panel="upi-reconciliation"].active {
  background-color: rgba(20, 184, 166, 0.14) !important;
  color: #ffffff !important;
  border-left: 4px solid #2dd4bf !important;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25), inset 0 1px 0 rgba(255,255,255,0.06) !important;
}
.nav-item[data-panel="advance-payments"].active svg,
.nav-item[data-panel="upi-reconciliation"].active svg {
  color: #2dd4bf !important;
  stroke: #2dd4bf !important;
}
.nav-item[data-panel="advance-payments"] .badge,
.nav-item[data-panel="upi-reconciliation"] .badge {
  background: rgba(255, 255, 255, 0.08) !important;
  color: #cbd5e1 !important;
  border: 1px solid rgba(255, 255, 255, 0.08) !important;
}

/* 2. Hospital Nav Items */
.nav-item[data-panel="hospital-cash"],
.nav-item[data-panel="bills"],
.nav-item[data-panel="hospital-cleared"],
.nav-item[data-panel="temp-slips"],
.nav-item[data-panel="hospital-deposits"],
.nav-item[data-panel="accounts"] {
  background-color: ${light(hex(c.hospital))} !important;
  color: ${hex(c.hospital)} !important;
  border-left: 3px solid transparent !important;
}
.nav-item[data-panel="hospital-cash"] svg,
.nav-item[data-panel="bills"] svg,
.nav-item[data-panel="hospital-cleared"] svg,
.nav-item[data-panel="temp-slips"] svg,
.nav-item[data-panel="hospital-deposits"] svg,
.nav-item[data-panel="accounts"] svg {
  color: ${hex(c.hospital)} !important;
  stroke: ${hex(c.hospital)} !important;
}
.nav-item[data-panel="hospital-cash"]:hover,
.nav-item[data-panel="bills"]:hover,
.nav-item[data-panel="hospital-cleared"]:hover,
.nav-item[data-panel="temp-slips"]:hover,
.nav-item[data-panel="hospital-deposits"]:hover,
.nav-item[data-panel="accounts"]:hover {
  background-color: ${hex(c.hospital)}2E !important;
  color: #ffffff !important;
}
.nav-item[data-panel="hospital-cash"]:hover svg,
.nav-item[data-panel="bills"]:hover svg,
.nav-item[data-panel="hospital-cleared"]:hover svg,
.nav-item[data-panel="temp-slips"]:hover svg,
.nav-item[data-panel="hospital-deposits"]:hover svg,
.nav-item[data-panel="accounts"]:hover svg {
  color: #ffffff !important;
  stroke: #ffffff !important;
}
.nav-item[data-panel="hospital-cash"].active,
.nav-item[data-panel="bills"].active,
.nav-item[data-panel="hospital-cleared"].active,
.nav-item[data-panel="temp-slips"].active,
.nav-item[data-panel="hospital-deposits"].active,
.nav-item[data-panel="accounts"].active {
  background-color: ${hex(c.hospital)}33 !important;
  color: #ffffff !important;
  border-left: 4px solid ${hex(c.hospital)} !important;
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.1), 0 2px 8px ${hex(c.hospital)}25 !important;
}
.nav-item[data-panel="hospital-cash"].active svg,
.nav-item[data-panel="bills"].active svg,
.nav-item[data-panel="hospital-cleared"].active svg,
.nav-item[data-panel="temp-slips"].active svg,
.nav-item[data-panel="hospital-deposits"].active svg,
.nav-item[data-panel="accounts"].active svg {
  color: #ffffff !important;
  stroke: #ffffff !important;
}
.nav-item[data-panel="hospital-cash"] .badge,
.nav-item[data-panel="bills"] .badge,
.nav-item[data-panel="hospital-cleared"] .badge,
.nav-item[data-panel="temp-slips"] .badge,
.nav-item[data-panel="hospital-deposits"] .badge,
.nav-item[data-panel="accounts"] .badge {
  background: ${light(hex(c.hospital))} !important;
  color: ${hex(c.hospital)} !important;
  border: 1px solid ${border(hex(c.hospital))} !important;
}

/* 3. UPI Reconciliation is intentionally styled as a normal register in section 1c. */
`;
    },
    bindForm() {
      // Form removed from settings
    },
    reset() {
      localStorage.removeItem('noor_sidebar_colors');
      app.sidebarColors.apply();
      app.ui.showToast('Colors reset to default');
    },
    init() { app.sidebarColors.apply(); }
  },

  // ==========================================
  // INITIAL ENTRY POINT
  // ==========================================
  async init() {
    try {
      // Initialize unique Device ID
      app.getDeviceId();

      // 1. Setup Database
      await app.db.init();

      // Bind login form & interactions
      const loginForm = document.getElementById('form-login');
      if (loginForm) {
        loginForm.addEventListener('submit', (e) => {
          e.preventDefault();
          const user = document.getElementById('login-username')?.value || '';
          const pass = document.getElementById('login-password')?.value || '';
          app.auth.login(user, pass);
        });
      }

      // Password visibility toggle
      const togglePwBtn = document.getElementById('btn-toggle-password');
      const pwInput = document.getElementById('login-password');
      if (togglePwBtn && pwInput) {
        togglePwBtn.addEventListener('click', () => {
          const isPw = pwInput.type === 'password';
          pwInput.type = isPw ? 'text' : 'password';
          togglePwBtn.setAttribute('aria-pressed', isPw ? 'true' : 'false');
          togglePwBtn.setAttribute('aria-label', isPw ? 'Hide password' : 'Show password');
          togglePwBtn.innerHTML = isPw
            ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>`
            : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
        });
      }

      // Quick Demo ID auto-fill button
      const quickFillBtn = document.getElementById('btn-quick-fill');
      if (quickFillBtn) {
        quickFillBtn.addEventListener('click', () => {
          const uInput = document.getElementById('login-username');
          const pInput = document.getElementById('login-password');
          if (uInput) uInput.value = app.auth.credentials.username;
          if (pInput) pInput.value = app.auth.credentials.password;
          document.getElementById('login-error-banner')?.classList.remove('show');
          document.getElementById('btn-login-submit')?.focus();
        });
      }

      // Login Screen Theme Switcher
      const loginThemeBtn = document.getElementById('login-theme-toggle');
      if (loginThemeBtn) {
        loginThemeBtn.addEventListener('click', () => {
          const curTheme = document.documentElement.getAttribute('data-theme') || 'dark';
          const nextTheme = curTheme === 'dark' ? 'light' : 'dark';
          app.ui.setTheme(nextTheme, true);
        });
      }

      // Automatically hide error banner when user begins typing
      const clearLoginErr = () => {
        document.getElementById('login-error-banner')?.classList.remove('show');
      };
      document.getElementById('login-username')?.addEventListener('input', clearLoginErr);
      document.getElementById('login-password')?.addEventListener('input', clearLoginErr);

      // Check Authentication State
      const isLoggedIn = app.auth.isLoggedIn();
      if (isLoggedIn) {
        app.auth.showApp();
        app.auth.embedSupabaseCredentials();
      } else {
        app.auth.showLogin();
      }
      
      // 2. Setup Listeners
      app.ui.init();
      app.ui.initEntryFormUX();

      // 2b. Setup Mobile-specific behaviors
      app.mobile.init();

      // 2c. Sidebar Custom Colors
      try { app.sidebarColors.init(); } catch(e) { console.error(e); }

      // 3. Load Theme configuration
      const storedTheme = await app.db.getSetting('theme', 'dark');
      app.ui.setTheme(storedTheme, false);

      // Initialize Supabase Database client & Sync Engine
      await app.supabase.init();
      app.sync.init();

      // If logged in, online, and Supabase configured, perform startup database sync in the background
      if (isLoggedIn && navigator.onLine && app.supabase.isConfigured()) {
        (async () => {
          try {
            app.sync.setStatus('syncing', 'Syncing...');
            await app.sync.processQueue();
            await app.sync.pullAllData(true); // Startup = full sync to ensure consistency
            app.sync.setStatus('synced', 'Online & Synced');
            await app.syncState();
          } catch (syncErr) {
            console.error('Initial startup database sync failed:', syncErr);
            app.sync.setStatus('error', 'Sync Error');
          }
        })();
      }

      // Register window online event for attachments
      window.addEventListener('online', () => {
        app.ui.showToast('Network restored. Syncing attachments...', 'info');
        app.attachments.runSyncQueue();
      });

      // 4. Sync values and render (only if logged in) - Load local cache immediately
      if (isLoggedIn) {
        await app.syncState();
        // Re-render restored active panel with freshly synced data
        app.ui.restoreActivePanel();
      }

      // 4b. Import vendors typed manually in the standalone Bill Payment Request Form
      try {
        const importedCount = await app.vendors.importQueuedVendors();
        if (importedCount && isLoggedIn) await app.syncState();
      } catch (importErr) {
        console.warn('Vendor import from Bill Payment Form failed:', importErr);
      }

      // 4b-2. Custom vendor IDs typed in the payment form that could not be
      // saved online from there (offline / vendor not created yet)
      try {
        const codeCount = await app.vendors.importQueuedVendorCodes({ silent: true });
        if (codeCount && isLoggedIn) await app.syncState();
      } catch (codeErr) {
        console.warn('Vendor ID import from Bill Payment Form failed:', codeErr);
      }

      // 4b-3. Batch locks are stored in the synced settings table so every
      // device knows which batches are locked
      try { await app.ui.refreshBatchLocksFromSettings(); } catch (_) {}

      // 4c. Bill Payment Form open in another tab → import new vendors live
      window.addEventListener('storage', (e) => {
        if (!e || !e.key) return;
        if (e.key === 'noor_payment_form_vendor_codes') {
          Promise.resolve()
            .then(() => app.vendors.importQueuedVendorCodes())
            .then((n) => { if (n && isLoggedIn) return app.syncState(); })
            .catch((err) => console.warn('Live vendor ID import failed:', err));
          return;
        }
        if (e.key !== 'noor_payment_form_new_vendors' || !e.newValue) return;
        Promise.resolve()
          .then(() => app.vendors.importQueuedVendors())
          .then((n) => { if (n && isLoggedIn) return app.syncState(); })
          .catch((err) => console.warn('Live vendor import failed:', err));
      });

      // 4d. Safety net — storage events can be throttled; re-check the queues
      // whenever the window regains focus (no-op when the queues are empty).
      window.addEventListener('focus', () => {
        Promise.resolve()
          .then(() => app.vendors.importQueuedVendors({ silent: true }))
          .then(() => app.vendors.importQueuedVendorCodes({ silent: true }))
          .then((n) => { if (n && isLoggedIn) return app.syncState(); })
          .catch(() => {});
      });

      // Trigger initial run of sync queue
      app.attachments.runSyncQueue();
      
      console.log('Noor Hospital Cash Management System initialized successfully.');
    } catch (err) {
      console.error('Boot failure:', err);
    }
  }
};

// Expose app on global window object
window.app = app;

// Start application when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  window.app = app;
  app.init();
});

