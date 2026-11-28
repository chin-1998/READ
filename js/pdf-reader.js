/* ==========================================================================
 * MODULE 5b: PdfJsReader — Vẽ PDF bằng PDF.js (v6.5.2) cho iPad / điện thoại,
 * nơi khung nhúng PDF của trình duyệt chỉ hiện trang đầu và không cuộn được.
 * Chỉ dùng dữ liệu nhị phân (không URL), không vẽ lớp liên kết/biểu mẫu, không chạy script trong PDF.
 * ========================================================================== */
const PdfJsReader = {
  LIB_SRC: 'pdf.min.js',
  WORKER_SRC: 'pdf.worker.min.js',
  PREF_KEY: 'rh_pdf_engine',
  MAX_CANVAS_PX: 8000000,
  KEEP_MARGIN_PX: 1600,
  HL_COLORS: {
    yellow: { label: 'Vàng',     css: 'rgba(250, 204, 21, 0.44)', swatch: '#facc15' },
    green:  { label: 'Xanh lá',  css: 'rgba(52, 211, 153, 0.42)', swatch: '#34d399' },
    red:    { label: 'Đỏ hồng',  css: 'rgba(251, 113, 133, 0.40)', swatch: '#fb7185' }
  },
  _activeColor: (function () {
    try { return localStorage.getItem('rh_hl_color') || 'yellow'; } catch { return 'yellow'; }
  })(),
  _highlights: [],
  _onSelectionChangeCb: null,
  _onHighlightClickCb: null,
  _selCheckTimer: null,
  _libPromise: null,
  _worker: null,
  _session: 0,
  doc: null,
  loadingTask: null,
  pages: [],
  zoom: 1,
  baseWidth: 0,
  scroller: null,
  pagesEl: null,
  indicator: null,
  io: null,
  ro: null,
  _lastWidth: 0,
  _relayoutTimer: null,

  isTouchMobile: function () {
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod|Android/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  },

  // 'pdfjs' | 'native' — mặc định PDF.js trên iPad/điện thoại và trên HTTPS (GitHub Pages); localhost PC giữ native cho kiểm thử
  engine: function () {
    let pref = '';
    try { pref = localStorage.getItem(this.PREF_KEY) || ''; } catch {}
    if (pref === 'pdfjs' || pref === 'native') return pref;
    const isHttps = typeof location !== 'undefined' && location.protocol === 'https:';
    return (this.isTouchMobile() || isHttps) ? 'pdfjs' : 'native';
  },

  isActive: function () {
    return Boolean(this.scroller);
  },

  ensureLib: function () {
    if (window.pdfjsLib && this._worker) return Promise.resolve(window.pdfjsLib);
    if (typeof Promise.withResolvers !== 'function' || typeof Worker !== 'function') {
      return Promise.reject(new Error('trình duyệt quá cũ để vẽ PDF — cần iPadOS/iOS 17.4 trở lên'));
    }
    if (!this._libPromise) {
      this._libPromise = new Promise((resolve, reject) => {
        const done = () => {
          const lib = window.pdfjsLib;
          if (!lib || typeof lib.getDocument !== 'function') { reject(new Error('Thư viện PDF.js không hợp lệ.')); return; }
          try {
            if (!this._worker) {
              this._worker = new Worker(this.WORKER_SRC);
              lib.GlobalWorkerOptions.workerPort = this._worker;
            }
          } catch (e) { reject(e); return; }
          resolve(lib);
        };
        if (window.pdfjsLib) { done(); return; }
        const s = document.createElement('script');
        s.src = this.LIB_SRC;
        s.async = true;
        s.onload = done;
        s.onerror = () => reject(new Error('Không tải được thư viện PDF.js (kiểm tra kết nối mạng).'));
        document.head.appendChild(s);
      }).catch((err) => { this._libPromise = null; throw err; });
    }
    return this._libPromise;
  },

  /** Trích văn bản thuần từng trang PDF tiết kiệm RAM (giải phóng trang ngay sau khi đọc) */
  extractPlainText: async function (fileOrBlob, opts) {
    const maxPages = (opts && opts.maxPages) || 40;
    const maxCharsPerPage = (opts && opts.maxCharsPerPage) || 4000;
    const lib = await this.ensureLib();
    const data = new Uint8Array(await fileOrBlob.arrayBuffer());
    const task = lib.getDocument({
      data,
      useWasm: false,
      enableXfa: false,
      disableWorkerRendering: true,
      stopAtErrors: false
    });
    task.onPassword = () => { try { task.destroy(); } catch {} };

    let doc = null;
    const pagesOut = [];
    try {
      doc = await task.promise;
      const limit = Math.min(doc.numPages || 0, maxPages);
      for (let i = 1; i <= limit; i++) {
        let page = null;
        try {
          page = await doc.getPage(i);
          const tc = await page.getTextContent();
          const txt = ((tc && tc.items) || [])
            .map(it => (it && it.str) || '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          pagesOut.push(txt.length > maxCharsPerPage ? txt.slice(0, maxCharsPerPage) : txt);
        } finally {
          if (page) { try { page.cleanup(); } catch {} }
        }
      }
      return pagesOut;
    } finally {
      if (doc) { try { await doc.destroy(); } catch {} }
      try { task.destroy(); } catch {}
    }
  },

  /**
   * v6.7.1: Phân tích sâu 1–3 trang đầu bằng PDF.js để giải mã font CID/ToUnicode,
   * lấy XMP/Info nén (ObjStm), link DOI trong annotation, tiêu đề cỡ chữ lớn nhất, tác giả & tên trường đào tạo.
   */
  inspectFirstPages: async function (fileOrBlob, opts) {
    const maxPages = (opts && opts.maxPages) || 3;
    const out = {
      numPages: 0,
      info: {},
      xmp: {},
      annotDois: [],
      pageTexts: [],
      visualTitle: '',
      visualAuthors: [],
      institution: ''
    };
    const lib = await this.ensureLib();
    const data = new Uint8Array(await fileOrBlob.arrayBuffer());
    const task = lib.getDocument({
      data,
      useWasm: false,
      enableXfa: false,
      disableWorkerRendering: true,
      stopAtErrors: false
    });
    task.onPassword = () => { try { task.destroy(); } catch {} };

    let doc = null;
    try {
      doc = await task.promise;
      out.numPages = doc.numPages || 0;

      try {
        const meta = await doc.getMetadata();
        if (meta && meta.info) out.info = meta.info;
        if (meta && meta.metadata && typeof meta.metadata.getAll === 'function') {
          out.xmp = meta.metadata.getAll() || {};
        }
      } catch {}

      const limit = Math.min(out.numPages, maxPages);
      const pageLinesList = [];

      for (let pNum = 1; pNum <= limit; pNum++) {
        let page = null;
        try {
          page = await doc.getPage(pNum);
          const vp = page.getViewport({ scale: 1 });
          const pageH = vp.height || 800;

          try {
            const annots = await page.getAnnotations();
            for (const an of (annots || [])) {
              const u = String(an.url || an.unsafeUrl || '');
              if (/doi\.org\/10\.\d{4,9}\//i.test(u) && !/crossmark|orcid\.org|creativecommons/i.test(u)) {
                const d = AppUtils.normalizeDoi(u);
                if (d && !out.annotDois.includes(d)) out.annotDois.push(d);
              }
            }
          } catch {}

          const tc = await page.getTextContent();
          const rawItems = [];
          for (const it of ((tc && tc.items) || [])) {
            const str = String((it && it.str) || '');
            if (!str.trim()) continue;
            const tr = it.transform || [10, 0, 0, 10, 0, 0];
            const fs = Math.hypot(tr[0] || 0, tr[1] || 0) || Math.abs(tr[3] || 0) || Number(it.height) || 10;
            rawItems.push({
              str,
              x: Number(tr[4]) || 0,
              y: Number(tr[5]) || 0,
              w: Number(it.width) || (str.length * fs * 0.48),
              fs
            });
          }

          rawItems.sort((a, b) => (Math.abs(b.y - a.y) > Math.min(a.fs, b.fs) * 0.45) ? (b.y - a.y) : (a.x - b.x));
          const lines = [];
          for (const item of rawItems) {
            let line = null;
            for (let k = lines.length - 1; k >= Math.max(0, lines.length - 4); k--) {
              if (Math.abs(lines[k].y - item.y) <= Math.max(2.5, Math.min(lines[k].fs, item.fs) * 0.48)) {
                line = lines[k];
                break;
              }
            }
            if (!line) {
              line = { y: item.y, fs: item.fs, parts: [item] };
              lines.push(line);
            } else {
              line.parts.push(item);
              if (item.fs > line.fs && /[\p{L}]/u.test(item.str)) line.fs = item.fs;
            }
          }

          const builtLines = [];
          for (const ln of lines) {
            ln.parts.sort((a, b) => a.x - b.x);
            let txt = '';
            let prevEnd = null;
            let prevStr = '';
            for (const pt of ln.parts) {
              if (prevEnd === null) {
                txt = pt.str;
              } else {
                const gap = pt.x - prevEnd;
                const glueNoSpace = gap < pt.fs * 0.28 ||
                  ((/[\/\-–‐‑.:]$/.test(prevStr) || /^[\/\-–‐‑.,;:)]/.test(pt.str)) && gap < pt.fs * 0.45);
                txt += (glueNoSpace ? '' : ' ') + pt.str;
              }
              prevEnd = pt.x + Math.max(0, pt.w);
              prevStr = pt.str;
            }
            const clean = txt.replace(/\s+/g, ' ').trim();
            if (clean) builtLines.push({ text: clean, y: ln.y, fs: ln.fs, relY: ln.y / pageH });
          }

          pageLinesList.push(builtLines);
          out.pageTexts.push(builtLines.map(l => l.text).join('\n'));
        } finally {
          if (page) { try { page.cleanup(); } catch {} }
        }
      }

      if (pageLinesList.length > 0) {
        let targetIdx = 0;
        const p1Text = out.pageTexts[0] || '';
        if (pageLinesList.length > 1 &&
            /(?:downloaded\s+from|see\s+discussions,\s+stats|terms\s+and\s+conditions|hal\s+id\s*:|this\s+pdf\s+is\s+a\s+selection)/i.test(p1Text) &&
            pageLinesList[0].length < 18) {
          targetIdx = 1;
        }
        const extracted = this._pickVisualTitleAndAuthors(pageLinesList[targetIdx]);
        out.visualTitle = extracted.title;
        out.visualAuthors = extracted.authors;
      }

      out.institution = this._detectInstitution(out.pageTexts.join('\n'));
      return out;
    } finally {
      if (doc) { try { await doc.destroy(); } catch {} }
      try { task.destroy(); } catch {}
    }
  },

  _pickVisualTitleAndAuthors: function (lines) {
    if (!Array.isArray(lines) || lines.length === 0) return { title: '', authors: [] };
    const bannerRe = /^(?:contents?\s+lists?\s+available|journal\s+homepage|downloaded\s+from|published\s+(?:on|online)|received\s+\d|revised\s+\d|accepted\s+\d|available\s+online|cite\s+this|doi\s*:|https?:\/\/|www\.|©|copyright\b|open\s+access|creative\s+commons|tutorial\s+review|review\s+article|research\s+article|original\s+article|regular\s+paper|communication|letter\s+to\s+the\s+editor|letters?\b|feature\s+article|minireview|perspective|viewpoint|short\s+communication|rapid\s+communication|check\s+for\s+updates|science\s*direct|rsc\s*publishing|acs\s*publications|nature\s+publishing|springer\s*link|wiley\s+online|ieee\s+xplore|iop\s*publishing|elsevier\b)/i;
    const mastheadWordsRe = /\b(?:journal|rev\.?|reviews?|lett\.?|letters?|transactions|proceedings|magazine|bulletin|annals|acta|physica|materials|science|publishing|press|elsevier|springer|wiley|macmillan)\b/i;

    const cands = [];
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (ln.relY < 0.20) continue;
      const t = ln.text;
      if (t.length < 4 || t.length > 220) continue;
      if (!/[\p{L}]/u.test(t)) continue;
      if (bannerRe.test(t)) continue;
      if (/^\d+\s*\(\d{4}\)\s*[\d–-]+$/.test(t) || /^vol\.?\s*\d+/i.test(t) || /^issn\b/i.test(t)) continue;
      cands.push({ idx: i, ...ln });
    }
    if (cands.length === 0) return { title: '', authors: [] };

    const blocks = [];
    for (let i = 0; i < cands.length; i++) {
      const start = cands[i];
      const grp = [start];
      let j = i + 1;
      while (j < cands.length && grp.length < 5) {
        const prev = grp[grp.length - 1];
        const cur = cands[j];
        if (cur.idx - prev.idx > 2) break;
        const fsRatio = Math.min(cur.fs, start.fs) / Math.max(cur.fs, start.fs);
        const dy = Math.abs(prev.y - cur.y);
        if (fsRatio >= 0.88 && dy <= Math.max(start.fs, cur.fs) * 2.6) {
          grp.push(cur);
          j++;
        } else {
          break;
        }
      }
      const text = grp.map(x => x.text).join(' ').replace(/-\s+([a-z])/g, '$1').replace(/\s+/g, ' ').trim();
      const words = text.split(/\s+/).filter(Boolean);
      const avgFs = grp.reduce((s, x) => s + x.fs, 0) / grp.length;
      const topMasthead = grp.length === 1 && start.relY > 0.83 && words.length <= 5 &&
        (mastheadWordsRe.test(text) || text === text.toUpperCase());
      const thesisLabelOnly = /^(?:ph\.?d\.?\s+thesis|doctoral\s+dissertation|master'?s?\s+thesis|博士論文|修士論文|学位論文|博士学位論文)$/iu.test(text);
      if (!thesisLabelOnly) {
        let score = avgFs;
        if (text.length >= 24 && words.length >= 4) score *= 1.38;
        else if (text.length < 14 && words.length <= 2) score *= 0.72;
        if (topMasthead) score *= 0.55;
        blocks.push({ text, score, endIdx: grp[grp.length - 1].idx, avgFs });
      }
      i = j - 1;
    }

    if (blocks.length === 0) return { title: '', authors: [] };
    blocks.sort((a, b) => b.score - a.score);
    const best = blocks[0];

    const authors = [];
    for (let k = best.endIdx + 1; k <= Math.min(lines.length - 1, best.endIdx + 4); k++) {
      const lt = lines[k].text;
      if (!lt || lt.length < 4 || lt.length > 180) continue;
      if (/^(?:abstract|tóm\s+tắt|1\.?\s*introduction|department\s+of|school\s+of|faculty\s+of|institute\s+of|university\b|received\b|keywords?\b)/i.test(lt)) break;
      if (/\b(?:university|institute|laboratory|department|hospital|center|centre|college|street|road|email|@)\b/i.test(lt)) continue;
      const parts = lt
        .replace(/[*†‡§¶‖#]+/g, '')
        .replace(/(?<=[A-Za-zÀ-ỹ])\d+(?:\s*[,–-]\s*\d+)*(?=\s*(?:,|and\b|&|$))/g, '')
        .split(/\s*(?:,|;|\band\b|&)\s*/i)
        .map(s => s.replace(/^\d+|\d+$/g, '').trim())
        .filter(s => s.length >= 3 && s.length <= 45 && /^[A-ZÀ-Ỹ][\p{L}.'\-\s]+$/u.test(s) && s.split(/\s+/).length <= 5);
      if (parts.length >= 1 && (parts.length >= 2 || lines[k].fs < best.avgFs * 0.92)) {
        authors.push(...parts);
        break;
      }
    }

    return { title: best.text, authors: authors.slice(0, 20) };
  },

  _detectInstitution: function (text) {
    if (!text) return '';
    const lines = String(text).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    for (const rawLn of lines.slice(0, 60)) {
      if (rawLn.length > 130) continue;
      const ln = rawLn.replace(/^.*?\b(?:submitted|presented)\s+(?:in\s+partial\s+fulfillment\s+.*?\s+)?to\s+(?:the\s+(?:faculty|graduate\s+school|department|school)\s+of\s+.*?\s+(?:at|of)\s+(?:the\s+)?|the\s+)?/i, '').trim();
      const en = ln.match(/\b((?:(?:The\s+)?University\s+of\s+[A-Z][A-Za-z&.'\-\s]{2,40}|(?:[A-Z][A-Za-z&.'\-]+(?:\s+(?:of|and|for|the|at|in|de|&)\s+|\s+)){1,6}(?:University|Institute\s+of\s+Technology|Polytechnic\s+Institute)))\b/);
      if (en && !/press|publishing|copyright/i.test(en[1])) return en[1].replace(/\s+/g, ' ').trim();
      const vi = ln.match(/\b((?:Trường\s+)?Đại\s+học\s+[\p{L}\s–-]{3,55}|Học\s+viện\s+[\p{L}\s–-]{3,55})/iu);
      if (vi) return vi[1].replace(/\s+/g, ' ').trim();
      const jp = ln.match(/([\u4E00-\u9FFF]{2,20}(?:大学大学院|大学))/u);
      if (jp) return jp[1];
    }
    return '';
  },

  open: async function (stage, blob, opts) {
    this.close();
    const session = ++this._session;
    const title = (opts && opts.title) || '';
    this.zoom = 1;

    const lib = await this.ensureLib();
    if (session !== this._session) return false;

    const data = new Uint8Array(await blob.arrayBuffer());
    if (session !== this._session) return false;

    const task = lib.getDocument({
      data,
      useWasm: false,
      enableXfa: false,
      disableWorkerRendering: true,
      stopAtErrors: false
    });
    task.onPassword = () => {
      const err = new Error('Tệp PDF có mật khẩu — bấm "Tab mới" để mở bằng trình xem của trình duyệt.');
      err.code = 'PDF_PASSWORD';
      task.destroy();
      task._rhPasswordErr = err;
    };
    this.loadingTask = task;

    let doc;
    try {
      doc = await task.promise;
    } catch (err) {
      if (session !== this._session) return false;
      this.loadingTask = null;
      throw task._rhPasswordErr || err;
    }
    if (session !== this._session) { try { doc.destroy(); } catch {} return false; }
    this.doc = doc;

    const first = await doc.getPage(1);
    if (session !== this._session) return false;
    const vp1 = first.getViewport({ scale: 1 });

    stage.innerHTML = '';
    const scroller = document.createElement('div');
    scroller.className = 'pdfjs-scroll';
    scroller.setAttribute('role', 'document');
    scroller.setAttribute('aria-label', title);
    scroller.tabIndex = 0;
    const pagesEl = document.createElement('div');
    pagesEl.className = 'pdfjs-pages';
    scroller.appendChild(pagesEl);
    const indicator = document.createElement('div');
    indicator.className = 'pdfjs-pageind';
    indicator.setAttribute('aria-live', 'polite');
    stage.appendChild(scroller);
    stage.appendChild(indicator);
    this.scroller = scroller;
    this.pagesEl = pagesEl;
    this.indicator = indicator;

    this.pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const el = document.createElement('div');
      el.className = 'pdfjs-page';
      el.dataset.page = String(i);
      el.setAttribute('aria-label', 'Trang ' + i);
      pagesEl.appendChild(el);
      this.pages.push({ num: i, el, w: vp1.width, h: vp1.height, sized: i === 1, page: i === 1 ? first : null, canvas: null, task: null, renderedScale: 0 });
    }

    this.layout();

    this.io = new IntersectionObserver((entries) => this._onIntersect(entries), {
      root: scroller,
      rootMargin: this.KEEP_MARGIN_PX + 'px 0px'
    });
    this.pages.forEach(p => this.io.observe(p.el));

    this._lastWidth = scroller.clientWidth;
    if (typeof ResizeObserver === 'function') {
      this.ro = new ResizeObserver(() => {
        const w = this.scroller ? this.scroller.clientWidth : 0;
        if (!w || Math.abs(w - this._lastWidth) < 4) return;
        clearTimeout(this._relayoutTimer);
        this._relayoutTimer = setTimeout(() => this.relayout(), 180);
      });
      this.ro.observe(scroller);
    }

    this._paperId = (opts && opts.paperId) || '';
    this._highlights = Array.isArray(opts && opts.highlights) ? opts.highlights : [];
    this._onSelectionChangeCb = (opts && typeof opts.onTextSelected === 'function') ? opts.onTextSelected : null;
    this._onHighlightClickCb = (opts && typeof opts.onHighlightClick === 'function') ? opts.onHighlightClick : null;
    this._curPage = 1;
    this._searchQuery = '';
    this._searchMatches = [];
    this._searchIdx = -1;

    indicator.title = 'Bấm để nhập số trang cần nhảy tới';
    indicator.addEventListener('click', () => {
      if (!this.pages.length) return;
      const ans = prompt(`Nhảy tới trang (1 – ${this.pages.length}):`, String(this._curPage || 1));
      if (ans !== null) {
        const n = parseInt(ans, 10);
        if (n >= 1 && n <= this.pages.length) this.goToPage(n, true);
      }
    });

    scroller.addEventListener('scroll', () => this._updateIndicator(), { passive: true });
    this._bindPinch(scroller);
    this._bindSelectionAndZoom(scroller);

    const initialPage = (opts && opts.initialPage) || this.getSavedPage(this._paperId);
    if (initialPage && initialPage > 1 && initialPage <= doc.numPages) {
      this.goToPage(initialPage, Boolean(opts && opts.initialPage));
    } else {
      this._updateIndicator();
    }
    return true;
  },

  PAGE_MEM_KEY: 'rh_pdf_pages',

  getSavedPage: function (paperId) {
    if (!paperId) return 1;
    try {
      const map = JSON.parse(localStorage.getItem(this.PAGE_MEM_KEY) || '{}');
      const n = Number(map[paperId]);
      return Number.isFinite(n) && n >= 1 ? n : 1;
    } catch {
      return 1;
    }
  },

  _savePage: function (paperId, pageNum) {
    if (!paperId || !pageNum) return;
    try {
      const map = JSON.parse(localStorage.getItem(this.PAGE_MEM_KEY) || '{}');
      delete map[paperId];   // xóa rồi thêm lại → bài vừa đọc nằm cuối danh sách (bỏ bài cũ nhất trước)
      // v6.6.1: tắt "Lưu bản đệm" thì không nhớ trang; trang 1 không cần nhớ
      if (pageNum > 1 && (typeof OfflineCache === 'undefined' || OfflineCache.isEnabled())) map[paperId] = pageNum;
      const keys = Object.keys(map);
      if (keys.length > 200) {
        keys.slice(0, keys.length - 200).forEach(k => delete map[k]);
      }
      if (Object.keys(map).length) localStorage.setItem(this.PAGE_MEM_KEY, JSON.stringify(map));
      else localStorage.removeItem(this.PAGE_MEM_KEY);
    } catch {}
  },

  clearSavedPages: function () {
    clearTimeout(this._savePageTimer);
    try { localStorage.removeItem(this.PAGE_MEM_KEY); } catch {}
  },

  goToPage: function (pageNum, flash) {
    if (!this.scroller || !this.pages.length) return false;
    const n = Math.max(1, Math.min(this.pages.length, Math.floor(Number(pageNum) || 1)));
    const p = this.pages[n - 1];
    if (!p) return false;
    this.scroller.scrollTop = Math.max(0, p.el.offsetTop - 8);
    this._updateIndicator();
    if (flash) {
      p.el.classList.add('page-flash');
      setTimeout(() => p.el.classList.remove('page-flash'), 1200);
    }
    return true;
  },

  // Độ rộng trang tính theo khung (vừa khung = 100%) nhân với mức thu phóng
  _fitWidth: function () {
    const w = this.scroller ? this.scroller.clientWidth : 0;
    return Math.max(200, w - 24);
  },

  _cssSize: function (p) {
    const base = this._fitWidth();
    const width = Math.round(base * this.zoom);
    const height = Math.round(width * (p.h / p.w));
    return { width, height };
  },

  layout: function () {
    if (!this.pagesEl) return;
    this.pagesEl.classList.toggle('zoomed', this.zoom > 1.001);
    this.pages.forEach(p => {
      const s = this._cssSize(p);
      p.el.style.width = s.width + 'px';
      p.el.style.height = s.height + 'px';
    });
  },

  relayout: function () {
    if (!this.scroller) return;
    const sc = this.scroller;
    const ratioY = sc.scrollHeight > 0 ? sc.scrollTop / sc.scrollHeight : 0;
    const ratioX = sc.scrollWidth > sc.clientWidth ? sc.scrollLeft / (sc.scrollWidth - sc.clientWidth) : 0.5;
    this._lastWidth = sc.clientWidth;
    this.pages.forEach(p => this._release(p));
    this.layout();
    sc.scrollTop = Math.round(ratioY * sc.scrollHeight);
    if (sc.scrollWidth > sc.clientWidth) sc.scrollLeft = Math.round(ratioX * (sc.scrollWidth - sc.clientWidth));
    // Vẽ lại các trang đang nằm trong vùng nhìn thấy
    if (this.io) {
      this.pages.forEach(p => { this.io.unobserve(p.el); this.io.observe(p.el); });
    }
    this._updateIndicator();
  },

  setZoom: function (z) {
    const nz = Math.max(0.5, Math.min(3, Math.round(z * 100) / 100));
    if (Math.abs(nz - this.zoom) < 0.001) return this.zoom;
    this.zoom = nz;
    this.relayout();
    return this.zoom;
  },

  _onIntersect: function (entries) {
    entries.forEach(entry => {
      const p = this.pages[Number(entry.target.dataset.page) - 1];
      if (!p) return;
      if (entry.isIntersecting) this._render(p);
      else this._release(p);
    });
  },

  _render: async function (p) {
    if (!this.doc || p.task) return;
    const session = this._session;
    try {
      if (!p.page) p.page = await this.doc.getPage(p.num);
      if (session !== this._session || !this.scroller) return;
      if (!p.sized) {
        const v = p.page.getViewport({ scale: 1 });
        p.w = v.width; p.h = v.height; p.sized = true;
        const s0 = this._cssSize(p);
        p.el.style.width = s0.width + 'px';
        p.el.style.height = s0.height + 'px';
      }
      const css = this._cssSize(p);
      const cssScale = css.width / p.w;
      let outScale = Math.min(window.devicePixelRatio || 1, 2);
      const area = (css.width * outScale) * (css.height * outScale);
      if (area > this.MAX_CANVAS_PX) outScale *= Math.sqrt(this.MAX_CANVAS_PX / area);
      const renderScale = cssScale * outScale;
      if (p.canvas && Math.abs(p.renderedScale - renderScale) < 0.001) return;

      const viewport = p.page.getViewport({ scale: renderScale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.style.width = css.width + 'px';
      canvas.style.height = css.height + 'px';
      canvas.setAttribute('aria-hidden', 'true');

      // annotationMode 1: vẽ cả nét tô/ghi chú tay đã lưu trong PDF (vd. Apple Pencil), nhưng không dựng biểu mẫu
      p.task = p.page.render({ canvas, viewport, annotationMode: 1 });
      await p.task.promise;
      p.task = null;
      if (session !== this._session || !this.scroller) { this._freeCanvas(canvas); return; }
      if (p.canvas) this._freeCanvas(p.canvas);
      this._dropTextLayer(p);
      p.canvas = canvas;
      p.renderedScale = renderScale;
      p.el.textContent = '';
      p.el.appendChild(canvas);
      p.el.classList.add('rendered');
      this._renderSavedHighlights(p);
      this._renderTextLayer(p, cssScale, session);
    } catch (err) {
      p.task = null;
      if (err && err.name === 'RenderingCancelledException') return;
      if (session !== this._session) return;
      console.warn('PDF.js: không vẽ được trang ' + p.num, err);
      p.el.classList.add('failed');
      p.el.textContent = 'Không hiển thị được trang ' + p.num;
    }
  },

  _freeCanvas: function (c) {
    try { c.width = 0; c.height = 0; c.remove(); } catch {}
  },

  // Giải phóng bộ nhớ trang ra khỏi vùng nhìn — Safari iPad giới hạn tổng bộ nhớ canvas
  _release: function (p) {
    if (p.task) { try { p.task.cancel(); } catch {} p.task = null; }
    if (p.canvas) { this._freeCanvas(p.canvas); p.canvas = null; }
    this._dropTextLayer(p);
    p.hlLayerDiv = null;
    p.renderedScale = 0;
    p.el.classList.remove('rendered', 'failed');
    p.el.textContent = '';
  },

  // v6.6.2: dùng TextLayer có sẵn trong PDF.js — đo chữ bằng phông thật, co giãn bề rộng (scaleX) và đặt theo đường chân chữ,
  // nên vùng bôi đen/tô sáng trùng chữ trên trang. Chữ chỉ đặt bằng textContent (không HTML).
  _renderTextLayer: async function (p, cssScale, session) {
    const lib = window.pdfjsLib;
    if (!this.doc || !p.page || !lib || typeof lib.TextLayer !== 'function') return;
    try {
      if (!p.textContent) {
        p.textContent = await p.page.getTextContent();
      }
      if (session !== this._session || !p.canvas || !p.el.isConnected) return;
      this._dropTextLayer(p);
      p.el.style.setProperty('--scale-factor', String(cssScale));
      const div = document.createElement('div');
      div.className = 'textLayer pdfjs-text-layer';
      const tl = new lib.TextLayer({ textContentSource: p.textContent, container: div, viewport: p.page.getViewport({ scale: cssScale }) });
      p.textLayerTask = tl;
      await tl.render();
      if (session !== this._session || p.textLayerTask !== tl || !p.canvas || !p.el.isConnected) return;
      const end = document.createElement('div');
      end.className = 'endOfContent';
      div.append(end);
      p.el.appendChild(div);
      p.textLayerDiv = div;
      p.textDivs = tl.textDivs;
      p.textStrs = tl.textContentItemsStr;
      this._registerTextLayer(div, end);
      this._applyHighlights(p);
    } catch (err) {
      if (err && /Abort|Cancel/i.test(err.name || '')) return;
      console.warn('PDF.js: không dựng được lớp chữ trang ' + p.num, err);
    }
  },

  _dropTextLayer: function (p) {
    if (p.textLayerTask) { try { p.textLayerTask.cancel(); } catch {} p.textLayerTask = null; }
    if (p.textLayerDiv) {
      this._textLayers.delete(p.textLayerDiv);
      p.textLayerDiv.remove();
      p.textLayerDiv = null;
    }
    p.textDivs = null;
    p.textStrs = null;
  },

  // Bôi đen trên Safari/iPad: dời "endOfContent" sát chỗ đang kéo để vùng chọn không lan ra cả trang/cột khác (theo TextLayerBuilder của PDF.js)
  _textLayers: new Map(),
  _selBound: false,

  _registerTextLayer: function (div, end) {
    this._textLayers.set(div, end);
    div.addEventListener('mousedown', () => div.classList.add('selecting'));
    if (this._selBound) return;
    this._selBound = true;
    const layers = this._textLayers;
    const reset = (endDiv, layer) => {
      layer.append(endDiv);
      endDiv.style.width = '';
      endDiv.style.height = '';
      endDiv.style.userSelect = '';
      layer.classList.remove('selecting');
    };
    let pointerDown = false;
    let prevRange = null;
    document.addEventListener('pointerdown', () => { pointerDown = true; });
    document.addEventListener('pointerup', () => { pointerDown = false; layers.forEach(reset); });
    window.addEventListener('blur', () => { pointerDown = false; layers.forEach(reset); });
    document.addEventListener('keyup', () => { if (!pointerDown) layers.forEach(reset); });
    document.addEventListener('selectionchange', () => {
      if (!layers.size) return;
      const sel = document.getSelection();
      if (!sel || sel.rangeCount === 0) { layers.forEach(reset); prevRange = null; return; }
      const active = new Set();
      for (let i = 0; i < sel.rangeCount; i++) {
        const r = sel.getRangeAt(i);
        if (r.collapsed && !pointerDown) continue;
        for (const layer of layers.keys()) {
          if (!active.has(layer) && r.intersectsNode(layer)) active.add(layer);
        }
      }
      for (const [layer, endDiv] of layers) {
        if (active.has(layer)) layer.classList.add('selecting');
        else reset(endDiv, layer);
      }
      if (!active.size) { prevRange = null; return; }
      const range = sel.getRangeAt(0);
      const modifyStart = prevRange && (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
        range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
      let anchor = modifyStart ? range.startContainer : range.endContainer;
      if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
      if (anchor && anchor.classList && anchor.classList.contains('highlight')) anchor = anchor.parentNode;
      if (anchor && !modifyStart && range.endOffset === 0) {
        do {
          while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
          anchor = anchor && anchor.previousSibling;
        } while (anchor && !anchor.childNodes.length);
      }
      const layer = anchor && anchor.parentElement && anchor.parentElement.closest('.textLayer');
      const endDiv = layer && layers.get(layer);
      if (endDiv && anchor.parentElement) {
        endDiv.style.width = layer.style.width;
        endDiv.style.height = layer.style.height;
        endDiv.style.userSelect = 'text';
        anchor.parentElement.insertBefore(endDiv, modifyStart ? anchor : anchor.nextSibling);
      }
      prevRange = range.cloneRange();
    });
  },

  // Tô đúng đoạn chữ khớp (không tô cả mẩu chữ); kết quả đang chọn tô đậm
  _applyHighlights: function (p) {
    if (!p.textDivs || !p.textStrs) return;
    const ql = (this._searchQuery || '').toLowerCase();
    const active = this._searchMatches[this._searchIdx] || null;
    p.textDivs.forEach((div, i) => {
      const str = p.textStrs[i] || '';
      const low = str.toLowerCase();
      const hit = Boolean(ql) && low.includes(ql);
      if (!hit) {
        if (div._rhHl) { div.textContent = str; div._rhHl = false; }
        return;
      }
      const cur = Boolean(active && active.pageNum === p.num && active.itemIdx === i);
      div.textContent = '';
      if (low.length !== str.length) {
        const m = document.createElement('span');
        m.className = 'highlight appended' + (cur ? ' selected' : '');
        m.textContent = str;
        div.append(m);
      } else {
        let pos = 0, k;
        while ((k = low.indexOf(ql, pos)) !== -1) {
          if (k > pos) div.append(str.slice(pos, k));
          const m = document.createElement('span');
          m.className = 'highlight appended' + (cur ? ' selected' : '');
          m.textContent = str.slice(k, k + ql.length);
          div.append(m);
          pos = k + ql.length;
        }
        if (pos < str.length) div.append(str.slice(pos));
      }
      div._rhHl = true;
    });
  },

  search: async function (rawQuery) {
    const q = String(rawQuery || '').trim();
    this._searchQuery = q;
    this._searchMatches = [];
    this._searchIdx = -1;
    this._refreshSearchHighlights();
    if (!q || !this.doc) return { total: 0, index: 0 };

    const session = this._session;
    const ql = q.toLowerCase();
    const pages = this.pages, doc = this.doc;
    try {
      for (const p of pages) {
        if (session !== this._session || this._searchQuery !== q) return null;
        // v6.6.3: Chỉ giữ mảng chuỗi nhẹ thay vì giữ PDFPageProxy + textContent của mọi trang trong RAM
        if (!p.searchStrs) {
          const tempPage = p.page || await doc.getPage(p.num);
          if (session !== this._session || this._searchQuery !== q) return null;
          const tc = await tempPage.getTextContent();
          if (session !== this._session || this._searchQuery !== q) return null;
          p.searchStrs = ((tc && tc.items) || []).map(it => (it && it.str) || '');
          if (!p.canvas && !p.page) {
            try { tempPage.cleanup(); } catch {}
          }
        }
        const strs = p.searchStrs;
        for (let i = 0; i < strs.length; i++) {
          if (strs[i] && strs[i].toLowerCase().includes(ql)) {
            this._searchMatches.push({ pageNum: p.num, itemIdx: i });
          }
        }
      }
    } catch (err) {
      // v6.6.1: đổi/đóng bài khi đang tìm → tài liệu đã bị hủy; bỏ lượt tìm cũ thay vì báo lỗi
      if (session !== this._session || this._searchQuery !== q) return null;
      throw err;
    }
    if (this._searchMatches.length > 0) {
      this._searchIdx = 0;
      this._focusCurrentMatch();
    } else {
      this._refreshSearchHighlights();
    }
    return { total: this._searchMatches.length, index: this._searchMatches.length ? 1 : 0 };
  },

  stepSearch: function (delta) {
    const total = this._searchMatches.length;
    if (!total) return { total: 0, index: 0 };
    this._searchIdx = (this._searchIdx + delta + total) % total;
    this._focusCurrentMatch();
    return { total, index: this._searchIdx + 1 };
  },

  clearSearch: function () {
    this._searchQuery = '';
    this._searchMatches = [];
    this._searchIdx = -1;
    this._refreshSearchHighlights();
  },

  _focusCurrentMatch: function () {
    const cur = this._searchMatches[this._searchIdx];
    if (!cur) return;
    this.goToPage(cur.pageNum, false);
    this._refreshSearchHighlights();
  },

  _refreshSearchHighlights: function () {
    this.pages.forEach(p => this._applyHighlights(p));
  },

  _updateIndicator: function () {
    if (!this.scroller || !this.indicator || !this.pages.length) return;
    const sc = this.scroller;
    const mid = sc.scrollTop + sc.clientHeight / 3;
    let cur = 1;
    for (const p of this.pages) {
      if (p.el.offsetTop <= mid) cur = p.num; else break;
    }
    this._curPage = cur;
    this.indicator.textContent = `Trang ${cur} / ${this.pages.length}`;
    if (this._paperId) {
      clearTimeout(this._savePageTimer);
      this._savePageTimer = setTimeout(() => this._savePage(this._paperId, cur), 450);
    }
  },

  // Chụm hai ngón trên iPad (sự kiện gesture* của Safari): xem trước bằng CSS, nhả tay mới vẽ lại nét
  _bindPinch: function (scroller) {
    let start = 1;
    const onStart = (e) => { e.preventDefault(); start = this.zoom; };
    const onChange = (e) => {
      e.preventDefault();
      if (!this.pagesEl) return;
      const target = Math.max(0.5, Math.min(3, start * e.scale));
      this.pagesEl.style.transformOrigin = 'top center';
      this.pagesEl.style.transform = `scale(${target / this.zoom})`;
    };
    const onEnd = (e) => {
      e.preventDefault();
      if (this.pagesEl) this.pagesEl.style.transform = '';
      const z = this.setZoom(start * e.scale);
      if (typeof App !== 'undefined' && App.state) {
        App.state.readerZoom = z;
        const lbl = document.getElementById('readerZoomVal');
        if (lbl) lbl.textContent = Math.round(z * 100) + '%';
      }
    };
    scroller.addEventListener('gesturestart', onStart);
    scroller.addEventListener('gesturechange', onChange);
    scroller.addEventListener('gestureend', onEnd);
  },

  /** v6.7.1: Cập nhật danh sách highlight đang hiển thị mà không cần vẽ lại canvas PDF */
  setHighlights: function (highlightsList, flashHlId) {
    this._highlights = Array.isArray(highlightsList) ? highlightsList : [];
    for (const p of this.pages) {
      if (p.canvas) this._renderSavedHighlights(p, flashHlId);
    }
  },

  _renderSavedHighlights: function (p, flashHlId) {
    if (!p || !p.el) return;
    if (p.hlLayerDiv) { p.hlLayerDiv.remove(); p.hlLayerDiv = null; }
    const pageHls = (this._highlights || []).filter(h => h && Number(h.page) === p.num && Array.isArray(h.rects) && h.rects.length > 0);
    if (pageHls.length === 0) return;

    const layer = document.createElement('div');
    layer.className = 'pdfjs-hl-layer';
    layer.setAttribute('aria-hidden', 'true');

    for (const hl of pageHls) {
      const colInfo = this.HL_COLORS[hl.color] || this.HL_COLORS.yellow;
      const isFlash = flashHlId && hl.id === flashHlId;
      for (const r of hl.rects) {
        if (!Array.isArray(r) || r.length < 4) continue;
        const [nx, ny, nw, nh] = r;
        const box = document.createElement('div');
        box.className = 'pdfjs-user-hl' + (isFlash ? ' hl-flash' : '');
        box.style.left = (nx * 100).toFixed(3) + '%';
        box.style.top = (ny * 100).toFixed(3) + '%';
        box.style.width = (nw * 100).toFixed(3) + '%';
        box.style.height = (nh * 100).toFixed(3) + '%';
        box.style.backgroundColor = colInfo.css;
        layer.appendChild(box);
      }
    }

    // Đặt ngay sau canvas (dưới .textLayer) để chữ đen sắc nét và không cản thao tác kéo chọn chữ bằng ngón tay trên iPad
    if (p.textLayerDiv && p.textLayerDiv.parentNode === p.el) {
      p.el.insertBefore(layer, p.textLayerDiv);
    } else {
      p.el.appendChild(layer);
    }
    p.hlLayerDiv = layer;
  },

  /** Đọc vùng chữ đang bôi đen trên trang PDF -> trả về { pageNum, text, rects, anchorRect } */
  getCurrentSelectionPayload: function () {
    if (!this.scroller) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!this.scroller.contains(range.commonAncestorContainer)) return null;

    const rawText = sel.toString()
      .replace(/([A-Za-zÀ-ỹ])-\s*\r?\n\s*([a-zà-ỹ])/g, '$1$2')
      .replace(/\s+/g, ' ')
      .trim();
    if (rawText.length < 2) return null;

    let startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const pageEl = startEl && startEl.closest('.pdfjs-page');
    if (!pageEl) return null;
    const pageNum = Number(pageEl.dataset.page) || 1;
    const pageRect = pageEl.getBoundingClientRect();
    if (pageRect.width < 20 || pageRect.height < 20) return null;

    const rawRects = Array.from(range.getClientRects()).filter(r =>
      r.width >= 1.5 &&
      r.height >= 2 &&
      r.height < pageRect.height * 0.20 &&
      r.bottom > pageRect.top + 1 &&
      r.top < pageRect.bottom - 1 &&
      r.right > pageRect.left + 1 &&
      r.left < pageRect.right - 1
    );
    if (rawRects.length === 0) return null;

    rawRects.sort((a, b) => (Math.abs(a.top - b.top) <= Math.min(a.height, b.height) * 0.55) ? (a.left - b.left) : (a.top - b.top));

    const merged = [];
    for (const r of rawRects) {
      const cl = {
        left: Math.max(pageRect.left, r.left),
        top: Math.max(pageRect.top, r.top),
        right: Math.min(pageRect.right, r.right),
        bottom: Math.min(pageRect.bottom, r.bottom)
      };
      const h = cl.bottom - cl.top;
      if (cl.right - cl.left < 1 || h < 1) continue;
      const last = merged[merged.length - 1];
      const lastH = last ? (last.bottom - last.top) : 0;
      if (last && Math.abs(cl.top - last.top) <= Math.min(h, lastH) * 0.55 && cl.left <= last.right + Math.max(h, lastH) * 1.4) {
        last.left = Math.min(last.left, cl.left);
        last.top = Math.min(last.top, cl.top);
        last.right = Math.max(last.right, cl.right);
        last.bottom = Math.max(last.bottom, cl.bottom);
      } else {
        merged.push(cl);
      }
    }
    if (merged.length === 0) return null;

    const round4 = (v) => Math.max(0, Math.min(1, Math.round(v * 10000) / 10000));
    const normRects = merged.map(m => [
      round4((m.left - pageRect.left) / pageRect.width),
      round4((m.top - pageRect.top) / pageRect.height),
      round4((m.right - m.left) / pageRect.width),
      round4((m.bottom - m.top) / pageRect.height)
    ]);

    const first = merged[0];
    const last = merged[merged.length - 1];
    const anchorRect = {
      left: Math.min(...merged.map(m => m.left)),
      right: Math.max(...merged.map(m => m.right)),
      top: first.top,
      bottom: last.bottom
    };

    return { pageNum, text: rawText, rects: normRects, anchorRect };
  },

  _selListenerBound: false,
  _activePointerDown: false,

  _bindSelectionAndZoom: function (scroller) {
    scroller.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      const z = this.setZoom(this.zoom + delta);
      if (typeof App !== 'undefined' && App.state) {
        App.state.readerZoom = z;
        const lbl = document.getElementById('readerZoomVal');
        if (lbl) lbl.textContent = Math.round(z * 100) + '%';
      }
    }, { passive: false });

    const checkSel = () => {
      if (!this.scroller || typeof this._onSelectionChangeCb !== 'function') return;
      const payload = this.getCurrentSelectionPayload();
      this._onSelectionChangeCb(payload);
    };

    scroller.addEventListener('pointerdown', () => { this._activePointerDown = true; }, { passive: true });
    scroller.addEventListener('scroll', () => {
      if (typeof this._onSelectionChangeCb === 'function' && !this.getCurrentSelectionPayload()) {
        this._onSelectionChangeCb(null);
      }
    }, { passive: true });

    scroller.addEventListener('pointerup', (e) => {
      this._activePointerDown = false;
      setTimeout(() => {
        const payload = this.getCurrentSelectionPayload();
        if (payload) {
          if (typeof this._onSelectionChangeCb === 'function') this._onSelectionChangeCb(payload);
          return;
        }
        if (typeof this._onSelectionChangeCb === 'function') this._onSelectionChangeCb(null);

        // Chạm nhẹ / bấm vào một vết highlight đã lưu -> mở thanh thao tác nhanh cho vết đó
        if (typeof this._onHighlightClickCb === 'function') {
          const pageEl = e.target && e.target.closest && e.target.closest('.pdfjs-page');
          if (!pageEl) return;
          const pNum = Number(pageEl.dataset.page) || 0;
          const rect = pageEl.getBoundingClientRect();
          if (!pNum || rect.width < 20 || rect.height < 20) return;
          const nx = (e.clientX - rect.left) / rect.width;
          const ny = (e.clientY - rect.top) / rect.height;
          const pad = this.isTouchMobile() ? 0.012 : 0.005;
          const hit = (this._highlights || []).find(h =>
            Number(h.page) === pNum &&
            Array.isArray(h.rects) &&
            h.rects.some(r => nx >= r[0] - pad && nx <= r[0] + r[2] + pad && ny >= r[1] - pad && ny <= r[1] + r[3] + pad)
          );
          if (hit) {
            this._onHighlightClickCb(hit, { left: e.clientX - 20, right: e.clientX + 20, top: e.clientY - 14, bottom: e.clientY + 14 });
          }
        }
      }, 35);
    });

    scroller.addEventListener('keyup', () => setTimeout(checkSel, 25));

    // Safari iPadOS: khi người dùng kéo hai mấu tròn xanh (selection handles) để mở rộng vùng chọn,
    // trình duyệt phát selectionchange mà đôi khi không phát pointerup trên trang -> cập nhật thanh nổi theo nhịp dừng kéo.
    if (!this._selListenerBound) {
      this._selListenerBound = true;
      document.addEventListener('selectionchange', () => {
        if (!this.scroller || typeof this._onSelectionChangeCb !== 'function') return;
        clearTimeout(this._selCheckTimer);
        this._selCheckTimer = setTimeout(() => {
          if (!this.scroller || this._activePointerDown) return;
          const payload = this.getCurrentSelectionPayload();
          if (payload) this._onSelectionChangeCb(payload);
          else this._onSelectionChangeCb(null);
        }, 220);
      });
    }
  },

  close: function () {
    this._session++;
    clearTimeout(this._relayoutTimer);
    clearTimeout(this._savePageTimer);
    clearTimeout(this._selCheckTimer);
    this._activePointerDown = false;
    this._searchQuery = '';
    this._searchMatches = [];
    this._searchIdx = -1;
    this._paperId = '';
    this._highlights = [];
    this._onSelectionChangeCb = null;
    this._onHighlightClickCb = null;
    if (this.io) { this.io.disconnect(); this.io = null; }
    if (this.ro) { this.ro.disconnect(); this.ro = null; }
    this.pages.forEach(p => {
      if (p.task) { try { p.task.cancel(); } catch {} }
      if (p.canvas) this._freeCanvas(p.canvas);
      this._dropTextLayer(p);
      if (p.page) { try { p.page.cleanup(); } catch {} }
    });
    this._textLayers.clear();
    this.pages = [];
    if (this.loadingTask) { try { this.loadingTask.destroy(); } catch {} this.loadingTask = null; }
    this.doc = null;
    this.scroller = null;
    this.pagesEl = null;
    this.indicator = null;
    this.zoom = 1;
  }
};
