/* ==========================================================================
 * MODULE 6: App — Điều phối toàn bộ sự kiện, đa kho gốc & thư mục dự án
 * ========================================================================== */
const App = {
  state: {
    config: { schema_version: 2, folders: [], presets: [] },
    papers: [],
    conflicts: [],
    workspaces: [],
    activeWorkspaceName: '',
    selectedPaperId: null,
    editingPaperId: null,
    deletingPaperId: null,
    editingFolderId: null,
    selectedFolderColor: '#2563eb',
    selectedPdfFile: null,
    checkedIds: new Set(),
    view: 'list',
    matrixPresetId: '',
    matrixSort: { key: null, dir: 'asc' },
    peekTab: 'note',
    paramFilterOpen: false,
    presetDraft: null,
    presetTab: '',
    batchQueue: [],
    batchScanning: false,
    batchAbortScan: false,
    batchSaving: false,
    offlineReadOnly: false,
    offlineSavedAt: '',
    sessionExpired: false,
    readerOpen: false,
    readerPaperId: null,
    readerBlobUrl: '',
    readerExt: '',
    readerZoom: 1,
    readerFull: false,
    filters: {
      folder: 'all',
      docType: 'all',
      search: '',
      status: 'all',
      tag: null,
      yearFrom: null,
      yearTo: null,
      sortBy: 'updated_desc',
      paramRanges: []
    }
  },

  _metaQueue: Promise.resolve(),

  deferredInstallPrompt: null,
  gdriveFoldersCache: [],
  pendingCloudWorkspace: null,

  init: async function () {
    document.getElementById('deviceLabel').textContent = AppUtils.getDeviceId();
    try {
      this.state.view = localStorage.getItem('rh_view') === 'matrix' ? 'matrix' : 'list';
      this.state.matrixPresetId = localStorage.getItem('rh_matrix_preset') || '';
    } catch {}

    GDriveCloud.restoreSession();
    this.initPwa();

    const localOk = DriveStorage.isLocalAllowed();
    document.getElementById('btnPickFolder').classList.toggle('hidden', !localOk);
    document.getElementById('btnAddNewWorkspace').classList.toggle('hidden', !localOk);
    await this.refreshSavedWorkspacesUI();
    this.bindEvents();
    this.bindReaderEvents();
    this.startSessionAndNetworkMonitor();

    window.addEventListener('beforeunload', (e) => {
      if (NoteEditor.isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  },

  initPwa: function () {
    // Đăng ký Service Worker để hoạt động như PWA cài đặt trên PC & iPad
    const canSw = 'serviceWorker' in navigator && (
      location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1'
    );
    if (canSw) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    // Bắt sự kiện cài đặt PWA trên Chrome / Edge (PC & Android)
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      document.getElementById('btnInstallPwa').classList.remove('hidden');
    });
    window.addEventListener('appinstalled', () => {
      this.deferredInstallPrompt = null;
      document.getElementById('btnInstallPwa').classList.add('hidden');
      this.showToast('Đã cài đặt Research Hub thành ứng dụng trên thiết bị.', 'success');
    });

    // Gợi ý cài đặt trên iPad/iOS Safari nếu chưa chạy ở chế độ App độc lập
    const ua = navigator.userAgent || '';
    const isIpadOrIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isIpadOrIos && !isStandalone) {
      document.getElementById('iosInstallHint').classList.remove('hidden');
    }
  },

  refreshSavedWorkspacesUI: async function () {
    this.state.workspaces = await DriveStorage.getSavedWorkspaces();

    const cachedKeys = await OfflineCache.listCachedKeys();

    // 1. Màn hình Welcome
    const welcomeWrap = document.getElementById('welcomeRecentWrap');
    const welcomeList = document.getElementById('welcomeRecentList');
    if (this.state.workspaces.length > 0) {
      welcomeWrap.classList.remove('hidden');
      welcomeList.innerHTML = this.state.workspaces.map(ws => {
        const isCloud = ws.kind === 'gdrive';
        const hasCache = cachedKeys.has(ws.key);
        const goText = (isCloud && navigator.onLine === false && hasCache) ? 'Xem đệm' : 'Mở';
        return `
        <button type="button" class="welcome-ws" data-welcome-ws="${AppUtils.escapeHtml(ws.key)}">
          ${AppUtils.icon(isCloud ? 'cloud' : 'folder')}
          <span class="welcome-ws-name">${AppUtils.escapeHtml(ws.name)}</span>
          <span class="ws-mode-pill ${isCloud ? '' : 'local'}">${isCloud ? 'Drive' : 'PC'}</span>
          ${hasCache ? '<span class="ws-cache-pill" title="Có bản đệm đọc ngoại tuyến trên thiết bị này">Đệm offline</span>' : ''}
          <span class="welcome-ws-date">${ws.lastOpened ? ws.lastOpened.slice(0, 10) : ''}</span>
          <span class="welcome-ws-go">${goText}</span>
        </button>
      `;
      }).join('');

      welcomeList.querySelectorAll('[data-welcome-ws]').forEach(btn => {
        btn.addEventListener('click', () => this.switchWorkspaceByKey(btn.dataset.welcomeWs));
      });
    } else {
      welcomeWrap.classList.add('hidden');
    }
    document.getElementById('pickFolderLabel').textContent =
      this.state.workspaces.length > 0 ? 'Chọn thư mục kho khác' : 'Chọn thư mục kho trên Google Drive';

    // 2. Dropdown trên Topbar
    const wsListEl = document.getElementById('workspaceList');
    if (this.state.workspaces.length === 0) {
      wsListEl.innerHTML = '<div class="muted-note" style="padding:6px 8px 8px;">Chưa có kho nào được lưu.</div>';
    } else {
      wsListEl.innerHTML = this.state.workspaces.map(ws => {
        const isActive = DriveStorage.activeWorkspaceKey === ws.key;
        const isCloud = ws.kind === 'gdrive';
        return `
          <div class="ws-item ${isActive ? 'active' : ''}" data-ws-key="${AppUtils.escapeHtml(ws.key)}">
            <div class="ws-item-main">
              ${AppUtils.icon(isActive ? 'check' : (isCloud ? 'cloud' : 'folder'))}
              <span class="ws-item-name" title="${AppUtils.escapeHtml(ws.name)}${ws.email ? ' (' + AppUtils.escapeHtml(ws.email) + ')' : ''}">${AppUtils.escapeHtml(ws.name)}</span>
              <span class="ws-mode-pill ${isCloud ? '' : 'local'}">${isCloud ? 'Drive' : 'PC'}</span>
            </div>
            ${isActive ? '<span class="ws-item-meta">Đang mở</span>' : `<button type="button" class="ws-remove-btn" data-ws-remove="${AppUtils.escapeHtml(ws.key)}" title="Gỡ khỏi danh sách (dữ liệu trên Drive giữ nguyên)" aria-label="Gỡ ${AppUtils.escapeHtml(ws.name)} khỏi danh sách">${AppUtils.icon('x', 'ic-sm')}</button>`}
          </div>
        `;
      }).join('');

      wsListEl.querySelectorAll('.ws-item').forEach(el => {
        el.addEventListener('click', (e) => {
          if (e.target.closest('[data-ws-remove]')) return;
          document.getElementById('workspaceDropdown').classList.add('hidden');
          if (el.dataset.wsKey !== DriveStorage.activeWorkspaceKey) {
            this.switchWorkspaceByKey(el.dataset.wsKey);
          }
        });
      });

      wsListEl.querySelectorAll('[data-ws-remove]').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await DriveStorage.removeSavedWorkspace(btn.dataset.wsRemove);
          await OfflineCache.clearWorkspace(btn.dataset.wsRemove);
          await this.refreshSavedWorkspacesUI();
          this.showToast('Đã gỡ khỏi danh sách kho nhanh và xóa bản đệm của kho này trên máy (dữ liệu Drive vẫn nguyên vẹn).', '');
        });
      });
    }
  },

  bindOfflineCacheControls: function () {
    const chk = document.getElementById('chkOfflineCache');
    chk.checked = OfflineCache.isEnabled();
    chk.addEventListener('change', async () => {
      OfflineCache.setEnabled(chk.checked);
      if (!chk.checked) {
        try { await OfflineCache.clearAll(false); } catch {}
        await this.refreshSavedWorkspacesUI();
        this.showToast('Đã tắt bản đệm xem offline và xóa bản đệm cũ trên thiết bị này.', '');
      } else {
        this.showToast('Đã bật bản đệm: lần đồng bộ tới sẽ lưu danh mục để xem khi mất mạng.', 'success');
      }
    });
    const chkLookup = document.getElementById('chkAutoExternalLookup');
    if (chkLookup) {
      chkLookup.checked = AppUtils.isAutoExternalLookupEnabled();
      chkLookup.addEventListener('change', () => {
        AppUtils.setAutoExternalLookupEnabled(chkLookup.checked);
        const batchChk = document.getElementById('batchChkOnlineLookup');
        if (batchChk) batchChk.checked = chkLookup.checked;
        this.showToast(
          chkLookup.checked
            ? 'Đã bật tự động tra Crossref / Open Library khi quét tệp hoặc dán DOI.'
            : 'Chế độ riêng tư: chỉ quét tệp cục bộ trên thiết bị, không tự gửi DOI/ISBN ra ngoài.',
          ''
        );
      });
    }
    document.getElementById('btnClearOfflineCache').addEventListener('click', async () => {
      const drafts = await OfflineCache.countDrafts();
      if (drafts && !confirm(`Có ${drafts} bản nháp ghi chú CHƯA lưu lên kho. Xóa luôn cả bản nháp?`)) return;
      try {
        await OfflineCache.clearAll(true);
        this.showToast('Đã xóa toàn bộ bản đệm và bản nháp của Research Hub trên máy này.', 'success');
      } catch (e) {
        this.showToast('Không xóa được bộ đệm: ' + e.message, 'error');
      }
      await this.refreshSavedWorkspacesUI();
    });
  },

  bindEvents: function () {
    this.bindOfflineCacheControls();
    // Kết nối / chuyển kho gốc
    document.getElementById('btnPickFolder').addEventListener('click', () => this.connectNewWorkspace());
    document.getElementById('btnAddNewWorkspace').addEventListener('click', () => {
      document.getElementById('workspaceDropdown').classList.add('hidden');
      this.connectNewWorkspace();
    });

    const wsBtn = document.getElementById('btnWorkspaceSwitcher');
    const wsDrop = document.getElementById('workspaceDropdown');
    wsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('btnCloudSignOutDrop').classList.toggle('hidden', !GDriveCloud.isSignedIn());
      wsDrop.classList.toggle('hidden');
      wsBtn.setAttribute('aria-expanded', String(!wsDrop.classList.contains('hidden')));
    });

    document.getElementById('btnConnectGDrive').addEventListener('click', () => this.openGDriveModal(null));
    document.getElementById('btnOpenCloudModalFromDrop').addEventListener('click', () => {
      wsDrop.classList.add('hidden');
      this.openGDriveModal(null);
    });
    document.getElementById('btnCloudSignOutDrop').addEventListener('click', async () => {
      wsDrop.classList.add('hidden');
      await this.handleGDriveSignOut();
    });
    document.getElementById('btnInstallPwa').addEventListener('click', async () => {
      if (!this.deferredInstallPrompt) return;
      this.deferredInstallPrompt.prompt();
      try { await this.deferredInstallPrompt.userChoice; } catch {}
      this.deferredInstallPrompt = null;
      document.getElementById('btnInstallPwa').classList.add('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.workspace-switcher')) {
        wsDrop.classList.add('hidden');
        wsBtn.setAttribute('aria-expanded', 'false');
      }
    });

    // Topbar controls
    // Màn hình rộng: ẩn/hiện cột lọc. Màn hình hẹp (≤ 860px): mở cột lọc dạng ngăn trượt.
    const narrowMq = window.matchMedia('(max-width: 860px)');
    document.getElementById('btnToggleSidebar').addEventListener('click', () => {
      const sb = document.getElementById('sidebar');
      if (narrowMq.matches) {
        sb.classList.remove('collapsed');
        sb.classList.toggle('open');
      } else {
        sb.classList.remove('open');
        sb.classList.toggle('collapsed');
      }
    });
    document.getElementById('sidebarBackdrop').addEventListener('click', () => {
      document.getElementById('sidebar').classList.remove('open');
    });

    document.getElementById('btnTheme').addEventListener('click', () => this.toggleTheme());
    this.syncThemeIcon();
    this.bindKeyboard();

    document.getElementById('btnRescan').addEventListener('click', async () => {
      await NoteEditor.flushIfDirty();
      await this.reloadWorkspace(true);
    });

    document.getElementById('btnDeviceName').addEventListener('click', () => {
      const input = prompt('Đặt tên định danh cho máy tính này (không dấu, không khoảng trắng):', AppUtils.getDeviceId());
      if (input !== null) {
        document.getElementById('deviceLabel').textContent = AppUtils.setDeviceId(input);
        this.showToast('Đã cập nhật tên thiết bị.', 'success');
      }
    });

    document.getElementById('btnDismissConflict').addEventListener('click', () => {
      document.getElementById('conflictBanner').classList.add('hidden');
    });

    // Bộ lọc (v6.6.3: debounce để tránh vẽ lại toàn bộ bảng & sidebar ở mỗi phím gõ)
    let filterTimer = null;
    const scheduleFilterRender = (ms) => {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(() => this.renderAll(), ms);
    };
    document.getElementById('searchInput').addEventListener('input', (e) => {
      this.state.filters.search = e.target.value.trim().toLowerCase();
      scheduleFilterRender(150);
    });
    document.getElementById('yearFrom').addEventListener('input', (e) => {
      this.state.filters.yearFrom = e.target.value ? Number(e.target.value) : null;
      scheduleFilterRender(200);
    });
    document.getElementById('yearTo').addEventListener('input', (e) => {
      this.state.filters.yearTo = e.target.value ? Number(e.target.value) : null;
      scheduleFilterRender(200);
    });
    document.getElementById('sortSelect').addEventListener('change', (e) => {
      this.state.filters.sortBy = e.target.value;
      this.renderAll();
    });
    document.getElementById('btnClearFilters').addEventListener('click', () => {
      this.state.filters = { folder: 'all', docType: 'all', search: '', status: 'all', tag: null, yearFrom: null, yearTo: null, sortBy: 'updated_desc', paramRanges: [] };
      document.getElementById('searchInput').value = '';
      document.getElementById('yearFrom').value = '';
      document.getElementById('yearTo').value = '';
      document.getElementById('sortSelect').value = 'updated_desc';
      this.renderAll();
    });

    // Quick Peek drawer
    document.getElementById('btnClosePeek').addEventListener('click', async () => {
      await NoteEditor.flushIfDirty();
      this.state.selectedPaperId = null;
      LibraryUI.renderQuickPeek(null);
      this.renderAll();
    });

    document.getElementById('btnExpandPeek').addEventListener('click', () => {
      document.getElementById('quickPeek').classList.toggle('expanded');
    });

    // Checkbox tổng & Thanh thao tác hàng loạt
    document.getElementById('checkAll').addEventListener('change', (e) => {
      const filtered = this.getFilteredPapers();
      if (e.target.checked) {
        filtered.forEach(p => this.state.checkedIds.add(p.id));
      } else {
        filtered.forEach(p => this.state.checkedIds.delete(p.id));
      }
      this.renderAll();
    });

    document.getElementById('btnBulkClear').addEventListener('click', () => {
      this.state.checkedIds.clear();
      document.getElementById('checkAll').checked = false;
      this.renderAll();
    });

    document.getElementById('btnBulkAssignFolder').addEventListener('click', () => this.applyBulkFolder(true));
    document.getElementById('btnBulkRemoveFolder').addEventListener('click', () => this.applyBulkFolder(false));
    document.getElementById('btnBulkExportBib').addEventListener('click', () => this.exportCitationsSelected('bib'));
    document.getElementById('btnBulkExportRis').addEventListener('click', () => this.exportCitationsSelected('ris'));
    document.getElementById('btnExportBib').addEventListener('click', () => this.exportCitationsFiltered('bib'));
    document.getElementById('btnExportRis').addEventListener('click', () => this.exportCitationsFiltered('ris'));

    // Nút tạo nhanh thư mục gợi ý (nếu có trong giao diện)
    document.querySelectorAll('[data-seed-folder]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await this.createFolderDirect(btn.dataset.seedFolder, btn.dataset.seedColor);
      });
    });

    this.bindFolderModal();
    this.bindAddPaperModal();
    this.bindBatchModal();
    this.bindGDriveModal();
    this.bindDeleteModal();
    this.bindMatrixControls();
    this.bindPresetModal();
  },

  /* ---------- NỀN SÁNG / TỐI & PHÍM TẮT ---------- */
  toggleTheme: function () {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('rh_theme', next); } catch {}
    this.syncThemeIcon();
  },

  syncThemeIcon: function () {
    const dark = document.documentElement.dataset.theme === 'dark';
    document.getElementById('themeIconUse').setAttribute('href', dark ? '#i-sun' : '#i-moon');
    const label = dark ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối';
    const btn = document.getElementById('btnTheme');
    btn.title = label;
    btn.setAttribute('aria-label', label);
  },

  bindKeyboard: function () {
    const cancelBtnOf = { deleteModal: 'btnCancelDelete', folderModal: 'btnCancelFolderModal', addPaperModal: 'btnCancelModal', presetModal: 'btnCancelPreset', batchImportModal: 'btnCancelBatch', gdriveModal: 'btnCancelGDrive' };
    document.addEventListener('keydown', (e) => {
      const t = e.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

      // Enter / Space trên phần tử role="button" không phải <button> (mục lọc, thẻ, vùng thả PDF)
      if ((e.key === 'Enter' || e.key === ' ') && t && t.getAttribute && t.getAttribute('role') === 'button' && t.tagName !== 'BUTTON') {
        e.preventDefault();
        t.click();
        return;
      }
      // Enter trên một dòng bài báo → mở ngăn xem nhanh
      if (e.key === 'Enter' && t && t.classList && t.classList.contains('paper-row')) {
        e.preventDefault();
        this.openQuickPeek(t.dataset.id);
        return;
      }
      // Ctrl+F khi đang đọc PDF bằng PDF.js → mở thanh tìm chữ trong PDF
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && this.state.readerOpen && PdfJsReader.isActive()) {
        e.preventDefault();
        this.openReaderFindBar();
        return;
      }
      // Phím / → tìm kiếm
      if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const search = document.getElementById('searchInput');
        if (!search.disabled) {
          e.preventDefault();
          search.focus();
          search.select();
        }
        return;
      }
      if (e.key === 'Escape') {
        const openModal = Object.keys(cancelBtnOf).find(id => !document.getElementById(id).classList.contains('hidden'));
        if (openModal) {
          document.getElementById(cancelBtnOf[openModal]).click();
          return;
        }
        const drop = document.getElementById('workspaceDropdown');
        if (!drop.classList.contains('hidden')) {
          drop.classList.add('hidden');
          document.getElementById('btnWorkspaceSwitcher').setAttribute('aria-expanded', 'false');
          return;
        }
        const sb = document.getElementById('sidebar');
        if (sb.classList.contains('open')) {
          sb.classList.remove('open');
          return;
        }
        if (!typing && this.state.readerOpen) {
          this.closeReader();
          return;
        }
        if (!typing && this.state.selectedPaperId) document.getElementById('btnClosePeek').click();
      }
    });
  },

  /* ---------- v6: HÀNG ĐỢI GHI METADATA ---------- */
  /** Mọi thay đổi meta (thông số, trạng thái, thư mục) chạy lần lượt, luôn đọc bản mới nhất trong state */
  saveMetaQueued: function (paperId, mutate) {
    const run = async () => {
      while (NoteEditor.isSaving) await new Promise(r => setTimeout(r, 60));
      const idx = this.state.papers.findIndex(p => p.id === paperId);
      if (idx === -1) throw new Error('Không tìm thấy bài báo.');
      const cur = this.state.papers[idx];
      const draft = {
        ...cur,
        params: { ...(cur.params || {}) },
        folders: [...(cur.folders || [])],
        highlights: Array.isArray(cur.highlights) ? JSON.parse(JSON.stringify(cur.highlights)) : []
      };
      mutate(draft);
      const saved = await DriveStorage.savePaperMeta(draft, null, false);
      const j = this.state.papers.findIndex(p => p.id === paperId);
      if (j !== -1) this.state.papers[j] = saved;
      if (NoteEditor.currentPaper && NoteEditor.currentPaper.id === paperId) NoteEditor.currentPaper = saved;
      this.scheduleSnapshotRefresh();
      const revEl = document.getElementById('peekRevLabel');
      if (revEl && this.state.selectedPaperId === paperId && saved.sync) {
        revEl.textContent = `Rev ${saved.sync.revision}, lưu trên ${saved.sync.updated_by}`;
      }
      return saved;
    };
    const job = this._metaQueue.then(run, run);
    this._metaQueue = job.catch(() => {});
    return job;
  },

  _snapTimer: null,
  scheduleSnapshotRefresh: function () {
    clearTimeout(this._snapTimer);
    this._snapTimer = setTimeout(() => {
      if (DriveStorage.activeWorkspaceKey && !this.state.offlineReadOnly && OfflineCache.isEnabled()) {
        OfflineCache.saveSnapshot(DriveStorage.activeWorkspaceKey, {
          name: this.state.activeWorkspaceName,
          kind: DriveStorage.mode,
          config: this.state.config,
          papers: this.state.papers
        });
      }
    }, 800);
  },

  /** Ghi một ô thông số; chuỗi rỗng = xóa ô. Trả về false nếu không có gì thay đổi. */
  updatePaperParam: async function (paperId, key, rawText, evidence) {
    const paper = this.state.papers.find(p => p.id === paperId);
    if (!paper) return false;
    const prev = (paper.params || {})[key];
    const newDisplay = String(rawText || '').trim();
    const newEv = String(evidence === undefined ? (prev ? prev.evidence : '') : evidence).trim();
    if ((prev ? prev.display : '') === newDisplay && (prev ? (prev.evidence || '') : '') === (newDisplay ? newEv : '')) return false;
    const col = ParamSchema.allColumnsByKey(this.state.config).get(key) || { key, type: 'text', unit: '' };
    try {
      await this.saveMetaQueued(paperId, d => {
        const entry = ParamSchema.buildEntry(col, newDisplay, newEv, d.params[key]);
        if (entry) d.params[key] = entry; else delete d.params[key];
      });
      return true;
    } catch (err) {
      if (err && err.code === 'GDRIVE_AUTH_EXPIRED') {
        this.handleAuthExpired();
        return false;
      }
      this.showToast('Chưa lưu được thông số: ' + err.message, 'error');
      return false;
    }
  },

  /* ---------- v6: TAB GHI CHÚ / THÔNG SỐ TRONG NGĂN XEM NHANH ---------- */
  setupPeekTabs: function (paperId) {
    const tabs = document.querySelectorAll('#peekContent [data-peek-tab]');
    tabs.forEach(btn => btn.addEventListener('click', () => {
      this.state.peekTab = btn.dataset.peekTab;
      this.applyPeekTab();
    }));
    const paper = this.state.papers.find(p => p.id === paperId);
    if (paper) {
      this.renderPeekParams(paper);
      if (this.renderPeekHighlights) this.renderPeekHighlights(paper);
    }
    this.applyPeekTab();
  },

  applyPeekTab: function () {
    const tab = this.state.peekTab;
    document.querySelectorAll('#peekContent [data-peek-tab]').forEach(b => {
      const on = b.dataset.peekTab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    const noteMount = document.getElementById('peekNoteMount');
    const hlMount = document.getElementById('peekHighlightsMount');
    const paramMount = document.getElementById('peekParamsMount');
    if (noteMount) noteMount.style.display = tab === 'note' ? 'flex' : 'none';
    if (hlMount) hlMount.classList.toggle('hidden', tab !== 'highlights');
    if (paramMount) paramMount.classList.toggle('hidden', tab !== 'params');
  },

  renderPeekParams: function (paper, presetIdOverride) {
    const mount = document.getElementById('peekParamsMount');
    if (!mount) return;
    const config = this.state.config;
    const selectable = ParamSchema.getSelectable(config);
    const presetId = presetIdOverride || mount.dataset.presetId && mount.dataset.paperId === paper.id && mount.dataset.presetId
      || ParamSchema.suggestPresetId(config, paper, this.state.matrixPresetId);
    mount.dataset.presetId = presetId;
    mount.dataset.paperId = paper.id;
    const cols = ParamSchema.columnsFor(config, presetId, { paper });
    const params = paper.params || {};
    const filled = cols.filter(c => params[c.key]).length;
    const countEl = document.getElementById('peekParamCount');
    if (countEl) countEl.textContent = `${filled}/${cols.length}`;

    const groups = [];
    cols.forEach(c => {
      const last = groups[groups.length - 1];
      if (last && last.name === c.group) last.cols.push(c);
      else groups.push({ name: c.group || 'Khác', cols: [c] });
    });

    const esc = AppUtils.escapeHtml.bind(AppUtils);
    const parsedHint = (c, e) => {
      if (!ParamSchema.isNumeric(c) || !e) return '';
      if (e.value === null || e.value === undefined) return '<div class="parsed warn">Không đọc được số — lưu dạng chữ, sẽ không lọc/sắp xếp được.</div>';
      const v = ParamSchema.formatNumber(e.value);
      const vm = c.type === 'range' && Number.isFinite(e.value_max) && e.value_max !== e.value ? ` – ${ParamSchema.formatNumber(e.value_max)}` : '';
      return `<div class="parsed">Dùng để so sánh: ${esc(v + vm)} ${esc(c.unit || '')}</div>`;
    };

    mount.innerHTML = `
      <div class="param-form">
        <div class="param-form-head">
          <select id="peekPresetSelect" aria-label="Bộ cột">
            ${selectable.map(p => `<option value="${esc(p.id)}" ${p.id === presetId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
          <span class="muted-note">Tự lưu khi rời ô · ghi trang/hình ở ô nguồn</span>
        </div>
        ${groups.map(g => `
          <fieldset class="param-group">
            <legend>${esc(g.name)}</legend>
            ${g.cols.map(c => {
              const e = params[c.key];
              const listId = c.type === 'enum' ? `dl_${String(c.key).replace(/[^a-z0-9_]/gi, '_')}` : '';
              return `
              <div class="param-row ${e ? 'filled' : ''}" data-param-row="${esc(c.key)}">
                <label for="pv_${esc(c.key)}"><span>${ParamSchema.labelHtml(c.label)}</span>${c.unit ? `<span class="unit">${esc(c.unit)}</span>` : ''}</label>
                <input class="pv" id="pv_${esc(c.key)}" type="text" value="${e ? esc(e.display) : ''}" placeholder="${esc(c.example || '')}" ${listId ? `list="${listId}"` : ''} autocomplete="off" />
                <div class="param-ev-wrap">
                  <input class="pe" type="text" value="${e ? esc(e.evidence || '') : ''}" placeholder="Nguồn: p.4, Fig. 2" aria-label="Nguồn của ${esc(c.label)}" autocomplete="off" />
                  ${(() => { const pn = e ? AppUtils.extractFirstPageNum(e.evidence) : null; return pn ? `<button type="button" class="md-page-link" data-jump-page="${pn}" title="Mở PDF tại trang ${pn}">p.${pn}</button>` : ''; })()}
                </div>
                ${listId ? `<datalist id="${listId}">${(c.options || []).map(o => `<option value="${esc(o)}"></option>`).join('')}</datalist>` : ''}
                ${parsedHint(c, e)}
              </div>`;
            }).join('')}
          </fieldset>`).join('')}
      </div>`;

    document.getElementById('peekPresetSelect').addEventListener('change', (ev) => {
      this.renderPeekParams(this.state.papers.find(p => p.id === paper.id) || paper, ev.target.value);
    });

    mount.querySelectorAll('[data-jump-page]').forEach(btn => {
      btn.addEventListener('click', () => this.jumpToPaperPage(paper.id, Number(btn.dataset.jumpPage)));
    });

    mount.querySelectorAll('[data-param-row]').forEach(row => {
      const key = row.dataset.paramRow;
      const pv = row.querySelector('.pv');
      const pe = row.querySelector('.pe');
      const commit = async () => {
        const changed = await this.updatePaperParam(paper.id, key, pv.value, pe.value);
        if (!changed) return;
        const fresh = this.state.papers.find(p => p.id === paper.id);
        if (!fresh) return;
        // Cập nhật tại chỗ: không vẽ lại cả form để giữ con trỏ ở ô đang gõ
        const c = ParamSchema.allColumnsByKey(this.state.config).get(key);
        const e = (fresh.params || {})[key];
        row.classList.toggle('filled', Boolean(e));
        const old = row.querySelector('.parsed');
        if (old) old.remove();
        const hint = parsedHint(c, e);
        if (hint) row.insertAdjacentHTML('beforeend', hint);
        const visible = ParamSchema.columnsFor(this.state.config, mount.dataset.presetId, { paper: fresh });
        const cnt = document.getElementById('peekParamCount');
        if (cnt) cnt.textContent = `${visible.filter(x => (fresh.params || {})[x.key]).length}/${visible.length}`;
        if (this.state.view === 'matrix') this.renderMatrix(this.getFilteredPapers());
      };
      pv.addEventListener('change', commit);
      pe.addEventListener('change', () => { if (pv.value.trim()) commit(); });
      [pv, pe].forEach(inp => inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
      }));
    });
  },

  /* ---------- QUẢN LÝ KHO GỐC (WORKSPACE SWITCHER) ---------- */
  connectNewWorkspace: async function () {
    const ok = await NoteEditor.flushIfDirty();
    if (!ok) return;
    try {
      const entry = await DriveStorage.connectNewDirectory();
      await this._onWorkspaceConnected(entry);
    } catch (err) {
      if (err.name !== 'AbortError') this.showToast('Không thể kết nối thư mục: ' + err.message, 'error');
    }
  },

  switchWorkspaceByKey: async function (wsKey) {
    const ok = await NoteEditor.flushIfDirty();
    if (!ok) return;
    const target = this.state.workspaces.find(w => w.key === wsKey);
    if (target && target.kind === 'gdrive' && navigator.onLine === false) {
      const opened = await this.openOfflineSnapshot(wsKey, target);
      if (opened) return;
    }
    if (target && target.kind === 'gdrive' && !GDriveCloud.isSignedIn()) {
      this.openGDriveModal(target);
      return;
    }
    try {
      const entry = await DriveStorage.connectSavedWorkspaceByKey(wsKey);
      await this._onWorkspaceConnected(entry);
    } catch (err) {
      if (err && err.code === 'GDRIVE_AUTH_EXPIRED') {
        this.openGDriveModal(target || null);
        return;
      }
      if (err.name !== 'AbortError') this.showToast('Không mở được kho: ' + err.message, 'error');
    }
  },

  /* ---------- v6.3: KẾT NỐI GOOGLE DRIVE RIÊNG (BYOS) ---------- */
  setGDriveStatus: function (msg, level) {
    const el = document.getElementById('gdriveStatusBox');
    if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
    const iconName = level === 'ok' ? 'check' : (level === 'warn' ? 'alert' : 'info');
    el.className = 'scan-status ' + (level || '');
    el.innerHTML = AppUtils.icon(iconName) + '<span></span>';
    el.lastChild.textContent = msg;
    el.classList.remove('hidden');
  },

  openGDriveModal: async function (pendingWs) {
    this.pendingCloudWorkspace = pendingWs || null;
    const modal = document.getElementById('gdriveModal');
    const cidInput = document.getElementById('inpGDriveClientId');
    const details = document.getElementById('gdriveConfigDetails');
    const savedCid = GDriveCloud.getClientId();
    const savedScope = GDriveCloud.getScope();

    cidInput.value = savedCid;
    document.getElementById('gdriveOriginText').textContent = location.origin || 'https://ten-cua-ban.github.io';
    document.querySelectorAll('input[name="gdriveScope"]').forEach(r => {
      r.checked = (r.value === savedScope);
    });
    details.open = !savedCid;

    this.setGDriveStatus(
      pendingWs ? `Đăng nhập Google để mở lại kho "${pendingWs.name}".` : '',
      pendingWs ? '' : ''
    );

    modal.classList.remove('hidden');
    this.syncGDriveModalState();

    if (GDriveCloud.isSignedIn()) {
      await this.loadGDriveFolderPicker();
    }
  },

  syncGDriveModalState: function () {
    const signedIn = GDriveCloud.isSignedIn();
    document.getElementById('gdriveSignedOutBlock').classList.toggle('hidden', signedIn);
    document.getElementById('gdriveSignedInBlock').classList.toggle('hidden', !signedIn);
    if (signedIn) {
      document.getElementById('gdriveUserEmail').textContent = GDriveCloud.userEmail || 'Đã đăng nhập Google';
    }
  },

  loadGDriveFolderPicker: async function () {
    const listEl = document.getElementById('gdriveFolderList');
    listEl.innerHTML = '<div class="muted-note" style="padding:12px;">Đang tải danh sách thư mục từ Google Drive…</div>';
    try {
      this.gdriveFoldersCache = await GDriveCloud.listMyDriveFolders();
      this.renderGDriveFolderPicker();
    } catch (err) {
      if (err && err.code === 'GDRIVE_AUTH_EXPIRED') {
        this.syncGDriveModalState();
      }
      listEl.innerHTML = `<div class="muted-note" style="padding:12px;color:var(--danger);">${AppUtils.escapeHtml(err.message)}</div>`;
    }
  },

  renderGDriveFolderPicker: function () {
    const listEl = document.getElementById('gdriveFolderList');
    const q = (document.getElementById('inpGDriveFolderSearch').value || '').trim().toLowerCase();
    const folders = (this.gdriveFoldersCache || []).filter(f => !q || f.name.toLowerCase().includes(q));

    if (folders.length === 0) {
      const isLimited = GDriveCloud.getScope().endsWith('drive.file');
      listEl.innerHTML = `<div class="muted-note" style="padding:12px;line-height:1.5;">${
        isLimited
          ? 'Chưa có thư mục kho nào do app tạo ở chế độ riêng tư (drive.file). Nhập tên kho ở ô bên dưới rồi bấm <strong>Tạo &amp; Mở</strong>.'
          : 'Không tìm thấy thư mục khớp từ khóa. Bạn có thể tạo thư mục kho mới ngay bên dưới.'
      }</div>`;
      return;
    }

    listEl.innerHTML = folders.map(f => `
      <button type="button" class="gdrive-folder-item" data-gd-fid="${AppUtils.escapeHtml(f.id)}" data-gd-name="${AppUtils.escapeHtml(f.name)}">
        <span class="gdrive-folder-left">
          ${AppUtils.icon('folder')}
          <span class="gdrive-folder-name">${AppUtils.escapeHtml(f.name)}</span>
          ${f.isVault ? '<span class="gdrive-vault-tag">Kho Research Hub</span>' : ''}
        </span>
        <span class="welcome-ws-go">Mở kho</span>
      </button>
    `).join('');

    listEl.querySelectorAll('[data-gd-fid]').forEach(btn => {
      btn.addEventListener('click', () => this.openSelectedCloudFolder(btn.dataset.gdFid, btn.dataset.gdName));
    });
  },

  openSelectedCloudFolder: async function (folderId, folderName) {
    const ok = await NoteEditor.flushIfDirty();
    if (!ok) return;
    this.setGDriveStatus(`Đang kết nối kho "${folderName}" trên Google Drive…`, '');
    try {
      const entry = await DriveStorage.connectCloudFolder(folderId, folderName);
      document.getElementById('gdriveModal').classList.add('hidden');
      this.pendingCloudWorkspace = null;
      await this._onWorkspaceConnected(entry);
    } catch (err) {
      this.setGDriveStatus('Không mở được kho: ' + err.message, 'warn');
    }
  },

  handleGDriveSignOut: async function () {
    await NoteEditor.flushIfDirty();
    GDriveCloud.signOut();
    this.syncGDriveModalState();
    if (DriveStorage.isCloudMode()) {
      DriveStorage.rootHandle = null;
      DriveStorage.activeWorkspaceKey = null;
      DriveStorage.mode = 'local';
      this.state.papers = [];
      this.state.selectedPaperId = null;
      LibraryUI.renderQuickPeek(null);
      document.getElementById('workspaceLayout').classList.add('hidden');
      document.getElementById('welcomeScreen').classList.remove('hidden');
      document.getElementById('btnWorkspaceSwitcher').classList.add('disconnected');
      document.getElementById('workspaceBadgeText').textContent = 'Chưa kết nối kho';
      document.getElementById('searchInput').disabled = true;
      document.getElementById('btnRescan').disabled = true;
      document.getElementById('btnBatchImport').disabled = true;
      document.getElementById('btnAddPaper').disabled = true;
    }
    try { await OfflineCache.clearAll(false); } catch (e) { console.warn('Không xóa được bản đệm:', e); }
    const drafts = await OfflineCache.countDrafts();
    await this.refreshSavedWorkspacesUI();
    this.showToast(drafts
      ? `Đã đăng xuất và xóa bản đệm xem offline. Còn ${drafts} bản nháp ghi chú chưa lưu được giữ lại — mở lại bài để khôi phục, hoặc bấm "Xóa bộ đệm trên máy này".`
      : 'Đã đăng xuất Google Drive và xóa bản đệm xem offline trên máy này.', '');
  },

  bindGDriveModal: function () {
    const modal = document.getElementById('gdriveModal');
    const close = () => {
      modal.classList.add('hidden');
      this.pendingCloudWorkspace = null;
    };
    document.getElementById('btnCloseGDriveModal').addEventListener('click', close);
    document.getElementById('btnCancelGDrive').addEventListener('click', close);

    document.getElementById('btnGDriveSignIn').addEventListener('click', async () => {
      const cid = document.getElementById('inpGDriveClientId').value.trim();
      const scopeEl = document.querySelector('input[name="gdriveScope"]:checked');
      const scope = scopeEl ? scopeEl.value : 'https://www.googleapis.com/auth/drive';
      const btn = document.getElementById('btnGDriveSignIn');
      btn.disabled = true;
      this.setGDriveStatus('Đang mở cửa sổ đăng nhập Google…', '');
      try {
        await GDriveCloud.signIn(cid, scope, 'select_account');
        document.getElementById('gdriveConfigDetails').open = false;
        this.syncGDriveModalState();
        this.setGDriveStatus(`Đã đăng nhập ${GDriveCloud.userEmail}.`, 'ok');

        if (this.pendingCloudWorkspace) {
          const pw = this.pendingCloudWorkspace;
          await this.openSelectedCloudFolder(pw.folderId, pw.name);
        } else {
          await this.loadGDriveFolderPicker();
        }
      } catch (err) {
        if (err.name !== 'AbortError') this.setGDriveStatus(err.message, 'warn');
        else this.setGDriveStatus('', '');
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('btnGDriveSignOut').addEventListener('click', () => this.handleGDriveSignOut());
    document.getElementById('btnGDriveRefreshFolders').addEventListener('click', () => this.loadGDriveFolderPicker());
    document.getElementById('inpGDriveFolderSearch').addEventListener('input', () => this.renderGDriveFolderPicker());

    document.getElementById('btnGDriveCreateVault').addEventListener('click', async () => {
      const inp = document.getElementById('inpGDriveNewVault');
      const name = inp.value.trim();
      if (!name) {
        this.showToast('Hãy nhập tên thư mục kho mới (VD: Paper).', 'error');
        inp.focus();
        return;
      }
      const btn = document.getElementById('btnGDriveCreateVault');
      btn.disabled = true;
      this.setGDriveStatus(`Đang tạo thư mục "${name}" trong My Drive…`, '');
      try {
        const created = await GDriveCloud.createFolder('root', name);
        inp.value = '';
        await this.openSelectedCloudFolder(created.id, created.name);
      } catch (err) {
        this.setGDriveStatus('Không tạo được thư mục: ' + err.message, 'warn');
      } finally {
        btn.disabled = false;
      }
    });
  },

  _onWorkspaceConnected: async function (entry) {
    this.state.activeWorkspaceName = entry.name;
    this.state.selectedPaperId = null;
    this.state.checkedIds.clear();
    this.state.filters.folder = 'all';
    this.state.filters.docType = 'all';
    this.state.filters.tag = null;
    this.state.offlineReadOnly = false;
    this.state.sessionExpired = false;
    this.closeReader();
    LibraryUI.renderQuickPeek(null);

    const badge = document.getElementById('btnWorkspaceSwitcher');
    badge.classList.remove('disconnected');
    document.getElementById('workspaceBadgeText').textContent =
      entry.kind === 'gdrive' ? `${entry.name} (Drive)` : entry.name;

    document.getElementById('welcomeScreen').classList.add('hidden');
    document.getElementById('workspaceLayout').classList.remove('hidden');
    document.getElementById('searchInput').disabled = false;
    document.getElementById('btnRescan').disabled = false;
    document.getElementById('btnBatchImport').disabled = false;
    document.getElementById('btnAddPaper').disabled = false;

    await this.refreshSavedWorkspacesUI();
    await this.reloadWorkspace(false);
    this.showToast(`Đã kết nối kho "${entry.name}".`, 'success');
  },

  reloadWorkspace: async function (showNotice) {
    // Nếu đang ở chế độ xem đệm ngoại tuyến và vừa có mạng lại → thử kết nối lại kho thật
    if (this.state.offlineReadOnly && DriveStorage.activeWorkspaceKey) {
      if (navigator.onLine === false) {
        this.showToast('Thiết bị vẫn đang ngoại tuyến.', '');
        return;
      }
      if (DriveStorage.isCloudMode() && !GDriveCloud.isSignedIn()) {
        const ok = await this.renewCloudSessionInPlace(false);
        if (!ok) return;
      }
      if (!DriveStorage.rootHandle && DriveStorage.isCloudMode()) {
        const ws = this.state.workspaces.find(w => w.key === DriveStorage.activeWorkspaceKey);
        if (ws && ws.folderId) {
          DriveStorage.rootHandle = GDriveCloud.createDirectoryHandle(ws.folderId, ws.name);
        }
      }
    }

    this.setSyncIndicator('Đang đồng bộ…', '', true);
    try {
      const { config, papers, conflicts } = await DriveStorage.loadAllPapers((done, total) => {
        if (DriveStorage.isCloudMode() && total > 0) {
          this.setSyncIndicator(`Đang tải ${done}/${total}…`, '', true);
        }
      });
      this.state.offlineReadOnly = false;
      this.state.offlineSavedAt = '';
      this.state.sessionExpired = false;
      this.setWorkspaceWriteEnabled(true);

      this.state.config = config;
      if (ParamSchema.ensurePresets(config)) {
        try {
          this.state.config = await DriveStorage.saveConfig(config);
          await DriveStorage.appendSyncLog('INIT_PRESETS', 'config');
        } catch (e) { console.warn('Không ghi được bộ cột mặc định:', e); }
      }
      this.state.papers = papers;
      this.state.conflicts = conflicts;

      // Lưu bản đệm offline vào IndexedDB để iPad/PC vẫn xem được khi mất mạng
      if (DriveStorage.activeWorkspaceKey) {
        OfflineCache.saveSnapshot(DriveStorage.activeWorkspaceKey, {
          name: this.state.activeWorkspaceName,
          kind: DriveStorage.mode,
          config: this.state.config,
          papers
        });
      }

      // Kiểm tra nếu thư mục đang lọc đã bị xóa ở máy khác
      if (this.state.filters.folder !== 'all' && this.state.filters.folder !== '__uncategorized__') {
        if (!config.folders.some(f => f.id === this.state.filters.folder)) {
          this.state.filters.folder = 'all';
        }
      }

      const banner = document.getElementById('conflictBanner');
      if (conflicts.length > 0) {
        document.getElementById('conflictMessage').textContent =
          `Phát hiện ${conflicts.length} file trùng bản sao từ Google Drive: ${conflicts.join(', ')}`;
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }

      this.renderAll();
      this.updateSessionBanner();

      // Nạp lại Quick Peek nếu bài đang chọn vẫn còn
      if (this.state.selectedPaperId) {
        const stillExists = papers.some(p => p.id === this.state.selectedPaperId);
        if (stillExists) {
          await this.openQuickPeek(this.state.selectedPaperId);
        } else {
          this.closeReader();
          this.state.selectedPaperId = null;
          LibraryUI.renderQuickPeek(null);
        }
      }

      if (showNotice) {
        this.showToast(`Đã đồng bộ xong (${papers.length} bài báo, ${config.folders.length} thư mục).`, 'success');
      }
    } catch (err) {
      if (err && err.code === 'GDRIVE_AUTH_EXPIRED') {
        this.handleAuthExpired();
        return;
      }
      // Rơi về bản đệm offline nếu mất mạng ở chế độ Cloud
      if (DriveStorage.isCloudMode() && DriveStorage.activeWorkspaceKey && (navigator.onLine === false || /Failed to fetch|NetworkError|Load failed/i.test(err.message || ''))) {
        const ws = this.state.workspaces.find(w => w.key === DriveStorage.activeWorkspaceKey);
        const fallbackOk = await this.openOfflineSnapshot(DriveStorage.activeWorkspaceKey, ws);
        if (fallbackOk) return;
      }
      this.showToast('Lỗi đọc dữ liệu từ Drive: ' + err.message, 'error');
    } finally {
      this.setSyncIndicator('', '', false);
      this.updateSessionBanner();
    }
  },

  /* ---------- QUẢN LÝ THƯ MỤC DỰ ÁN (FOLDERS) ---------- */
  bindFolderModal: function () {
    const modal = document.getElementById('folderModal');
    const form = document.getElementById('folderForm');
    const close = () => {
      modal.classList.add('hidden');
      form.reset();
      this.state.editingFolderId = null;
    };

    document.getElementById('btnCreateFolder').addEventListener('click', () => this.openFolderModal(null));
    document.getElementById('btnCloseFolderModal').addEventListener('click', close);
    document.getElementById('btnCancelFolderModal').addEventListener('click', close);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('inpFolderName').value.trim();
      if (!name) return;

      const folders = JSON.parse(JSON.stringify(this.state.config.folders || []));
      try {
        if (this.state.editingFolderId) {
          const target = folders.find(f => f.id === this.state.editingFolderId);
          if (target) {
            target.name = name;
            target.color = this.state.selectedFolderColor;
          }
          this.state.config = await DriveStorage.saveConfig({ ...this.state.config, folders });
          await DriveStorage.appendSyncLog('RENAME_FOLDER', this.state.editingFolderId);
          this.showToast(`Đã cập nhật thư mục "${name}".`, 'success');
        } else {
          if (folders.some(f => f.name.toLowerCase() === name.toLowerCase())) {
            this.showToast(`Thư mục "${name}" đã tồn tại.`, 'error');
            return;
          }
          const newId = AppUtils.generateFolderId(name, folders.map(f => f.id));
          folders.push({ id: newId, name, color: this.state.selectedFolderColor });
          this.state.config = await DriveStorage.saveConfig({ ...this.state.config, folders });
          await DriveStorage.appendSyncLog('CREATE_FOLDER', newId);
          this.state.filters.folder = newId;
          this.showToast(`Đã tạo thư mục dự án "${name}".`, 'success');
        }

        close();
        this.renderAll();
        if (this.state.selectedPaperId) await this.openQuickPeek(this.state.selectedPaperId);
      } catch (err) {
        this.showToast(err.message, 'error');
      }
    });
  },

  openFolderModal: function (folderIdToEdit) {
    const modal = document.getElementById('folderModal');
    const nameInp = document.getElementById('inpFolderName');
    const folders = this.state.config.folders || [];

    if (folderIdToEdit) {
      const target = folders.find(f => f.id === folderIdToEdit);
      if (!target) return;
      this.state.editingFolderId = target.id;
      document.getElementById('folderModalTitle').textContent = 'Đổi tên / màu thư mục dự án';
      nameInp.value = target.name;
      this.state.selectedFolderColor = target.color || AppUtils.FOLDER_COLORS[0];
    } else {
      this.state.editingFolderId = null;
      document.getElementById('folderModalTitle').textContent = 'Tạo thư mục dự án mới';
      nameInp.value = '';
      this.state.selectedFolderColor = AppUtils.FOLDER_COLORS[folders.length % AppUtils.FOLDER_COLORS.length];
    }

    const picker = document.getElementById('folderColorPicker');
    picker.innerHTML = AppUtils.FOLDER_COLORS.map(c => `
      <button type="button" class="color-swatch ${c === this.state.selectedFolderColor ? 'selected' : ''}"
        style="background:${c}" data-color="${c}"></button>
    `).join('');
    picker.querySelectorAll('.color-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        this.state.selectedFolderColor = btn.dataset.color;
        picker.querySelectorAll('.color-swatch').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
      });
    });

    modal.classList.remove('hidden');
    setTimeout(() => nameInp.focus(), 30);
  },

  createFolderDirect: async function (name, color) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    const folders = [...(this.state.config.folders || [])];
    const dup = folders.find(f => f.name.toLowerCase() === cleanName.toLowerCase());
    if (dup) return dup;

    const newFolder = {
      id: AppUtils.generateFolderId(cleanName, folders.map(f => f.id)),
      name: cleanName,
      color: color || AppUtils.FOLDER_COLORS[folders.length % AppUtils.FOLDER_COLORS.length]
    };
    folders.push(newFolder);
    try {
      this.state.config = await DriveStorage.saveConfig({ ...this.state.config, folders });
      await DriveStorage.appendSyncLog('CREATE_FOLDER', newFolder.id);
      this.renderAll();
      this.showToast(`Đã tạo thư mục "${cleanName}".`, 'success');
      return newFolder;
    } catch (err) {
      this.showToast(err.message, 'error');
      return null;
    }
  },

  deleteFolderById: async function (folderId) {
    const folders = this.state.config.folders || [];
    const target = folders.find(f => f.id === folderId);
    if (!target) return;

    const ok = confirm(`Xóa thư mục dự án "${target.name}"?\n\nLưu ý: Các bài báo bên trong KHÔNG bị xóa mà chỉ gỡ khỏi thư mục này.`);
    if (!ok) return;

    await NoteEditor.flushIfDirty();

    const nextFolders = folders.filter(f => f.id !== folderId);
    try {
      this.state.config = await DriveStorage.saveConfig({ ...this.state.config, folders: nextFolders });
      await DriveStorage.appendSyncLog('DELETE_FOLDER', folderId);
    } catch (err) {
      this.showToast(err.message, 'error');
      return;
    }

    // Gỡ folderId khỏi metadata các bài đang gắn nhãn thư mục này
    for (let i = 0; i < this.state.papers.length; i++) {
      const p = this.state.papers[i];
      if (Array.isArray(p.folders) && p.folders.includes(folderId)) {
        const updated = { ...p, folders: p.folders.filter(id => id !== folderId) };
        try {
          this.state.papers[i] = await DriveStorage.savePaperMeta(updated, null, false);
        } catch {}
      }
    }

    if (this.state.filters.folder === folderId) this.state.filters.folder = 'all';
    this.renderAll();
    if (this.state.selectedPaperId) await this.openQuickPeek(this.state.selectedPaperId);
    this.showToast(`Đã xóa thư mục "${target.name}" (toàn bộ bài báo vẫn an toàn).`, 'success');
  },

  togglePaperFolder: async function (paperId, folderId) {
    if (this.state.offlineReadOnly) { this.showToast('Đang xem bản đệm ngoại tuyến (chỉ đọc).', ''); return; }
    await NoteEditor.flushIfDirty();
    const idx = this.state.papers.findIndex(p => p.id === paperId);
    if (idx === -1) return;

    const cur = Array.isArray(this.state.papers[idx].folders) ? [...this.state.papers[idx].folders] : [];
    const exists = cur.includes(folderId);
    const nextFolders = exists ? cur.filter(id => id !== folderId) : [...cur, folderId];

    try {
      await this.saveMetaQueued(paperId, d => { d.folders = nextFolders; });
      this.renderAll();
      if (this.state.selectedPaperId === paperId) await this.openQuickPeek(paperId);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  applyBulkFolder: async function (isAdd) {
    const folderId = document.getElementById('bulkFolderSelect').value;
    if (!folderId) {
      this.showToast('Hãy tạo ít nhất 1 thư mục dự án trước.', 'error');
      return;
    }
    await NoteEditor.flushIfDirty();

    let changed = 0;
    for (const pid of Array.from(this.state.checkedIds)) {
      const idx = this.state.papers.findIndex(p => p.id === pid);
      if (idx === -1) continue;
      const cur = Array.isArray(this.state.papers[idx].folders) ? [...this.state.papers[idx].folders] : [];
      let next;
      if (isAdd) {
        if (cur.includes(folderId)) continue;
        next = [...cur, folderId];
      } else {
        if (!cur.includes(folderId)) continue;
        next = cur.filter(id => id !== folderId);
      }
      try {
        this.state.papers[idx] = await DriveStorage.savePaperMeta({ ...this.state.papers[idx], folders: next });
        changed++;
      } catch (err) {
        this.showToast(err.message, 'error');
      }
    }

    this.state.checkedIds.clear();
    document.getElementById('checkAll').checked = false;
    this.renderAll();
    if (this.state.selectedPaperId) await this.openQuickPeek(this.state.selectedPaperId);
    this.showToast(`Đã cập nhật thư mục cho ${changed} bài báo.`, 'success');
  },

  /* ---------- THÊM / SỬA BÀI BÁO & QUÉT PDF ---------- */
  renderModalFolderCheckboxes: function (checkedFolderIds) {
    const container = document.getElementById('modalFolderCheckboxes');
    const folders = this.state.config.folders || [];
    const checkedSet = new Set(checkedFolderIds || []);

    if (folders.length === 0) {
      container.innerHTML = '<span class="muted-note">Chưa có thư mục nào. Nhập tên ở ô dưới để tạo.</span>';
      return;
    }

    container.innerHTML = folders.map(f => `
      <label class="folder-check-label">
        <input type="checkbox" class="modal-folder-cb" value="${AppUtils.escapeHtml(f.id)}" ${checkedSet.has(f.id) ? 'checked' : ''} />
        <span class="folder-dot" style="background:${AppUtils.escapeHtml(f.color)};width:8px;height:8px;"></span>
        <span>${AppUtils.escapeHtml(f.name)}</span>
      </label>
    `).join('');
  },

  setScanStatus: function (msg, level) {
    const el = document.getElementById('pdfScanStatus');
    if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
    // Bỏ emoji đầu câu: mức độ đã thể hiện qua màu và icon
    const clean = String(msg).replace(/^[\u2190-\u2BFF\u{1F300}-\u{1FAFF}\uFE0F\s]+/u, '');
    const iconName = level === 'ok' ? 'check' : (level === 'warn' ? 'alert' : 'info');
    el.className = 'scan-status ' + (level || '');
    el.innerHTML = AppUtils.icon(iconName) + '<span></span>';
    el.lastChild.textContent = clean;
    el.classList.remove('hidden');
  },

  syncModalDocTypeFields: function (docType) {
    const dt = AppUtils.DOC_TYPES[docType] ? docType : 'article';
    document.getElementById('inpDocType').value = dt;
    document.getElementById('rowArticleFields').classList.toggle('hidden', dt !== 'article');
    document.getElementById('rowChapterFields').classList.toggle('hidden', dt !== 'chapter');
    document.getElementById('rowBookPubFields').classList.toggle('hidden', dt !== 'chapter' && dt !== 'book');
    document.getElementById('grpEdition').classList.toggle('hidden', dt !== 'book');
    const rowThesis = document.getElementById('rowThesisFields');
    if (rowThesis) rowThesis.classList.toggle('hidden', dt !== 'thesis');
    document.getElementById('rowPosterFields').classList.toggle('hidden', dt !== 'poster');
    document.getElementById('grpDoi').classList.toggle('hidden', dt === 'poster');
    document.getElementById('grpIsbn').classList.toggle('hidden', dt !== 'chapter' && dt !== 'book');

    const titleLabels = {
      article: 'Tiêu đề bài báo',
      thesis: 'Tiêu đề chuyên khảo học vị',
      chapter: 'Tiêu đề chương sách',
      book: 'Tên cuốn sách',
      poster: 'Tiêu đề poster'
    };
    document.getElementById('lblInpTitle').textContent = titleLabels[dt] || 'Tiêu đề';
  },

  analyzeAndPopulateFromPdf: async function (file, allowOverwrite) {
    this.setScanStatus('Đang quét DOI / ISBN và Metadata bên trong tệp…', '');
    try {
      const localMeta = await PdfMetaExtractor.extractFromFile(file);
      if (allowOverwrite && localMeta.doc_type) {
        this.syncModalDocTypeFields(localMeta.doc_type);
      }

      if (localMeta.isSupportingInfo) {
        const inpTags = document.getElementById('inpTags');
        const curTags = inpTags.value.split(',').map(s => s.trim()).filter(Boolean);
        if (!curTags.some(t => t.toLowerCase() === 'si')) {
          curTags.push('SI');
          inpTags.value = curTags.join(', ');
        }
      }

      const setIfNeeded = (id, val) => {
        if (!val) return;
        const el = document.getElementById(id);
        if (el && (allowOverwrite || !el.value.trim())) el.value = val;
      };

      setIfNeeded('inpTitle', localMeta.title);
      if (localMeta.authors.length > 0) setIfNeeded('inpAuthors', localMeta.authors.join(', '));
      if (localMeta.year) document.getElementById('inpYear').value = localMeta.year;
      setIfNeeded('inpJournal', localMeta.journal);
      if (localMeta.doc_type === 'thesis') {
        if (localMeta.edition) setIfNeeded('inpThesisDegree', localMeta.edition);
        if (localMeta.publisher) setIfNeeded('inpThesisSchool', localMeta.publisher);
      }
      if (localMeta.isbn) setIfNeeded('inpIsbn', localMeta.isbn);

      const autoOnline = AppUtils.isAutoExternalLookupEnabled();

      if (localMeta.doi) {
        document.getElementById('inpDoi').value = localMeta.doi;
        if (!autoOnline) {
          this.setScanStatus(`Đã đọc cục bộ DOI "${localMeta.doi}" (${localMeta.source}). Bấm "Tra DOI" nếu muốn lấy thêm thông tin từ Crossref.`, 'ok');
          return;
        }
        this.setScanStatus(`Tìm thấy DOI "${localMeta.doi}" (${localMeta.source}) — đang tra Crossref…`, '');
        try {
          const cr = await AppUtils.fetchMetadataByDoi(localMeta.doi);
          if (cr.doc_type && !localMeta.hasExplicitThesis && localMeta.doc_type !== 'poster') {
            this.syncModalDocTypeFields(cr.doc_type);
          }
          if (cr.title) {
            document.getElementById('inpTitle').value = localMeta.isSupportingInfo ? `[SI] ${cr.title}` : cr.title;
          }
          if (cr.authors.length > 0) document.getElementById('inpAuthors').value = cr.authors.join(', ');
          if (cr.year) document.getElementById('inpYear').value = cr.year;
          if (cr.journal) document.getElementById('inpJournal').value = cr.journal;
          if (cr.book_title) document.getElementById('inpBookTitle').value = cr.book_title;
          if (cr.publisher) {
            document.getElementById('inpPublisher').value = cr.publisher;
            if (cr.doc_type === 'thesis' || localMeta.hasExplicitThesis) {
              document.getElementById('inpThesisSchool').value = cr.publisher;
            }
          }
          if (cr.pages) document.getElementById('inpPages').value = cr.pages;
          if (cr.isbn) document.getElementById('inpIsbn').value = cr.isbn;
          this.setScanStatus(`Đã tự động lấy đủ Metadata từ Crossref (nguồn DOI: ${localMeta.source}).`, 'ok');
          return;
        } catch (netErr) {
          this.setScanStatus(`Tìm thấy DOI "${localMeta.doi}" (${localMeta.source}) nhưng không gọi được Crossref: ${netErr.message}`, 'warn');
          return;
        }
      }

      if (localMeta.isbn) {
        if (!autoOnline) {
          this.setScanStatus(`Đã đọc cục bộ ISBN "${localMeta.isbn}" (${localMeta.source}). Bấm "Tra ISBN" nếu muốn lấy thông tin sách online.`, 'ok');
          return;
        }
        this.setScanStatus(`Tìm thấy ISBN "${localMeta.isbn}" (${localMeta.source}) — đang tra Open Library…`, '');
        try {
          const bk = await AppUtils.fetchMetadataByIsbn(localMeta.isbn);
          if (allowOverwrite && document.getElementById('inpDocType').value === 'article') {
            this.syncModalDocTypeFields('book');
          }
          if (bk.title) document.getElementById('inpTitle').value = bk.title;
          if (bk.authors.length > 0) document.getElementById('inpAuthors').value = bk.authors.join(', ');
          if (bk.year) document.getElementById('inpYear').value = bk.year;
          if (bk.publisher) document.getElementById('inpPublisher').value = bk.publisher;
          if (bk.edition) document.getElementById('inpEdition').value = bk.edition;
          if (bk.doi) document.getElementById('inpDoi').value = bk.doi;
          this.setScanStatus(`Đã tự động lấy thông tin sách từ ISBN (${localMeta.source}).`, 'ok');
          return;
        } catch (netErr) {
          this.setScanStatus(`Tìm thấy ISBN "${localMeta.isbn}" nhưng không tra được online: ${netErr.message}`, 'warn');
          return;
        }
      }

      if (localMeta.title || localMeta.authors.length > 0) {
        this.setScanStatus(`Đã điền thông tin từ ${localMeta.source || 'tệp'} (có thể bổ sung hoặc dán DOI/ISBN để chuẩn hóa).`, 'ok');
      } else {
        const titleInput = document.getElementById('inpTitle');
        if (!titleInput.value.trim()) titleInput.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        this.setScanStatus('Tệp không nhúng DOI/ISBN. Hãy dán DOI hoặc ISBN để tự điền, hoặc nhập tay.', 'warn');
      }
    } catch (err) {
      this.setScanStatus('Không quét được tệp: ' + err.message, 'warn');
    }
  },

  openPaperModal: function (paperToEdit) {
    const modal = document.getElementById('addPaperModal');
    const form = document.getElementById('addPaperForm');
    form.reset();
    this.state.selectedPdfFile = null;
    this.setScanStatus('', '');
    const btnRescanPdf = document.getElementById('btnRescanExistingPdf');

    if (paperToEdit) {
      this.state.editingPaperId = paperToEdit.id;
      const dt = AppUtils.getDocType(paperToEdit);
      this.syncModalDocTypeFields(dt);
      document.getElementById('modalTitle').textContent = `Sửa metadata — ${paperToEdit.id}`;
      document.getElementById('btnSavePaper').textContent = 'Lưu thay đổi';
      document.getElementById('inpTitle').value = paperToEdit.title || '';
      document.getElementById('inpAuthors').value = (paperToEdit.authors || []).join(', ');
      document.getElementById('inpYear').value = paperToEdit.year || new Date().getFullYear();
      document.getElementById('inpJournal').value = paperToEdit.journal || '';
      document.getElementById('inpBookTitle').value = paperToEdit.book_title || '';
      document.getElementById('inpPages').value = paperToEdit.pages || '';
      document.getElementById('inpPublisher').value = paperToEdit.publisher || '';
      document.getElementById('inpEdition').value = paperToEdit.edition || '';
      document.getElementById('inpThesisSchool').value = dt === 'thesis' ? (paperToEdit.publisher || paperToEdit.journal || '') : '';
      document.getElementById('inpThesisDegree').value = dt === 'thesis' ? (paperToEdit.edition || '') : '';
      document.getElementById('inpVenue').value = paperToEdit.venue || '';
      document.getElementById('inpLocation').value = paperToEdit.location || '';
      document.getElementById('inpDoi').value = paperToEdit.doi || '';
      document.getElementById('inpIsbn').value = paperToEdit.isbn || '';
      document.getElementById('inpTags').value = (paperToEdit.tags || []).join(', ');
      document.getElementById('inpStatus').value = paperToEdit.status || 'unread';
      this.renderModalFolderCheckboxes(paperToEdit.folders || []);

      const hasPdf = paperToEdit._runtime && paperToEdit._runtime.hasPdf;
      document.getElementById('pdfFileLabel').innerHTML = hasPdf
        ? `${AppUtils.icon('file')} Đang gắn <strong>${AppUtils.escapeHtml(paperToEdit.pdf_file)}</strong>. Kéo thả tệp khác để thay.`
        : `${AppUtils.icon('upload')} Chưa gắn tệp. Kéo thả file vào đây hoặc <strong>bấm để chọn</strong>`;
      btnRescanPdf.classList.toggle('hidden', !hasPdf);
    } else {
      this.state.editingPaperId = null;
      const activeDt = this.state.filters.docType !== 'all' ? this.state.filters.docType : 'article';
      this.syncModalDocTypeFields(activeDt);
      document.getElementById('modalTitle').textContent = 'Thêm tài liệu';
      document.getElementById('btnSavePaper').textContent = 'Lưu vào kho';
      document.getElementById('pdfFileLabel').innerHTML = `${AppUtils.icon('upload')} Kéo thả file (PDF, Poster PNG/JPG/PPTX, Sách EPUB) hoặc <strong>bấm để chọn</strong>`;
      btnRescanPdf.classList.add('hidden');

      // Tự động tick sẵn thư mục dự án hiện đang chọn ở cột trái
      const activeF = this.state.filters.folder;
      const preChecked = (activeF && activeF !== 'all' && activeF !== '__uncategorized__') ? [activeF] : [];
      this.renderModalFolderCheckboxes(preChecked);
    }
    modal.classList.remove('hidden');
    setTimeout(() => document.getElementById(paperToEdit ? 'inpTitle' : 'pdfDropZone').focus(), 30);
  },

  bindAddPaperModal: function () {
    const modal = document.getElementById('addPaperModal');
    const form = document.getElementById('addPaperForm');
    const dropZone = document.getElementById('pdfDropZone');
    const fileInput = document.getElementById('inputPdfFile');

    const closeModal = () => {
      modal.classList.add('hidden');
      form.reset();
      this.state.selectedPdfFile = null;
      this.state.editingPaperId = null;
      this.setScanStatus('', '');
    };

    const handleIncomingFiles = async (fileList) => {
      const files = Array.from(fileList || []).filter(Boolean);
      if (files.length === 0) return;

      // Nếu đang ở chế độ thêm mới và thả từ 2 file trở lên → chuyển thẳng sang Nhập hàng loạt!
      if (!this.state.editingPaperId && files.length >= 2) {
        closeModal();
        this.openBatchModal(files);
        return;
      }

      const file = files[0];
      if (!AppUtils.isAllowedFile(file)) {
        this.showToast('Định dạng chưa hỗ trợ. Hãy chọn: PDF, PNG, JPG, WEBP, PPTX hoặc EPUB.', 'error');
        return;
      }
      this.state.selectedPdfFile = file;
      const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
      document.getElementById('pdfFileLabel').innerHTML =
        `${AppUtils.icon('check')} Đã chọn <strong>${AppUtils.escapeHtml(file.name)}</strong> <span class="muted-note">${sizeMB} MB</span>`;
      await this.analyzeAndPopulateFromPdf(file, !this.state.editingPaperId);
    };

    document.getElementById('inpDocType').addEventListener('change', (e) => {
      this.syncModalDocTypeFields(e.target.value);
    });

    document.getElementById('btnAddPaper').addEventListener('click', () => this.openPaperModal(null));
    document.getElementById('btnCloseModal').addEventListener('click', closeModal);
    document.getElementById('btnCancelModal').addEventListener('click', closeModal);

    // Nút tạo nhanh thư mục dự án ngay trong hộp thoại thêm tài liệu
    document.getElementById('btnQuickCreateFolder').addEventListener('click', async () => {
      const inp = document.getElementById('inpQuickNewFolder');
      const name = inp.value.trim();
      if (!name) return;
      const currentlyChecked = [...document.querySelectorAll('.modal-folder-cb:checked')].map(el => el.value);
      const created = await this.createFolderDirect(name);
      if (created) {
        currentlyChecked.push(created.id);
        this.renderModalFolderCheckboxes(currentlyChecked);
        inp.value = '';
      }
    });

    document.getElementById('btnRescanExistingPdf').addEventListener('click', async () => {
      const paper = this.state.papers.find(p => p.id === this.state.editingPaperId);
      if (!paper || !paper.pdf_file) return;
      try {
        const existingFile = await DriveStorage.getPaperPdfFile(paper.pdf_file);
        const ext = AppUtils.getFileExt(paper.pdf_file) || 'pdf';
        const hintedFile = new File([existingFile], paper.title.replace(/\s+/g, '_') + '.' + ext, { type: existingFile.type || 'application/pdf' });
        await this.analyzeAndPopulateFromPdf(hintedFile, true);
      } catch (err) {
        this.showToast('Không đọc được tệp từ Drive: ' + err.message, 'error');
      }
    });

    dropZone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      handleIncomingFiles(e.target.files);
      fileInput.value = '';
    });
    dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      handleIncomingFiles(e.dataTransfer.files);
    });

    const inpDoi = document.getElementById('inpDoi');
    document.getElementById('btnFetchDoi').addEventListener('click', () => this.handleFetchDoi());
    inpDoi.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.handleFetchDoi(); } });
    inpDoi.addEventListener('paste', () => {
      setTimeout(() => {
        if (AppUtils.isAutoExternalLookupEnabled() && AppUtils.normalizeDoi(inpDoi.value)) {
          this.handleFetchDoi();
        }
      }, 50);
    });

    const inpIsbn = document.getElementById('inpIsbn');
    document.getElementById('btnFetchIsbn').addEventListener('click', () => this.handleFetchIsbn());
    inpIsbn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.handleFetchIsbn(); } });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btnSave = document.getElementById('btnSavePaper');
      btnSave.disabled = true;
      btnSave.textContent = 'Đang lưu...';

      try {
        const docType = document.getElementById('inpDocType').value;
        const authors = document.getElementById('inpAuthors').value.split(',').map(s => s.trim()).filter(Boolean);
        const tags = document.getElementById('inpTags').value.split(',').map(s => s.trim()).filter(Boolean);
        const folders = [...document.querySelectorAll('.modal-folder-cb:checked')].map(el => el.value);

        const isThesis = docType === 'thesis';
        const formPayload = {
          doc_type: docType,
          title: document.getElementById('inpTitle').value.trim(),
          authors,
          year: Number(document.getElementById('inpYear').value),
          journal: document.getElementById('inpJournal').value.trim(),
          book_title: document.getElementById('inpBookTitle').value.trim(),
          publisher: isThesis
            ? document.getElementById('inpThesisSchool').value.trim()
            : document.getElementById('inpPublisher').value.trim(),
          pages: document.getElementById('inpPages').value.trim(),
          edition: isThesis
            ? document.getElementById('inpThesisDegree').value.trim()
            : document.getElementById('inpEdition').value.trim(),
          venue: document.getElementById('inpVenue').value.trim(),
          location: document.getElementById('inpLocation').value.trim(),
          doi: AppUtils.normalizeDoi(inpDoi.value.trim()) || inpDoi.value.trim(),
          isbn: AppUtils.normalizeIsbn(inpIsbn.value.trim()) || inpIsbn.value.trim(),
          folders,
          tags,
          status: document.getElementById('inpStatus').value
        };

        if (this.state.editingPaperId) {
          await NoteEditor.flushIfDirty();
          const idx = this.state.papers.findIndex(p => p.id === this.state.editingPaperId);
          if (idx === -1) throw new Error('Không tìm thấy tài liệu cần cập nhật.');
          const saved = await DriveStorage.savePaperMeta({ ...this.state.papers[idx], ...formPayload }, this.state.selectedPdfFile);
          this.state.papers[idx] = saved;
          this.scheduleSnapshotRefresh();
          this.renderAll();
          if (this.state.selectedPaperId === saved.id) await this.openQuickPeek(saved.id);
          closeModal();
          this.showToast(`Đã cập nhật "${saved.id}".`, 'success');
        } else {
          const created = await DriveStorage.addNewPaper({ ...formPayload, pdfFile: this.state.selectedPdfFile });
          this.state.papers.unshift(created);
          this.scheduleSnapshotRefresh();
          this.renderAll();
          closeModal();
          this.showToast(`Đã lưu "${created.id}" vào Google Drive.`, 'success');
        }
      } catch (err) {
        this.showToast('Lỗi khi lưu tài liệu: ' + err.message, 'error');
      } finally {
        btnSave.disabled = false;
        btnSave.textContent = this.state.editingPaperId ? 'Lưu thay đổi' : 'Lưu vào kho';
      }
    });
  },

  handleFetchDoi: async function () {
    const inpDoi = document.getElementById('inpDoi');
    const btnFetch = document.getElementById('btnFetchDoi');
    if (!inpDoi.value.trim()) {
      this.showToast('Hãy dán mã DOI hoặc đường dẫn doi.org trước khi tra cứu.', 'error');
      inpDoi.focus();
      return;
    }
    btnFetch.disabled = true;
    btnFetch.textContent = 'Đang tra…';
    try {
      const info = await AppUtils.fetchMetadataByDoi(inpDoi.value.trim());
      inpDoi.value = info.doi;
      if (info.doc_type) this.syncModalDocTypeFields(info.doc_type);
      if (info.title) document.getElementById('inpTitle').value = info.title;
      if (info.authors.length > 0) document.getElementById('inpAuthors').value = info.authors.join(', ');
      if (info.year) document.getElementById('inpYear').value = info.year;
      if (info.journal) document.getElementById('inpJournal').value = info.journal;
      if (info.book_title) document.getElementById('inpBookTitle').value = info.book_title;
      if (info.publisher) {
        document.getElementById('inpPublisher').value = info.publisher;
        if (info.doc_type === 'thesis') document.getElementById('inpThesisSchool').value = info.publisher;
      }
      if (info.pages) document.getElementById('inpPages').value = info.pages;
      if (info.isbn) document.getElementById('inpIsbn').value = info.isbn;
      this.setScanStatus('Đã điền Metadata từ Crossref theo mã DOI.', 'ok');
      this.showToast('Đã tự động điền thông tin từ Crossref.', 'success');
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      btnFetch.disabled = false;
      btnFetch.textContent = 'Tra DOI';
    }
  },

  handleFetchIsbn: async function () {
    const inpIsbn = document.getElementById('inpIsbn');
    const btnFetch = document.getElementById('btnFetchIsbn');
    if (!inpIsbn.value.trim()) {
      this.showToast('Hãy nhập mã ISBN-10 hoặc ISBN-13 trước khi tra cứu.', 'error');
      inpIsbn.focus();
      return;
    }
    btnFetch.disabled = true;
    btnFetch.textContent = 'Đang tra…';
    try {
      const info = await AppUtils.fetchMetadataByIsbn(inpIsbn.value.trim());
      inpIsbn.value = info.isbn;
      if (info.title) document.getElementById('inpTitle').value = info.title;
      if (info.authors.length > 0) document.getElementById('inpAuthors').value = info.authors.join(', ');
      if (info.year) document.getElementById('inpYear').value = info.year;
      if (info.publisher) document.getElementById('inpPublisher').value = info.publisher;
      if (info.edition) document.getElementById('inpEdition').value = info.edition;
      if (info.doi) document.getElementById('inpDoi').value = info.doi;
      this.setScanStatus('Đã điền thông tin sách theo mã ISBN.', 'ok');
      this.showToast('Đã lấy thông tin sách từ mã ISBN.', 'success');
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      btnFetch.disabled = false;
      btnFetch.textContent = 'Tra ISBN';
    }
  },

  /* ---------- XÓA BÀI BÁO AN TOÀN ---------- */
  bindDeleteModal: function () {
    const modal = document.getElementById('deleteModal');
    const chkSafe = document.getElementById('chkSafeTrash');
    const warnBox = document.getElementById('permDeleteWarn');

    const close = () => {
      modal.classList.add('hidden');
      this.state.deletingPaperId = null;
    };

    const syncDeleteLabel = () => {
      document.getElementById('btnConfirmDelete').textContent = chkSafe.checked ? 'Chuyển vào _trash' : 'Xóa vĩnh viễn';
    };
    chkSafe.addEventListener('change', () => {
      warnBox.classList.toggle('hidden', chkSafe.checked);
      syncDeleteLabel();
    });

    document.getElementById('btnCloseDeleteModal').addEventListener('click', close);
    document.getElementById('btnCancelDelete').addEventListener('click', close);

    document.getElementById('btnConfirmDelete').addEventListener('click', async () => {
      const pid = this.state.deletingPaperId;
      const paper = this.state.papers.find(p => p.id === pid);
      if (!paper) return close();

      const btn = document.getElementById('btnConfirmDelete');
      btn.disabled = true;
      btn.textContent = 'Đang xóa...';
      try {
        if (this.state.readerPaperId === pid) this.closeReader();
        if (this.state.selectedPaperId === pid) {
          NoteEditor.unmount();
          this.state.selectedPaperId = null;
          LibraryUI.renderQuickPeek(null);
        }
        const moveToTrash = chkSafe.checked;
        await DriveStorage.deletePaper(paper, moveToTrash);
        this.state.papers = this.state.papers.filter(p => p.id !== pid);
        this.state.checkedIds.delete(pid);
        this.scheduleSnapshotRefresh();
        await DriveStorage._rebuildIndexCache(this.state.papers);
        this.renderAll();
        close();
        this.showToast(
          moveToTrash
            ? `Đã chuyển "${pid}" vào thư mục _trash/ an toàn.`
            : `Đã xóa vĩnh viễn bài "${pid}".`,
          'success'
        );
      } catch (err) {
        this.showToast('Lỗi khi xóa bài báo: ' + err.message, 'error');
      } finally {
        btn.disabled = false;
        syncDeleteLabel();
      }
    });
  },

  openDeleteModal: function (paperId) {
    if (this.state.offlineReadOnly) { this.showToast('Đang xem bản đệm ngoại tuyến (chỉ đọc).', ''); return; }
    const paper = this.state.papers.find(p => p.id === paperId);
    if (!paper) return;
    this.state.deletingPaperId = paperId;
    document.getElementById('deletePaperTitle').textContent = paper.title;
    document.getElementById('deletePaperId').textContent = paper.id;
    document.getElementById('chkSafeTrash').checked = true;
    document.getElementById('permDeleteWarn').classList.add('hidden');
    document.getElementById('btnConfirmDelete').textContent = 'Chuyển vào _trash';
    document.getElementById('deleteModal').classList.remove('hidden');
    setTimeout(() => document.getElementById('btnCancelDelete').focus(), 30);
  },

  /* ---------- LỌC, SẮP XẾP & HIỂN THỊ ---------- */
  getFolderScopedPapers: function () {
    const folderFilter = this.state.filters.folder;
    if (folderFilter === 'all') return this.state.papers;
    if (folderFilter === '__uncategorized__') {
      return this.state.papers.filter(p => !Array.isArray(p.folders) || p.folders.length === 0);
    }
    return this.state.papers.filter(p => Array.isArray(p.folders) && p.folders.includes(folderFilter));
  },

  getFilteredPapers: function () {
    const f = this.state.filters;
    const foldersMap = new Map((this.state.config.folders || []).map(x => [x.id, x.name]));
    let list = this.getFolderScopedPapers().filter(p => {
      if (f.docType && f.docType !== 'all' && AppUtils.getDocType(p) !== f.docType) return false;
      if (f.status !== 'all' && p.status !== f.status) return false;
      if (f.tag && !(p.tags || []).includes(f.tag)) return false;
      if (f.yearFrom && (p.year || 0) < f.yearFrom) return false;
      if (f.yearTo && (p.year || 9999) > f.yearTo) return false;
      if (f.paramRanges && f.paramRanges.length > 0) {
        for (const r of f.paramRanges) {
          if (!ParamSchema.matchesRange((p.params || {})[r.key], r.min, r.max)) return false;
        }
      }
      if (f.search) {
        const revKey = `${p.sync ? p.sync.revision : 0}|${this.state.config.revision || 0}`;
        if (!p._runtime) p._runtime = {};
        if (p._runtime._hayRev !== revKey || typeof p._runtime._searchHay !== 'string') {
          const dtLabel = AppUtils.DOC_TYPES[AppUtils.getDocType(p)].label;
          const folderNames = (p.folders || []).map(id => foldersMap.get(id) || '').join(' ');
          const paramText = Object.values(p.params || {}).map(e => (e && e.display) || '').join(' ');
          p._runtime._searchHay = [
            p.id, dtLabel, p.title, p.journal, p.book_title, p.publisher, p.venue, p.location,
            p.doi, p.isbn, folderNames, paramText, (p.authors || []).join(' '), (p.tags || []).join(' ')
          ].join(' ').toLowerCase();
          p._runtime._hayRev = revKey;
        }
        if (!p._runtime._searchHay.includes(f.search)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (f.sortBy === 'year_desc') return (b.year || 0) - (a.year || 0);
      if (f.sortBy === 'year_asc') return (a.year || 0) - (b.year || 0);
      if (f.sortBy === 'title_asc') return (a.title || '').localeCompare(b.title || '');
      return (b.sync?.updated_at || '').localeCompare(a.sync?.updated_at || '');
    });
    return list;
  },

  renderAll: function () {
    const folders = this.state.config.folders || [];
    const foldersMap = new Map(folders.map(f => [f.id, f]));
    const scopedPapers = this.getFolderScopedPapers();
    const filtered = this.getFilteredPapers();

    // Cập nhật nhãn thư mục hiện hành trên thanh công cụ bảng
    const badgeEl = document.getElementById('activeFolderBadge');
    const allBadge = `${AppUtils.icon('library')} Tất cả bài báo`;
    if (this.state.filters.folder === 'all') {
      badgeEl.innerHTML = allBadge;
    } else if (this.state.filters.folder === '__uncategorized__') {
      badgeEl.innerHTML = `${AppUtils.icon('inbox')} Chưa phân loại`;
    } else {
      const curF = foldersMap.get(this.state.filters.folder);
      badgeEl.innerHTML = curF
        ? `<span class="folder-dot" style="background:${AppUtils.escapeHtml(curF.color)}"></span> ${AppUtils.escapeHtml(curF.name)}`
        : allBadge;
    }

    // Thanh Bulk Action
    const bulkBar = document.getElementById('bulkBar');
    const bulkSel = document.getElementById('bulkFolderSelect');
    if (this.state.checkedIds.size > 0) {
      bulkBar.classList.remove('hidden');
      document.getElementById('bulkCount').textContent = this.state.checkedIds.size;
      const prevVal = bulkSel.value;
      bulkSel.innerHTML = folders.length > 0
        ? folders.map(f => `<option value="${AppUtils.escapeHtml(f.id)}">${AppUtils.escapeHtml(f.name)}</option>`).join('')
        : '<option value="">(Chưa có thư mục)</option>';
      if (prevVal && foldersMap.has(prevVal)) bulkSel.value = prevVal;
    } else {
      bulkBar.classList.add('hidden');
    }

    LibraryUI.renderFolderFilters(folders, this.state.papers, this.state.filters.folder, {
      onSelectFolder: async (fid) => {
        await NoteEditor.flushIfDirty();
        document.getElementById('sidebar').classList.remove('open');
        this.state.filters.folder = fid;
        this.state.filters.tag = null;
        this.state.checkedIds.clear();
        this.renderAll();
      },
      onEditFolder: (fid) => this.openFolderModal(fid),
      onDeleteFolder: (fid) => this.deleteFolderById(fid)
    });

    LibraryUI.renderDocTypeFilters(scopedPapers, this.state.filters.docType, (dtKey) => {
      this.state.filters.docType = dtKey;
      this.renderAll();
    });

    const typeScopedPapers = this.state.filters.docType === 'all'
      ? scopedPapers
      : scopedPapers.filter(p => AppUtils.getDocType(p) === this.state.filters.docType);

    LibraryUI.renderStatusFilters(typeScopedPapers, this.state.filters.status, (statusKey) => {
      this.state.filters.status = statusKey;
      this.renderAll();
    });

    LibraryUI.renderTagFilters(scopedPapers, this.state.filters.tag, (tagKey) => {
      this.state.filters.tag = tagKey;
      this.renderAll();
    });

    LibraryUI.renderPaperTable(filtered, scopedPapers.length, this.state.selectedPaperId, foldersMap, this.state.checkedIds, {
      onSelectPaper: (id) => this.openQuickPeek(id),
      onToggleCheck: (id, checked) => {
        if (checked) this.state.checkedIds.add(id); else this.state.checkedIds.delete(id);
        this.renderAll();
      },
      onCycleStatus: (id) => this.cyclePaperStatus(id),
      onEditPaper: (id) => this.editPaperById(id),
      onOpenPdf: (id) => this.openPaperPdf(id),
      onCopyCitation: (id) => this.copyCitation(id),
      onDeletePaper: (id) => this.openDeleteModal(id)
    });

    this.renderEmptyState(filtered, scopedPapers);
    this.renderViewChrome();
    this.renderParamFilterBar();
    if (this.state.view === 'matrix') this.renderMatrix(filtered);
  },

  /** Trạng thái trống: phân biệt kho trống, thư mục trống và bộ lọc không khớp */
  renderEmptyState: function (filtered, scopedPapers) {
    const emptyEl = document.getElementById('emptyState');
    if (filtered.length > 0) return;
    const addBtn = `<button type="button" class="btn btn-primary" data-empty-action="add">${AppUtils.icon('plus')} Thêm bài báo</button>`;
    if (this.state.papers.length === 0) {
      emptyEl.innerHTML = `
        <h3>Kho này chưa có bài báo</h3>
        <p>Kéo thả file PDF vào hộp thêm bài, ứng dụng sẽ tự đọc DOI và điền metadata từ Crossref.</p>
        ${addBtn}`;
    } else if (scopedPapers.length === 0) {
      emptyEl.innerHTML = `
        <h3>Thư mục này chưa có bài nào</h3>
        <p>Bài thêm mới khi đang mở thư mục này sẽ được gán sẵn vào đây. Bài đã có thì chọn ở “Tất cả bài báo” rồi gán hàng loạt.</p>
        ${addBtn}`;
    } else {
      emptyEl.innerHTML = `
        <h3>Không có bài nào khớp bộ lọc</h3>
        <p>Bỏ bớt điều kiện về trạng thái, năm, thẻ hoặc từ khóa tìm kiếm.</p>
        <button type="button" class="btn btn-outline" data-empty-action="clear">Xóa bộ lọc</button>`;
    }
    emptyEl.querySelector('[data-empty-action]').addEventListener('click', (e) => {
      const action = e.currentTarget.dataset.emptyAction;
      document.getElementById(action === 'add' ? 'btnAddPaper' : 'btnClearFilters').click();
    });
  },

  editPaperById: function (paperId) {
    if (this.state.offlineReadOnly) { this.showToast('Đang xem bản đệm ngoại tuyến (chỉ đọc).', ''); return; }
    const paper = this.state.papers.find(p => p.id === paperId);
    if (paper) this.openPaperModal(paper);
  },

  openQuickPeek: async function (paperId) {
    if (this.state.selectedPaperId && this.state.selectedPaperId !== paperId) {
      const flushed = await NoteEditor.flushIfDirty();
      if (!flushed) return;
    }
    const paper = this.state.papers.find(p => p.id === paperId);
    if (!paper) return;

    this.state.selectedPaperId = paperId;
    if (this.state.view === 'matrix') {
      this.renderMatrix(this.getFilteredPapers());
    } else {
      LibraryUI.updateSelectedRow(paperId);
    }

    let text = '';
    if (this.state.offlineReadOnly) {
      const cached = await OfflineCache.getNote(DriveStorage.activeWorkspaceKey, paperId);
      text = cached ? cached.text : '_Ghi chú bài này chưa được mở lần nào trên thiết bị nên chưa có trong bản đệm ngoại tuyến._';
    } else {
      try {
        const res = await DriveStorage.readPaperNote(paperId);
        text = res.text;
      } catch (err) {
        if (err && err.code === 'GDRIVE_AUTH_EXPIRED') {
          this.handleAuthExpired();
        }
        const cached = await OfflineCache.getNote(DriveStorage.activeWorkspaceKey, paperId);
        text = cached ? cached.text : '';
      }
    }

    await LibraryUI.renderQuickPeek(paper, text, this.state.config.folders || [], {
      readOnly: this.state.offlineReadOnly,
      onChangeStatus: (id, newStatus) => this.updatePaperStatus(id, newStatus),
      onTogglePaperFolder: (id, fid) => this.togglePaperFolder(id, fid),
      onEditPaper: (id) => this.editPaperById(id),
      onOpenPdf: (id) => this.openPaperPdf(id),
      onCopyCitation: (id) => this.copyCitation(id),
      onCopyBibTeX: (id) => this.copyBibTeX(id),
      onDeletePaper: (id) => this.openDeleteModal(id),
      onNoteSaved: (savedPaper) => {
        const idx = this.state.papers.findIndex(p => p.id === savedPaper.id);
        if (idx !== -1) this.state.papers[idx] = savedPaper;
        this.scheduleSnapshotRefresh();
      }
    });
    this.setupPeekTabs(paper.id);
    this.refreshPeekLinks(paper, text);
    if (this.state.offlineReadOnly) {
      document.querySelectorAll('#peekContent [data-set-status], #peekContent [data-toggle-folder], #peekEditMeta, #peekDeletePaper, #peekParamsMount input').forEach(el => {
        el.disabled = true;
      });
    }
  },

  refreshPeekLinks: function (paper, noteText) {
    const box = document.getElementById('peekLinksMount');
    if (!box || !paper) return;
    const outIds = AppUtils.extractNoteWikiLinks(noteText || '');
    if (outIds.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const esc = AppUtils.escapeHtml.bind(AppUtils);
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="peek-section-label">Liên kết bài báo trong ghi chú</div>
      <div class="peek-links-row">
        ${outIds.map(id => {
          const found = this.state.papers.find(x => x.id === id);
          const lbl = found
            ? `${(found.authors && found.authors[0] ? found.authors[0].split(/\s+/).pop() : id)} (${found.year || '—'})`
            : id;
          return `<button type="button" class="peek-link-chip out" data-open-paper="${esc(id)}" title="${esc(found ? found.title : id)}">↗ ${esc(lbl)}</button>`;
        }).join('')}
      </div>
    `;
    box.querySelectorAll('[data-open-paper]').forEach(btn => {
      btn.addEventListener('click', () => this.navigateToLinkedPaper(btn.dataset.openPaper));
    });
  },

  navigateToLinkedPaper: async function (targetId) {
    const found = this.state.papers.find(x => x.id === targetId);
    if (!found) {
      this.showToast(`Không tìm thấy bài "${targetId}" trong kho hiện tại.`, 'error');
      return;
    }
    if (this.state.readerOpen && found._runtime && found._runtime.hasPdf && !this.state.offlineReadOnly) {
      await this.openPaperPdf(found.id);
    } else {
      await this.openQuickPeek(found.id);
    }
  },

  cyclePaperStatus: async function (paperId) {
    const paper = this.state.papers.find(p => p.id === paperId);
    if (!paper) return;
    const idx = AppUtils.STATUS_ORDER.indexOf(paper.status);
    const nextStatus = AppUtils.STATUS_ORDER[(idx + 1) % AppUtils.STATUS_ORDER.length];
    await this.updatePaperStatus(paperId, nextStatus);
  },

  updatePaperStatus: async function (paperId, newStatus) {
    if (this.state.offlineReadOnly) { this.showToast('Đang xem bản đệm ngoại tuyến (chỉ đọc).', ''); return; }
    await NoteEditor.flushIfDirty();
    const idx = this.state.papers.findIndex(p => p.id === paperId);
    if (idx === -1) return;
    try {
      await this.saveMetaQueued(paperId, d => { d.status = newStatus; });
      this.renderAll();
      if (this.state.selectedPaperId === paperId) await this.openQuickPeek(paperId);
      this.showToast(`Đã đổi trạng thái → ${AppUtils.STATUS_MAP[newStatus].label}`, 'success');
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  copyCitation: async function (paperId) {
    const paper = this.state.papers.find(p => p.id === paperId);
    if (!paper) return;
    const text = AppUtils.formatCitationUnicode(paper);
    try {
      await navigator.clipboard.writeText(text);
      this.showToast('Đã sao chép trích dẫn Unicode (dán thẳng vào Word).', 'success');
    } catch {
      prompt('Sao chép trích dẫn:', text);
    }
  },

  copyBibTeX: async function (paperId) {
    const paper = this.state.papers.find(p => p.id === paperId);
    if (!paper) return;
    const bib = AppUtils.formatBibTeX(paper);
    try {
      await navigator.clipboard.writeText(bib);
      this.showToast('Đã sao chép mã BibTeX.', 'success');
    } catch {
      prompt('Sao chép BibTeX:', bib);
    }
  },

  _downloadTextFile: function (content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 600);
  },

  _exportCitationsList: function (papers, fmt, suffix) {
    if (!papers || papers.length === 0) {
      this.showToast('Không có tài liệu nào để xuất trích dẫn.', 'error');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    if (fmt === 'ris') {
      const body = papers.map(p => AppUtils.formatRIS(p)).join('\r\n\r\n') + '\r\n';
      const name = `trich-dan_${suffix}_${stamp}.ris`;
      this._downloadTextFile(body, name, 'application/x-research-info-systems;charset=utf-8');
      this.showToast(`Đã xuất ${papers.length} tài liệu ra ${name}.`, 'success');
    } else {
      const body = papers.map(p => AppUtils.formatBibTeX(p)).join('\n\n') + '\n';
      const name = `trich-dan_${suffix}_${stamp}.bib`;
      this._downloadTextFile(body, name, 'application/x-bibtex;charset=utf-8');
      this.showToast(`Đã xuất ${papers.length} tài liệu ra ${name}.`, 'success');
    }
  },

  exportCitationsSelected: function (fmt) {
    const list = this.state.papers.filter(p => this.state.checkedIds.has(p.id));
    this._exportCitationsList(list, fmt, 'da-chon');
  },

  exportCitationsFiltered: function (fmt) {
    const list = this.getFilteredPapers();
    this._exportCitationsList(list, fmt, 'danh-sach');
  },

  openReaderFindBar: function () {
    if (!PdfJsReader.isActive()) return;
    if (this.hidePdfSelectionPopup) this.hidePdfSelectionPopup();
    const bar = document.getElementById('readerFindBar');
    bar.classList.remove('hidden');
    const inp = document.getElementById('inpReaderFind');
    inp.focus();
    inp.select();
  },

  toggleReaderFindBar: function () {
    const bar = document.getElementById('readerFindBar');
    if (bar.classList.contains('hidden')) this.openReaderFindBar();
    else this.closeReaderFindBar();
  },

  closeReaderFindBar: function () {
    const bar = document.getElementById('readerFindBar');
    if (bar) bar.classList.add('hidden');
    const cnt = document.getElementById('readerFindCount');
    if (cnt) cnt.textContent = '';
    PdfJsReader.clearSearch();
  },

  runReaderFind: async function () {
    const inp = document.getElementById('inpReaderFind');
    const cnt = document.getElementById('readerFindCount');
    const q = (inp.value || '').trim();
    if (!q) {
      PdfJsReader.clearSearch();
      cnt.textContent = '';
      return;
    }
    cnt.textContent = '…';
    let res = null;
    try {
      res = await PdfJsReader.search(q);
    } catch (err) {
      console.warn('Tìm trong PDF:', err);
      cnt.textContent = '0';
      return;
    }
    if (!res) return;
    cnt.textContent = res.total ? `${res.index}/${res.total}` : '0';
  },

  stepReaderFind: function (delta) {
    const res = PdfJsReader.stepSearch(delta);
    const cnt = document.getElementById('readerFindCount');
    if (cnt) cnt.textContent = res.total ? `${res.index}/${res.total}` : '0';
  },

  jumpToPaperPage: async function (paperId, pageNum) {
    const n = Math.floor(Number(pageNum) || 0);
    if (n < 1) return;
    const paper = this.state.papers.find(p => p.id === paperId);
    if (!paper || !paper.pdf_file) {
      this.showToast('Tài liệu này chưa gắn tệp PDF.', '');
      return;
    }
    if (AppUtils.getFileExt(paper.pdf_file) !== 'pdf') {
      await this.openPaperPdf(paperId);
      return;
    }
    // Nếu đang mở sẵn đúng bài bằng PDF.js → nhảy trang tức thì
    if (this.state.readerOpen && this.state.readerPaperId === paperId && PdfJsReader.isActive()) {
      this.setReaderMobilePane('doc');
      PdfJsReader.goToPage(n, true);
      return;
    }
    // Nếu đang ở chế độ trình xem mặc định (iframe native) → chuyển sang PDF.js hoặc mở kèm #page=N
    if (this.state.readerOpen && this.state.readerPaperId === paperId && this.state.readerBlobUrl) {
      const iframe = document.querySelector('#readerStage iframe.reader-iframe');
      if (iframe) {
        this.setReaderMobilePane('doc');
        iframe.src = `${this.state.readerBlobUrl}#page=${n}`;
        return;
      }
    }
    await this.openPaperPdf(paperId, n);
    if (this.state.readerOpen && !PdfJsReader.isActive() && this.state.readerBlobUrl) {
      const iframe = document.querySelector('#readerStage iframe.reader-iframe');
      if (iframe) iframe.src = `${this.state.readerBlobUrl}#page=${n}`;
    }
  },

  showToast: function (msg, type) {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }
};
