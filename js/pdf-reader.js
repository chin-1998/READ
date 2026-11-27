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

  // 'pdfjs' | 'native' — mặc định PDF.js trên iPad/điện thoại, khung nhúng của trình duyệt trên máy tính
  engine: function () {
    let pref = '';
    try { pref = localStorage.getItem(this.PREF_KEY) || ''; } catch {}
    if (pref === 'pdfjs' || pref === 'native') return pref;
    return this.isTouchMobile() ? 'pdfjs' : 'native';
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

  close: function () {
    this._session++;
    clearTimeout(this._relayoutTimer);
    clearTimeout(this._savePageTimer);
    this._searchQuery = '';
    this._searchMatches = [];
    this._searchIdx = -1;
    this._paperId = '';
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
