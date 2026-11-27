/* ==========================================================================
 * MODULE 5b: ParamSchema — Bộ cột thông số (preset) lưu trong config.json,
 *            đọc số khoa học (3.2 × 10¹³, 10⁻⁶, 20–50) và dựng khối params
 * ========================================================================== */
const ParamSchema = {
  TYPE_LABELS: { number: 'Số', range: 'Khoảng (min–max)', text: 'Chữ', enum: 'Danh sách chọn' },

  /** Bộ cột mặc định cho KHO MỚI (kho chưa có presets trong _system/config.json).
   *  Cố ý để chung chung: bộ cột riêng của bạn nằm trong config.json của kho, không nằm trong mã ứng dụng.
   *  Mang bộ cột sang kho khác: hộp thoại Bộ cột → Xuất JSON / Nhập JSON.
   *  Mỗi dòng: [nhóm, tên cột, đơn vị, dùng, kiểu, ví dụ, khóa, ghi chú] */
  DEFAULT_SOURCE: {
    common: { name: 'Chung', rows: [
      ['Thông tin chung', 'Đối tượng / vật liệu', '', true, 'text', '', 'material_system', ''],
      ['Thông tin chung', 'Loại nghiên cứu', '', true, 'enum', 'Thực nghiệm', 'study_type', 'Thực nghiệm / Mô phỏng / Tổng quan'],
      ['Thông tin chung', 'Kết quả nổi bật', '', true, 'text', '1 câu, có số liệu', 'key_result', ''],
      ['Thông tin chung', 'Mức ưu tiên', '', true, 'enum', 'Cao', 'relevance', 'Cao / Trung bình / Thấp'],
      ['Thông tin chung', 'Hạn chế chính', '', false, 'text', '', 'limitation', '']
    ]},
    mau: { name: 'Mẫu chung', rows: [
      ['Phương pháp', 'Phương pháp / kỹ thuật', '', true, 'text', '', 'method', ''],
      ['Phương pháp', 'Điều kiện chính', '', true, 'text', '', 'conditions', ''],
      ['Thông số', 'Nhiệt độ', '°C', true, 'number', '25 °C', 'temperature', ''],
      ['Thông số', 'Thời gian', 'min', true, 'number', '30 min', 'duration', ''],
      ['Thông số', 'Kích thước đặc trưng', 'nm', true, 'range', '10–50 nm', 'feature_size', ''],
      ['Kết quả', 'Chỉ số chính', '', true, 'number', '', 'main_metric', 'Đổi tên cột này theo đại lượng bạn cần so sánh']
    ]}
  },

  /* ---- Xuất / Nhập bộ cột (JSON) — dữ liệu nhập vào là KHÔNG tin cậy, phải lọc kỹ ---- */
  KEY_RE: /^[a-z0-9_]{1,60}$/,

  /** Khóa hợp lệ: chữ thường/số/gạch dưới và KHÔNG trùng thuộc tính có sẵn của Object (__proto__, constructor…) */
  isSafeKey: function (key) {
    return typeof key === 'string' && this.KEY_RE.test(key) && !(key in Object.prototype);
  },
  LIMITS: { presets: 30, columns: 200, options: 40, symbols: 24 },

  _str: function (v, max) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  },

  sanitizeSymbols: function (list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const raw of list) {
      const sym = this._str(raw, 12).replace(/\s+/g, '');
      if (sym && !out.includes(sym)) out.push(sym);
      if (out.length >= this.LIMITS.symbols) break;
    }
    return out;
  },

  /** Lọc tệp bộ cột nhập vào: chỉ giữ trường đã biết, giới hạn độ dài, khóa đúng định dạng. */
  sanitizeImport: function (data) {
    const src = Array.isArray(data) ? { presets: data } : (data && typeof data === 'object' ? data : null);
    if (!src || !Array.isArray(src.presets)) throw new Error('Tệp không đúng định dạng bộ cột Research Hub (thiếu "presets").');
    const presets = [];
    let skipped = 0;
    const usedIds = new Set();
    for (const rp of src.presets.slice(0, this.LIMITS.presets)) {
      if (!rp || typeof rp !== 'object' || !Array.isArray(rp.columns)) { skipped++; continue; }
      const name = this._str(rp.name, 60) || 'Bộ cột';
      let id = this._str(rp.id, 60);
      if (!this.isSafeKey(id)) id = AppUtils.generateFolderId(name, [...usedIds]);
      if (!this.isSafeKey(id)) id = 'bo_' + id.replace(/[^a-z0-9_]/g, '').slice(0, 50);
      if (usedIds.has(id)) id = AppUtils.generateFolderId(id, [...usedIds]);
      usedIds.add(id);
      const keys = new Set();
      const columns = [];
      for (const rc of rp.columns.slice(0, this.LIMITS.columns)) {
        const key = rc && this._str(rc.key, 60);
        if (!rc || !this.isSafeKey(key) || keys.has(key)) { skipped++; continue; }
        keys.add(key);
        const type = Object.prototype.hasOwnProperty.call(this.TYPE_LABELS, rc.type) ? rc.type : 'text';
        const col = {
          key,
          label: this._str(rc.label, 120) || key,
          unit: this._str(rc.unit, 30),
          type,
          group: this._str(rc.group, 60),
          enabled: rc.enabled !== false,
          example: this._str(rc.example, 120),
          note: this._str(rc.note, 300)
        };
        if (type === 'enum') {
          col.options = (Array.isArray(rc.options) ? rc.options : []).map(o => this._str(o, 60)).filter(Boolean).slice(0, this.LIMITS.options);
        }
        columns.push(col);
      }
      presets.push({ id, name, ...(rp.isCommon === true ? { isCommon: true } : {}), columns });
    }
    if (presets.filter(p => p.isCommon).length > 1) {
      let seen = false;
      presets.forEach(p => { if (p.isCommon) { if (seen) delete p.isCommon; seen = true; } });
    }
    return { presets, symbols: this.sanitizeSymbols(src.symbols), skipped };
  },

  _rowToColumn: function (r) {
    const [group, label, unit, enabled, type, example, key, note] = r;
    const col = { key, label, unit: unit || '', type, group, enabled: Boolean(enabled), example: example || '', note: note || '' };
    if (type === 'enum') col.options = (note || '').split('/').map(s => s.trim()).filter(Boolean);
    return col;
  },

  buildDefaultPresets: function () {
    return Object.entries(this.DEFAULT_SOURCE).map(([id, def]) => ({
      id,
      name: def.name,
      isCommon: id === 'common',
      columns: def.rows.map(r => this._rowToColumn(r))
    }));
  },

  /** Kho chưa có bộ cột → ghi bộ mặc định. Trả về true nếu config đã được bổ sung. */
  ensurePresets: function (config) {
    const valid = Array.isArray(config.presets) && config.presets.some(p => p && Array.isArray(p.columns));
    if (valid) {
      if (!config.presets.some(p => p.isCommon)) {
        config.presets.unshift(this.buildDefaultPresets()[0]);
        return true;
      }
      return false;
    }
    config.presets = this.buildDefaultPresets();
    return true;
  },

  getPresets: function (config) {
    return (config.presets || []).filter(p => p && Array.isArray(p.columns));
  },

  getCommon: function (config) {
    return this.getPresets(config).find(p => p.isCommon) || { id: 'common', name: 'Chung', isCommon: true, columns: [] };
  },

  getSelectable: function (config) {
    return this.getPresets(config).filter(p => !p.isCommon);
  },

  /** Cột hiển thị = cột của bộ đang chọn + cột Chung, chỉ cột đang bật (khóa trùng chỉ lấy 1 lần) */
  columnsFor: function (config, presetId, options) {
    const opts = options || {};
    const preset = this.getSelectable(config).find(p => p.id === presetId);
    // Cột của bộ đang chọn đứng trước, nhóm "Chung" xuống cuối để thông số cần so sánh luôn trong tầm nhìn
    const pool = [...(preset ? preset.columns : []), ...this.getCommon(config).columns];
    const seen = new Set();
    const out = [];
    pool.forEach(c => {
      if (seen.has(c.key)) return;
      const hasData = opts.paper && opts.paper.params && opts.paper.params[c.key];
      if (!c.enabled && !hasData && !opts.includeDisabled) return;
      seen.add(c.key);
      out.push(c);
    });
    return out;
  },

  allColumnsByKey: function (config) {
    const map = new Map();
    this.getPresets(config).forEach(p => p.columns.forEach(c => { if (!map.has(c.key)) map.set(c.key, c); }));
    return map;
  },

  isNumeric: function (col) {
    return col && (col.type === 'number' || col.type === 'range');
  },

  /** Đề xuất bộ cột cho một bài: tên thư mục dự án trùng tên bộ cột */
  suggestPresetId: function (config, paper, fallbackId) {
    const selectable = this.getSelectable(config);
    const folders = config.folders || [];
    for (const fid of (paper && paper.folders) || []) {
      const f = folders.find(x => x.id === fid);
      if (!f) continue;
      const hit = selectable.find(p => p.name.toLowerCase() === f.name.toLowerCase() || p.id === f.id);
      if (hit) return hit.id;
    }
    if (fallbackId && selectable.some(p => p.id === fallbackId)) return fallbackId;
    return selectable[0] ? selectable[0].id : '';
  },

  /** Đọc các số trong chuỗi khoa học:
   *  "X_max = 220 kJ/mol" → [220], "15 mA (V_in = 2 V)" → [15],
   *  "3.2 × 10¹³" → [3.2e13], "10⁻⁶" → [1e-6], "20–50" → [20, 50], "−3.5" → [-3.5] */
  parseNumbers: function (raw) {
    const supMap = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };
    let s = String(raw || '').trim();
    if (!s) return [];

    // 1. Ưu tiên bỏ chú thích trong ngoặc đơn (VD: "(V_in = 2 V)", "(5 × 5 μm²)") nếu bên ngoài vẫn còn chữ số
    const withoutParens = s.replace(/\([^)]*\)/g, ' ').trim();
    if (/\d|[⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(withoutParens)) s = withoutParens;

    // 2. Nếu có dấu '=' hoặc '≈' ở ngoài ngoặc (VD: "X_max = 220 kJ/mol", "A/B ≈ 20"), lấy vế phải
    const eqIdx = s.search(/[=≈]/);
    if (eqIdx !== -1) {
      const rhs = s.slice(eqIdx + 1).trim();
      if (/\d|[⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(rhs)) s = rhs;
    }

    // 3. Loại bỏ ký hiệu đại lượng có chỉ số gạch dưới đi kèm số phía trước (VD: "2X_r 220")
    s = s.replace(/\b\d+[A-Za-z]+_[A-Za-z0-9]+\b/g, ' ');

    // 4. Chuẩn hóa dấu trừ, số mũ Unicode và ký pháp khoa học
    s = s.replace(/[−‒‑]/g, '-');
    s = s.replace(/[⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, m => '^' + m.split('').map(ch => supMap[ch]).join(''));
    s = s.replace(/\s*[×xX*·]\s*10\s*\^\s*([+-]?\d+)/g, 'e$1');
    s = s.replace(/(^|[^\d.eE^])10\s*\^\s*([+-]?\d+)/g, '$11e$2');
    s = s.replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
    s = s.replace(/(\d)\s*[–—~]\s*(?=[-+]?\d)/g, '$1 ; ');
    s = s.replace(/(\d)\s*-\s*(?=[-+]?\d)/g, '$1 ; ');

    const out = [];
    const re = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (s[m.index - 1] === '^') continue; // bỏ số mũ đơn vị (μm², cm⁻¹)
      const v = Number(m[0]);
      if (Number.isFinite(v)) out.push(v);
    }
    return out;
  },

  /** Dựng một ô params từ chữ người dùng gõ. Chuỗi rỗng → null (xóa ô). */
  buildEntry: function (col, rawText, evidence, prevEntry) {
    const display = String(rawText || '').trim();
    const ev = String(evidence || '').trim();
    if (!display) return null;
    const entry = {
      display,
      value: null,
      unit: col ? col.unit : '',
      evidence: ev,
      source: (prevEntry && prevEntry.source === 'ai' && prevEntry.display === display) ? 'ai' : 'manual',
      status: 'confirmed',
      updated_at: new Date().toISOString()
    };
    if (this.isNumeric(col)) {
      const nums = this.parseNumbers(display);
      if (nums.length > 0) {
        if (col.type === 'range') {
          const mainPart = display.replace(/\([^)]*\)/g, ' ');
          if (/(?:±|\+\/-)/.test(mainPart) && nums.length >= 2) {
            const center = nums[0];
            const err = Math.abs(nums[1]);
            entry.value = Number((center - err).toPrecision(12));
            entry.value_max = Number((center + err).toPrecision(12));
          } else if (nums.length >= 2) {
            entry.value = Math.min(nums[0], nums[1]);
            entry.value_max = Math.max(nums[0], nums[1]);
          } else {
            entry.value = nums[0];
            entry.value_max = nums[0];
          }
        } else {
          entry.value = nums[0];
        }
      }
    }
    return entry;
  },

  /** Ô có nằm trong khoảng lọc [min, max] không (khoảng giao nhau với giá trị range) */
  matchesRange: function (entry, min, max) {
    if (!entry || entry.value === null || entry.value === undefined || !Number.isFinite(entry.value)) return false;
    const lo = entry.value;
    const hi = Number.isFinite(entry.value_max) ? entry.value_max : entry.value;
    if (min !== null && min !== undefined && hi < min) return false;
    if (max !== null && max !== undefined && lo > max) return false;
    return true;
  },

  /** Nhãn có chỉ số dưới: "T_sub" → T<sub>sub</sub> (đã escape) */
  labelHtml: function (label) {
    return AppUtils.escapeHtml(label).replace(/_([A-Za-z0-9,.]+)/g, '<sub>$1</sub>');
  },

  formatNumber: function (v) {
    if (!Number.isFinite(v)) return '';
    const a = Math.abs(v);
    if (a !== 0 && (a >= 1e5 || a < 1e-3)) {
      const [m, e] = v.toExponential(2).split('e');
      const supMap = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻', '+': '' };
      return `${m.replace(/\.?0+$/, '')} × 10${e.split('').map(ch => supMap[ch]).join('')}`;
    }
    return String(Math.round(v * 1000) / 1000);
  },

  shortCite: function (paper) {
    const authors = paper.authors || [];
    let first = authors[0] ? String(authors[0]).trim().split(/\s+/).pop() : 'Ẩn danh';
    first = first.replace(/[.,]$/, '');
    const etal = authors.length > 2 ? ' et al.' : (authors.length === 2 ? ' & ' + String(authors[1]).trim().split(/\s+/).pop() : '');
    return `${first}${etal} (${paper.year || 'n.d.'})`;
  },

  newColumnKey: function (label, config) {
    const used = [...this.allColumnsByKey(config).keys()];
    return AppUtils.generateFolderId(label, used);
  }
};

/* ==========================================================================
 * MODULE 5c: MatrixUI — Bảng ma trận so sánh nhiều bài báo
 * ========================================================================== */
const MatrixUI = {
  render: function (container, papers, columns, opts, callbacks) {
    if (columns.length === 0) {
      container.innerHTML = `<div class="empty-state"><h3>Bộ cột này chưa bật cột nào</h3><p>Mở “Bộ cột” để chọn các thông số cần so sánh.</p></div>`;
      return;
    }
    if (papers.length === 0) {
      container.innerHTML = '';
      return;
    }

    // Hàng nhóm: gộp các cột liền nhau cùng nhóm
    const groups = [];
    columns.forEach(c => {
      const last = groups[groups.length - 1];
      if (last && last.name === c.group) last.span++;
      else groups.push({ name: c.group || '', span: 1 });
    });

    const sortMark = (key) => opts.sortKey === key ? (opts.sortDir === 'asc' ? ' ↑' : ' ↓') : '';
    const head1 = `<tr class="mx-group-row"><th class="mx-sticky mx-corner" rowspan="2">
        <button type="button" class="mx-sort" data-sort-key="__paper">Bài báo${sortMark('__paper')}</button></th>${
      groups.map(g => `<th colspan="${g.span}" class="mx-group"><span>${AppUtils.escapeHtml(g.name)}</span></th>`).join('')}</tr>`;
    const head2 = `<tr>${columns.map(c => `
        <th class="mx-col ${ParamSchema.isNumeric(c) ? 'num' : ''}" title="${AppUtils.escapeHtml(c.note || c.example || '')}">
          <button type="button" class="mx-sort" data-sort-key="${AppUtils.escapeHtml(c.key)}">
            <span class="mx-label">${ParamSchema.labelHtml(c.label)}</span>${c.unit ? `<span class="mx-unit">${AppUtils.escapeHtml(c.unit)}</span>` : ''}${sortMark(c.key) ? `<span class="mx-sortmark">${sortMark(c.key)}</span>` : ''}
          </button>
        </th>`).join('')}</tr>`;

    const body = papers.map(p => {
      const params = p.params || {};
      const cells = columns.map(c => {
        const e = params[c.key];
        const shown = e && e.display ? AppUtils.escapeHtml(e.display) : '';
        const cls = [ParamSchema.isNumeric(c) ? 'num' : '', !shown ? 'empty' : '', e && e.status === 'draft' ? 'draft' : '', c.type === 'text' ? 'wide' : ''].join(' ');
        const title = e && e.evidence ? `Nguồn: ${AppUtils.escapeHtml(e.evidence)}` : 'Bấm để nhập';
        return `<td class="mx-cell ${cls}" data-id="${AppUtils.escapeHtml(p.id)}" data-key="${AppUtils.escapeHtml(c.key)}" title="${title}" tabindex="0">${shown}${e && e.evidence ? '<i class="mx-ev" aria-hidden="true"></i>' : ''}</td>`;
      }).join('');
      return `<tr class="${opts.selectedId === p.id ? 'selected' : ''}">
          <th class="mx-sticky mx-paper" scope="row">
            <button type="button" class="mx-paper-btn" data-open-id="${AppUtils.escapeHtml(p.id)}">
              <span class="mx-cite">${AppUtils.escapeHtml(ParamSchema.shortCite(p))}</span>
              <span class="mx-title">${AppUtils.escapeHtml(p.title)}</span>
            </button>
          </th>${cells}</tr>`;
    }).join('');

    container.innerHTML = `<table class="matrix-table"><thead>${head1}${head2}</thead><tbody>${body}</tbody></table>`;

    // v6.7: Event Delegation — gắn listener đúng 1 lần trên #matrixWrap
    this._callbacks = callbacks;
    if (!container._rhDelegated) {
      container._rhDelegated = true;
      container.addEventListener('click', (e) => {
        const cb = this._callbacks;
        if (!cb) return;
        const sortBtn = e.target.closest('[data-sort-key]');
        if (sortBtn) { cb.onSort(sortBtn.dataset.sortKey); return; }
        const openBtn = e.target.closest('[data-open-id]');
        if (openBtn) { cb.onOpenPaper(openBtn.dataset.openId); return; }
        const td = e.target.closest('.mx-cell');
        if (td) cb.onEditCell(td);
      });
      container.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== 'F2') return;
        const td = e.target.closest('.mx-cell');
        if (td && this._callbacks) { e.preventDefault(); this._callbacks.onEditCell(td); }
      });
    }
  },

  /** Bảng HTML (dán Word giữ định dạng) + TSV (dán Excel) */
  buildExport: function (papers, columns) {
    const headLabel = c => c.label + (c.unit ? ` (${c.unit})` : '');
    const esc = AppUtils.escapeHtml.bind(AppUtils);
    const cellStyle = 'border:1px solid #808080;padding:3pt 5pt;vertical-align:top;';
    const html = `<table style="border-collapse:collapse;font-family:'Times New Roman',serif;font-size:10pt;">
<thead><tr><th style="${cellStyle}background:#f2f2f2;text-align:left;">Tài liệu</th>${columns.map(c => `<th style="${cellStyle}background:#f2f2f2;text-align:${ParamSchema.isNumeric(c) ? 'center' : 'left'};">${ParamSchema.labelHtml(c.label)}${c.unit ? ` (${esc(c.unit)})` : ''}</th>`).join('')}</tr></thead>
<tbody>${papers.map(p => `<tr><td style="${cellStyle}">${esc(ParamSchema.shortCite(p))}</td>${columns.map(c => {
      const e = (p.params || {})[c.key];
      return `<td style="${cellStyle}text-align:${ParamSchema.isNumeric(c) ? 'center' : 'left'};">${e ? esc(e.display) : '—'}</td>`;
    }).join('')}</tr>`).join('\n')}</tbody></table>`;

    const tsvEsc = s => String(s || '').replace(/[\t\r\n]+/g, ' ');
    const tsv = [['Tài liệu', ...columns.map(headLabel)].map(tsvEsc).join('\t'),
      ...papers.map(p => [ParamSchema.shortCite(p), ...columns.map(c => { const e = (p.params || {})[c.key]; return e ? e.display : ''; })].map(tsvEsc).join('\t'))
    ].join('\n');

    const csvEsc = s => { const t = String(s === null || s === undefined ? '' : s); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const csvHead = ['paper_id', 'trich_dan', 'tieu_de', 'doi'];
    columns.forEach(c => {
      csvHead.push(headLabel(c));
      if (ParamSchema.isNumeric(c)) csvHead.push(c.key + '__so');
      if (c.type === 'range') csvHead.push(c.key + '__max');
      csvHead.push(c.key + '__nguon');
    });
    const csvRows = papers.map(p => {
      const row = [p.id, ParamSchema.shortCite(p), p.title, p.doi || ''];
      columns.forEach(c => {
        const e = (p.params || {})[c.key];
        row.push(e ? e.display : '');
        if (ParamSchema.isNumeric(c)) row.push(e && Number.isFinite(e.value) ? e.value : '');
        if (c.type === 'range') row.push(e && Number.isFinite(e.value_max) ? e.value_max : '');
        row.push(e ? (e.evidence || '') : '');
      });
      return row;
    });
    const csv = [csvHead, ...csvRows].map(r => r.map(csvEsc).join(',')).join('\r\n');
    return { html, tsv, csv };
  }
};
