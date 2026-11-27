/* ==========================================================================
 * MODULE 4: NoteEditor — Soạn thảo Markdown, tự động lưu debounce 1.8s,
 *           Xem trước offline, Phím tắt Ctrl+S / Ctrl+E, Chống mất dữ liệu
 * ========================================================================== */
const NoteEditor = {
  /** Ký hiệu nhanh mặc định (chung cho mọi ngành). Ký hiệu riêng của bạn lưu trong config.json của kho (ui.symbols). */
  DEFAULT_SYMBOLS: ['°C', 'μm', 'nm', 'Å', '±', '×', '→', '≈', '⁻¹', '²', '₂', 'μ', 'Ω'],

  getSymbols: function () {
    try {
      const ui = (App.state.config && App.state.config.ui) || {};
      const list = ParamSchema.sanitizeSymbols(ui.symbols);
      if (list.length > 0) return list;
    } catch {}
    return this.DEFAULT_SYMBOLS;
  },

  symbolButtonsHtml: function () {
    return this.getSymbols().map(sym =>
      `<button type="button" class="nt-btn" data-sym="${AppUtils.escapeHtml(sym)}">${AppUtils.escapeHtml(sym)}</button>`
    ).join('');
  },

  bindSymbolButtons: function () {
    document.querySelectorAll('#noteSymWrap [data-sym]').forEach(btn => {
      btn.addEventListener('click', () => this.insertAtCursor(btn.dataset.sym));
    });
  },

  refreshSymbols: function () {
    const wrap = document.getElementById('noteSymWrap');
    if (!wrap) return;
    wrap.innerHTML = this.symbolButtonsHtml();
    this.bindSymbolButtons();
  },

  currentPaper: null,
  diskNoteHash: null,
  isDirty: false,
  isPreview: false,
  isSaving: false,
  saveTimer: null,
  draftTimer: null,
  onPaperUpdated: null,

  _draftKey: function () {
    return (typeof DriveStorage !== 'undefined' && DriveStorage.activeWorkspaceKey) || '';
  },

  /** v6.5.1: giữ chữ chưa lưu trong IndexedDB để không mất khi mất mạng / Safari tải lại tab */
  scheduleDraftSave: function () {
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => this.writeDraftNow(), 700);
  },

  writeDraftNow: function () {
    if (this.draftTimer) { clearTimeout(this.draftTimer); this.draftTimer = null; }
    const ta = document.getElementById('noteTextarea');
    if (!ta || !this.currentPaper || !this.isDirty || this.readOnly) return Promise.resolve();
    return OfflineCache.saveDraft(this._draftKey(), this.currentPaper.id, ta.value, this.diskNoteHash);
  },

  checkDraft: async function (initialText) {
    const paper = this.currentPaper;
    if (!paper || this.readOnly) return;
    const draft = await OfflineCache.getDraft(this._draftKey(), paper.id);
    if (!draft || this.currentPaper !== paper) return;
    if (draft.text === initialText) { OfflineCache.deleteDraft(this._draftKey(), paper.id); return; }
    const bar = document.getElementById('noteDraftBar');
    const msg = document.getElementById('noteDraftText');
    if (!bar || !msg) return;
    const t = new Date(draft.savedAt);
    const when = isNaN(t) ? '' : t.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
    msg.textContent = `Có bản nháp ghi chú chưa lưu lên kho${when ? ' (' + when + ')' : ''}.`;
    bar.classList.remove('hidden');
    document.getElementById('btnNoteDraftRestore').onclick = () => {
      if (this.currentPaper !== paper) return;
      const ta = document.getElementById('noteTextarea');
      ta.value = draft.text;
      // Lưu theo bản gốc lúc viết nháp: nếu kho đã đổi từ đó, cơ chế xung đột sẽ hỏi lại thay vì ghi đè âm thầm
      if (draft.baseHash) this.diskNoteHash = draft.baseHash;
      this.isDirty = true;
      bar.classList.add('hidden');
      this.setStatus('Đã khôi phục bản nháp — đang lưu…', 'dirty');
      if (this.isPreview) document.getElementById('notePreview').innerHTML = AppUtils.renderMarkdownSafe(ta.value);
      this.saveNow(false);
    };
    document.getElementById('btnNoteDraftDiscard').onclick = () => {
      bar.classList.add('hidden');
      OfflineCache.deleteDraft(this._draftKey(), paper.id);
    };
  },

  mount: async function (containerEl, paper, initialText, onPaperUpdated, readOnly) {
    this.clearTimer();
    this.currentPaper = paper;
    this.isDirty = false;
    this.isPreview = false;
    this.isSaving = false;
    this.onPaperUpdated = onPaperUpdated;
    this.diskNoteHash = await AppUtils.sha256Short(initialText);

    containerEl.innerHTML = `
      <div class="note-editor-wrap">
        <div class="note-header-bar">
          <div class="note-title-wrap">
            <span class="note-title">Ghi chú</span>
            <span id="noteSaveState" class="note-save-state" role="status">Đã lưu</span>
          </div>
          <div class="note-mode-group">
            <button type="button" id="btnNoteModeToggle" class="btn btn-ghost btn-sm" title="Chuyển Soạn thảo / Xem trước (Ctrl+E)">${AppUtils.icon('eye')} Xem trước</button>
            <button type="button" id="btnNoteSaveNow" class="btn btn-ghost btn-sm" title="Lưu ngay (Ctrl+S)">Lưu</button>
          </div>
        </div>

        <div id="noteDraftBar" class="note-conflict-bar note-draft-bar hidden">
          <span id="noteDraftText">Có bản nháp ghi chú chưa lưu lên kho.</span>
          <div class="note-conflict-actions">
            <button type="button" id="btnNoteDraftRestore" class="btn btn-primary btn-sm">Khôi phục bản nháp</button>
            <button type="button" id="btnNoteDraftDiscard" class="btn btn-outline btn-sm">Bỏ bản nháp</button>
          </div>
        </div>

        <div id="noteConflictBar" class="note-conflict-bar hidden">
          <span id="noteConflictText">File ghi chú trên đĩa đã bị sửa từ máy khác hoặc trình soạn thảo ngoài.</span>
          <div class="note-conflict-actions">
            <button type="button" id="btnNoteReloadDisk" class="btn btn-outline btn-sm">Tải bản trên đĩa</button>
            <button type="button" id="btnNoteForceOverwrite" class="btn btn-danger btn-sm">Ghi đè bằng bản này</button>
          </div>
        </div>

        <div id="noteToolbar" class="note-toolbar">
          <button type="button" class="nt-btn" data-md="h2" title="Tiêu đề mục">H2</button>
          <button type="button" class="nt-btn" data-md="bold" title="In đậm"><strong>B</strong></button>
          <button type="button" class="nt-btn" data-md="list" title="Danh sách gạch đầu dòng">Danh sách</button>
          <button type="button" class="nt-btn" data-md="quote" title="Trích nguyên văn kèm số trang">Trích</button>
          <button type="button" class="nt-btn" data-md="table" title="Chèn bảng thông số">Bảng</button>
          <button type="button" id="btnNoteAddFigure" class="nt-btn" title="Chèn ảnh đồ thị vào figures/ (hoặc dán Ctrl+V trực tiếp)">Ảnh</button>
          <input type="file" id="inpNoteFigureFile" accept=".png,.jpg,.jpeg,.webp" class="hidden" />
          <span class="nt-sep"></span>
          <span id="noteSymWrap" class="note-sym-wrap">${NoteEditor.symbolButtonsHtml()}</span>
        </div>

        <textarea id="noteTextarea" class="note-textarea" spellcheck="false"></textarea>
        <div id="notePreview" class="note-preview hidden"></div>
      </div>
    `;

    const ta = document.getElementById('noteTextarea');
    ta.value = initialText;
    this.readOnly = Boolean(readOnly);
    if (this.readOnly) {
      ta.readOnly = true;
      this.setStatus('Chỉ đọc (ngoại tuyến)', 'dirty');
      const saveBtn = document.getElementById('btnNoteSaveNow');
      if (saveBtn) saveBtn.disabled = true;
      const tb = document.getElementById('noteToolbar');
      if (tb) tb.classList.add('hidden');
    }

    ta.addEventListener('input', () => {
      this.isDirty = true;
      this.setStatus('Chưa lưu…', 'dirty');
      this.scheduleAutoSave();
      this.scheduleDraftSave();
    });

    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        this.saveNow(false);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        this.togglePreview();
      }
    });

    ta.addEventListener('paste', async (e) => {
      if (this.readOnly || !this.currentPaper) return;
      const items = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
      const imgItem = items.find(it => it.kind === 'file' && /^image\/(png|jpeg|webp)$/i.test(it.type));
      if (!imgItem) return;
      e.preventDefault();
      const file = imgItem.getAsFile();
      if (file) await this.attachFigureFile(file);
    });

    const btnFig = document.getElementById('btnNoteAddFigure');
    const inpFig = document.getElementById('inpNoteFigureFile');
    if (btnFig && inpFig) {
      btnFig.addEventListener('click', () => {
        if (this.readOnly) return;
        inpFig.click();
      });
      inpFig.addEventListener('change', async (e) => {
        const f = e.target.files && e.target.files[0];
        inpFig.value = '';
        if (f) await this.attachFigureFile(f);
      });
    }

    const prevEl = document.getElementById('notePreview');
    if (prevEl) {
      prevEl.addEventListener('click', (e) => {
        const pBtn = e.target.closest('[data-jump-page]');
        if (pBtn && this.currentPaper && typeof App !== 'undefined' && App.jumpToPaperPage) {
          App.jumpToPaperPage(this.currentPaper.id, Number(pBtn.dataset.jumpPage));
          return;
        }
        const img = e.target.closest('img.note-fig-img');
        if (img && img.src && img.src.startsWith('blob:')) {
          window.open(img.src, '_blank');
        }
      });
    }

    document.getElementById('btnNoteModeToggle').addEventListener('click', () => this.togglePreview());
    document.getElementById('btnNoteSaveNow').addEventListener('click', () => this.saveNow(false));

    document.getElementById('btnNoteReloadDisk').addEventListener('click', async () => {
      if (!this.currentPaper) return;
      const res = await DriveStorage.readPaperNote(this.currentPaper.id);
      ta.value = res.text;
      this.diskNoteHash = await AppUtils.sha256Short(res.text);
      this.isDirty = false;
      document.getElementById('noteConflictBar').classList.add('hidden');
      this.setStatus('Đã nạp bản trên đĩa', '');
      if (this.isPreview) document.getElementById('notePreview').innerHTML = AppUtils.renderMarkdownSafe(ta.value);
      App.showToast('Đã nạp lại nội dung ghi chú mới nhất từ Google Drive.', 'success');
    });

    document.getElementById('btnNoteForceOverwrite').addEventListener('click', () => {
      this.saveNow(true);
    });

    const toolbar = document.getElementById('noteToolbar');
    toolbar.querySelectorAll('[data-md]').forEach(btn => {
      btn.addEventListener('click', () => this.insertMarkdownFormat(btn.dataset.md));
    });
    this.bindSymbolButtons();
    this.checkDraft(initialText);
  },

  setStatus: function (text, cls) {
    const el = document.getElementById('noteSaveState');
    if (!el) return;
    el.textContent = text;
    el.className = 'note-save-state ' + (cls || '');
  },

  scheduleAutoSave: function () {
    this.clearTimer();
    this.saveTimer = setTimeout(() => this.saveNow(false), 1800);
  },

  clearTimer: function () {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  },

  saveNow: async function (forceOverwrite) {
    if (!this.currentPaper || this.isSaving || this.readOnly) return true;
    const ta = document.getElementById('noteTextarea');
    if (!ta) return true;
    if (!this.isDirty && !forceOverwrite) return true;

    this.clearTimer();
    // Chờ các lần ghi metadata khác (thông số, trạng thái) xong để không lệch revision
    try { if (typeof App !== 'undefined' && App._metaQueue) await App._metaQueue; } catch {}
    if (this.isSaving || !this.currentPaper) return true;
    this.isSaving = true;
    this.setStatus('Đang lưu…', 'saving');

    try {
      const textToSave = ta.value;
      const { savedPaper, newNoteHash } = await DriveStorage.savePaperNote(
        this.currentPaper,
        textToSave,
        this.diskNoteHash,
        forceOverwrite
      );
      this.currentPaper = savedPaper;
      this.diskNoteHash = newNoteHash;
      this.isDirty = (ta.value !== textToSave);
      if (!this.isDirty) {
        if (this.draftTimer) { clearTimeout(this.draftTimer); this.draftTimer = null; }
        OfflineCache.deleteDraft(this._draftKey(), savedPaper.id);
      } else {
        this.scheduleDraftSave();
      }

      const conflictBar = document.getElementById('noteConflictBar');
      if (conflictBar) conflictBar.classList.add('hidden');

      this.setStatus(this.isDirty ? 'Chưa lưu…' : 'Đã lưu', this.isDirty ? 'dirty' : '');

      // Cập nhật nhãn Rev # tại chỗ mà KHÔNG vẽ lại khung textarea (tránh nhảy con trỏ)
      const revEl = document.getElementById('peekRevLabel');
      if (revEl && savedPaper.sync) {
        revEl.textContent = `Rev ${savedPaper.sync.revision}, lưu trên ${savedPaper.sync.updated_by}`;
      }

      if (typeof this.onPaperUpdated === 'function') {
        this.onPaperUpdated(savedPaper);
      }
      if (this.isDirty) this.scheduleAutoSave();
      return true;
    } catch (err) {
      if (err.code === 'NOTE_CONFLICT') {
        this.setStatus('Xung đột, chưa lưu', 'error');
        const bar = document.getElementById('noteConflictBar');
        const msg = document.getElementById('noteConflictText');
        if (bar && msg) {
          msg.textContent = err.message + ' Chọn giữ bản nào:';
          bar.classList.remove('hidden');
        }
        App.showToast(err.message, 'error');
      } else if (err && err.code === 'GDRIVE_AUTH_EXPIRED') {
        this.setStatus('Hết phiên Drive — chưa lưu', 'error');
        if (typeof App !== 'undefined' && App.handleAuthExpired) App.handleAuthExpired();
      } else {
        this.setStatus('Lưu thất bại', 'error');
        App.showToast('Lỗi lưu ghi chú: ' + err.message, 'error');
      }
      this.writeDraftNow();
      return false;
    } finally {
      this.isSaving = false;
    }
  },

  flushIfDirty: async function () {
    if (this.isDirty && this.currentPaper) {
      return await this.saveNow(false);
    }
    return true;
  },

  _previewBlobUrls: [],

  _revokePreviewBlobs: function () {
    while (this._previewBlobUrls.length) {
      try { URL.revokeObjectURL(this._previewBlobUrls.pop()); } catch {}
    }
  },

  attachFigureFile: async function (file) {
    if (!this.currentPaper || this.readOnly) return;
    this.setStatus('Đang tải ảnh…', 'saving');
    try {
      const relPath = await DriveStorage.saveFigureImage(this.currentPaper.id, file);
      const caption = (file.name && file.name !== 'image.png')
        ? file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')
        : 'Hình minh họa';
      this.insertAtCursor(`\n![${caption}](${relPath})\n`);
      this.setStatus('Đã lưu ảnh vào figures/', '');
      if (typeof App !== 'undefined') App.showToast('Đã lưu ảnh vào ' + relPath, 'success');
    } catch (err) {
      if (err && err.code === 'GDRIVE_AUTH_EXPIRED' && typeof App !== 'undefined') {
        App.handleAuthExpired();
      } else if (typeof App !== 'undefined') {
        App.showToast('Không lưu được ảnh: ' + err.message, 'error');
      }
      this.setStatus('Lỗi tải ảnh', 'error');
    }
  },

  _hydratePreviewFigures: async function (prevEl) {
    this._revokePreviewBlobs();
    if (!prevEl) return;
    const imgs = Array.from(prevEl.querySelectorAll('img[data-fig-src]'));
    if (imgs.length === 0) return;
    const paper = this.currentPaper;
    for (const img of imgs) {
      if (this.currentPaper !== paper || !this.isPreview) return;
      const rel = img.dataset.figSrc;
      try {
        const file = await DriveStorage.loadFigureBlob(rel);
        if (this.currentPaper !== paper || !this.isPreview) return;
        const url = URL.createObjectURL(file);
        this._previewBlobUrls.push(url);
        img.src = url;
      } catch {
        const fig = img.closest('figure');
        if (fig) {
          const errEl = document.createElement('div');
          errEl.className = 'note-fig-err';
          errEl.textContent = `Không tải được ảnh (${rel})`;
          img.replaceWith(errEl);
        }
      }
    }
  },

  unmount: function () {
    this.clearTimer();
    this._revokePreviewBlobs();
    if (this.isDirty) this.writeDraftNow();
    if (this.draftTimer) { clearTimeout(this.draftTimer); this.draftTimer = null; }
    this.currentPaper = null;
    this.diskNoteHash = null;
    this.isDirty = false;
    this.isPreview = false;
  },

  togglePreview: function () {
    const ta = document.getElementById('noteTextarea');
    const prev = document.getElementById('notePreview');
    const tb = document.getElementById('noteToolbar');
    const btn = document.getElementById('btnNoteModeToggle');
    if (!ta || !prev) return;

    this.isPreview = !this.isPreview;
    if (this.isPreview) {
      prev.innerHTML = AppUtils.renderMarkdownSafe(ta.value);
      this._hydratePreviewFigures(prev);
      ta.classList.add('hidden');
      tb.classList.add('hidden');
      prev.classList.remove('hidden');
      btn.innerHTML = AppUtils.icon('edit') + ' Soạn thảo';
    } else {
      this._revokePreviewBlobs();
      prev.classList.add('hidden');
      ta.classList.remove('hidden');
      tb.classList.remove('hidden');
      btn.innerHTML = AppUtils.icon('eye') + ' Xem trước';
      ta.focus();
    }
  },

  insertAtCursor: function (snippet) {
    const ta = document.getElementById('noteTextarea');
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    ta.value = ta.value.slice(0, start) + snippet + ta.value.slice(end);
    ta.selectionStart = ta.selectionEnd = start + snippet.length;
    ta.focus();
    ta.dispatchEvent(new Event('input'));
  },

  insertMarkdownFormat: function (type) {
    const ta = document.getElementById('noteTextarea');
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const sel = ta.value.slice(start, end);

    let insert = '';
    if (type === 'h2') insert = `\n## ${sel || 'Tiêu đề mục'}\n`;
    else if (type === 'bold') insert = `**${sel || 'chữ in đậm'}**`;
    else if (type === 'list') insert = `\n- ${sel || 'Nội dung...'}`;
    else if (type === 'quote') insert = `\n> "${sel || 'Đoạn trích dẫn'}" — [p.?]\n`;
    else if (type === 'table') {
      insert = `\n| Thông số | Giá trị | Đơn vị |\n| --- | --- | --- |\n|  |  |  |\n`;
    }
    this.insertAtCursor(insert);
  }
};
