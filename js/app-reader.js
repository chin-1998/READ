/* ==========================================================================
 * MODULE 6d: App — Trình đọc Split-View, Tìm chữ & Giám sát phiên/ngoại tuyến
 * ========================================================================== */
Object.assign(App, {
  /* ---------- v6.5: TRÌNH ĐỌC SPLIT-VIEW (PC & iPad) ---------- */
  bindReaderEvents: function () {
    document.getElementById('btnCloseReader').addEventListener('click', () => this.closeReader());
    document.getElementById('btnReaderFind').addEventListener('click', () => this.toggleReaderFindBar());
    document.getElementById('btnReaderFindClose').addEventListener('click', () => this.closeReaderFindBar());
    document.getElementById('btnReaderFindPrev').addEventListener('click', () => this.stepReaderFind(-1));
    document.getElementById('btnReaderFindNext').addEventListener('click', () => this.stepReaderFind(1));
    const inpFind = document.getElementById('inpReaderFind');
    let findTimer = null;
    inpFind.addEventListener('input', () => {
      clearTimeout(findTimer);
      findTimer = setTimeout(() => this.runReaderFind(), 220);
    });
    inpFind.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (PdfJsReader._searchQuery === inpFind.value.trim() && PdfJsReader._searchMatches.length > 0) {
          this.stepReaderFind(e.shiftKey ? -1 : 1);
        } else {
          this.runReaderFind();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.closeReaderFindBar();
      }
    });

    document.getElementById('btnReaderToggleFull').addEventListener('click', () => {
      this.state.readerFull = !this.state.readerFull;
      const layout = document.getElementById('workspaceLayout');
      layout.classList.toggle('reader-full', this.state.readerFull);
      document.getElementById('btnReaderToggleFull').textContent = this.state.readerFull ? 'Chia đôi' : 'Toàn màn hình';
    });

    document.getElementById('btnReaderShowDoc').addEventListener('click', () => this.setReaderMobilePane('doc'));
    document.getElementById('btnReaderShowNotes').addEventListener('click', () => this.setReaderMobilePane('notes'));

    document.getElementById('btnReaderZoomIn').addEventListener('click', () => this.setReaderZoom(this.state.readerZoom + 0.25));
    document.getElementById('btnReaderZoomOut').addEventListener('click', () => this.setReaderZoom(this.state.readerZoom - 0.25));
    document.getElementById('btnReaderZoomReset').addEventListener('click', () => this.setReaderZoom(1));

    document.getElementById('btnReaderOpenTab').addEventListener('click', () => {
      if (this.state.readerPaperId) this.openPaperPdfExternal(this.state.readerPaperId);
    });

    // Kéo đổi tỉ lệ giữa khung đọc và khung Ghi chú/Thông số (chuột + cảm ứng)
    const splitter = document.getElementById('readerSplitter');
    const layout = document.getElementById('workspaceLayout');
    const readerPane = document.getElementById('readerPane');
    const quickPeek = document.getElementById('quickPeek');

    const applySplitPct = (pct) => {
      const clamped = Math.max(30, Math.min(75, pct));
      readerPane.style.flexBasis = clamped + '%';
      quickPeek.style.flexBasis = (100 - clamped) + '%';
      try { localStorage.setItem('rh_reader_split', String(Math.round(clamped))); } catch {}
    };

    try {
      const saved = Number(localStorage.getItem('rh_reader_split'));
      if (saved >= 30 && saved <= 75) applySplitPct(saved);
    } catch {}

    splitter.addEventListener('dblclick', () => applySplitPct(56));
    splitter.addEventListener('pointerdown', (e) => {
      if (window.matchMedia('(max-width: 860px)').matches) return;
      e.preventDefault();
      splitter.setPointerCapture(e.pointerId);
      splitter.classList.add('dragging');
      // Chặn iframe cướp sự kiện chuột khi đang kéo thanh chia
      const iframe = document.querySelector('#readerStage iframe');
      if (iframe) iframe.style.pointerEvents = 'none';

      const onMove = (ev) => {
        const rect = layout.getBoundingClientRect();
        const sb = document.getElementById('sidebar');
        const sbWidth = (sb && !sb.classList.contains('collapsed') && sb.offsetParent !== null) ? sb.getBoundingClientRect().width : 0;
        const avail = Math.max(300, rect.width - sbWidth);
        const relX = ev.clientX - rect.left - sbWidth;
        applySplitPct((relX / avail) * 100);
      };
      const onUp = () => {
        splitter.classList.remove('dragging');
        if (iframe) iframe.style.pointerEvents = '';
        splitter.removeEventListener('pointermove', onMove);
        splitter.removeEventListener('pointerup', onUp);
        splitter.removeEventListener('pointercancel', onUp);
      };
      splitter.addEventListener('pointermove', onMove);
      splitter.addEventListener('pointerup', onUp);
      splitter.addEventListener('pointercancel', onUp);
    });
  },

  setReaderMobilePane: function (pane) {
    const layout = document.getElementById('workspaceLayout');
    const isNotes = pane === 'notes';
    layout.classList.toggle('reader-mobile-notes', isNotes);
    const btnDoc = document.getElementById('btnReaderShowDoc');
    const btnNotes = document.getElementById('btnReaderShowNotes');
    btnDoc.classList.toggle('active', !isNotes);
    btnDoc.setAttribute('aria-selected', String(!isNotes));
    btnNotes.classList.toggle('active', isNotes);
    btnNotes.setAttribute('aria-selected', String(isNotes));
  },

  setReaderZoom: function (val) {
    let z = Math.max(0.5, Math.min(3, Math.round(val * 100) / 100));
    if (PdfJsReader.isActive()) z = PdfJsReader.setZoom(z);
    this.state.readerZoom = z;
    const img = document.getElementById('readerImageEl');
    if (img) {
      img.style.width = z === 1 ? '' : Math.round(z * 100) + '%';
      img.style.maxWidth = z === 1 ? '100%' : 'none';
    }
    document.getElementById('readerZoomVal').textContent = Math.round(z * 100) + '%';
  },

  _revokeReaderBlob: function () {
    if (this.state.readerBlobUrl) {
      try { URL.revokeObjectURL(this.state.readerBlobUrl); } catch {}
      this.state.readerBlobUrl = '';
    }
  },

  closeReader: function () {
    PdfJsReader.close();
    this._revokeReaderBlob();
    this.state.readerOpen = false;
    this.state.readerPaperId = null;
    this.state.readerExt = '';
    this.state.readerFull = false;
    const layout = document.getElementById('workspaceLayout');
    layout.classList.remove('reading-mode', 'reader-full', 'reader-mobile-notes');
    this.closeReaderFindBar();
    document.getElementById('btnReaderFind').classList.add('hidden');
    document.getElementById('readerPane').classList.add('hidden');
    document.getElementById('readerSplitter').classList.add('hidden');
    document.getElementById('readerStage').innerHTML = '';
    document.getElementById('btnReaderToggleFull').textContent = 'Toàn màn hình';
  },

  openPaperPdfExternal: async function (paperId) {
    const paper = this.state.papers.find(p => p.id === paperId);
    if (!paper) return;
    const ext = AppUtils.getFileExt(paper.pdf_file);
    if (this.state.readerOpen && this.state.readerPaperId === paperId && this.state.readerBlobUrl && ['pdf', 'png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
      const opened = window.open(this.state.readerBlobUrl, '_blank');
      if (!opened) {
        const a = document.createElement('a');
        a.href = this.state.readerBlobUrl;
        a.target = '_blank';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 1000);
      }
      return;
    }
    let preWin = null;
    if (DriveStorage.isCloudMode() && !['pptx', 'epub'].includes(ext)) {
      preWin = window.open('', '_blank');
      if (preWin && preWin.document) {
        preWin.document.title = 'Đang tải tệp — Research Hub';
        preWin.document.body.innerHTML = '<p style="font-family:system-ui,sans-serif;padding:24px;color:#333;">Đang tải tệp từ Google Drive…</p>';
      }
    }
    try {
      const res = await DriveStorage.openPaperPdfInTab(paper.pdf_file, preWin);
      if (res && res.mode === 'download') {
        this.showToast(`Trình duyệt không xem trực tiếp file .${res.ext} — đã tải xuống để mở bằng ứng dụng trên máy.`, 'success');
      }
    } catch (err) {
      if (preWin && !preWin.closed) preWin.close();
      if (err && err.code === 'GDRIVE_AUTH_EXPIRED') {
        this.handleAuthExpired();
        return;
      }
      this.showToast('Không mở được tệp: ' + err.message, 'error');
    }
  },

  openPaperPdf: async function (paperId, targetPage) {
    const paper = this.state.papers.find(p => p.id === paperId);
    if (!paper || !paper.pdf_file) return;
    if (this.state.offlineReadOnly) {
      this.showToast('Đang ngoại tuyến — tệp PDF/ảnh chưa tải được khi mất mạng. Bạn vẫn đọc được ghi chú và thông số.', '');
      return;
    }

    const ext = AppUtils.getFileExt(paper.pdf_file);
    const canInline = ['pdf', 'png', 'jpg', 'jpeg', 'webp'].includes(ext);
    if (!canInline) {
      await this.openPaperPdfExternal(paperId);
      return;
    }

    // Mở song song ngăn xem nhanh (Ghi chú & Thông số) nếu chưa mở bài này
    if (this.state.selectedPaperId !== paperId) {
      await this.openQuickPeek(paperId);
    }

    PdfJsReader.close();
    this._revokeReaderBlob();
    this.state.readerOpen = true;
    this.state.readerPaperId = paperId;
    this.state.readerExt = ext;
    this.state.readerZoom = 1;
    this.state.readerFull = false;

    const layout = document.getElementById('workspaceLayout');
    layout.classList.add('reading-mode');
    layout.classList.remove('reader-full', 'reader-mobile-notes');
    document.getElementById('readerPane').classList.remove('hidden');
    document.getElementById('readerSplitter').classList.remove('hidden');
    document.getElementById('btnReaderToggleFull').textContent = 'Toàn màn hình';
    this.setReaderMobilePane('doc');

    const titleEl = document.getElementById('readerTitle');
    titleEl.textContent = paper.title || paper.id;
    titleEl.title = paper.title || paper.id;

    const pdfEngine = ext === 'pdf' ? PdfJsReader.engine() : '';
    const zoomGroup = document.getElementById('readerZoomGroup');
    zoomGroup.classList.toggle('hidden', pdfEngine === 'native');
    document.getElementById('btnReaderFind').classList.toggle('hidden', pdfEngine !== 'pdfjs');
    this.closeReaderFindBar();
    document.getElementById('readerZoomVal').textContent = '100%';

    const driveBtn = document.getElementById('btnReaderOpenDrive');
    const cloudId = paper._runtime && paper._runtime.cloudPdfId;
    if (DriveStorage.isCloudMode() && cloudId) {
      driveBtn.href = `https://drive.google.com/file/d/${encodeURIComponent(cloudId)}/view`;
      driveBtn.classList.remove('hidden');
    } else {
      driveBtn.classList.add('hidden');
    }

    const ua = navigator.userAgent || '';
    const isIpad = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    document.getElementById('readerIpadBar').classList.toggle('hidden', !(isIpad && pdfEngine === 'native'));

    const stage = document.getElementById('readerStage');
    stage.innerHTML = `<div class="reader-state-box">${AppUtils.icon('sync', 'spinning')}<p>Đang tải tệp từ ${DriveStorage.isCloudMode() ? 'Google Drive' : 'thư mục kho'}…</p></div>`;
    this.setSyncIndicator('Đang tải tệp…', '', true);

    try {
      const asset = await DriveStorage.getSafeInlineAsset(paper.pdf_file);
      if (!this.state.readerOpen || this.state.readerPaperId !== paperId) return;

      if (!asset.isInline) {
        this.closeReader();
        await this.openPaperPdfExternal(paperId);
        return;
      }

      const blobUrl = URL.createObjectURL(asset.file);
      this.state.readerBlobUrl = blobUrl;

      if (asset.ext === 'pdf' && pdfEngine === 'pdfjs') {
        try {
          await PdfJsReader.open(stage, asset.file, {
            title: paper.title || paper.id,
            paperId: paper.id,
            initialPage: targetPage || 0
          });
          if (!targetPage && PdfJsReader._curPage > 1) {
            this.showToast(`Đã mở lại trang ${PdfJsReader._curPage}.`, '');
          }
        } catch (pdfErr) {
          if (!this.state.readerOpen || this.state.readerPaperId !== paperId) return;
          console.warn('PDF.js:', pdfErr);
          const msg = pdfErr && pdfErr.code === 'PDF_PASSWORD'
            ? pdfErr.message
            : 'Không hiển thị được PDF trong khung đọc' + (pdfErr && pdfErr.message ? ' (' + pdfErr.message + ')' : '') + '. Bấm "Tab mới" để mở bằng trình xem của trình duyệt.';
          stage.innerHTML = `<div class="reader-state-box"><p>${AppUtils.escapeHtml(msg)}</p></div>`;
          document.getElementById('readerZoomGroup').classList.add('hidden');
        }
      } else if (asset.ext === 'pdf') {
        stage.innerHTML = `<iframe class="reader-iframe" src="${blobUrl}" title="${AppUtils.escapeHtml(paper.title || paper.id)}"></iframe>`;
      } else {
        stage.innerHTML = `<div class="reader-img-scroll"><img id="readerImageEl" class="reader-img" src="${blobUrl}" alt="${AppUtils.escapeHtml(paper.title || paper.id)}" /></div>`;
      }
    } catch (err) {
      if (err && err.code === 'GDRIVE_AUTH_EXPIRED') {
        this.handleAuthExpired();
        stage.innerHTML = `<div class="reader-state-box"><p>Phiên Google Drive đã hết hạn. Bấm <strong>Gia hạn phiên</strong> ở thanh thông báo phía trên rồi thử mở lại tệp.</p></div>`;
        return;
      }
      stage.innerHTML = `<div class="reader-state-box"><p>Không tải được tệp: ${AppUtils.escapeHtml(err.message)}</p></div>`;
    } finally {
      this.setSyncIndicator('', '', false);
    }
  },

  /* ---------- v6.5: GIÁM SÁT PHIÊN GOOGLE DRIVE & CHẾ ĐỘ ĐỌC ĐỆM OFFLINE ---------- */
  setSyncIndicator: function (text, level, spinning) {
    const pill = document.getElementById('syncStatusPill');
    const rescanIcon = document.getElementById('rescanIcon');
    if (rescanIcon) rescanIcon.classList.toggle('spinning', Boolean(spinning));
    if (!pill) return;
    if (!text) {
      pill.classList.add('hidden');
      pill.textContent = '';
      return;
    }
    pill.className = 'sync-pill ' + (level || '');
    pill.innerHTML = (spinning ? AppUtils.icon('sync', 'ic-sm spinning') : '') + '<span></span>';
    pill.lastChild.textContent = text;
    pill.classList.remove('hidden');
  },

  setWorkspaceWriteEnabled: function (enabled) {
    document.getElementById('btnAddPaper').disabled = !enabled;
    document.getElementById('btnBatchImport').disabled = !enabled;
  },

  openOfflineSnapshot: async function (wsKey, wsMeta) {
    const snap = await OfflineCache.getSnapshot(wsKey);
    if (!snap) {
      this.showToast('Thiết bị đang ngoại tuyến và chưa có bản đệm cho kho này.', 'error');
      return false;
    }

    DriveStorage.mode = (wsMeta && wsMeta.kind) || snap.kind || 'gdrive';
    DriveStorage.activeWorkspaceKey = wsKey;
    DriveStorage.rootHandle = null;

    this.state.activeWorkspaceName = (wsMeta && wsMeta.name) || snap.name || 'Kho';
    this.state.offlineReadOnly = true;
    this.state.offlineSavedAt = snap.savedAt || '';
    this.state.config = snap.config || { schema_version: 2, folders: [], presets: [] };
    this.state.papers = Array.isArray(snap.papers) ? snap.papers : [];
    this.state.conflicts = [];
    this.state.selectedPaperId = null;
    this.state.checkedIds.clear();
    this.closeReader();
    LibraryUI.renderQuickPeek(null);

    const badge = document.getElementById('btnWorkspaceSwitcher');
    badge.classList.remove('disconnected');
    document.getElementById('workspaceBadgeText').textContent = `${this.state.activeWorkspaceName} (Đệm)`;

    document.getElementById('welcomeScreen').classList.add('hidden');
    document.getElementById('workspaceLayout').classList.remove('hidden');
    document.getElementById('searchInput').disabled = false;
    document.getElementById('btnRescan').disabled = false;
    this.setWorkspaceWriteEnabled(false);

    this.renderAll();
    this.updateSessionBanner();
    this.showToast(`Đang xem bản đệm ngoại tuyến của "${this.state.activeWorkspaceName}" (chỉ đọc).`, '');
    return true;
  },

  handleAuthExpired: function () {
    this.state.sessionExpired = true;
    this.updateSessionBanner();
    this.showToast('Phiên Google Drive đã hết hạn — bấm "Gia hạn phiên" ở thanh phía trên (dữ liệu đang mở vẫn được giữ).', 'error');
  },

  renewCloudSessionInPlace: async function (autoSaveNote) {
    if (navigator.onLine === false) {
      this.showToast('Thiết bị đang ngoại tuyến — chưa thể gia hạn phiên Google Drive.', 'error');
      return false;
    }
    this.setSyncIndicator('Đang gia hạn…', '', true);
    try {
      await GDriveCloud.renewSession();
      this.state.sessionExpired = false;
      this.updateSessionBanner();
      this.showToast(`Đã gia hạn phiên Google Drive (${GDriveCloud.userEmail}).`, 'success');
      if (autoSaveNote && NoteEditor.isDirty) {
        await NoteEditor.saveNow(false);
      }
      return true;
    } catch (err) {
      if (err.name !== 'AbortError') {
        this.showToast(err.message, 'error');
        this.openGDriveModal(null);
      }
      return false;
    } finally {
      this.setSyncIndicator('', '', false);
      this.updateSessionBanner();
    }
  },

  formatShortTime: function (isoStr) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      const pad = n => String(n).padStart(2, '0');
      return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
    } catch {
      return isoStr.slice(0, 16);
    }
  },

  updateSessionBanner: function () {
    const banner = document.getElementById('sessionBanner');
    const msgEl = document.getElementById('sessionBannerMsg');
    const actEl = document.getElementById('sessionBannerActions');
    if (!banner || !msgEl || !actEl) return;

    // 1. Chế độ xem bản đệm ngoại tuyến
    if (this.state.offlineReadOnly) {
      const online = navigator.onLine !== false;
      const timeStr = this.formatShortTime(this.state.offlineSavedAt);
      banner.className = 'session-banner ' + (online ? '' : 'warn');
      msgEl.innerHTML = AppUtils.icon(online ? 'sync' : 'alert') + `<span>${
        online
          ? `Đã có mạng trở lại — đang xem bản đệm lúc ${AppUtils.escapeHtml(timeStr)} (chỉ đọc).`
          : `Đang ngoại tuyến — xem bản đệm lúc ${AppUtils.escapeHtml(timeStr)} (chỉ đọc, chưa lưu thay đổi).`
      }</span>`;
      actEl.innerHTML = `<button type="button" id="btnBannerSyncOnline" class="btn btn-primary btn-sm" ${online ? '' : 'disabled'}>Đồng bộ lại</button>`;
      document.getElementById('btnBannerSyncOnline').addEventListener('click', () => this.reloadWorkspace(true));
      this.setSyncIndicator('Chỉ đọc offline', 'warn', false);
      return;
    }

    // 2. Phiên Google Drive đã hết hạn (giữ nguyên trang & ghi chú đang viết)
    if (DriveStorage.isCloudMode() && (this.state.sessionExpired || !GDriveCloud.isSignedIn())) {
      banner.className = 'session-banner danger';
      msgEl.innerHTML = AppUtils.icon('alert') + '<span>Phiên Google Drive đã hết hạn — bài đang mở và ghi chú đang viết vẫn được giữ nguyên.</span>';
      actEl.innerHTML = '<button type="button" id="btnBannerRenewNow" class="btn btn-danger btn-sm">Gia hạn phiên</button>';
      document.getElementById('btnBannerRenewNow').addEventListener('click', () => this.renewCloudSessionInPlace(true));
      this.setSyncIndicator('Hết phiên Drive', 'danger', false);
      return;
    }

    // 3. Phiên Google Drive sắp hết hạn trong < 5 phút
    if (DriveStorage.isCloudMode() && GDriveCloud.isSignedIn()) {
      const remainMs = GDriveCloud.msUntilExpiry();
      if (remainMs > 0 && remainMs < 5 * 60 * 1000) {
        const mins = Math.max(1, Math.ceil(remainMs / 60000));
        banner.className = 'session-banner warn';
        msgEl.innerHTML = AppUtils.icon('info') + `<span>Phiên Google Drive sắp hết hạn (còn khoảng ${mins} phút). Gia hạn trước để không gián đoạn khi lưu ghi chú.</span>`;
        actEl.innerHTML = '<button type="button" id="btnBannerRenewSoon" class="btn btn-outline btn-sm">Gia hạn ngay</button>';
        document.getElementById('btnBannerRenewSoon').addEventListener('click', () => this.renewCloudSessionInPlace(true));
        return;
      }
    }

    banner.className = 'session-banner hidden';
    msgEl.innerHTML = '';
    actEl.innerHTML = '';
  },

  OFFLINE_GRACE_MS: 10000,
  _offlineTimer: null,

  startSessionAndNetworkMonitor: function () {
    setInterval(() => {
      if (DriveStorage.isCloudMode() && DriveStorage.activeWorkspaceKey) {
        if (!GDriveCloud.isSignedIn() && !this.state.offlineReadOnly && !this.state.sessionExpired) {
          this.state.sessionExpired = true;
        }
        this.updateSessionBanner();
      }
    }, 30000);

    // v6.5.1: giữ chữ đang gõ khi Safari/iPad đưa tab xuống nền hoặc đóng tab
    const flushDraft = () => { try { NoteEditor.writeDraftNow(); } catch {} };
    window.addEventListener('pagehide', flushDraft);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDraft(); });

    window.addEventListener('online', () => {
      if (this._offlineTimer) { clearTimeout(this._offlineTimer); this._offlineTimer = null; }
      this.refreshSavedWorkspacesUI();
      this.updateSessionBanner();
      if (this.state.offlineReadOnly) {
        this.showToast('Đã có mạng trở lại — bấm "Đồng bộ lại" để quay về chế độ chỉnh sửa.', 'success');
      }
    });

    window.addEventListener('offline', () => {
      this.refreshSavedWorkspacesUI();
      flushDraft();
      // v6.5.1: Wi-Fi chập chờn (iPad đổi mạng, ra khỏi phòng) thường chỉ mất vài giây —
      // chờ OFFLINE_GRACE_MS rồi mới khóa sang chỉ đọc; chữ đang gõ đã nằm trong bản nháp.
      if (this._offlineTimer) clearTimeout(this._offlineTimer);
      this._offlineTimer = setTimeout(() => {
        this._offlineTimer = null;
        if (navigator.onLine !== false) return;
        if (DriveStorage.isCloudMode() && DriveStorage.activeWorkspaceKey && !this.state.offlineReadOnly) {
          this.state.offlineReadOnly = true;
          this.state.offlineSavedAt = this.state.offlineSavedAt || new Date().toISOString();
          this.setWorkspaceWriteEnabled(false);
          this.updateSessionBanner();
          this.showToast('Mất mạng quá ' + Math.round(this.OFFLINE_GRACE_MS / 1000) + ' giây — chuyển sang xem chỉ đọc. Chữ chưa lưu đã được giữ làm bản nháp trên máy.', '');
        }
      }, this.OFFLINE_GRACE_MS);
    });
  }
});

document.addEventListener('DOMContentLoaded', () => App.init());
