/* ==========================================================================
 * MODULE 5: LibraryUI — Dựng giao diện Thư mục dự án, Bộ lọc, Bảng, Quick Peek
 * ========================================================================== */
const LibraryUI = {
  /** Vẽ danh sách thư mục dự án ở đầu cột trái */
  renderFolderFilters: function (folders, allPapers, activeFolderId, callbacks) {
    const ul = document.getElementById('folderFilterList');
    const seedBox = document.getElementById('folderQuickSeed');

    const counts = new Map();
    let uncategorizedCount = 0;
    allPapers.forEach(p => {
      const pFolders = Array.isArray(p.folders) ? p.folders : [];
      if (pFolders.length === 0) uncategorizedCount++;
      pFolders.forEach(fid => counts.set(fid, (counts.get(fid) || 0) + 1));
    });

    let html = `
      <li tabindex="0" role="button" class="filter-item ${activeFolderId === 'all' ? 'active' : ''}" data-folder="all">
        <span class="filter-label">
          ${AppUtils.icon('library')}
          <span class="filter-label-text">Tất cả bài báo</span>
        </span>
        <span class="filter-count">${allPapers.length}</span>
      </li>
    `;

    folders.forEach(f => {
      const c = counts.get(f.id) || 0;
      html += `
        <li tabindex="0" role="button" class="filter-item ${activeFolderId === f.id ? 'active' : ''}" data-folder="${AppUtils.escapeHtml(f.id)}">
          <span class="filter-label">
            <span class="folder-dot" style="background:${AppUtils.escapeHtml(f.color || '#2563eb')}"></span>
            <span class="filter-label-text" title="${AppUtils.escapeHtml(f.name)}">${AppUtils.escapeHtml(f.name)}</span>
          </span>
          <span class="folder-item-right">
            <span class="folder-actions">
              <button type="button" class="folder-mini-btn edit" data-edit-folder="${AppUtils.escapeHtml(f.id)}" title="Đổi tên / màu thư mục" aria-label="Đổi tên thư mục ${AppUtils.escapeHtml(f.name)}">${AppUtils.icon('edit')}</button>
              <button type="button" class="folder-mini-btn del" data-del-folder="${AppUtils.escapeHtml(f.id)}" title="Xóa thư mục (bài báo vẫn giữ nguyên)" aria-label="Xóa thư mục ${AppUtils.escapeHtml(f.name)}">${AppUtils.icon('x')}</button>
            </span>
            <span class="filter-count">${c}</span>
          </span>
        </li>
      `;
    });

    html += `
      <li tabindex="0" role="button" class="filter-item ${activeFolderId === '__uncategorized__' ? 'active' : ''}" data-folder="__uncategorized__">
        <span class="filter-label">
          ${AppUtils.icon('inbox')}
          <span class="filter-label-text">Chưa phân loại</span>
        </span>
        <span class="filter-count">${uncategorizedCount}</span>
      </li>
    `;

    ul.innerHTML = html;
    seedBox.classList.toggle('hidden', folders.length > 0);

    this._folderCallbacks = callbacks;
    if (!ul._rhDelegated) {
      ul._rhDelegated = true;
      ul.addEventListener('click', (e) => {
        const cb = this._folderCallbacks;
        if (!cb) return;
        const editBtn = e.target.closest('[data-edit-folder]');
        if (editBtn) { e.stopPropagation(); cb.onEditFolder(editBtn.dataset.editFolder); return; }
        const delBtn = e.target.closest('[data-del-folder]');
        if (delBtn) { e.stopPropagation(); cb.onDeleteFolder(delBtn.dataset.delFolder); return; }
        const row = e.target.closest('.filter-item');
        if (row) cb.onSelectFolder(row.dataset.folder);
      });
    }
  },

  renderDocTypeFilters: function (scopedPapers, activeDocType, onSelect) {
    const ul = document.getElementById('docTypeFilterList');
    if (!ul) return;
    const counts = { all: scopedPapers.length, article: 0, thesis: 0, chapter: 0, book: 0, poster: 0 };
    scopedPapers.forEach(p => {
      const dt = AppUtils.getDocType(p);
      counts[dt] = (counts[dt] || 0) + 1;
    });

    const items = [
      { key: 'all', label: 'Tất cả loại', icon: 'layers', count: counts.all },
      ...AppUtils.DOC_TYPE_ORDER.map(k => ({
        key: k, label: AppUtils.DOC_TYPES[k].label, icon: AppUtils.DOC_TYPES[k].icon, count: counts[k]
      }))
    ];

    ul.innerHTML = items.map(item => `
      <li tabindex="0" role="button" class="filter-item ${activeDocType === item.key ? 'active' : ''}" data-doctype="${item.key}">
        <span class="filter-label">
          ${AppUtils.icon(item.icon)}
          <span class="filter-label-text">${item.label}</span>
        </span>
        <span class="filter-count">${item.count}</span>
      </li>
    `).join('');

    this._docTypeSelectCb = onSelect;
    if (!ul._rhDelegated) {
      ul._rhDelegated = true;
      ul.addEventListener('click', (e) => {
        const row = e.target.closest('.filter-item');
        if (row && this._docTypeSelectCb) this._docTypeSelectCb(row.dataset.doctype);
      });
    }
  },

  renderStatusFilters: function (scopedPapers, activeStatus, onSelect) {
    const ul = document.getElementById('statusFilterList');
    const counts = { all: scopedPapers.length, unread: 0, skimming: 0, extracted: 0, cited: 0 };
    scopedPapers.forEach(p => { if (counts[p.status] !== undefined) counts[p.status]++; });

    const items = [
      { key: 'all', label: 'Mọi trạng thái', color: 'var(--text-2)', count: counts.all },
      ...AppUtils.STATUS_ORDER.map(k => ({
        key: k, label: AppUtils.STATUS_MAP[k].label, color: AppUtils.STATUS_MAP[k].color, count: counts[k]
      }))
    ];

    ul.innerHTML = items.map(item => `
      <li tabindex="0" role="button" class="filter-item ${activeStatus === item.key ? 'active' : ''}" data-status="${item.key}">
        <span class="filter-label">
          <span class="status-dot" style="background:${item.color}"></span>
          <span class="filter-label-text">${item.label}</span>
        </span>
        <span class="filter-count">${item.count}</span>
      </li>
    `).join('');

    this._statusSelectCb = onSelect;
    if (!ul._rhDelegated) {
      ul._rhDelegated = true;
      ul.addEventListener('click', (e) => {
        const row = e.target.closest('.filter-item');
        if (row && this._statusSelectCb) this._statusSelectCb(row.dataset.status);
      });
    }
  },

  renderTagFilters: function (scopedPapers, activeTag, onSelect) {
    const container = document.getElementById('tagFilterList');
    const tagMap = new Map();
    scopedPapers.forEach(p => {
      (p.tags || []).forEach(t => {
        const clean = t.trim();
        if (clean) tagMap.set(clean, (tagMap.get(clean) || 0) + 1);
      });
    });

    const sortedTags = Array.from(tagMap.entries()).sort((a, b) => b[1] - a[1]);
    if (sortedTags.length === 0) {
      container.innerHTML = '<span class="muted-note">Chưa có thẻ nào trong phạm vi đang xem.</span>';
      return;
    }

    container.innerHTML = sortedTags.map(([tag, count]) => `
      <span class="tag-pill ${activeTag === tag ? 'active' : ''}" data-tag="${AppUtils.escapeHtml(tag)}" tabindex="0" role="button" aria-pressed="${activeTag === tag}">${AppUtils.escapeHtml(tag)}<span class="tag-count">${count}</span></span>
    `).join('');

    this._activeTagState = activeTag;
    this._tagSelectCb = onSelect;
    if (!container._rhDelegated) {
      container._rhDelegated = true;
      container.addEventListener('click', (e) => {
        const pill = e.target.closest('.tag-pill');
        if (pill && this._tagSelectCb) {
          const clicked = pill.dataset.tag;
          this._tagSelectCb(this._activeTagState === clicked ? null : clicked);
        }
      });
    }
  },

  TABLE_PAGE_SIZE: 100,
  _tableState: null,
  _tableIO: null,

  _renderPaperRowHtml: function (p, selectedId, foldersMap, checkedIds) {
    const st = AppUtils.STATUS_MAP[p.status] || AppUtils.STATUS_MAP.unread;
    const authorText = (p.authors && p.authors.length > 0)
      ? (p.authors.length > 2 ? `${p.authors[0]} et al.` : p.authors.join(', '))
      : 'Chưa rõ tác giả';

    const folderBadges = (p.folders || [])
      .map(fid => foldersMap.get(fid))
      .filter(Boolean)
      .map(f => `<span class="folder-badge"><span class="folder-dot" style="background:${AppUtils.escapeHtml(f.color)};width:8px;height:8px;"></span>${AppUtils.escapeHtml(f.name)}</span>`)
      .join('');

    const tags = p.tags || [];
    const shownTags = tags.slice(0, 3).map(t => `<span class="tag-mini">${AppUtils.escapeHtml(t)}</span>`).join('');
    const extraTag = tags.length > 3 ? `<span class="tag-mini">+${tags.length - 3}</span>` : '';

    const hasPdf = p._runtime && p._runtime.hasPdf;
    const hasNote = p._runtime && p._runtime.hasNote;
    const isChecked = checkedIds.has(p.id);
    const pid = AppUtils.escapeHtml(p.id);

    const stepIdx = Math.max(0, AppUtils.STATUS_ORDER.indexOf(p.status));
    const pips = [1, 2, 3].map(n => `<i class="${n <= stepIdx ? 'on' : ''}"></i>`).join('');

    const dtKey = AppUtils.getDocType(p);
    const dtInfo = AppUtils.DOC_TYPES[dtKey];
    const dtBadge = dtKey !== 'article'
      ? `<span class="doc-type-badge dt-${dtKey}">${AppUtils.escapeHtml(dtInfo.short)}</span>`
      : '';
    const venueStr = AppUtils.getSubtitleVenue(p);
    const pubText = venueStr
      ? `${AppUtils.escapeHtml(authorText)}, <em>${AppUtils.escapeHtml(venueStr)}</em> (${p.year || '—'})`
      : `${AppUtils.escapeHtml(authorText)} (${p.year || '—'})`;
    const assetLbl = AppUtils.getAssetBadgeLabel(p);
    const openLbl = AppUtils.getOpenAssetLabel(p);

    return `
      <tr class="paper-row ${selectedId === p.id ? 'selected' : ''}" data-id="${pid}" tabindex="0" aria-selected="${selectedId === p.id}">
        <td class="col-check">
          <input type="checkbox" class="row-checkbox" data-id="${pid}" aria-label="Chọn mục này" ${isChecked ? 'checked' : ''} />
        </td>
        <td class="col-status">
          <button class="status-btn" data-action="cycle-status" data-id="${pid}"
            title="${st.label} — bấm để chuyển bước tiếp theo" aria-label="Tiến trình đọc: ${st.label}. Bấm để chuyển bước tiếp theo">
            <span class="progress-pips" style="color:${st.color}">${pips}</span>
          </button>
        </td>
        <td class="col-paper">
          <div class="paper-title">${dtBadge}${AppUtils.escapeHtml(p.title)}</div>
          <div class="paper-sub">
            <span class="pub">${pubText}</span>
            ${folderBadges}
            <span class="mono-id">${pid}</span>
          </div>
        </td>
        <td class="col-tags">${shownTags}${extraTag}</td>
        <td class="col-assets">
          <span class="asset-badge ${hasPdf ? 'ok' : 'missing'}" title="${hasPdf ? 'Có tệp ' + assetLbl : 'Chưa gắn tệp'}">${AppUtils.escapeHtml(assetLbl)}</span>
          <span class="asset-badge ${hasNote ? 'ok' : 'missing'}" title="${hasNote ? 'Có ghi chú Markdown' : 'Chưa có ghi chú'}">MD</span>
        </td>
        <td class="col-actions">
          <div class="row-actions">
            <button class="btn-icon" data-action="edit-paper" data-id="${pid}" title="Sửa metadata / quét lại tệp" aria-label="Sửa metadata">${AppUtils.icon('edit')}</button>
            <button class="btn-icon" data-action="open-pdf" data-id="${pid}" title="${openLbl}" aria-label="${openLbl}" ${hasPdf ? '' : 'disabled'}>${AppUtils.icon(dtInfo.icon)}</button>
            <button class="btn-icon" data-action="copy-cite" data-id="${pid}" title="Chép trích dẫn" aria-label="Chép trích dẫn">${AppUtils.icon('copy')}</button>
            <button class="btn-icon danger" data-action="delete-paper" data-id="${pid}" title="Xóa bài báo" aria-label="Xóa bài báo">${AppUtils.icon('trash')}</button>
          </div>
        </td>
      </tr>
    `;
  },

  _disconnectTableIO: function () {
    if (this._tableIO) {
      try { this._tableIO.disconnect(); } catch {}
      this._tableIO = null;
    }
  },

  appendMoreTableRows: function () {
    const st = this._tableState;
    const tbody = document.getElementById('paperTableBody');
    if (!st || !tbody || st.rendered >= st.papers.length) return;
    const oldMore = tbody.querySelector('.table-load-more-row');
    if (oldMore) oldMore.remove();

    const nextEnd = Math.min(st.papers.length, st.rendered + this.TABLE_PAGE_SIZE);
    const chunkHtml = st.papers
      .slice(st.rendered, nextEnd)
      .map(p => this._renderPaperRowHtml(p, st.selectedId, st.foldersMap, st.checkedIds))
      .join('');
    tbody.insertAdjacentHTML('beforeend', chunkHtml);
    st.rendered = nextEnd;

    this._disconnectTableIO();
    if (st.rendered < st.papers.length) {
      const rem = st.papers.length - st.rendered;
      tbody.insertAdjacentHTML('beforeend', `
        <tr class="table-load-more-row">
          <td colspan="6">
            <button type="button" class="btn btn-outline btn-table-more" data-action="load-more">Hiển thị thêm (còn ${rem} tài liệu)</button>
          </td>
        </tr>
      `);
      const moreRow = tbody.querySelector('.table-load-more-row');
      const wrapper = tbody.closest('.table-wrapper');
      if (moreRow && wrapper && typeof IntersectionObserver === 'function') {
        this._tableIO = new IntersectionObserver((entries) => {
          if (entries.some(e => e.isIntersecting)) this.appendMoreTableRows();
        }, { root: wrapper, rootMargin: '240px 0px' });
        this._tableIO.observe(moreRow);
      }
    }
  },

  renderPaperTable: function (filteredPapers, totalScopedCount, selectedId, foldersMap, checkedIds, callbacks) {
    const tbody = document.getElementById('paperTableBody');
    const emptyEl = document.getElementById('emptyState');
    this._disconnectTableIO();

    document.getElementById('visibleCount').textContent = filteredPapers.length;
    document.getElementById('totalCount').textContent = totalScopedCount;

    if (filteredPapers.length === 0) {
      this._tableState = null;
      tbody.innerHTML = '';
      emptyEl.classList.remove('hidden');
      document.getElementById('checkAll').checked = false;
      document.getElementById('checkAll').indeterminate = false;
      return;
    }
    emptyEl.classList.add('hidden');

    // Đồng bộ ô chọn tổng: tích đủ / tích một phần / chưa tích
    const visibleChecked = filteredPapers.filter(p => checkedIds.has(p.id)).length;
    const checkAllEl = document.getElementById('checkAll');
    checkAllEl.checked = visibleChecked > 0 && visibleChecked === filteredPapers.length;
    checkAllEl.indeterminate = visibleChecked > 0 && visibleChecked < filteredPapers.length;

    // v6.7.2: Dựng theo từng đợt 100 dòng để giữ độ mượt tức thì trên iPad với kho 800+ bài
    tbody.innerHTML = '';
    this._tableState = {
      papers: filteredPapers,
      rendered: 0,
      selectedId,
      foldersMap,
      checkedIds
    };
    this.appendMoreTableRows();

    // v6.7: Event Delegation — gắn listener đúng 1 lần trên tbody thay vì gắn lại cho từng dòng mỗi lần renderAll()
    this._tableCallbacks = callbacks;
    if (!tbody._rhDelegated) {
      tbody._rhDelegated = true;
      tbody.addEventListener('change', (e) => {
        const cb = e.target.closest('.row-checkbox');
        if (cb && this._tableCallbacks) this._tableCallbacks.onToggleCheck(cb.dataset.id, cb.checked);
      });
      tbody.addEventListener('click', (e) => {
        const moreBtn = e.target.closest('[data-action="load-more"]');
        if (moreBtn) { this.appendMoreTableRows(); return; }
        const cb = this._tableCallbacks;
        if (!cb) return;
        const actionBtn = e.target.closest('[data-action]');
        if (actionBtn) {
          const act = actionBtn.dataset.action;
          const id = actionBtn.dataset.id;
          if (act === 'cycle-status') cb.onCycleStatus(id);
          else if (act === 'edit-paper') cb.onEditPaper(id);
          else if (act === 'open-pdf') cb.onOpenPdf(id);
          else if (act === 'copy-cite') cb.onCopyCitation(id);
          else if (act === 'delete-paper') cb.onDeletePaper(id);
          return;
        }
        if (e.target.closest('button') || e.target.closest('input')) return;
        const row = e.target.closest('.paper-row');
        if (row) cb.onSelectPaper(row.dataset.id);
      });
    }
  },

  /** Cập nhật nhanh dòng đang chọn mà không phải dựng lại toàn bộ hàng trăm dòng của bảng trên iPad */
  updateSelectedRow: function (selectedId) {
    const tbody = document.getElementById('paperTableBody');
    if (!tbody) return;
    tbody.querySelectorAll('tr.paper-row.selected').forEach(tr => {
      if (tr.dataset.id !== selectedId) {
        tr.classList.remove('selected');
        tr.setAttribute('aria-selected', 'false');
      }
    });
    if (selectedId) {
      const sel = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(selectedId) : selectedId;
      const target = tbody.querySelector(`tr.paper-row[data-id="${sel}"]`);
      if (target) {
        target.classList.add('selected');
        target.setAttribute('aria-selected', 'true');
      }
    }
  },

  renderQuickPeek: async function (paper, noteText, allFolders, callbacks) {
    const drawer = document.getElementById('quickPeek');
    if (!paper) {
      NoteEditor.unmount();
      drawer.classList.add('hidden');
      return;
    }

    drawer.classList.remove('hidden');
    document.getElementById('peekPaperId').textContent = paper.id;

    const hasPdf = paper._runtime && paper._runtime.hasPdf;
    const rev = paper.sync ? paper.sync.revision : 1;
    const updatedBy = paper.sync ? paper.sync.updated_by : '—';
    const assignedSet = new Set(paper.folders || []);

    const curIdx = Math.max(0, AppUtils.STATUS_ORDER.indexOf(paper.status));
    const curColor = (AppUtils.STATUS_MAP[paper.status] || AppUtils.STATUS_MAP.unread).color;
    const stepperHtml = AppUtils.STATUS_ORDER.map((k, i) => `
      <button type="button" class="read-step ${i <= curIdx ? 'done' : ''} ${i === curIdx ? 'current' : ''}"
        data-set-status="${k}" aria-pressed="${i === curIdx}">${AppUtils.STATUS_MAP[k].label}</button>
    `).join('');

    const folderChipsHtml = allFolders.length > 0
      ? allFolders.map(f => {
          const active = assignedSet.has(f.id);
          return `
            <button type="button" class="folder-toggle-chip ${active ? 'active' : ''}" data-toggle-folder="${AppUtils.escapeHtml(f.id)}" aria-pressed="${active}">
              ${active ? AppUtils.icon('check') : ''}
              <span class="folder-dot" style="background:${AppUtils.escapeHtml(f.color)};width:8px;height:8px;"></span>
              ${AppUtils.escapeHtml(f.name)}
            </button>
          `;
        }).join('')
      : '<span class="muted-note">Chưa có thư mục dự án. Tạo ở cột bên trái.</span>';

    const dtKey = AppUtils.getDocType(paper);
    const dtInfo = AppUtils.DOC_TYPES[dtKey];
    const openLbl = AppUtils.getOpenAssetLabel(paper);
    const doiHtml = paper.doi
      ? `<a href="https://doi.org/${encodeURI(paper.doi)}" target="_blank" rel="noopener noreferrer">${AppUtils.escapeHtml(paper.doi)}</a>`
      : '—';

    let extraMetaRows = '';
    if (dtKey === 'thesis') {
      extraMetaRows = `
        <dt>Trường / Viện</dt><dd>${AppUtils.escapeHtml(paper.publisher || paper.journal || '—')} (${paper.year || '—'})</dd>
        ${paper.edition ? `<dt>Cấp bậc</dt><dd>${AppUtils.escapeHtml(paper.edition)}</dd>` : ''}
        ${paper.doi ? `<dt>DOI</dt><dd class="mono">${doiHtml}</dd>` : ''}`;
    } else if (dtKey === 'chapter') {
      extraMetaRows = `
        <dt>Tên sách</dt><dd>${AppUtils.escapeHtml(paper.book_title || '—')} (${paper.year || '—'})</dd>
        ${paper.pages ? `<dt>Chương</dt><dd>${AppUtils.escapeHtml(paper.pages)}</dd>` : ''}
        ${paper.publisher ? `<dt>NXB</dt><dd>${AppUtils.escapeHtml(paper.publisher)}</dd>` : ''}
        ${paper.isbn ? `<dt>ISBN</dt><dd class="mono">${AppUtils.escapeHtml(paper.isbn)}</dd>` : ''}
        <dt>DOI</dt><dd class="mono">${doiHtml}</dd>`;
    } else if (dtKey === 'book') {
      extraMetaRows = `
        <dt>NXB</dt><dd>${AppUtils.escapeHtml(paper.publisher || '—')} (${paper.year || '—'})${paper.edition ? ' · ' + AppUtils.escapeHtml(paper.edition) : ''}</dd>
        <dt>ISBN</dt><dd class="mono">${AppUtils.escapeHtml(paper.isbn || '—')}</dd>
        ${paper.doi ? `<dt>DOI</dt><dd class="mono">${doiHtml}</dd>` : ''}`;
    } else if (dtKey === 'poster') {
      extraMetaRows = `
        <dt>Hội nghị</dt><dd>${AppUtils.escapeHtml(paper.venue || paper.journal || '—')} (${paper.year || '—'})</dd>
        ${paper.location ? `<dt>Địa điểm</dt><dd>${AppUtils.escapeHtml(paper.location)}</dd>` : ''}
        ${paper.doi ? `<dt>DOI</dt><dd class="mono">${doiHtml}</dd>` : ''}`;
    } else {
      extraMetaRows = `
        <dt>Xuất bản</dt><dd>${AppUtils.escapeHtml(paper.journal || '—')} (${paper.year || '—'})</dd>
        <dt>DOI</dt><dd class="mono">${doiHtml}</dd>`;
    }

    document.getElementById('peekContent').innerHTML = `
      <h3 class="peek-title">${dtKey !== 'article' ? `<span class="doc-type-badge dt-${dtKey}">${AppUtils.escapeHtml(dtInfo.short)}</span>` : ''}${AppUtils.escapeHtml(paper.title)}</h3>
      <dl class="peek-meta">
        <dt>Loại</dt><dd>${AppUtils.escapeHtml(dtInfo.label)}</dd>
        <dt>Tác giả</dt><dd>${AppUtils.escapeHtml((paper.authors || []).join(', ') || '—')}</dd>
        ${extraMetaRows}
        ${(paper.tags || []).length > 0 ? `<dt>Thẻ</dt><dd>${paper.tags.map(t => `<span class="tag-mini">${AppUtils.escapeHtml(t)}</span>`).join('')}</dd>` : ''}
        <dt>Đồng bộ</dt><dd><span id="peekRevLabel">Rev ${rev}, lưu trên ${AppUtils.escapeHtml(updatedBy)}</span></dd>
      </dl>

      <div class="peek-section-label" id="peekStepLabel">Tiến trình đọc</div>
      <div class="read-stepper" style="--step-color:${curColor}" role="group" aria-labelledby="peekStepLabel">
        ${stepperHtml}
      </div>

      <div class="peek-section-label">Thư mục dự án</div>
      <div class="peek-folders-bar">
        ${folderChipsHtml}
      </div>

      <div class="peek-inline-controls">
        <button id="peekOpenPdf" class="btn btn-primary btn-sm" ${hasPdf ? '' : 'disabled'}>${AppUtils.icon(dtInfo.icon)} ${openLbl}</button>
        ${DriveStorage.isCloudMode() && hasPdf && paper._runtime && paper._runtime.cloudPdfId ? `<a class="btn btn-outline btn-sm" href="https://drive.google.com/file/d/${encodeURIComponent(paper._runtime.cloudPdfId)}/view" target="_blank" rel="noopener noreferrer" style="text-decoration:none;" title="Mở tệp trên ứng dụng Google Drive">${AppUtils.icon('external')} Drive</a>` : ''}
        <button id="peekEditMeta" class="btn btn-outline btn-sm">${AppUtils.icon('edit')} Sửa</button>
        <button id="peekCopyCite" class="btn btn-outline btn-sm">${AppUtils.icon('copy')} Trích dẫn</button>
        <button id="peekCopyBib" class="btn btn-outline btn-sm" title="Sao chép mã BibTeX (.bib) cho LaTeX / Overleaf">BibTeX</button>
        <span class="spacer"></span>
        <button id="peekDeletePaper" class="btn btn-danger-outline btn-sm">${AppUtils.icon('trash')} Xóa</button>
      </div>

      <div id="peekLinksMount" class="peek-related-box hidden"></div>

      <div class="peek-tabs" role="tablist">
        <button type="button" class="peek-tab" data-peek-tab="note" role="tab">Ghi chú</button>
        <button type="button" class="peek-tab" data-peek-tab="highlights" role="tab">Đánh dấu <span class="tab-count" id="peekHlCount">${(paper.highlights || []).length}</span></button>
        <button type="button" class="peek-tab" data-peek-tab="params" role="tab">Thông số <span class="tab-count" id="peekParamCount"></span></button>
      </div>
      <div id="peekNoteMount" style="display:flex;flex-direction:column;flex:1;min-height:0;"></div>
      <div id="peekHighlightsMount" class="hidden"></div>
      <div id="peekParamsMount" class="hidden"></div>
    `;

    document.querySelectorAll('#peekContent [data-set-status]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.dataset.setStatus !== paper.status) callbacks.onChangeStatus(paper.id, btn.dataset.setStatus);
      });
    });
    document.getElementById('peekOpenPdf').addEventListener('click', () => callbacks.onOpenPdf(paper.id));
    document.getElementById('peekEditMeta').addEventListener('click', () => callbacks.onEditPaper(paper.id));
    document.getElementById('peekCopyCite').addEventListener('click', () => callbacks.onCopyCitation(paper.id));
    document.getElementById('peekCopyBib').addEventListener('click', () => callbacks.onCopyBibTeX(paper.id));
    document.getElementById('peekDeletePaper').addEventListener('click', () => callbacks.onDeletePaper(paper.id));

    document.querySelectorAll('[data-toggle-folder]').forEach(btn => {
      btn.addEventListener('click', () => callbacks.onTogglePaperFolder(paper.id, btn.dataset.toggleFolder));
    });

    await NoteEditor.mount(
      document.getElementById('peekNoteMount'),
      paper,
      noteText,
      callbacks.onNoteSaved,
      Boolean(callbacks && callbacks.readOnly)
    );
  }
};
