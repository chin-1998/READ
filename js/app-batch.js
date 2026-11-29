/* ==========================================================================
 * MODULE 6c: App — Nhập hàng loạt (Batch Import)
 * ========================================================================== */
Object.assign(App, {
  /* ---------- v6.2: NHẬP HÀNG LOẠT (BATCH IMPORT) ---------- */
  renderBatchFolderCheckboxes: function (preChecked) {
    const container = document.getElementById('batchFolderCheckboxes');
    const folders = this.state.config.folders || [];
    const checkedSet = new Set(preChecked || []);
    if (folders.length === 0) {
      container.innerHTML = '<span class="muted-note">(Chưa có thư mục dự án)</span>';
      return;
    }
    container.innerHTML = folders.map(f => `
      <label class="folder-check-label" style="height:26px;font-size:12.5px;">
        <input type="checkbox" class="batch-folder-cb" value="${AppUtils.escapeHtml(f.id)}" ${checkedSet.has(f.id) ? 'checked' : ''} />
        <span class="folder-dot" style="background:${AppUtils.escapeHtml(f.color)};width:8px;height:8px;"></span>
        <span>${AppUtils.escapeHtml(f.name)}</span>
      </label>
    `).join('');
  },

  openBatchModal: function (initialFiles) {
    const modal = document.getElementById('batchImportModal');
    const activeF = this.state.filters.folder;
    const preChecked = (activeF && activeF !== 'all' && activeF !== '__uncategorized__') ? [activeF] : [];
    this.renderBatchFolderCheckboxes(preChecked);

    const activeDt = this.state.filters.docType;
    document.getElementById('batchDefaultDocType').value = (activeDt && activeDt !== 'all') ? activeDt : 'auto';
    document.getElementById('batchChkOnlineLookup').checked = AppUtils.isAutoExternalLookupEnabled();
    document.getElementById('batchProgressWrap').classList.add('hidden');
    modal.classList.remove('hidden');
    this.renderBatchTable();

    if (initialFiles && initialFiles.length > 0) {
      this.addFilesToBatchQueue(initialFiles);
    } else {
      setTimeout(() => document.getElementById('batchDropZone').focus(), 30);
    }
  },

  bindBatchModal: function () {
    const modal = document.getElementById('batchImportModal');
    const dropZone = document.getElementById('batchDropZone');
    const fileInput = document.getElementById('inputBatchFiles');

    const close = () => {
      if (this.state.batchSaving) return;
      this.state.batchAbortScan = true;
      modal.classList.add('hidden');
    };

    document.getElementById('btnBatchImport').addEventListener('click', () => this.openBatchModal(null));
    document.getElementById('btnCloseBatchModal').addEventListener('click', close);
    document.getElementById('btnCancelBatch').addEventListener('click', close);

    dropZone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      this.addFilesToBatchQueue(e.target.files);
      fileInput.value = '';
    });
    dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      this.addFilesToBatchQueue(e.dataTransfer.files);
    });

    document.getElementById('btnBatchStopScan').addEventListener('click', () => {
      this.state.batchAbortScan = true;
    });

    document.getElementById('batchCheckAll').addEventListener('change', (e) => {
      const checked = e.target.checked;
      this.state.batchQueue.forEach(item => {
        if (item.scanState !== 'error') item.selected = checked;
      });
      this.renderBatchTable();
    });

    document.getElementById('btnBatchClearQueue').addEventListener('click', () => {
      if (this.state.batchSaving) return;
      this.state.batchAbortScan = true;
      this.state.batchQueue = [];
      document.getElementById('batchProgressWrap').classList.add('hidden');
      this.renderBatchTable();
    });

    document.getElementById('btnBatchSaveAll').addEventListener('click', () => this.saveBatchQueue());
  },

  detectBatchDuplicate: function (item, currentIdx) {
    const normDoi = AppUtils.normalizeDoi(item.doi || '').toLowerCase();
    const normIsbn = AppUtils.normalizeIsbn(item.isbn || '');
    const normTitle = AppUtils.toAsciiSlug(item.title || '').toLowerCase();

    for (const p of this.state.papers) {
      if (normDoi && AppUtils.normalizeDoi(p.doi || '').toLowerCase() === normDoi) {
        return `Trùng DOI với "${p.id}"`;
      }
      if (normIsbn && AppUtils.normalizeIsbn(p.isbn || '') === normIsbn) {
        return `Trùng ISBN với "${p.id}"`;
      }
      if (normTitle.length >= 14 && AppUtils.toAsciiSlug(p.title || '').toLowerCase() === normTitle) {
        return `Trùng tiêu đề với "${p.id}"`;
      }
    }
    // Kiểm tra trùng với các dòng đứng trước trong chính đợt nhập
    for (let i = 0; i < currentIdx; i++) {
      const prev = this.state.batchQueue[i];
      if (!prev) continue;
      if (normDoi && AppUtils.normalizeDoi(prev.doi || '').toLowerCase() === normDoi) {
        return 'Trùng DOI trong đợt nhập';
      }
      if (normIsbn && AppUtils.normalizeIsbn(prev.isbn || '') === normIsbn) {
        return 'Trùng ISBN trong đợt nhập';
      }
      if (normTitle.length >= 14 && AppUtils.toAsciiSlug(prev.title || '').toLowerCase() === normTitle) {
        return 'Trùng tiêu đề trong đợt nhập';
      }
    }
    return '';
  },

  addFilesToBatchQueue: async function (fileList) {
    const incoming = Array.from(fileList || []).filter(Boolean);
    if (incoming.length === 0) return;

    let skipped = 0;
    const defaultType = document.getElementById('batchDefaultDocType').value;
    const curYear = new Date().getFullYear();

    for (const file of incoming) {
      if (!AppUtils.isAllowedFile(file)) {
        skipped++;
        continue;
      }
      // Bỏ qua nếu cùng file name + size đã có sẵn trong hàng đợi
      if (this.state.batchQueue.some(x => x.file.name === file.name && x.file.size === file.size)) {
        continue;
      }
      const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
      this.state.batchQueue.push({
        uid: 'b_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        file,
        selected: true,
        scanState: 'pending', // pending | scanning | done | dup | error
        statusMsg: 'Chờ quét…',
        dupReason: '',
        doc_type: defaultType === 'auto' ? 'article' : defaultType,
        forceDocType: defaultType !== 'auto',
        title: cleanName,
        authors: [],
        year: curYear,
        journal: '',
        book_title: '',
        publisher: '',
        pages: '',
        edition: '',
        venue: '',
        location: '',
        doi: '',
        isbn: '',
        extraTags: []
      });
    }

    if (skipped > 0) {
      this.showToast(`Bỏ qua ${skipped} tệp không thuộc định dạng hỗ trợ (PDF, PNG/JPG/WEBP, PPTX, EPUB).`, 'error');
    }
    this.renderBatchTable();
    if (!this.state.batchScanning) {
      await this.runBatchScan();
    }
  },

  runBatchScan: async function () {
    if (this.state.batchScanning) return;
    this.state.batchScanning = true;
    this.state.batchAbortScan = false;

    const progWrap = document.getElementById('batchProgressWrap');
    const progText = document.getElementById('batchProgressText');
    const progFill = document.getElementById('batchProgressFill');
    const btnStop = document.getElementById('btnBatchStopScan');
    const doOnline = document.getElementById('batchChkOnlineLookup').checked;

    progWrap.classList.remove('hidden');
    btnStop.classList.remove('hidden');
    this.renderBatchTable();

    const queue = this.state.batchQueue;
    let doneCount = queue.filter(x => x.scanState !== 'pending').length;

    for (let i = 0; i < queue.length; i++) {
      if (this.state.batchAbortScan) break;
      const item = queue[i];
      if (item.scanState !== 'pending') continue;

      item.scanState = 'scanning';
      item.statusMsg = 'Đang quét…';
      progText.textContent = `Đang quét ${doneCount + 1}/${queue.length}: ${item.file.name}`;
      progFill.style.width = Math.round(((doneCount + 0.3) / queue.length) * 100) + '%';
      this.renderBatchTable();

      try {
        const localMeta = await PdfMetaExtractor.extractFromFile(item.file);
        if (!item.forceDocType && localMeta.doc_type) item.doc_type = localMeta.doc_type;
        if (localMeta.title) item.title = localMeta.title;
        if (localMeta.authors.length > 0) item.authors = localMeta.authors;
        if (localMeta.year) item.year = localMeta.year;
        if (localMeta.journal) item.journal = localMeta.journal;
        if (localMeta.publisher) item.publisher = localMeta.publisher;
        if (localMeta.edition) item.edition = localMeta.edition;
        if (localMeta.doi) item.doi = localMeta.doi;
        if (localMeta.isbn) item.isbn = localMeta.isbn;
        if (localMeta.isSupportingInfo) item.extraTags = ['SI'];

        let apiOk = false;
        if (doOnline && navigator.onLine !== false) {
          if (item.doi) {
            try {
              const cr = await AppUtils.fetchMetadataByDoi(item.doi);
              if (!item.forceDocType && cr.doc_type && !localMeta.hasExplicitThesis && localMeta.doc_type !== 'poster') {
                item.doc_type = cr.doc_type;
              }
              if (cr.title) item.title = localMeta.isSupportingInfo ? `[SI] ${cr.title}` : cr.title;
              if (cr.authors.length > 0) item.authors = cr.authors;
              if (cr.year) item.year = cr.year;
              if (cr.journal) item.journal = cr.journal;
              if (cr.book_title) item.book_title = cr.book_title;
              if (cr.publisher) item.publisher = cr.publisher;
              if (cr.pages) item.pages = cr.pages;
              if (cr.isbn) item.isbn = cr.isbn;
              item.statusMsg = 'Crossref OK';
              apiOk = true;
            } catch {
              item.statusMsg = 'Có DOI (chưa tra được Crossref)';
            }
            await new Promise(r => setTimeout(r, 300));
          } else if (item.isbn) {
            try {
              const bk = await AppUtils.fetchMetadataByIsbn(item.isbn);
              if (!item.forceDocType) item.doc_type = 'book';
              if (bk.title) item.title = bk.title;
              if (bk.authors.length > 0) item.authors = bk.authors;
              if (bk.year) item.year = bk.year;
              if (bk.publisher) item.publisher = bk.publisher;
              if (bk.edition) item.edition = bk.edition;
              if (bk.doi) item.doi = bk.doi;
              item.statusMsg = 'ISBN OK';
              apiOk = true;
            } catch {
              item.statusMsg = 'Có ISBN (chưa tra được)';
            }
            await new Promise(r => setTimeout(r, 300));
          }
        }

        if (!apiOk && !item.doi && !item.isbn) {
          item.statusMsg = localMeta.source ? `Quét từ ${localMeta.source}` : 'Điền từ tên tệp';
        }

        const dup = this.detectBatchDuplicate(item, i);
        if (dup) {
          item.scanState = 'dup';
          item.dupReason = dup;
          item.statusMsg = dup;
          item.selected = false;
        } else {
          item.scanState = 'done';
        }
      } catch (err) {
        item.scanState = 'error';
        item.statusMsg = 'Lỗi quét: ' + err.message;
      }

      doneCount++;
      progFill.style.width = Math.round((doneCount / queue.length) * 100) + '%';
      this.renderBatchTable();
    }

    this.state.batchScanning = false;
    btnStop.classList.add('hidden');
    progText.textContent = this.state.batchAbortScan
      ? `Đã dừng quét (${doneCount}/${queue.length} tệp đã xử lý).`
      : `Đã quét xong ${queue.length} tệp. Kiểm tra lại thông tin rồi bấm Lưu vào kho.`;
    this.renderBatchTable();
  },

  renderBatchTable: function () {
    const queue = this.state.batchQueue;
    const wrap = document.getElementById('batchTableWrap');
    const tbody = document.getElementById('batchTableBody');
    const btnSave = document.getElementById('btnBatchSaveAll');
    const btnClear = document.getElementById('btnBatchClearQueue');
    const summary = document.getElementById('batchSummaryText');
    const checkAll = document.getElementById('batchCheckAll');

    if (queue.length === 0) {
      wrap.classList.add('hidden');
      btnClear.classList.add('hidden');
      btnSave.disabled = true;
      btnSave.textContent = 'Lưu vào kho';
      summary.textContent = 'Chưa có tệp nào trong hàng đợi.';
      return;
    }

    wrap.classList.remove('hidden');
    btnClear.classList.remove('hidden');

    const selectedCount = queue.filter(x => x.selected).length;
    const dupCount = queue.filter(x => x.scanState === 'dup').length;
    checkAll.checked = selectedCount > 0 && selectedCount === queue.length;
    checkAll.indeterminate = selectedCount > 0 && selectedCount < queue.length;

    summary.textContent = `Đã chọn ${selectedCount}/${queue.length} tệp` + (dupCount > 0 ? ` · ${dupCount} mục có dấu hiệu trùng` : '');
    btnSave.disabled = this.state.batchScanning || this.state.batchSaving || selectedCount === 0;
    btnSave.textContent = this.state.batchSaving ? 'Đang lưu…' : `Lưu ${selectedCount} tài liệu vào kho`;

    const esc = AppUtils.escapeHtml.bind(AppUtils);
    const typeOptions = (cur) => AppUtils.DOC_TYPE_ORDER.map(k =>
      `<option value="${k}" ${k === cur ? 'selected' : ''}>${AppUtils.DOC_TYPES[k].short}</option>`
    ).join('');

    const getVenueVal = (item) => {
      if (item.doc_type === 'thesis') return item.publisher || item.journal || '';
      if (item.doc_type === 'chapter') return item.book_title || item.journal || '';
      if (item.doc_type === 'book') return item.publisher || item.journal || '';
      if (item.doc_type === 'poster') return item.venue || item.journal || '';
      return item.journal || '';
    };

    tbody.innerHTML = queue.map(item => {
      const rowCls = item.scanState === 'dup' ? 'batch-row-dup' : (item.scanState === 'error' ? 'batch-row-err' : '');
      const stCls = item.scanState === 'done' ? 'ok' : (item.scanState === 'dup' ? 'warn' : (item.scanState === 'error' ? 'err' : 'scan'));
      const sizeMB = (item.file.size / (1024 * 1024)).toFixed(1);
      return `
        <tr class="${rowCls}" data-uid="${esc(item.uid)}">
          <td style="text-align:center;"><input type="checkbox" class="b-sel" ${item.selected ? 'checked' : ''} aria-label="Chọn lưu tệp này" /></td>
          <td>
            <div class="batch-file-name" title="${esc(item.file.name)} (${sizeMB} MB)">${esc(item.file.name)}</div>
            <div class="batch-status-line ${stCls}" title="${esc(item.statusMsg)}">${esc(item.statusMsg)}</div>
          </td>
          <td><select class="b-type" aria-label="Loại tài liệu">${typeOptions(item.doc_type)}</select></td>
          <td><input type="text" class="b-title" value="${esc(item.title)}" aria-label="Tiêu đề" /></td>
          <td><input type="text" class="b-authors" value="${esc((item.authors || []).join(', '))}" placeholder="Tác giả…" aria-label="Tác giả" /></td>
          <td><input type="number" class="b-year" value="${item.year || ''}" min="1950" max="2035" aria-label="Năm" /></td>
          <td><input type="text" class="b-venue" value="${esc(getVenueVal(item))}" placeholder="Nguồn / NXB / Hội nghị" aria-label="Nguồn xuất bản" /></td>
          <td><button type="button" class="btn-icon danger b-del" title="Gỡ khỏi đợt nhập" aria-label="Gỡ dòng">${AppUtils.icon('x', 'ic-sm')}</button></td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr[data-uid]').forEach(tr => {
      const item = queue.find(x => x.uid === tr.dataset.uid);
      if (!item) return;

      tr.querySelector('.b-sel').addEventListener('change', (e) => {
        item.selected = e.target.checked;
        this.renderBatchTable();
      });
      tr.querySelector('.b-type').addEventListener('change', (e) => {
        item.doc_type = e.target.value;
        item.forceDocType = true;
      });
      tr.querySelector('.b-title').addEventListener('input', (e) => { item.title = e.target.value; });
      tr.querySelector('.b-authors').addEventListener('input', (e) => {
        item.authors = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
      });
      tr.querySelector('.b-year').addEventListener('input', (e) => { item.year = Number(e.target.value) || new Date().getFullYear(); });
      tr.querySelector('.b-venue').addEventListener('input', (e) => {
        const v = e.target.value.trim();
        if (item.doc_type === 'chapter') item.book_title = v;
        else if (item.doc_type === 'book' || item.doc_type === 'thesis') item.publisher = v;
        else if (item.doc_type === 'poster') item.venue = v;
        else item.journal = v;
      });
      tr.querySelector('.b-del').addEventListener('click', () => {
        if (this.state.batchSaving) return;
        this.state.batchQueue = this.state.batchQueue.filter(x => x.uid !== item.uid);
        this.renderBatchTable();
      });
    });
  },

  saveBatchQueue: async function () {
    if (this.state.batchSaving || this.state.batchScanning) return;
    const targets = this.state.batchQueue.filter(x => x.selected);
    if (targets.length === 0) return;

    await NoteEditor.flushIfDirty();
    this.state.batchSaving = true;
    this.renderBatchTable();

    const sharedFolders = [...document.querySelectorAll('.batch-folder-cb:checked')].map(el => el.value);
    const sharedStatus = document.getElementById('batchDefaultStatus').value || 'unread';
    const sharedTags = document.getElementById('batchDefaultTags').value.split(',').map(s => s.trim()).filter(Boolean);

    const progWrap = document.getElementById('batchProgressWrap');
    const progText = document.getElementById('batchProgressText');
    const progFill = document.getElementById('batchProgressFill');
    progWrap.classList.remove('hidden');
    document.getElementById('btnBatchStopScan').classList.add('hidden');

    let okCount = 0;
    const failedUids = new Set();
    const createdLogEntries = [];

    for (let i = 0; i < targets.length; i++) {
      const item = targets[i];
      progText.textContent = `Đang lưu ${i + 1}/${targets.length}: ${item.file.name}`;
      progFill.style.width = Math.round(((i + 0.4) / targets.length) * 100) + '%';

      try {
        const mergedTags = [...new Set([...sharedTags, ...(item.extraTags || [])])];
        const payload = {
          doc_type: item.doc_type,
          title: (item.title || '').trim() || item.file.name.replace(/\.[^.]+$/, ''),
          authors: item.authors || [],
          year: Number(item.year) || new Date().getFullYear(),
          journal: item.journal || '',
          book_title: item.book_title || '',
          publisher: item.publisher || '',
          pages: item.pages || '',
          edition: item.edition || '',
          venue: item.venue || '',
          location: item.location || '',
          doi: item.doi || '',
          isbn: item.isbn || '',
          folders: sharedFolders,
          tags: mergedTags,
          status: sharedStatus,
          pdfFile: item.file,
          skipSyncLog: true
        };
        const created = await DriveStorage.addNewPaper(payload);
        this.state.papers.unshift(created);
        createdLogEntries.push({ event: 'CREATE', id: created.id });
        okCount++;
      } catch (err) {
        failedUids.add(item.uid);
        item.scanState = 'error';
        item.statusMsg = 'Lưu thất bại: ' + err.message;
      }
      progFill.style.width = Math.round(((i + 1) / targets.length) * 100) + '%';
    }

    if (createdLogEntries.length > 0) {
      await DriveStorage.appendSyncLogBatch(createdLogEntries);
      if (this._rebuildPaperIndex) this._rebuildPaperIndex();
      this.scheduleSnapshotRefresh();
    }

    // Giữ lại các mục chưa chọn hoặc bị lỗi để người dùng kiểm tra
    this.state.batchQueue = this.state.batchQueue.filter(x => !x.selected || failedUids.has(x.uid));
    this.state.batchSaving = false;
    this.renderAll();

    if (failedUids.size === 0 && this.state.batchQueue.length === 0) {
      document.getElementById('batchImportModal').classList.add('hidden');
      this.showToast(`Đã nhập thành công ${okCount} tài liệu vào Google Drive.`, 'success');
    } else {
      this.renderBatchTable();
      this.showToast(
        failedUids.size > 0
          ? `Đã lưu ${okCount} tài liệu; còn ${failedUids.size} tệp lỗi cần xem lại.`
          : `Đã lưu ${okCount} tài liệu; vẫn giữ ${this.state.batchQueue.length} mục chưa chọn trong danh sách.`,
        failedUids.size > 0 ? 'error' : 'success'
      );
    }
  }
});
