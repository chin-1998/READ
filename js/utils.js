/* ==========================================================================
 * MODULE 1: AppUtils — Tiện ích dùng chung, Unicode, Crossref DOI, Markdown
 * ========================================================================== */
const AppUtils = {
  STATUS_ORDER: ['unread', 'skimming', 'extracted', 'cited'],
  STATUS_MAP: {
    unread:    { label: 'Chưa đọc',     color: 'var(--st-unread)' },
    skimming:  { label: 'Đang đọc',     color: 'var(--st-skimming)' },
    extracted: { label: 'Đã bóc tách',  color: 'var(--st-extracted)' },
    cited:     { label: 'Đã trích dẫn', color: 'var(--st-cited)' }
  },
  FOLDER_COLORS: ['#2563eb', '#16a34a', '#9b1c1c', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#475569'],
  DOC_TYPE_ORDER: ['article', 'chapter', 'book', 'poster'],
  DOC_TYPES: {
    article: { label: 'Bài báo',     short: 'Bài báo',     color: 'var(--dt-article)', icon: 'file' },
    chapter: { label: 'Chương sách', short: 'Chương sách', color: 'var(--dt-chapter)', icon: 'book-open' },
    book:    { label: 'Sách',        short: 'Sách',        color: 'var(--dt-book)',    icon: 'book' },
    poster:  { label: 'Poster',      short: 'Poster',      color: 'var(--dt-poster)',  icon: 'image' }
  },
  ALLOWED_EXTS: ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'pptx', 'epub'],

  getDocType: function (meta) {
    const dt = meta && meta.doc_type;
    return this.DOC_TYPES[dt] ? dt : 'article';
  },

  getFileExt: function (filename) {
    const m = String(filename || '').toLowerCase().match(/\.([a-z0-9]{2,5})$/);
    return m ? m[1] : '';
  },

  isAllowedFile: function (file) {
    if (!file || !file.name) return false;
    return this.ALLOWED_EXTS.includes(this.getFileExt(file.name));
  },

  getAssetBadgeLabel: function (meta) {
    const ext = this.getFileExt(meta && meta.pdf_file);
    return ext ? ext.toUpperCase() : 'PDF';
  },

  getOpenAssetLabel: function (meta) {
    const ext = this.getFileExt(meta && meta.pdf_file);
    if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return 'Mở ảnh';
    if (ext === 'pptx') return 'Mở PPTX';
    if (ext === 'epub') return 'Mở EPUB';
    return 'Mở PDF';
  },

  getSubtitleVenue: function (meta) {
    const dt = this.getDocType(meta);
    if (dt === 'chapter') {
      const parts = [];
      if (meta.book_title) parts.push('In: ' + meta.book_title);
      else if (meta.journal) parts.push(meta.journal);
      if (meta.pages) parts.push(meta.pages);
      if (meta.publisher) parts.push(meta.publisher);
      return parts.join(', ');
    }
    if (dt === 'book') {
      const parts = [];
      if (meta.publisher) parts.push(meta.publisher);
      else if (meta.journal) parts.push(meta.journal);
      if (meta.edition) parts.push(meta.edition);
      return parts.join(', ');
    }
    if (dt === 'poster') {
      const parts = [];
      if (meta.venue) parts.push(meta.venue);
      else if (meta.journal) parts.push(meta.journal);
      if (meta.location) parts.push(meta.location);
      return parts.join(' — ');
    }
    return meta.journal || '';
  },

  /** Trả về thẻ <svg> dùng icon trong sprite (#i-<name>) */
  icon: function (name, extraClass) {
    return `<svg class="ic${extraClass ? ' ' + extraClass : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  },

  getDeviceId: function () {
    let id = localStorage.getItem('rh_device_id');
    if (!id) {
      const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
      id = 'PC_' + rand;
      localStorage.setItem('rh_device_id', id);
    }
    return id;
  },

  setDeviceId: function (newName) {
    const clean = (newName || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (clean) localStorage.setItem('rh_device_id', clean);
    return this.getDeviceId();
  },

  sha256Short: async function (text) {
    const str = String(text || '');
    if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
      const data = new TextEncoder().encode(str);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
    }
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  },

  toAsciiSlug: function (str) {
    const subSupAscii = {
      '₀':'0','₁':'1','₂':'2','₃':'3','₄':'4','₅':'5','₆':'6','₇':'7','₈':'8','₉':'9',
      '⁰':'0','¹':'1','²':'2','³':'3','⁴':'4','⁵':'5','⁶':'6','⁷':'7','⁸':'8','⁹':'9'
    };
    return String(str || '')
      .replace(/[₀-₉⁰¹²³⁴-⁹]/g, ch => subSupAscii[ch] || ch)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'D')
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .trim();
  },

  generateFolderId: function (name, existingIds) {
    const base = this.toAsciiSlug(name).toLowerCase().replace(/\s+/g, '_') || 'project';
    const used = new Set(existingIds || []);
    if (!used.has(base)) return base;
    let idx = 2;
    while (used.has(`${base}_${idx}`)) idx++;
    return `${base}_${idx}`;
  },

  generatePaperId: function (year, authors, title) {
    const y = year || new Date().getFullYear();
    let surname = 'Anon';
    if (Array.isArray(authors) && authors.length > 0 && authors[0].trim()) {
      const parts = this.toAsciiSlug(authors[0]).split(/\s+/);
      surname = parts[parts.length - 1] || 'Anon';
    }
    const stopWords = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'for', 'to', 'and', 'with', 'by', 'from', 'via']);
    const titleWords = this.toAsciiSlug(title)
      .split(/\s+/)
      .filter(w => w.length > 1 && !stopWords.has(w.toLowerCase()))
      .slice(0, 2);
    const kw = titleWords.length > 0 ? titleWords.join('_') : 'Paper';
    return `${y}_${surname}_${kw}`;
  },

  createDefaultNoteMarkdown: function (meta) {
    const dt = this.getDocType(meta);
    const authorsStr = (meta.authors || []).join(', ') || 'Chưa rõ tác giả';
    if (dt === 'chapter') {
      return [
        `# ${meta.title}`,
        ``,
        `- **Loại:** Chương sách`,
        `- **Tác giả:** ${authorsStr}`,
        `- **Tên sách:** ${meta.book_title || '—'} (${meta.year || '—'})`,
        `- **Chương / Trang:** ${meta.pages || '—'} · **NXB:** ${meta.publisher || '—'}`,
        `- **ISBN / DOI:** ${meta.isbn || '—'} / ${meta.doi || '—'}`,
        ``,
        `## 1. Khái niệm & Lý thuyết nền tảng`,
        `- `,
        ``,
        `## 2. Phương trình & Quan hệ vật lý quan trọng`,
        `- `,
        ``,
        `## 3. Bảng số liệu / Ví dụ tham chiếu`,
        `- `,
        ``,
        `## 4. Liên hệ với đề tài nghiên cứu`,
        `- `
      ].join('\n');
    }
    if (dt === 'book') {
      return [
        `# ${meta.title}`,
        ``,
        `- **Loại:** Sách`,
        `- **Tác giả:** ${authorsStr}`,
        `- **Nhà xuất bản:** ${meta.publisher || '—'} (${meta.year || '—'})${meta.edition ? ' · ' + meta.edition : ''}`,
        `- **ISBN:** ${meta.isbn || '—'}`,
        ``,
        `## 1. Phạm vi & Cấu trúc cuốn sách`,
        `- `,
        ``,
        `## 2. Các chương trọng tâm & Số trang cần xem lại`,
        `- `,
        ``,
        `## 3. Khái niệm & Công thức cốt lõi`,
        `- `,
        ``,
        `## 4. Ghi chú đọc theo chương`,
        `- `
      ].join('\n');
    }
    if (dt === 'poster') {
      return [
        `# ${meta.title}`,
        ``,
        `- **Loại:** Poster hội nghị`,
        `- **Tác giả:** ${authorsStr}`,
        `- **Hội nghị / Sự kiện:** ${meta.venue || meta.journal || '—'} (${meta.year || '—'})`,
        `- **Địa điểm / Mã phiên:** ${meta.location || '—'}`,
        ``,
        `## 1. Thông điệp & Kết quả chính trên poster`,
        `- `,
        ``,
        `## 2. Điều kiện thực nghiệm / Cấu trúc mẫu`,
        `- `,
        ``,
        `## 3. Hình ảnh & Số liệu nổi bật`,
        `- `,
        ``,
        `## 4. Câu hỏi thảo luận (Q&A) & Liên hệ tác giả`,
        `- `
      ].join('\n');
    }
    return [
      `# ${meta.title}`,
      ``,
      `- **Tác giả:** ${authorsStr}`,
      `- **Xuất bản:** ${meta.journal || '—'} (${meta.year || '—'})`,
      `- **DOI:** ${meta.doi || '—'}`,
      ``,
      `## 1. Mục tiêu & Bài toán nghiên cứu`,
      `- `,
      ``,
      `## 2. Quy trình & Điều kiện thực nghiệm cốt lõi`,
      `- `,
      ``,
      `## 3. Kết quả định lượng nổi bật`,
      `- `,
      ``,
      `## 4. Cơ chế vật lý & Giải thích của tác giả`,
      `- `,
      ``,
      `## 5. Hạn chế & Gợi ý ứng dụng`,
      `- `
    ].join('\n');
  },

  // v6.6.1: thoát theo LaTeX (\ $ ~ ^ cũng an toàn) và đổi chỉ số/ký hiệu Unicode hay gặp để pdflatex không báo lỗi
  _BIB_SUB: { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', '₊': '+', '₋': '-', 'ₓ': 'x' },
  _BIB_SUP: { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-' },
  _BIB_SYM: {
    'α': '\\alpha', 'β': '\\beta', 'γ': '\\gamma', 'δ': '\\delta', 'ε': '\\varepsilon', 'θ': '\\theta', 'κ': '\\kappa',
    'λ': '\\lambda', 'μ': '\\mu', 'µ': '\\mu', 'ν': '\\nu', 'π': '\\pi', 'ρ': '\\rho', 'σ': '\\sigma', 'τ': '\\tau',
    'φ': '\\phi', 'χ': '\\chi', 'ψ': '\\psi', 'ω': '\\omega', 'Γ': '\\Gamma', 'Δ': '\\Delta', 'Θ': '\\Theta',
    'Λ': '\\Lambda', 'Π': '\\Pi', 'Σ': '\\Sigma', 'Φ': '\\Phi', 'Ψ': '\\Psi', 'Ω': '\\Omega',
    '±': '\\pm', '×': '\\times', '·': '\\cdot', '≈': '\\approx', '≤': '\\leq', '≥': '\\geq', '→': '\\rightarrow', '∼': '\\sim'
  },

  _bibEscape: function (str) {
    const BS = '\u0000BS\u0000';
    let s = String(str || '').replace(/\s+/g, ' ').trim()
      .replace(/\\/g, BS)
      .replace(/([{}%&#_$])/g, '\\$1')
      .replace(/~/g, '\\textasciitilde{}')
      .replace(/\^/g, '\\textasciicircum{}');
    s = s.split(BS).join('\\textbackslash{}');
    s = s.replace(/[₀-₉₊₋ₓ]+/g, m => '\\textsubscript{' + [...m].map(c => this._BIB_SUB[c]).join('') + '}');
    s = s.replace(/[⁰¹²³⁴-⁹⁺⁻]+/g, m => '\\textsuperscript{' + [...m].map(c => this._BIB_SUP[c]).join('') + '}');
    s = s.replace(/[αβγδεθκλμµνπρστφχψωΓΔΘΛΠΣΦΨΩ±×·≈≤≥→∼]/g, c => '{\\ensuremath{' + this._BIB_SYM[c] + '}}');
    s = s.replace(/°/g, '\\textdegree{}').replace(/—/g, '---').replace(/–/g, '--');
    return s;
  },

  // DOI/ISBN: không thoát (giữ đúng để tạo liên kết) nhưng bỏ ký tự có thể phá cấu trúc .bib
  _bibId: function (str) {
    return String(str || '').replace(/[{}\\"%\s]/g, '');
  },

  _bibKey: function (meta) {
    const raw = (meta && meta.id) || this.generatePaperId(meta && meta.year, meta && meta.authors, meta && meta.title);
    const clean = this.toAsciiSlug(raw).replace(/\s+/g, '_').replace(/[^A-Za-z0-9_:-]/g, '');
    return clean || 'ref_item';
  },

  formatBibTeX: function (meta) {
    const dt = this.getDocType(meta);
    const entryType = dt === 'chapter' ? 'incollection' : (dt === 'book' ? 'book' : (dt === 'poster' ? 'misc' : 'article'));
    const key = this._bibKey(meta);
    const fields = [];
    const add = (k, v, rawBrace) => {
      const val = String(v || '').trim();
      if (!val) return;
      fields.push(`  ${k} = {${rawBrace ? val : this._bibEscape(val)}}`);
    };

    add('title', `{${this._bibEscape(meta.title || '')}}`, true);
    if (Array.isArray(meta.authors) && meta.authors.length > 0) {
      add('author', meta.authors.map(a => this._bibEscape(a)).filter(Boolean).join(' and '), true);
    }
    if (meta.year) fields.push(`  year = {${Number(meta.year)}}`);

    if (dt === 'article') {
      add('journal', meta.journal);
    } else if (dt === 'chapter') {
      add('booktitle', meta.book_title || meta.journal);
      add('publisher', meta.publisher);
      add('pages', meta.pages);
    } else if (dt === 'book') {
      add('publisher', meta.publisher || meta.journal);
      add('edition', meta.edition);
    } else if (dt === 'poster') {
      const where = [meta.venue || meta.journal || '', meta.location || ''].filter(Boolean).join(', ');
      add('howpublished', where ? `Poster presentation, ${where}` : 'Poster presentation');
    }
    add('doi', this._bibId(meta.doi), true);
    add('isbn', this._bibId(meta.isbn), true);
    if (Array.isArray(meta.tags) && meta.tags.length > 0) {
      add('keywords', meta.tags.join(', '));
    }
    return `@${entryType}{${key},\n${fields.join(',\n')}\n}`;
  },

  formatRIS: function (meta) {
    const dt = this.getDocType(meta);
    const ty = dt === 'chapter' ? 'CHAP' : (dt === 'book' ? 'BOOK' : (dt === 'poster' ? 'CONF' : 'JOUR'));
    const lines = [`TY  - ${ty}`];
    const add = (tag, val) => {
      const s = String(val || '').replace(/[\r\n]+/g, ' ').trim();
      if (s) lines.push(`${tag}  - ${s}`);
    };
    add('ID', meta.id);
    add('TI', meta.title);
    (meta.authors || []).forEach(a => add('AU', a));
    if (meta.year) add('PY', String(meta.year));
    if (dt === 'article') {
      add('JO', meta.journal);
    } else if (dt === 'chapter') {
      add('T2', meta.book_title || meta.journal);
      add('PB', meta.publisher);
      if (meta.pages) {
        const pm = String(meta.pages).match(/(\d+)\s*[-–—]\s*(\d+)/);
        if (pm) { add('SP', pm[1]); add('EP', pm[2]); }
        else add('SP', meta.pages);
      }
    } else if (dt === 'book') {
      add('PB', meta.publisher || meta.journal);
      add('ET', meta.edition);
    } else if (dt === 'poster') {
      add('T2', meta.venue || meta.journal);
      add('CY', meta.location);
      add('M3', 'Poster presentation');
    }
    add('DO', meta.doi);
    add('SN', meta.isbn);
    (meta.tags || []).forEach(t => add('KW', t));
    lines.push('ER  - ');
    return lines.join('\r\n');
  },

  extractFirstPageNum: function (text) {
    const m = String(text || '').match(/(?:^|[\s([,;])(?:p\.|pp\.|tr\.|trang)\s*(\d{1,4})(?!\d)/i);
    return m ? Number(m[1]) : null;
  },

  formatCitationUnicode: function (meta) {
    const dt = this.getDocType(meta);
    const authors = (meta.authors && meta.authors.length > 0)
      ? (meta.authors.length > 3 ? `${meta.authors[0]} et al.` : meta.authors.join(', '))
      : 'Unknown Author';
    const year = meta.year ? `(${meta.year})` : '';
    const doi = meta.doi ? ` DOI: ${meta.doi}` : '';
    const isbn = meta.isbn ? ` ISBN: ${meta.isbn}.` : '';

    if (dt === 'chapter') {
      const bookPart = meta.book_title ? ` In: ${meta.book_title}` : '';
      const pagesPart = meta.pages ? `, ${meta.pages}` : '';
      const pubPart = meta.publisher ? `, ${meta.publisher}` : '';
      const tail = (bookPart || pagesPart || pubPart) ? `${bookPart}${pagesPart}${pubPart}.` : '';
      return `${authors} ${year}. “${meta.title}.”${tail}${isbn}${doi}`.trim();
    }
    if (dt === 'book') {
      const edPart = meta.edition ? ` (${meta.edition})` : '';
      const pubPart = meta.publisher ? ` ${meta.publisher}.` : '';
      return `${authors} ${year}. ${meta.title}${edPart}.${pubPart}${isbn}${doi}`.trim();
    }
    if (dt === 'poster') {
      const venuePart = meta.venue || meta.journal || '';
      const locPart = meta.location ? `, ${meta.location}` : '';
      const where = venuePart ? ` ${venuePart}${locPart}.` : (locPart ? ` ${meta.location}.` : '');
      return `${authors} ${year}. “${meta.title}” [Poster presentation].${where}${doi}`.trim();
    }
    const journal = meta.journal ? ` ${meta.journal}.` : '';
    return `${authors} ${year}. “${meta.title}.”${journal}${doi}`.trim();
  },

  /** Kiểm tra checksum ISBN-13 / ISBN-10 thật để tránh nhận nhầm chuỗi số ngẫu nhiên */
  normalizeIsbn: function (raw) {
    const str = String(raw || '').toUpperCase();
    // Tìm ứng viên ISBN-13 trước (978 / 979)
    const c13 = str.match(/97[89][\d\s-]{10,16}/g) || [];
    for (const cand of c13) {
      const d = cand.replace(/[^0-9]/g, '');
      if (d.length === 13) {
        let sum = 0;
        for (let i = 0; i < 12; i++) sum += Number(d[i]) * (i % 2 === 0 ? 1 : 3);
        const check = (10 - (sum % 10)) % 10;
        if (check === Number(d[12])) return d;
      }
    }
    // Thử ISBN-10
    const c10 = str.match(/(?:^|[^\d])(\d[\d\s-]{8,13}[\dX])(?:$|[^\dX])/g) || [];
    for (const cand of c10) {
      const d = cand.replace(/[^0-9X]/g, '');
      if (d.length === 10) {
        let sum = 0;
        for (let i = 0; i < 9; i++) sum += Number(d[i]) * (10 - i);
        sum += (d[9] === 'X') ? 10 : Number(d[9]);
        if (sum % 11 === 0) return d;
      }
    }
    return '';
  },

  normalizeDoi: function (raw) {
    const str = String(raw || '').trim();
    const match = str.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/);
    return match ? match[0].replace(/[.,;)\]>'"]+$/, '') : '';
  },

  htmlSubSupToUnicode: function (htmlStr) {
    const subMap = { '0':'₀','1':'₁','2':'₂','3':'₃','4':'₄','5':'₅','6':'₆','7':'₇','8':'₈','9':'₉','+':'₊','-':'₋','x':'ₓ' };
    const supMap = { '0':'⁰','1':'¹','2':'²','3':'³','4':'⁴','5':'⁵','6':'⁶','7':'⁷','8':'⁸','9':'⁹','+':'⁺','-':'⁻','−':'⁻' };

    const cleaned = String(htmlStr || '')
      .replace(/<sub>(.*?)<\/sub>/gi, (_, inner) => inner.split('').map(ch => subMap[ch] || ch).join(''))
      .replace(/<sup>(.*?)<\/sup>/gi, (_, inner) => inner.split('').map(ch => supMap[ch] || ch).join(''))
      .replace(/<[^>]+>/g, '');

    const tmp = document.createElement('textarea');
    tmp.innerHTML = cleaned;
    return tmp.value.replace(/\s+/g, ' ').trim();
  },

  fetchMetadataByDoi: async function (rawDoi) {
    const doi = this.normalizeDoi(rawDoi);
    if (!doi) throw new Error('Mã DOI không đúng định dạng (VD: 10.1021/acsnano.xxxxxxx).');
    if (navigator.onLine === false) throw new Error('Máy đang ngoại tuyến — bạn vẫn có thể nhập thông tin thủ công.');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const url = 'https://api.crossref.org/works/' + encodeURIComponent(doi);
      const res = await fetch(url, { headers: { 'Accept': 'application/json' }, signal: controller.signal });
      if (res.status === 404) throw new Error('Không tìm thấy bài báo nào khớp mã DOI này trên Crossref.');
      if (!res.ok) throw new Error('Crossref phản hồi lỗi (HTTP ' + res.status + ').');

      const data = await res.json();
      const msg = data.message || {};
      const rawTitle = Array.isArray(msg.title) && msg.title.length > 0 ? msg.title[0] : '';
      const title = this.htmlSubSupToUnicode(rawTitle);
      const authors = (msg.author || []).map(a => {
        if (a.given && a.family) return `${a.given} ${a.family}`.trim();
        return (a.family || a.name || '').trim();
      }).filter(Boolean);
      const dateObj = msg['published-print'] || msg['published-online'] || msg.issued || msg.created;
      const year = (dateObj && dateObj['date-parts'] && dateObj['date-parts'][0]) ? dateObj['date-parts'][0][0] : null;
      const fullContainer = (Array.isArray(msg['container-title']) && msg['container-title'][0]) || '';
      const shortContainer = (Array.isArray(msg['short-container-title']) && msg['short-container-title'][0]) || '';
      const journal = shortContainer || fullContainer;
      const crType = String(msg.type || '').toLowerCase();
      let doc_type = 'article';
      if (crType === 'book-chapter' || crType === 'reference-entry' || crType === 'book-section' || crType === 'book-part') {
        doc_type = 'chapter';
      } else if (crType === 'book' || crType === 'monograph' || crType === 'edited-book' || crType === 'reference-book') {
        doc_type = 'book';
      }
      const isbn = (Array.isArray(msg.ISBN) && msg.ISBN[0]) ? (this.normalizeIsbn(msg.ISBN[0]) || msg.ISBN[0]) : '';
      const publisher = this.htmlSubSupToUnicode(msg.publisher || '');
      const pages = msg.page ? String(msg.page) : '';
      const book_title = doc_type === 'chapter' ? this.htmlSubSupToUnicode(fullContainer || shortContainer) : '';

      return {
        doi,
        doc_type,
        title,
        authors,
        year,
        journal: this.htmlSubSupToUnicode(journal),
        book_title,
        publisher,
        pages,
        isbn
      };
    } catch (err) {
      if (err.name === 'AbortError') throw new Error('Quá thời gian chờ Crossref (10 giây). Vui lòng thử lại.');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  },

  fetchMetadataByIsbn: async function (rawIsbn) {
    const isbn = this.normalizeIsbn(rawIsbn);
    if (!isbn) throw new Error('Mã ISBN không hợp lệ (cần ISBN-10 hoặc ISBN-13 đúng chữ số kiểm tra).');
    if (navigator.onLine === false) throw new Error('Máy đang ngoại tuyến — bạn vẫn có thể nhập thông tin thủ công.');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      // Tầng 1: Open Library Books API (miễn phí, hỗ trợ CORS)
      try {
        const olUrl = `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`;
        const res = await fetch(olUrl, { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          const rec = data['ISBN:' + isbn];
          if (rec && rec.title) {
            const title = rec.subtitle ? `${rec.title}: ${rec.subtitle}` : rec.title;
            const authors = (rec.authors || []).map(a => a.name).filter(Boolean);
            const ym = String(rec.publish_date || '').match(/(19|20)\d{2}/);
            const year = ym ? Number(ym[0]) : null;
            const publisher = (rec.publishers && rec.publishers[0] && rec.publishers[0].name) || '';
            const edition = rec.edition_name || '';
            return { isbn, doc_type: 'book', title, authors, year, publisher, edition, doi: '' };
          }
        }
      } catch (e) {
        if (e.name === 'AbortError') throw e;
      }

      // Tầng 2: Dự phòng Crossref theo bộ lọc ISBN
      const crUrl = `https://api.crossref.org/works?filter=isbn:${encodeURIComponent(isbn)}&rows=1`;
      const crRes = await fetch(crUrl, { headers: { 'Accept': 'application/json' }, signal: controller.signal });
      if (crRes.ok) {
        const crData = await crRes.json();
        const items = (crData.message && crData.message.items) || [];
        if (items.length > 0) {
          const msg = items[0];
          const rawTitle = (Array.isArray(msg.title) && msg.title[0]) || '';
          const authors = (msg.author || []).map(a => (a.given && a.family) ? `${a.given} ${a.family}` : (a.family || a.name || '')).filter(Boolean);
          const dateObj = msg['published-print'] || msg['published-online'] || msg.issued || msg.created;
          const year = (dateObj && dateObj['date-parts'] && dateObj['date-parts'][0]) ? dateObj['date-parts'][0][0] : null;
          return {
            isbn,
            doc_type: 'book',
            title: this.htmlSubSupToUnicode(rawTitle),
            authors,
            year,
            publisher: this.htmlSubSupToUnicode(msg.publisher || ''),
            edition: '',
            doi: msg.DOI || ''
          };
        }
      }

      throw new Error('Không tìm thấy đầu sách khớp mã ISBN này trên Open Library hoặc Crossref.');
    } catch (err) {
      if (err.name === 'AbortError') throw new Error('Quá thời gian chờ tra cứu ISBN (10 giây).');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  },

  escapeHtml: function (str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  },

  /** Render Markdown an toàn hoàn toàn offline (hỗ trợ tiêu đề, danh sách, bảng, blockquote) */
  renderMarkdownSafe: function (mdText) {
    const inlineFmt = (line) => {
      let s = this.escapeHtml(line);
      s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      // Nhảy trang PDF trong ghi chú: [p.5], (p. 5), p.5, pp.12, tr.5 — v6.6.1: không bắt giữa từ (Step.3, Exp.2) và trong `code`
      s = s.split(/(<code>[\s\S]*?<\/code>)/).map((part, idx) => idx % 2 ? part : part.replace(
        /(?<![\p{L}\p{N}_])(\[?)(pp?\.|tr\.)\s*(\d{1,4})(?!\d)(\]?)/giu,
        (m, ob, pre, num, cb) => {
          const n = Number(num);
          if (!n || n < 1) return m;
          const label = pre.toLowerCase() + n;
          return `<button type="button" class="md-page-link" data-jump-page="${n}" title="Nhảy tới trang ${n} trong PDF">${label}</button>`;
        })).join('');
      return s;
    };

    const lines = String(mdText || '').replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let inUl = false;
    let inTable = false;

    const closeUl = () => { if (inUl) { html.push('</ul>'); inUl = false; } };
    const closeTable = () => { if (inTable) { html.push('</tbody></table>'); inTable = false; } };

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const trimmed = raw.trim();

      if (!trimmed) {
        closeUl();
        closeTable();
        continue;
      }

      // Bảng Markdown: hàng hiện tại chứa | và hàng kế tiếp là |---|---|
      if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]+\s*$/.test(lines[i + 1])) {
        closeUl();
        closeTable();
        const headers = trimmed.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
        html.push('<table><thead><tr>' + headers.map(h => `<th>${inlineFmt(h)}</th>`).join('') + '</tr></thead><tbody>');
        inTable = true;
        i++; // bỏ qua dòng phân cách ---
        continue;
      }

      if (inTable) {
        if (trimmed.includes('|')) {
          const cells = trimmed.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
          html.push('<tr>' + cells.map(c => `<td>${inlineFmt(c)}</td>`).join('') + '</tr>');
          continue;
        } else {
          closeTable();
        }
      }

      const figMatch = trimmed.match(/^!\[([^\]]*)\]\((figures\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.(?:png|jpe?g|webp))\)$/i);
      if (figMatch) {
        closeUl();
        closeTable();
        const alt = this.escapeHtml(figMatch[1] || 'Hình minh họa');
        const src = this.escapeHtml(figMatch[2]);
        html.push(`<figure class="note-fig"><img class="note-fig-img" data-fig-src="${src}" alt="${alt}" /><figcaption>${alt}</figcaption></figure>`);
        continue;
      }

      if (/^---+$/.test(trimmed)) {
        closeUl();
        html.push('<hr />');
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
      if (hMatch) {
        closeUl();
        const level = hMatch[1].length;
        html.push(`<h${level}>${inlineFmt(hMatch[2])}</h${level}>`);
        continue;
      }

      if (trimmed.startsWith('>')) {
        closeUl();
        html.push(`<blockquote>${inlineFmt(trimmed.replace(/^>\s?/, ''))}</blockquote>`);
        continue;
      }

      const ulMatch = trimmed.match(/^[-*]\s+(.*)$/);
      if (ulMatch) {
        if (!inUl) { html.push('<ul>'); inUl = true; }
        html.push(`<li>${inlineFmt(ulMatch[1])}</li>`);
        continue;
      }

      closeUl();
      html.push(`<p>${inlineFmt(trimmed)}</p>`);
    }

    closeUl();
    closeTable();
    return html.join('\n') || '<p class="muted-note">Ghi chú trống. Bấm Soạn thảo (Ctrl+E) để bắt đầu viết.</p>';
  }
};

/* ==========================================================================
 * MODULE 2: PdfMetaExtractor — Quét DOI & Metadata 5 tầng từ PDF thuần JS
 * ========================================================================== */
const PdfMetaExtractor = {
  ACS_MODERN_PREFIX: {
    nn: '10.1021/acsnano.',
    nl: '10.1021/acs.nanolett.',
    el: '10.1021/acsaelm.',
    am: '10.1021/acsami.',
    cm: '10.1021/acs.chemmater.',
    ja: '10.1021/jacs.',
    jz: '10.1021/acs.jpclett.',
    jp: '10.1021/acs.jpcc.',
    an: '10.1021/acsanm.',
    ap: '10.1021/acsphotonics.',
    ml: '10.1021/acsmaterialslett.',
    ae: '10.1021/acsaem.'
  },

  extractFromFile: async function (file) {
    const result = {
      doi: '', isbn: '', title: '', authors: [], year: null, journal: '',
      book_title: '', publisher: '', pages: '', venue: '',
      doc_type: 'article', isSupportingInfo: false, source: ''
    };
    if (!file) return result;
    const fileName = file.name || '';
    const ext = AppUtils.getFileExt(fileName);
    const yearInName = fileName.match(/(?:^|[^\d])((?:19|20)\d{2})(?:[^\d]|$)/);
    const cleanTitleFromName = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();

    // File ảnh / PowerPoint → mặc định là Poster
    if (['png', 'jpg', 'jpeg', 'webp', 'pptx'].includes(ext)) {
      result.doc_type = 'poster';
      result.title = cleanTitleFromName;
      if (yearInName) result.year = Number(yearInName[1]);
      result.source = 'Tên tệp ' + ext.toUpperCase();
      return result;
    }

    // File EPUB → mặc định là Sách, thử đọc ISBN từ tên file
    if (ext === 'epub') {
      result.doc_type = 'book';
      result.title = cleanTitleFromName;
      if (yearInName) result.year = Number(yearInName[1]);
      const nameIsbn = AppUtils.normalizeIsbn(fileName);
      if (nameIsbn) { result.isbn = nameIsbn; result.source = 'ISBN trên tên file'; }
      else result.source = 'Tên tệp EPUB';
      return result;
    }

    result.isSupportingInfo = /(?:^|[._-])(si|supp|supporting)(?:[._\d-]|$)/i.test(fileName);

    const size = file.size || 0;
    const headLimit = Math.min(size, 2.5 * 1024 * 1024);
    const headBuf = new Uint8Array(await file.slice(0, headLimit).arrayBuffer());
    const headText = this._bytesToLatin1(headBuf);

    let tailText = '';
    if (size > headLimit) {
      const tailStart = Math.max(headLimit, size - 512 * 1024);
      const tailBuf = new Uint8Array(await file.slice(tailStart, size).arrayBuffer());
      tailText = this._bytesToLatin1(tailBuf);
    }
    const rawText = headText + '\n' + tailText;

    const xmp = this._parseXmpMetadata(rawText);
    if (xmp.doi) { result.doi = xmp.doi; result.source = 'PDF XMP'; }
    if (xmp.title) result.title = xmp.title;
    if (xmp.authors.length > 0) result.authors = xmp.authors;
    if (xmp.year) result.year = xmp.year;
    if (xmp.journal) result.journal = xmp.journal;

    const info = this._parsePdfInfoDict(rawText);
    if (!result.doi && info.doi) { result.doi = info.doi; result.source = 'PDF Info'; }
    if (!result.title && info.title) result.title = info.title;
    if (result.authors.length === 0 && info.authors.length > 0) result.authors = info.authors;
    if (!result.year && info.year) result.year = info.year;

    if (!result.doi) {
      const uriDoi = this._findDoiInRawText(rawText);
      if (uriDoi) { result.doi = uriDoi; result.source = 'PDF URI/Text'; }
    }

    // Quét ISBN trong văn bản thô & tên file
    result.isbn = this._findIsbnInRawText(rawText) || AppUtils.normalizeIsbn(fileName);

    if ((!result.doi || !result.isbn) && typeof DecompressionStream === 'function') {
      const streamHits = await this._scanCompressedStreams(headBuf, headText);
      if (!result.doi && streamHits.doi) { result.doi = streamHits.doi; result.source = 'Nội dung trang PDF'; }
      if (!result.isbn && streamHits.isbn) {
        result.isbn = streamHits.isbn;
        if (!result.source) result.source = 'ISBN trong trang PDF';
      }
    }

    if (!result.doi) {
      const inferredDoi = this.inferDoiFromFilename(fileName);
      if (inferredDoi) { result.doi = inferredDoi; result.source = 'Mã bài báo trên tên file'; }
    }
    if (result.isbn && !result.source) result.source = 'ISBN trong PDF';

    // Gợi ý loại tài liệu theo tín hiệu tên file, dung lượng và ISBN
    if (/\bposter\b/i.test(fileName)) {
      result.doc_type = 'poster';
    } else if (/(?:^|[\s._-])(ch|chap|chapter)[\s._-]?\d+/i.test(fileName)) {
      result.doc_type = 'chapter';
    } else if ((result.isbn && !result.doi) || /\b(book|textbook|handbook|monograph)\b/i.test(fileName) || size > 25 * 1024 * 1024) {
      result.doc_type = 'book';
    }

    if (!result.year && yearInName) result.year = Number(yearInName[1]);
    if (result.title && (/\.(docx?|tex|pdf|indd)$/i.test(result.title) || /^Microsoft Word/i.test(result.title))) {
      result.title = '';
    }
    return result;
  },

  _findIsbnInRawText: function (text) {
    const matches = [...String(text || '').matchAll(/ISBN(?:-1[03])?\s*[:#]?\s*([0-9Xx][0-9Xx\s-]{8,19})/gi)];
    for (const m of matches) {
      const clean = AppUtils.normalizeIsbn(m[1]);
      if (clean) return clean;
    }
    return '';
  },

  inferDoiFromFilename: function (fileName) {
    const base = String(fileName || '').replace(/\.pdf$/i, '').trim();
    const direct = AppUtils.normalizeDoi(base.replace(/_/g, '/'));
    if (direct && /10\.\d{4,5}\/[a-zA-Z0-9.-]{5,}/.test(direct)) return direct;

    const arxivMatch = base.match(/(?:^|[^\d])(\d{4}\.\d{4,5})(?:v\d+)?(?:[^\d]|$)/);
    if (arxivMatch) return '10.48550/arXiv.' + arxivMatch[1];

    const acsModern = base.match(/^([a-z]{2})(\d[a-z]\d{5})(?:[_-]|$)/i);
    if (acsModern) {
      const code = acsModern[1].toLowerCase();
      if (this.ACS_MODERN_PREFIX[code]) return this.ACS_MODERN_PREFIX[code] + acsModern[2].toLowerCase();
    }

    const acsLegacy = base.match(/^([a-z]{2}\d{6,7}[a-z]?)(?:[_-]|$)/i);
    if (acsLegacy) {
      const prefix2 = acsLegacy[1].slice(0, 2).toLowerCase();
      const legacyPrefixes = new Set(['nn', 'nl', 'ja', 'cm', 'am', 'jp', 'jz', 'la', 'ma', 'es', 'ic', 'ol', 'jo', 'om', 'ac']);
      if (legacyPrefixes.has(prefix2)) return '10.1021/' + acsLegacy[1].toLowerCase();
    }
    return '';
  },

  _bytesToLatin1: function (uint8) {
    const chunks = [];
    for (let i = 0; i < uint8.length; i += 32768) {
      chunks.push(String.fromCharCode.apply(null, uint8.subarray(i, Math.min(i + 32768, uint8.length))));
    }
    return chunks.join('');
  },

  _parseXmpMetadata: function (rawText) {
    const out = { doi: '', title: '', authors: [], year: null, journal: '' };
    const m = rawText.match(/<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/i);
    if (!m) return out;
    let xml = m[0];
    try {
      const bytes = new Uint8Array(xml.length);
      for (let i = 0; i < xml.length; i++) bytes[i] = xml.charCodeAt(i) & 0xff;
      xml = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {}

    const doiTagPatterns = [
      /<prism:doi[^>]*>([\s\S]*?)<\/prism:doi>/i,
      /<pdfx:doi[^>]*>([\s\S]*?)<\/pdfx:doi>/i,
      /<dc:identifier[^>]*>([\s\S]*?)<\/dc:identifier>/i,
      /prism:doi=["']([^"']+)["']/i
    ];
    for (const pat of doiTagPatterns) {
      const dm = xml.match(pat);
      if (dm) {
        const clean = AppUtils.normalizeDoi(dm[1]);
        if (clean) { out.doi = clean; break; }
      }
    }

    const titleBlock = xml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
    if (titleBlock) {
      const li = titleBlock[1].match(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i);
      out.title = AppUtils.htmlSubSupToUnicode(li ? li[1] : titleBlock[1]);
    }

    const creatorBlock = xml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i);
    if (creatorBlock) {
      const lis = [...creatorBlock[1].matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/gi)];
      if (lis.length > 0) out.authors = lis.map(x => AppUtils.htmlSubSupToUnicode(x[1])).filter(Boolean);
    }

    const pubMatch = xml.match(/<prism:publicationName[^>]*>([\s\S]*?)<\/prism:publicationName>/i);
    if (pubMatch) out.journal = AppUtils.htmlSubSupToUnicode(pubMatch[1]);

    const dateMatch = xml.match(/<(?:prism:coverDate|xmp:CreateDate|pdf:CreationDate)[^>]*>(\d{4})/i);
    if (dateMatch) {
      const y = Number(dateMatch[1]);
      if (y >= 1950 && y <= 2035) out.year = y;
    }
    return out;
  },

  _parsePdfInfoDict: function (rawText) {
    const out = { doi: '', title: '', authors: [], year: null };
    const readField = (key) => {
      const litMatch = rawText.match(new RegExp('/' + key + '\\s*\\(([^\\)\\r\\n]{1,600})\\)'));
      if (litMatch) return this._decodePdfString(litMatch[1]);
      const hexMatch = rawText.match(new RegExp('/' + key + '\\s*<([0-9A-Fa-f]{4,1200})>'));
      if (hexMatch) return this._decodePdfHexString(hexMatch[1]);
      return '';
    };
    out.title = AppUtils.htmlSubSupToUnicode(readField('Title'));
    const rawAuthor = readField('Author');
    if (rawAuthor) out.authors = rawAuthor.split(/[;,]|\band\b/i).map(s => s.trim()).filter(Boolean);
    const foundDoi = AppUtils.normalizeDoi(readField('Subject') + ' ' + readField('Keywords') + ' ' + readField('doi'));
    if (foundDoi) out.doi = foundDoi;
    const ym = readField('CreationDate').match(/D:(\d{4})/);
    if (ym) {
      const y = Number(ym[1]);
      if (y >= 1950 && y <= 2035) out.year = y;
    }
    return out;
  },

  _decodePdfString: function (str) {
    if (!str) return '';
    const unescaped = str.replace(/\\n/g, ' ').replace(/\\r/g, ' ').replace(/\\t/g, ' ').replace(/\\([()\\])/g, '$1');
    if (unescaped.charCodeAt(0) === 0xfe && unescaped.charCodeAt(1) === 0xff) {
      let decoded = '';
      for (let i = 2; i + 1 < unescaped.length; i += 2) {
        decoded += String.fromCharCode((unescaped.charCodeAt(i) << 8) | unescaped.charCodeAt(i + 1));
      }
      return decoded.trim();
    }
    return unescaped.trim();
  },

  _decodePdfHexString: function (hex) {
    const clean = hex.replace(/\s+/g, '');
    if (clean.toUpperCase().startsWith('FEFF')) {
      let decoded = '';
      for (let i = 4; i + 3 < clean.length; i += 4) decoded += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
      return decoded.trim();
    }
    let out = '';
    for (let i = 0; i + 1 < clean.length; i += 2) out += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
    return out.trim();
  },

  _findDoiInRawText: function (rawText) {
    const uriMatches = [...rawText.matchAll(/\/URI\s*\(([^)]{6,260})\)/gi)];
    for (const m of uriMatches) {
      if (/doi\.org|\/doi\//i.test(m[1])) {
        const doi = AppUtils.normalizeDoi(m[1]);
        if (this._isLikelyPaperDoi(doi)) return doi;
      }
    }
    const explicitDoi = rawText.match(/(?:doi\s*[:=]\s*|https?:\/\/(?:dx\.)?doi\.org\/)(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/i);
    if (explicitDoi) {
      const doi = AppUtils.normalizeDoi(explicitDoi[1]);
      if (this._isLikelyPaperDoi(doi)) return doi;
    }
    return '';
  },

  _scanCompressedStreams: async function (headBuf, headText) {
    const found = { doi: '', isbn: '' };
    const streamRegex = /stream\r?\n/g;
    let match;
    let scanned = 0;
    while ((match = streamRegex.exec(headText)) !== null && scanned < 24) {
      if (found.doi && found.isbn) break;
      const start = match.index + match[0].length;
      const end = headText.indexOf('endstream', start);
      if (end === -1) break;
      const streamLen = end - start;
      if (streamLen < 30 || streamLen > 250000 || headBuf[start] !== 0x78) continue;
      scanned++;
      try {
        const text = await this._inflateBytes(headBuf.slice(start, end));
        if (!text) continue;
        const visible = text.replace(/\\([()])/g, '$1');
        const joined = [...visible.matchAll(/\(([^()]{1,120})\)/g)].map(x => x[1]).join('');
        if (!found.doi) {
          const directMatch = visible.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]{4,}/) || joined.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]{4,}/);
          if (directMatch) {
            const doi = AppUtils.normalizeDoi(directMatch[0]);
            if (this._isLikelyPaperDoi(doi)) found.doi = doi;
          }
        }
        if (!found.isbn) {
          const isbn = this._findIsbnInRawText(visible) || this._findIsbnInRawText(joined);
          if (isbn) found.isbn = isbn;
        }
      } catch {}
    }
    return found;
  },

  _inflateBytes: async function (uint8) {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    writer.write(uint8);
    writer.close();
    const reader = ds.readable.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
      if (total > 500000) break;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { merged.set(c, offset); offset += c.length; }
    return new TextDecoder('latin1').decode(merged);
  },

  _isLikelyPaperDoi: function (doi) {
    if (!doi || doi.length < 10) return false;
    if (/^10\.(1000|5555)\//i.test(doi)) return false;
    return /^10\.\d{4,9}\/\S{3,}$/.test(doi);
  }
};
