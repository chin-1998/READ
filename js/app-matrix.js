/* ==========================================================================
 * MODULE 6b: App — Chế độ Ma trận, Lọc khoảng & Quản lý Bộ cột
 * ========================================================================== */
Object.assign(App, {
  /* ---------- v6: CHẾ ĐỘ MA TRẬN ---------- */
  setView: async function (view) {
    if (view === this.state.view) return;
    await NoteEditor.flushIfDirty();
    this.state.view = view;
    try { localStorage.setItem('rh_view', view); } catch {}
    this.renderAll();
  },

  currentMatrixPresetId: function () {
    const selectable = ParamSchema.getSelectable(this.state.config);
    if (selectable.length === 0) return '';
    // Đang mở thư mục trùng tên một bộ cột → tự chọn bộ cột đó
    const f = (this.state.config.folders || []).find(x => x.id === this.state.filters.folder);
    if (f && !this._presetPickedByUser) {
      const hit = selectable.find(p => p.name.toLowerCase() === f.name.toLowerCase());
      if (hit) return hit.id;
    }
    if (selectable.some(p => p.id === this.state.matrixPresetId)) return this.state.matrixPresetId;
    return selectable[0].id;
  },

  renderViewChrome: function () {
    const isMatrix = this.state.view === 'matrix';
    document.querySelectorAll('.view-btn').forEach(b => {
      const on = b.dataset.view === this.state.view;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    document.getElementById('matrixControls').classList.toggle('hidden', !isMatrix);
    document.getElementById('listSortWrap').classList.toggle('hidden', isMatrix);
    document.getElementById('listExportWrap').classList.toggle('hidden', isMatrix);
    document.querySelector('.paper-table').classList.toggle('hidden', isMatrix);
    document.getElementById('matrixWrap').classList.toggle('hidden', !isMatrix);

    const sel = document.getElementById('matrixPresetSelect');
    const presetId = this.currentMatrixPresetId();
    const selectable = ParamSchema.getSelectable(this.state.config);
    sel.innerHTML = selectable.map(p => `<option value="${AppUtils.escapeHtml(p.id)}">${AppUtils.escapeHtml(p.name)}</option>`).join('');
    sel.value = presetId;
  },

  getMatrixRows: function (filtered) {
    const rows = [...filtered];
    const { key, dir } = this.state.matrixSort;
    if (!key) return rows;
    const k = dir === 'asc' ? 1 : -1;
    if (key === '__paper') {
      return rows.sort((a, b) => ParamSchema.shortCite(a).localeCompare(ParamSchema.shortCite(b)) * k);
    }
    return rows.sort((a, b) => {
      const ea = (a.params || {})[key];
      const eb = (b.params || {})[key];
      if (!ea && !eb) return 0;
      if (!ea) return 1;            // ô trống luôn xuống cuối
      if (!eb) return -1;
      const na = Number.isFinite(ea.value), nb = Number.isFinite(eb.value);
      if (na && nb) return (ea.value - eb.value) * k;
      if (na !== nb) return na ? -1 : 1;
      return String(ea.display).localeCompare(String(eb.display)) * k;
    });
  },

  renderMatrix: function (filtered) {
    const wrap = document.getElementById('matrixWrap');
    const presetId = this.currentMatrixPresetId();
    const cols = ParamSchema.columnsFor(this.state.config, presetId);
    MatrixUI.render(wrap, this.getMatrixRows(filtered), cols, {
      sortKey: this.state.matrixSort.key,
      sortDir: this.state.matrixSort.dir,
      selectedId: this.state.selectedPaperId
    }, {
      onSort: (key) => {
        const s = this.state.matrixSort;
        if (s.key === key) {
          if (s.dir === 'asc') s.dir = 'desc'; else { s.key = null; s.dir = 'asc'; }
        } else { s.key = key; s.dir = 'asc'; }
        this.renderMatrix(this.getFilteredPapers());
      },
      onOpenPaper: (id) => this.openQuickPeek(id),
      onEditCell: (td) => this.editMatrixCell(td)
    });
  },

  editMatrixCell: function (td) {
    if (this.state.offlineReadOnly) {
      this.showToast('Đang xem bản đệm ngoại tuyến (chỉ đọc). Kết nối mạng và bấm Đồng bộ để chỉnh sửa.', '');
      return;
    }
    if (td.classList.contains('editing')) return;
    const paperId = td.dataset.id;
    const key = td.dataset.key;
    const paper = this.getPaperById ? this.getPaperById(paperId) : this.state.papers.find(p => p.id === paperId);
    if (!paper) return;
    const entry = (paper.params || {})[key];
    const col = ParamSchema.allColumnsByKey(this.state.config).get(key) || {};
    td.classList.add('editing');
    td.innerHTML = '<input class="mx-input" type="text" autocomplete="off" />';
    const input = td.firstChild;
    input.value = entry ? entry.display : '';
    input.placeholder = col.example || '';
    input.setAttribute('aria-label', `${col.label || key} — ${ParamSchema.shortCite(paper)}`);
    input.focus();
    input.select();

    let done = false;
    const finish = async (commit) => {
      if (done) return;
      done = true;
      if (commit) {
        const changed = await this.updatePaperParam(paperId, key, input.value, undefined);
        if (changed && this.state.selectedPaperId === paperId) {
          const fresh = this.state.papers.find(p => p.id === paperId);
          if (fresh) this.renderPeekParams(fresh);
        }
      }
      this.renderMatrix(this.getFilteredPapers());
      const again = document.querySelector(`.mx-cell[data-id="${CSS.escape(paperId)}"][data-key="${CSS.escape(key)}"]`);
      if (again) again.focus();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
  },

  bindMatrixControls: function () {
    document.querySelectorAll('.view-btn').forEach(b => b.addEventListener('click', () => this.setView(b.dataset.view)));

    document.getElementById('matrixPresetSelect').addEventListener('change', (e) => {
      this.state.matrixPresetId = e.target.value;
      this._presetPickedByUser = true;
      try { localStorage.setItem('rh_matrix_preset', e.target.value); } catch {}
      this.state.matrixSort = { key: null, dir: 'asc' };
      this.renderAll();
    });

    document.getElementById('btnParamFilter').addEventListener('click', () => {
      this.state.paramFilterOpen = !this.state.paramFilterOpen;
      this.renderParamFilterBar();
      if (this.state.paramFilterOpen) document.getElementById('pfColumn').focus();
    });
    document.getElementById('btnPfCancel').addEventListener('click', () => {
      this.state.paramFilterOpen = false;
      this.renderParamFilterBar();
    });
    document.getElementById('paramFilterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const key = document.getElementById('pfColumn').value;
      const parse = id => { const n = ParamSchema.parseNumbers(document.getElementById(id).value); return n.length ? n[0] : null; };
      const min = parse('pfMin');
      const max = parse('pfMax');
      if (!key) return;
      if (min === null && max === null) {
        this.showToast('Nhập ít nhất một đầu của khoảng (từ hoặc đến).', 'error');
        return;
      }
      const ranges = this.state.filters.paramRanges.filter(r => r.key !== key);
      ranges.push({ key, min, max });
      this.state.filters.paramRanges = ranges;
      document.getElementById('pfMin').value = '';
      document.getElementById('pfMax').value = '';
      this.renderAll();
    });

    document.getElementById('btnPresetManager').addEventListener('click', () => this.openPresetModal());
    document.getElementById('btnCopyMatrix').addEventListener('click', () => this.copyMatrix());
    document.getElementById('btnExportCsv').addEventListener('click', () => this.exportMatrixCsv());
  },

  renderParamFilterBar: function () {
    const bar = document.getElementById('paramFilterBar');
    const ranges = this.state.filters.paramRanges || [];
    const open = this.state.paramFilterOpen && this.state.view === 'matrix';
    bar.classList.toggle('hidden', ranges.length === 0 && !open);
    document.getElementById('paramFilterForm').classList.toggle('hidden', !open);

    const byKey = ParamSchema.allColumnsByKey(this.state.config);
    const fmt = v => (v === null || v === undefined) ? '' : ParamSchema.formatNumber(v);
    document.getElementById('paramFilterChips').innerHTML = ranges.map(r => {
      const c = byKey.get(r.key) || { label: r.key, unit: '' };
      const span = r.min !== null && r.max !== null ? `${fmt(r.min)}–${fmt(r.max)}` : (r.min !== null ? `≥ ${fmt(r.min)}` : `≤ ${fmt(r.max)}`);
      return `<span class="pf-chip"><span>${ParamSchema.labelHtml(c.label)}: ${AppUtils.escapeHtml(span)} ${AppUtils.escapeHtml(c.unit || '')}</span>
        <button type="button" data-remove-range="${AppUtils.escapeHtml(r.key)}" aria-label="Bỏ điều kiện ${AppUtils.escapeHtml(c.label)}">${AppUtils.icon('x')}</button></span>`;
    }).join('');
    bar.querySelectorAll('[data-remove-range]').forEach(b => b.addEventListener('click', () => {
      this.state.filters.paramRanges = this.state.filters.paramRanges.filter(r => r.key !== b.dataset.removeRange);
      this.renderAll();
    }));

    if (open) {
      const sel = document.getElementById('pfColumn');
      const prev = sel.value;
      const cols = ParamSchema.columnsFor(this.state.config, this.currentMatrixPresetId()).filter(c => ParamSchema.isNumeric(c));
      sel.innerHTML = cols.map(c => `<option value="${AppUtils.escapeHtml(c.key)}">${AppUtils.escapeHtml(c.label)}${c.unit ? ' (' + AppUtils.escapeHtml(c.unit) + ')' : ''}</option>`).join('');
      if (prev && cols.some(c => c.key === prev)) sel.value = prev;
    }
  },

  matrixExportData: function () {
    const filtered = this.getFilteredPapers();
    const papers = this.getMatrixRows(filtered);
    const cols = ParamSchema.columnsFor(this.state.config, this.currentMatrixPresetId());
    return { papers, cols, out: MatrixUI.buildExport(papers, cols) };
  },

  copyMatrix: async function () {
    const { papers, cols, out } = this.matrixExportData();
    if (papers.length === 0) { this.showToast('Không có bài nào trong bảng để chép.', 'error'); return; }
    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([out.html], { type: 'text/html' }),
          'text/plain': new Blob([out.tsv], { type: 'text/plain' })
        })]);
      } else {
        await navigator.clipboard.writeText(out.tsv);
      }
      this.showToast(`Đã chép bảng ${papers.length} bài × ${cols.length} cột. Dán vào Word hoặc Excel.`, 'success');
    } catch (err) {
      this.showToast('Trình duyệt chặn quyền chép: ' + err.message, 'error');
    }
  },

  exportMatrixCsv: function () {
    const { papers, out } = this.matrixExportData();
    if (papers.length === 0) { this.showToast('Không có bài nào trong bảng để xuất.', 'error'); return; }
    const preset = ParamSchema.getSelectable(this.state.config).find(p => p.id === this.currentMatrixPresetId());
    const name = `ma-tran_${AppUtils.toAsciiSlug(preset ? preset.name : 'thong-so').replace(/\s+/g, '-')}_${new Date().toISOString().slice(0, 10)}.csv`;
    const blob = new Blob(['﻿' + out.csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    this.showToast(`Đã tải ${name}.`, 'success');
  },

  /* ---------- v6: QUẢN LÝ BỘ CỘT ---------- */
  openPresetModal: function () {
    this.state.presetDraft = JSON.parse(JSON.stringify(ParamSchema.getPresets(this.state.config)));
    document.getElementById('presetSymbols').value = NoteEditor.getSymbols().join(' ');
    this.state.presetTab = this.currentMatrixPresetId() || (this.state.presetDraft[0] && this.state.presetDraft[0].id);
    this.renderPresetModal();
    document.getElementById('presetModal').classList.remove('hidden');
  },

  renderPresetModal: function () {
    const draft = this.state.presetDraft || [];
    const esc = AppUtils.escapeHtml.bind(AppUtils);
    const tabsEl = document.getElementById('presetTabs');
    tabsEl.innerHTML = draft.map(p => `<button type="button" class="preset-tab ${p.id === this.state.presetTab ? 'active' : ''}" data-preset-tab="${esc(p.id)}" role="tab" aria-selected="${p.id === this.state.presetTab}">${esc(p.name)} <span class="num" style="opacity:.7;font-weight:500">${p.columns.filter(c => c.enabled).length}/${p.columns.length}</span></button>`).join('');
    tabsEl.querySelectorAll('[data-preset-tab]').forEach(b => b.addEventListener('click', () => {
      this.state.presetTab = b.dataset.presetTab;
      this.renderPresetModal();
    }));

    const preset = draft.find(p => p.id === this.state.presetTab);
    const tbody = document.getElementById('presetRows');
    if (!preset) { tbody.innerHTML = ''; return; }
    const typeOpts = (t) => Object.entries(ParamSchema.TYPE_LABELS).map(([k, v]) => `<option value="${k}" ${k === t ? 'selected' : ''}>${v}</option>`).join('');
    tbody.innerHTML = preset.columns.map((c, i) => `
      <tr class="${c.enabled ? '' : 'off'}" data-col-index="${i}">
        <td><input type="checkbox" data-f="enabled" ${c.enabled ? 'checked' : ''} aria-label="Dùng cột ${esc(c.label)}" /></td>
        <td><input type="text" data-f="label" value="${esc(c.label)}" aria-label="Tên cột" /><span class="key-hint">${esc(c.key)}</span></td>
        <td class="c-unit"><input type="text" data-f="unit" value="${esc(c.unit || '')}" aria-label="Đơn vị" /></td>
        <td class="c-type"><select data-f="type" aria-label="Kiểu">${typeOpts(c.type)}</select></td>
        <td class="c-group"><input type="text" data-f="group" value="${esc(c.group || '')}" aria-label="Nhóm" /></td>
        <td><button type="button" class="btn-icon danger" data-del-col="${i}" title="Xóa cột khỏi bộ (số liệu đã nhập vẫn giữ)" aria-label="Xóa cột ${esc(c.label)}">${AppUtils.icon('trash')}</button></td>
      </tr>`).join('') || '<tr><td colspan="6" class="muted-note" style="padding:12px">Bộ này chưa có cột. Thêm cột ở ô bên dưới.</td></tr>';

    tbody.querySelectorAll('tr[data-col-index]').forEach(tr => {
      const col = preset.columns[Number(tr.dataset.colIndex)];
      tr.querySelectorAll('[data-f]').forEach(inp => {
        inp.addEventListener('change', () => {
          const f = inp.dataset.f;
          col[f] = inp.type === 'checkbox' ? inp.checked : inp.value.trim();
          if (f === 'enabled') tr.classList.toggle('off', !inp.checked);
          if (f === 'enabled') this.renderPresetModalTabsOnly();
        });
      });
    });
    tbody.querySelectorAll('[data-del-col]').forEach(btn => btn.addEventListener('click', () => {
      preset.columns.splice(Number(btn.dataset.delCol), 1);
      this.renderPresetModal();
    }));
  },

  renderPresetModalTabsOnly: function () {
    const draft = this.state.presetDraft || [];
    document.querySelectorAll('#presetTabs [data-preset-tab]').forEach(b => {
      const p = draft.find(x => x.id === b.dataset.presetTab);
      const n = b.querySelector('.num');
      if (p && n) n.textContent = `${p.columns.filter(c => c.enabled).length}/${p.columns.length}`;
    });
  },

  bindPresetModal: function () {
    const modal = document.getElementById('presetModal');
    const close = () => {
      modal.classList.add('hidden');
      this.state.presetDraft = null;
    };
    document.getElementById('btnClosePresetModal').addEventListener('click', close);
    document.getElementById('btnCancelPreset').addEventListener('click', close);

    document.getElementById('presetAddForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const draft = this.state.presetDraft || [];
      const preset = draft.find(p => p.id === this.state.presetTab);
      const label = document.getElementById('paLabel').value.trim();
      if (!preset || !label) return;
      const usedKeys = new Set();
      draft.forEach(p => p.columns.forEach(c => usedKeys.add(c.key)));
      let key = AppUtils.generateFolderId(label, [...usedKeys]);
      if (!ParamSchema.isSafeKey(key)) key = AppUtils.generateFolderId('cot_' + key, [...usedKeys]);
      const type = document.getElementById('paType').value;
      const lastGroup = preset.columns.length ? preset.columns[preset.columns.length - 1].group : 'Khác';
      preset.columns.push({
        key, label,
        unit: document.getElementById('paUnit').value.trim(),
        type,
        group: document.getElementById('paGroup').value.trim() || lastGroup,
        enabled: true, example: '', note: '',
        ...(type === 'enum' ? { options: [] } : {})
      });
      e.target.reset();
      this.renderPresetModal();
      const wrap = document.querySelector('.preset-table-wrap');
      wrap.scrollTop = wrap.scrollHeight;
    });

    document.getElementById('presetNewForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('pnName').value.trim();
      if (!name) return;
      const draft = this.state.presetDraft || [];
      if (draft.some(p => p.name.toLowerCase() === name.toLowerCase())) {
        this.showToast(`Đã có bộ cột "${name}".`, 'error');
        return;
      }
      let id = AppUtils.generateFolderId(name, draft.map(p => p.id));
      if (!ParamSchema.isSafeKey(id)) id = AppUtils.generateFolderId('bo_' + id, draft.map(p => p.id));
      draft.push({ id, name, columns: [] });
      this.state.presetTab = id;
      e.target.reset();
      this.renderPresetModal();
      document.getElementById('paLabel').focus();
    });

    // Xuất bộ cột (bản nháp đang mở) + ký hiệu ra tệp JSON trên máy
    document.getElementById('btnExportPresets').addEventListener('click', () => {
      const draft = this.state.presetDraft || ParamSchema.getPresets(this.state.config);
      const payload = {
        format: 'research-hub-presets',
        version: 1,
        exported_at: new Date().toISOString(),
        presets: draft,
        symbols: ParamSchema.sanitizeSymbols(document.getElementById('presetSymbols').value.split(/\s+/))
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `bo-cot_research-hub_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      this.showToast(`Đã xuất ${draft.length} bộ cột ra ${a.download}.`, 'success');
    });

    // Nhập bộ cột từ tệp JSON vào BẢN NHÁP (chưa ghi kho cho tới khi bấm Lưu)
    const importInput = document.getElementById('inpImportPresets');
    document.getElementById('btnImportPresets').addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', async () => {
      const file = importInput.files && importInput.files[0];
      importInput.value = '';
      if (!file) return;
      try {
        if (file.size > 1024 * 1024) throw new Error('Tệp lớn hơn 1 MB — không phải tệp bộ cột.');
        let data;
        try { data = JSON.parse(await file.text()); } catch { throw new Error('Tệp không phải JSON hợp lệ.'); }
        const { presets, symbols, skipped } = ParamSchema.sanitizeImport(data);
        if (presets.length === 0) throw new Error('Không tìm thấy bộ cột hợp lệ trong tệp.');
        const draft = this.state.presetDraft || [];
        presets.forEach(ip => {
          const idx = ip.isCommon ? draft.findIndex(p => p.isCommon) : draft.findIndex(p => p.id === ip.id && !p.isCommon);
          if (idx !== -1) draft[idx] = ip; else draft.push(ip);
        });
        this.state.presetDraft = draft;
        this.state.presetTab = (presets.find(p => !p.isCommon) || presets[0]).id;
        if (symbols.length > 0) document.getElementById('presetSymbols').value = symbols.join(' ');
        this.renderPresetModal();
        this.showToast(`Đã nạp ${presets.length} bộ cột vào bản nháp${skipped ? ` (bỏ qua ${skipped} mục không hợp lệ)` : ''}. Bấm “Lưu bộ cột” để ghi vào kho.`, 'success');
      } catch (err) {
        this.showToast('Không nhập được: ' + err.message, 'error');
      }
    });

    document.getElementById('btnSavePreset').addEventListener('click', async () => {
      const draft = this.state.presetDraft;
      if (!draft) return close();
      draft.forEach(p => p.columns.forEach(c => {
        if (!c.label) c.label = c.key;
        if (c.type === 'enum' && !Array.isArray(c.options)) c.options = [];
      }));
      const symbols = ParamSchema.sanitizeSymbols(document.getElementById('presetSymbols').value.split(/\s+/));
      const ui = { ...(this.state.config.ui || {}), symbols };
      try {
        this.state.config = await DriveStorage.saveConfig({ ...this.state.config, presets: draft, ui });
        NoteEditor.refreshSymbols();
        await DriveStorage.appendSyncLog('UPDATE_PRESETS', this.state.presetTab || 'config');
        close();
        this.renderAll();
        if (this.state.selectedPaperId) {
          const p = this.state.papers.find(x => x.id === this.state.selectedPaperId);
          if (p) this.renderPeekParams(p);
        }
        this.showToast('Đã lưu bộ cột vào _system/config.json.', 'success');
      } catch (err) {
        this.showToast('Không lưu được bộ cột: ' + err.message, 'error');
      }
    });
  }
});
