/* ============================================================
   NOTEPAD — Fast Notes Module (JavaScript)
   Offline-first, localStorage-backed.
   Integrates with Noor Hospital CMS design system.
   ============================================================ */

(function () {
  'use strict';

  const STORAGE_KEY = 'noor_notepad_v1';
  // Notes live in Supabase through the synced `settings` table (same mechanism
  // as batch locks), so every device sees the same list. The localStorage copy
  // stays as an instant/offline cache.
  const CLOUD_SETTING_KEY = 'notepadNotes';
  const CLOUD_PULLED_EVENT = 'noor:data-pulled';
  const NOTE_COLORS = [
    { id: 'teal',   hex: '#0f766e' },
    { id: 'indigo', hex: '#4f46e5' },
    { id: 'amber',  hex: '#d97706' },
    { id: 'rose',   hex: '#e11d48' },
    { id: 'sky',    hex: '#0284c7' },
    { id: 'violet', hex: '#7c3aed' },
    { id: 'slate',  hex: '#64748b' },
  ];

  /* ---------- DATA LAYER ---------- */

  function loadNotes() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      // Migrate previous notes format if needed (if it had title & body)
      return Array.isArray(parsed) ? parsed.map(n => {
        if (!n.text) {
          const parts = [n.title && n.title !== 'Untitled' ? n.title : '', n.body || ''].filter(Boolean);
          n.text = parts.join('\n\n') || n.title || '';
        }
        return n;
      }) : [];
    } catch (_) {
      return [];
    }
  }

  function saveNotes(notes) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
    } catch (_) {}
    saveNotesToCloud(notes);
  }

  /* ---------- CLOUD SYNC (Supabase via app.db settings) ---------- */

  function cloudDb() {
    return (window.app && app.db && typeof app.db.getSetting === 'function' && typeof app.db.setSetting === 'function')
      ? app.db : null;
  }

  function saveNotesToCloud(notes) {
    const db = cloudDb();
    if (!db) return;
    try {
      const p = db.setSetting(CLOUD_SETTING_KEY, JSON.stringify(notes));
      if (p && p.catch) p.catch(() => {});
    } catch (_) {}
  }

  async function loadCloudNotes() {
    const db = cloudDb();
    if (!db) return null;
    try {
      const raw = await db.getSetting(CLOUD_SETTING_KEY, '');
      if (!raw) return [];
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function noteStamp(note) {
    const t = Date.parse(note && (note.updatedAt || note.createdAt));
    return isNaN(t) ? 0 : t;
  }

  /**
   * Union of this device's cache and the cloud copy. The newer edit wins per
   * note. Deletions travel as tombstones ({deleted:true}) so removing a note on
   * one device also removes it from the others.
   */
  function mergeNoteLists(localNotes, cloudNotes) {
    const local = Array.isArray(localNotes) ? localNotes : [];
    const cloud = Array.isArray(cloudNotes) ? cloudNotes : [];
    const cloudById = new Map();
    cloud.forEach(n => { if (n && n.id) cloudById.set(String(n.id), n); });

    const merged = [];
    const seen = new Set();
    let needsCloudSave = false;

    local.forEach(n => {
      if (!n || !n.id) return;
      const id = String(n.id);
      seen.add(id);
      const remote = cloudById.get(id);
      if (!remote) { merged.push(n); needsCloudSave = true; return; }
      if (noteStamp(n) > noteStamp(remote)) { merged.push(n); needsCloudSave = true; }
      else { merged.push(remote); }
    });

    cloud.forEach(n => {
      if (!n || !n.id) return;
      if (!seen.has(String(n.id))) merged.push(n);
    });

    return { notes: merged, needsCloudSave };
  }

  function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /* ---------- URGENT NOTES HELPERS ---------- */

  function isUrgentNote(note) {
    return !!(note && !note.deleted && note.urgent);
  }

  function isUrgentUnread(note) {
    return isUrgentNote(note) && !note.urgentReadAt;
  }

  function getAllNotes() {
    if (window.notepadModule && Array.isArray(window.notepadModule.notes) && window.notepadModule.notes.length) {
      return window.notepadModule.notes;
    }
    return loadNotes();
  }

  function getUnreadUrgentNotes() {
    return (getAllNotes() || [])
      .filter(isUrgentUnread)
      .sort((a, b) => {
        const ta = Date.parse(a.urgentAt || a.updatedAt || a.createdAt) || 0;
        const tb = Date.parse(b.urgentAt || b.updatedAt || b.createdAt) || 0;
        return tb - ta;
      });
  }

  function formatNoteStamp(note) {
    const t = Date.parse((note && (note.urgentAt || note.updatedAt || note.createdAt)) || '');
    if (isNaN(t)) return '';
    const d = new Date(t);
    const dateStr = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const timeStr = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
    return dateStr + ' • ' + timeStr;
  }

  /* ---------- CONTROLLER ---------- */

  const notepad = {
    notes: [],
    searchQuery: '',
    editingId: null,

    init() {
      this.notes = loadNotes();
      this.bindEvents();
      this.render();
      this.bindCloudSync();
      this.syncWithCloud();
      // Keep multiple open tabs in sync (live urgent bar updates immediately)
      try {
        window.addEventListener('storage', (e) => {
          if (e.key !== STORAGE_KEY) return;
          this.notes = loadNotes();
          this.render();
        });
      } catch (_) {}
    },

    bindCloudSync() {
      if (this._cloudSyncBound) return;
      this._cloudSyncBound = true;
      try {
        window.addEventListener(CLOUD_PULLED_EVENT, () => this.syncWithCloud());
      } catch (_) {}
      // Fallback in case the startup pull finishes before this module binds its
      // listener (app.js boot is async): read the synced copy a few times.
      [2500, 8000, 20000].forEach(ms => setTimeout(() => this.syncWithCloud(), ms));
    },

    async syncWithCloud() {
      if (this._syncingCloud) return;
      this._syncingCloud = true;
      try {
        const cloudNotes = await loadCloudNotes();
        if (cloudNotes === null) return;
        const result = mergeNoteLists(this.notes, cloudNotes);
        const changed = JSON.stringify(result.notes) !== JSON.stringify(this.notes);
        this.notes = result.notes;
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.notes)); } catch (_) {}
        if (changed) {
          this.render();
          try { updateNotepadNotificationBadge(); } catch (_) {}
        }
        if (result.needsCloudSave) saveNotesToCloud(this.notes);
      } finally {
        this._syncingCloud = false;
      }
    },

    bindEvents() {
      // Add / Update button
      const addBtn = document.getElementById('notepad-add-btn');
      if (addBtn) addBtn.addEventListener('click', () => this.addOrUpdateNote());

      // Search input
      const searchInput = document.getElementById('notepad-search');
      if (searchInput) {
        searchInput.addEventListener('input', (e) => {
          this.searchQuery = e.target.value.trim().toLowerCase();
          this.renderNotes();
        });
      }

      // Color swatches
      document.querySelectorAll('.notepad-color-swatch').forEach(sw => {
        sw.addEventListener('click', () => {
          document.querySelectorAll('.notepad-color-swatch').forEach(s => s.classList.remove('active'));
          sw.classList.add('active');
        });
      });

      // Urgent toggle for the note being written
      const urgentToggle = document.getElementById('notepad-urgent-toggle');
      if (urgentToggle) {
        urgentToggle.addEventListener('click', () => {
          urgentToggle.classList.toggle('active');
          const label = urgentToggle.querySelector('span');
          if (label) label.textContent = urgentToggle.classList.contains('active') ? 'Urgent: ON' : 'Mark as Urgent';
        });
      }

      // Keyboard shortcut: Ctrl+Enter or Cmd+Enter to save
      const textInput = document.getElementById('notepad-text');
      if (textInput) {
        textInput.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            this.addOrUpdateNote();
          }
        });
      }
    },

    getSelectedColor() {
      const activeColor = document.querySelector('.notepad-color-swatch.active');
      return activeColor ? activeColor.dataset.color : 'teal';
    },

    setSelectedColor(colorId) {
      document.querySelectorAll('.notepad-color-swatch').forEach(s => {
        s.classList.toggle('active', s.dataset.color === colorId);
      });
    },

    isUrgentSelected() {
      const t = document.getElementById('notepad-urgent-toggle');
      return !!(t && t.classList.contains('active'));
    },

    setUrgentSelected(on) {
      const t = document.getElementById('notepad-urgent-toggle');
      if (!t) return;
      t.classList.toggle('active', !!on);
      const label = t.querySelector('span');
      if (label) label.textContent = on ? 'Urgent: ON' : 'Mark as Urgent';
    },

    resetForm() {
      const textEl = document.getElementById('notepad-text');
      if (textEl) textEl.value = '';
      this.setSelectedColor('teal');
      this.setUrgentSelected(false);
      this.editingId = null;

      const addBtn = document.getElementById('notepad-add-btn');
      if (addBtn) {
        addBtn.innerHTML = `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
          Save Note
        `;
      }

      const cancelBtn = document.getElementById('notepad-cancel-edit-btn');
      if (cancelBtn) cancelBtn.remove();
    },

    addOrUpdateNote() {
      const textEl = document.getElementById('notepad-text');
      const text = (textEl ? textEl.value : '').trim();
      const color = this.getSelectedColor();
      const urgent = this.isUrgentSelected();
      const nowIso = new Date().toISOString();

      if (!text) {
        if (window.app && app.ui && app.ui.showToast) {
          app.ui.showToast('Please enter some text for your note.', 'warning');
        } else {
          alert('Please enter some text for your note.');
        }
        if (textEl) textEl.focus();
        return;
      }

      if (this.editingId) {
        // Update existing note
        const idx = this.notes.findIndex(n => n.id === this.editingId);
        if (idx !== -1) {
          const prev = this.notes[idx];
          const updated = {
            ...prev,
            text,
            color,
            urgent: !!urgent,
            updatedAt: nowIso
          };
          if (urgent && !prev.urgent) {
            // Newly marked urgent -> show in the live bar until read
            updated.urgentAt = nowIso;
            updated.urgentReadAt = null;
          } else if (!urgent) {
            updated.urgentReadAt = null;
          }
          this.notes[idx] = updated;
        }
        if (window.app && app.ui && app.ui.showToast) {
          app.ui.showToast(urgent ? 'Urgent note updated!' : 'Note updated successfully!');
        }
      } else {
        // Create new note
        const note = {
          id: generateId(),
          text,
          color,
          urgent: !!urgent,
          urgentAt: urgent ? nowIso : null,
          urgentReadAt: null,
          pinned: false,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        this.notes.unshift(note);
        if (window.app && app.ui && app.ui.showToast) {
          app.ui.showToast(urgent ? 'Urgent note saved! It will stay on Home until marked read.' : 'Note saved successfully!');
        }
      }

      saveNotes(this.notes);
      this.resetForm();
      this.render();
    },

    editNote(id) {
      const note = this.notes.find(n => n.id === id);
      if (!note) return;

      this.editingId = id;
      const textEl = document.getElementById('notepad-text');
      if (textEl) {
        textEl.value = note.text || '';
        textEl.focus();
      }

      this.setSelectedColor(note.color || 'teal');
      this.setUrgentSelected(!!note.urgent);

      // Update button text and add Cancel button if not present
      const addBtn = document.getElementById('notepad-add-btn');
      if (addBtn) {
        addBtn.innerHTML = `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg>
          Update Note
        `;

        if (!document.getElementById('notepad-cancel-edit-btn')) {
          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.id = 'notepad-cancel-edit-btn';
          cancelBtn.className = 'notepad-cancel-btn';
          cancelBtn.textContent = 'Cancel';
          cancelBtn.onclick = () => this.resetForm();
          addBtn.parentNode.insertBefore(cancelBtn, addBtn.nextSibling);
        }
      }

      // Scroll smoothly to quick-add area
      try {
        const quickAdd = document.querySelector('.notepad-quick-add');
        if (quickAdd) quickAdd.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch (_) {}
    },

    deleteNote(id) {
      if (!confirm('Are you sure you want to delete this note?')) return;
      const note = this.notes.find(n => n.id === id);
      if (note) {
        // Keep a tombstone so other devices delete it too on their next sync
        note.deleted = true;
        note.updatedAt = new Date().toISOString();
      } else {
        this.notes = this.notes.filter(n => n.id !== id);
      }
      saveNotes(this.notes);
      if (this.editingId === id) this.resetForm();
      this.render();
      if (window.app && app.ui && app.ui.showToast) {
        app.ui.showToast('Note deleted.');
      }
    },

    togglePin(id) {
      const note = this.notes.find(n => n.id === id);
      if (note) {
        note.pinned = !note.pinned;
        note.updatedAt = new Date().toISOString();
        saveNotes(this.notes);
        this.render();
      }
    },

    toggleUrgent(id) {
      const note = this.notes.find(n => n.id === id);
      if (!note) return;
      const nowIso = new Date().toISOString();
      note.urgent = !note.urgent;
      if (note.urgent) {
        // Newly marked urgent -> unread, so it appears in the Home live bar
        note.urgentAt = nowIso;
        note.urgentReadAt = null;
      } else {
        note.urgentReadAt = null;
      }
      note.updatedAt = nowIso;
      saveNotes(this.notes);
      this.render();
      if (window.app && app.ui && app.ui.showToast) {
        app.ui.showToast(note.urgent ? 'Marked as urgent — it will stay on Home until marked read.' : 'Urgent mark removed.');
      }
    },

    markUrgentRead(id) {
      const note = this.notes.find(n => n.id === id);
      if (!note) return;
      const nowIso = new Date().toISOString();
      note.urgentReadAt = nowIso;
      note.updatedAt = nowIso;
      saveNotes(this.notes);
      this.render();
      if (window.app && app.ui && app.ui.showToast) {
        app.ui.showToast('Urgent note marked as read.');
      }
    },

    markAllUrgentRead() {
      const nowIso = new Date().toISOString();
      let changed = false;
      this.notes.forEach(n => {
        if (isUrgentUnread(n)) {
          n.urgentReadAt = nowIso;
          n.updatedAt = nowIso;
          changed = true;
        }
      });
      if (!changed) return;
      saveNotes(this.notes);
      this.render();
      if (window.app && app.ui && app.ui.showToast) {
        app.ui.showToast('All urgent notes marked as read.');
      }
    },

    copyNote(id) {
      const note = this.notes.find(n => n.id === id);
      if (note && note.text) {
        navigator.clipboard.writeText(note.text).then(() => {
          if (window.app && app.ui && app.ui.showToast) {
            app.ui.showToast('Note copied to clipboard!');
          }
        }).catch(() => {
          const textarea = document.createElement('textarea');
          textarea.value = note.text;
          document.body.appendChild(textarea);
          textarea.select();
          document.execCommand('copy');
          document.body.removeChild(textarea);
          if (window.app && app.ui && app.ui.showToast) {
            app.ui.showToast('Note copied to clipboard!');
          }
        });
      }
    },

    /* ---------- RENDER ---------- */

    getFilteredNotes() {
      let notes = [...this.notes].filter(n => n && !n.deleted);

      // Search filter
      if (this.searchQuery) {
        notes = notes.filter(n =>
          (n.text || '').toLowerCase().includes(this.searchQuery)
        );
      }

      // Sort: pinned first, then unread urgent, then newest first
      notes.sort((a, b) => {
        if (a.pinned && !b.pinned) return -1;
        if (!a.pinned && b.pinned) return 1;
        const au = isUrgentUnread(a) ? 1 : 0;
        const bu = isUrgentUnread(b) ? 1 : 0;
        if (au !== bu) return bu - au;
        return new Date(b.createdAt) - new Date(a.createdAt);
      });

      return notes;
    },

    render() {
      this.renderStats();
      this.renderNotes();
    },

    renderStats() {
      const total = this.notes.filter(n => n && !n.deleted).length;
      const totalEl = document.getElementById('notepad-stat-total');
      if (totalEl) totalEl.textContent = total;

      // Update notification badges (dashboard, topbar, sidebar)
      updateNotepadNotificationBadge(total);
    },

    renderNotes() {
      const container = document.getElementById('notepad-grid');
      if (!container) return;

      const notes = this.getFilteredNotes();

      if (notes.length === 0) {
        container.innerHTML = `
          <div class="notepad-empty" style="grid-column: 1 / -1;">
            <div class="notepad-empty-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/>
                <polyline points="14 2 14 8 20 8"/>
                <line x1="16" y1="13" x2="8" y2="13"/>
                <line x1="16" y1="17" x2="8" y2="17"/>
                <line x1="10" y1="9" x2="8" y2="9"/>
              </svg>
            </div>
            <div class="notepad-empty-title">${this.searchQuery ? 'No Matching Notes' : 'No Notes Yet'}</div>
            <div class="notepad-empty-desc">${this.searchQuery ? 'Try a different search term.' : 'Write your note in the box above and click Save Note. Notes are saved to the cloud and sync to all your devices.'}</div>
          </div>
        `;
        return;
      }

      container.innerHTML = notes.map((note, idx) => {
        const colorObj = NOTE_COLORS.find(c => c.id === note.color) || NOTE_COLORS[0];
        const date = new Date(note.createdAt);
        const dateStr = date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        const timeStr = date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });

        return `
          <div class="notepad-card ${note.urgent ? (note.urgentReadAt ? 'is-urgent-read' : 'is-urgent') : ''}" data-id="${note.id}" style="animation-delay: ${idx * 0.03}s">
            <div class="notepad-card-accent" style="background: ${colorObj.hex}"></div>
            <div class="notepad-card-body">
              ${note.pinned || note.urgent ? `
                <div class="notepad-card-badges">
                  ${note.pinned ? `
                    <div class="notepad-pin-badge">
                      <svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M16 2a1 1 0 0 0-.72.31l-3.52 3.74-3.87-.8a1 1 0 0 0-.99.37L4.34 9.3a1 1 0 0 0 .2 1.38l3.2 2.5-3.43 3.43a1 1 0 0 0 0 1.41 1 1 0 0 0 1.41 0l3.43-3.43 2.5 3.2a1 1 0 0 0 1.38.2l3.68-2.56a1 1 0 0 0 .37-.99l-.8-3.87 3.74-3.52A1 1 0 0 0 20.33 6l-2.4-3.54A1 1 0 0 0 16 2z"/></svg>
                      Pinned
                    </div>
                  ` : ''}
                  ${note.urgent ? `
                    <div class="notepad-urgent-badge ${note.urgentReadAt ? 'is-read' : ''}">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                      ${note.urgentReadAt ? 'Urgent • Read' : 'Urgent'}
                    </div>
                  ` : ''}
                </div>
              ` : ''}
              <div class="notepad-card-text">${this.escapeHtml(note.text || '')}</div>
            </div>
            <div class="notepad-card-footer">
              <span class="notepad-card-date">${dateStr} &bull; ${timeStr}</span>
              <div class="notepad-card-actions">
                <button class="notepad-card-action ${note.urgent ? 'active-urgent' : ''}" title="${note.urgent ? 'Remove urgent mark' : 'Mark as urgent (shows on Home until read)'}" onclick="window.notepadModule.toggleUrgent('${note.id}')">
                  <svg viewBox="0 0 24 24" fill="${note.urgent ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                </button>
                ${isUrgentUnread(note) ? `
                <button class="notepad-card-action" title="Mark urgent as read (hides from Home live bar)" onclick="window.notepadModule.markUrgentRead('${note.id}')">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
                </button>
                ` : ''}
                <button class="notepad-card-action" title="Copy to clipboard" onclick="window.notepadModule.copyNote('${note.id}')">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                </button>
                <button class="notepad-card-action ${note.pinned ? 'active-pin' : ''}" title="${note.pinned ? 'Unpin' : 'Pin to top'}" onclick="window.notepadModule.togglePin('${note.id}')">
                  <svg viewBox="0 0 24 24" fill="${note.pinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z"/></svg>
                </button>
                <button class="notepad-card-action" title="Edit note" onclick="window.notepadModule.editNote('${note.id}')">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
                </button>
                <button class="notepad-card-action delete" title="Delete note" onclick="window.notepadModule.deleteNote('${note.id}')">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6"/></svg>
                </button>
              </div>
            </div>
          </div>
        `;
      }).join('');
    },

    escapeHtml(str) {
      const div = document.createElement('div');
      div.textContent = str;
      return div.innerHTML;
    }
  };

  /* ---------- NOTIFICATION BADGE & MESSENGER BUBBLE CONTROLLER ---------- */

  function updateNotepadNotificationBadge(count) {
    let notes = [];
    if (window.notepadModule && Array.isArray(window.notepadModule.notes) && window.notepadModule.notes.length) {
      notes = window.notepadModule.notes;
    } else {
      notes = loadNotes();
    }

    // Tombstones stay in the synced list but must never show anywhere
    notes = (notes || []).filter(n => n && !n.deleted);
    if (typeof count !== 'number') count = notes.length;

    // 1. Sidebar badge
    const sidebarBadge = document.getElementById('sidebar-notepad-badge');
    if (sidebarBadge) {
      sidebarBadge.textContent = count;
      sidebarBadge.style.display = count > 0 ? '' : 'none';
    }

    // 2. Floating Facebook Messenger-style Single Bubble
    const wrapper = document.getElementById('note-messenger-wrapper');
    const activePanel = document.querySelector('.panel.active');
    const isNotepadPanel = activePanel && activePanel.id === 'panel-notepad';

    if (wrapper) {
      // Show floating bubble ONLY if notes exist (count > 0) AND user is not on full Notepad panel
      if (count > 0 && !isNotepadPanel) {
        wrapper.style.display = 'block';
      } else {
        wrapper.style.display = 'none';
        if (window.closeNotesBubblePopup) window.closeNotesBubblePopup();
      }
    }

    const bubbleStack = document.getElementById('note-bubble-stack');
    if (bubbleStack) {
      bubbleStack.setAttribute('title', `${count} saved note${count !== 1 ? 's' : ''} — click to view or add notes`);
    }

    // Number badge on the single bubble
    const bubbleBadge = document.getElementById('note-bubble-badge');
    if (bubbleBadge) {
      bubbleBadge.textContent = count > 99 ? '99+' : count;
      bubbleBadge.style.display = 'flex';
    }

    // Populate Messenger popup card with notes
    const popupSubtitle = document.getElementById('note-popup-subtitle');
    if (popupSubtitle) {
      popupSubtitle.textContent = count === 1 ? '1 saved note' : `${count} saved notes`;
    }

    const popupBody = document.getElementById('note-popup-body');
    if (popupBody) {
      if (notes.length === 0) {
        popupBody.innerHTML = `
          <div style="padding: 24px 12px; text-align: center; color: var(--text-muted); font-size: 0.85rem;">
            No notes yet. Type a note above and click Add Note!
          </div>
        `;
      } else {
        popupBody.innerHTML = notes.map(note => {
          const colorObj = NOTE_COLORS.find(c => c.id === note.color) || NOTE_COLORS[0];
          const date = new Date(note.createdAt);
          const dateStr = date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
          const timeStr = date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
          const safeText = (notepad.escapeHtml ? notepad.escapeHtml(note.text || '') : (note.text || ''))
            .replace(/</g, '&lt;').replace(/>/g, '&gt;');

          return `
            <div class="note-popup-item" onclick="if(window.app && app.ui){app.ui.switchTab('notepad');} window.closeNotesBubblePopup();" title="Click to open this note in Notepad">
              <div class="note-popup-item-accent" style="background: ${colorObj.hex}"></div>
              <div class="note-popup-item-content">
                <div class="note-popup-item-header">
                  <div style="display:flex; align-items:center; gap:6px; overflow:hidden;">
                    <span class="note-popup-item-date">${dateStr} &bull; ${timeStr}</span>
                    ${note.urgent ? `
                      <span class="note-popup-item-urgent ${note.urgentReadAt ? 'is-read' : ''}">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                        ${note.urgentReadAt ? 'Urgent • Read' : 'Urgent'}
                      </span>
                    ` : ''}
                    ${note.pinned ? `
                      <span class="note-popup-item-pinned">
                        <svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 2a1 1 0 0 0-.72.31l-3.52 3.74-3.87-.8a1 1 0 0 0-.99.37L4.34 9.3a1 1 0 0 0 .2 1.38l3.2 2.5-3.43 3.43a1 1 0 0 0 0 1.41 1 1 0 0 0 1.41 0l3.43-3.43 2.5 3.2a1 1 0 0 0 1.38.2l3.68-2.56a1 1 0 0 0 .37-.99l-.8-3.87 3.74-3.52A1 1 0 0 0 20.33 6l-2.4-3.54A1 1 0 0 0 16 2z"/></svg>
                        Pinned
                      </span>
                    ` : ''}
                  </div>
                  <div class="note-popup-item-actions">
                    <button type="button" class="note-popup-del-btn note-popup-urgent-btn ${note.urgent ? 'is-active' : ''}" title="${note.urgent ? 'Remove urgent mark' : 'Mark as urgent (shows on Home until read)'}" onclick="event.stopPropagation(); window.notepadModule.toggleUrgent('${note.id}')">
                      <svg viewBox="0 0 24 24" fill="${note.urgent ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                    </button>
                    <button type="button" class="note-popup-del-btn" title="Delete note" onclick="event.stopPropagation(); window.deleteNoteFromPopup('${note.id}')">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6"/></svg>
                    </button>
                  </div>
                </div>
                <div class="note-popup-item-text">${safeText}</div>
              </div>
            </div>
          `;
        }).join('');
      }
    }

    // 3. Persistent live bar at the top of the Home (Dashboard) panel
    renderUrgentLiveBar();
  }

  /* ---------- LIVE URGENT NOTES BAR (HOME PAGE TOP) ---------- */

  function renderUrgentLiveBar() {
    const bar = document.getElementById('urgent-notes-bar');
    if (!bar) return;

    const notes = getUnreadUrgentNotes();
    if (!notes.length) {
      bar.style.display = 'none';
      bar.innerHTML = '';
      return;
    }

    const esc = (s) => {
      const d = document.createElement('div');
      d.textContent = (s === null || s === undefined) ? '' : String(s);
      return d.innerHTML;
    };
    const safeId = (id) => String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');

    bar.style.display = '';
    bar.innerHTML = `
      <div class="urgent-live-bar-head">
        <div class="urgent-live-bar-heading">
          <span class="urgent-live-pulse"></span>
          <span class="urgent-live-bar-title">Urgent Notes</span>
          <span class="urgent-live-bar-count">${notes.length} unread</span>
        </div>
        <div class="urgent-live-bar-head-actions">
          <button type="button" class="urgent-live-bar-link" onclick="if(window.app&&app.ui){app.ui.switchTab('notepad');}">Open Notepad</button>
          ${notes.length > 1 ? '<button type="button" class="urgent-live-bar-all" onclick="window.notepadModule.markAllUrgentRead()">Mark all as read</button>' : ''}
        </div>
      </div>
      <div class="urgent-live-bar-list">
        ${notes.map(n => `
          <div class="urgent-live-item" data-id="${esc(n.id)}">
            <div class="urgent-live-item-main">
              <span class="urgent-live-item-text">${esc(n.text || '')}</span>
              <span class="urgent-live-item-time">${esc(formatNoteStamp(n))}</span>
            </div>
            <button type="button" class="urgent-live-read-btn" onclick="window.notepadModule.markUrgentRead('${safeId(n.id)}')">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
              <span>Mark as Read</span>
            </button>
          </div>
        `).join('')}
      </div>
    `;
  }

  /* ---------- QUICK ADD & DELETE NOTE DIRECTLY FROM POPUP ---------- */

  window.addNoteFromPopup = function() {
    const input = document.getElementById('note-popup-input');
    if (!input) return;
    const text = input.value.trim();
    if (!text) {
      input.focus();
      return;
    }

    const activeColorEl = document.querySelector('.note-popup-color-dot.active');
    const color = activeColorEl ? activeColorEl.dataset.color : 'teal';
    const popupUrgentToggle = document.getElementById('note-popup-urgent-toggle');
    const urgent = !!(popupUrgentToggle && popupUrgentToggle.classList.contains('active'));
    const nowIso = new Date().toISOString();

    const newNote = {
      id: generateId(),
      text: text,
      color: color,
      urgent: urgent,
      urgentAt: urgent ? nowIso : null,
      urgentReadAt: null,
      pinned: false,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    if (!Array.isArray(notepad.notes)) notepad.notes = [];
    notepad.notes.unshift(newNote);
    saveNotes(notepad.notes);
    input.value = '';
    if (popupUrgentToggle) popupUrgentToggle.classList.remove('active');

    notepad.render();

    // New notes are inserted at the top of the preview list; make sure the
    // user actually sees the note they just added even if the list was
    // scrolled down.
    const popupBody = document.getElementById('note-popup-body');
    if (popupBody) popupBody.scrollTop = 0;

    if (window.app && app.ui && app.ui.showToast) {
      app.ui.showToast('Note saved!');
    }
  };

  window.deleteNoteFromPopup = function(id) {
    if (!id) return;
    if (!confirm('Are you sure you want to delete this note?')) return;
    if (!Array.isArray(notepad.notes)) notepad.notes = [];
    const note = notepad.notes.find(n => n.id === id);
    if (note) {
      note.deleted = true;
      note.updatedAt = new Date().toISOString();
    } else {
      notepad.notes = notepad.notes.filter(n => n.id !== id);
    }
    saveNotes(notepad.notes);
    if (notepad.editingId === id) notepad.resetForm();
    notepad.render();
    if (window.app && app.ui && app.ui.showToast) {
      app.ui.showToast('Note deleted.');
    }
  };

  function bindPopupEvents() {
    // Urgent toggle in popup quick-add
    const popupUrgentToggle = document.getElementById('note-popup-urgent-toggle');
    if (popupUrgentToggle) {
      popupUrgentToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        popupUrgentToggle.classList.toggle('active');
      });
    }

    // Color swatches in popup
    const popupColors = document.querySelectorAll('.note-popup-color-dot');
    popupColors.forEach(dot => {
      dot.addEventListener('click', (e) => {
        e.stopPropagation();
        popupColors.forEach(d => d.classList.remove('active'));
        dot.classList.add('active');
      });
    });

    // Enter key to quickly save note in popup
    const popupInput = document.getElementById('note-popup-input');
    if (popupInput) {
      popupInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          window.addNoteFromPopup();
        }
      });
    }
  }

  window.toggleNotesBubblePopup = function(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const popup = document.getElementById('note-bubble-popup');
    if (!popup) return;
    const isHidden = popup.style.display === 'none' || !popup.style.display;
    popup.style.display = isHidden ? 'flex' : 'none';

    if (isHidden) {
      setTimeout(() => {
        const input = document.getElementById('note-popup-input');
        if (input) input.focus();
      }, 50);
    }
  };

  window.closeNotesBubblePopup = function() {
    const popup = document.getElementById('note-bubble-popup');
    if (popup) popup.style.display = 'none';
  };

  // Close popup when clicking outside the bubble or popup
  document.addEventListener('click', function(e) {
    const wrapper = document.getElementById('note-messenger-wrapper');
    if (wrapper && !wrapper.contains(e.target)) {
      window.closeNotesBubblePopup();
    }
  });

  window.updateNotepadNotificationBadge = updateNotepadNotificationBadge;
  window.renderUrgentLiveBar = renderUrgentLiveBar;

  /* ---------- EXPOSE & AUTO-INIT ---------- */
  window.notepadModule = notepad;

  // Immediate badge sync from localStorage even before full DOM load
  try { updateNotepadNotificationBadge(); } catch (_) {}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      notepad.init();
      bindPopupEvents();
      updateNotepadNotificationBadge();
    });
  } else {
    setTimeout(() => {
      notepad.init();
      bindPopupEvents();
      updateNotepadNotificationBadge();
    }, 0);
  }
})();
