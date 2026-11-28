/* ==========================================================================
 * MODULE 2b: GDriveCloud — Kết nối Google Drive REST API v3 trực tiếp từ
 *            trình duyệt (OAuth 2.0 GIS, BYOS — kho của ai người đó giữ)
 * ========================================================================== */
// Nếu bạn host app trên GitHub Pages cho nhóm lab, có thể dán sẵn Client ID vào đây:
const DEFAULT_GDRIVE_CLIENT_ID = '';

const GDriveCloud = {
  STORAGE_CLIENT_KEY: 'rh_gdrive_client_id',
  STORAGE_SCOPE_KEY: 'rh_gdrive_scope',
  STORAGE_WS_KEY: 'rh_gdrive_workspaces',
  SESSION_TOKEN_KEY: 'rh_gdrive_session',
  FOLDER_MIME: 'application/vnd.google-apps.folder',

  accessToken: null,
  tokenExpiresAt: 0,
  userEmail: '',
  _gisLoaded: false,
  _tokenClient: null,

  getClientId: function () {
    try {
      return (localStorage.getItem(this.STORAGE_CLIENT_KEY) || DEFAULT_GDRIVE_CLIENT_ID || '').trim();
    } catch {
      return DEFAULT_GDRIVE_CLIENT_ID;
    }
  },

  setClientId: function (id) {
    try { localStorage.setItem(this.STORAGE_CLIENT_KEY, String(id || '').trim()); } catch {}
  },

  getScope: function () {
    try {
      return localStorage.getItem(this.STORAGE_SCOPE_KEY) || 'https://www.googleapis.com/auth/drive';
    } catch {
      return 'https://www.googleapis.com/auth/drive';
    }
  },

  setScope: function (scope) {
    try { localStorage.setItem(this.STORAGE_SCOPE_KEY, scope); } catch {}
  },

  restoreSession: function () {
    try {
      const raw = sessionStorage.getItem(this.SESSION_TOKEN_KEY);
      if (!raw) return false;
      const obj = JSON.parse(raw);
      if (obj && obj.accessToken && obj.expiresAt > Date.now() + 30000) {
        this.accessToken = obj.accessToken;
        this.tokenExpiresAt = obj.expiresAt;
        this.userEmail = obj.userEmail || '';
        return true;
      }
    } catch {}
    return false;
  },

  _saveSession: function () {
    try {
      sessionStorage.setItem(this.SESSION_TOKEN_KEY, JSON.stringify({
        accessToken: this.accessToken,
        expiresAt: this.tokenExpiresAt,
        userEmail: this.userEmail
      }));
    } catch {}
  },

  isSignedIn: function () {
    return Boolean(this.accessToken && Date.now() < this.tokenExpiresAt);
  },

  getSavedCloudWorkspaces: function () {
    try {
      const arr = JSON.parse(localStorage.getItem(this.STORAGE_WS_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  },

  saveCloudWorkspace: function (folderId, name, email) {
    const list = this.getSavedCloudWorkspaces();
    const key = 'gdrive_' + folderId;
    const now = new Date().toISOString();
    const existing = list.find(w => w.key === key);
    if (existing) {
      existing.name = name;
      existing.email = email || existing.email || '';
      existing.lastOpened = now;
    } else {
      list.unshift({
        key,
        kind: 'gdrive',
        folderId,
        name,
        email: email || '',
        lastOpened: now
      });
    }
    try { localStorage.setItem(this.STORAGE_WS_KEY, JSON.stringify(list)); } catch {}
    return existing || list[0];
  },

  removeCloudWorkspace: function (wsKey) {
    const list = this.getSavedCloudWorkspaces().filter(w => w.key !== wsKey);
    try { localStorage.setItem(this.STORAGE_WS_KEY, JSON.stringify(list)); } catch {}
  },

  loadGisScript: function () {
    if (this._gisLoaded && window.google && window.google.accounts && window.google.accounts.oauth2) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      if (navigator.onLine === false) {
        reject(new Error('Thiết bị đang ngoại tuyến — cần có mạng để đăng nhập Google Drive.'));
        return;
      }
      const existing = document.querySelector('script[data-rh-gis]');
      if (existing) {
        if (window.google && window.google.accounts && window.google.accounts.oauth2) {
          this._gisLoaded = true;
          resolve();
          return;
        }
        existing.addEventListener('load', () => { this._gisLoaded = true; resolve(); }, { once: true });
        existing.addEventListener('error', () => reject(new Error('Không tải được thư viện đăng nhập Google (GIS).')), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.defer = true;
      s.dataset.rhGis = '1';
      const timer = setTimeout(() => reject(new Error('Quá thời gian tải thư viện đăng nhập Google.')), 12000);
      s.onload = () => { clearTimeout(timer); this._gisLoaded = true; resolve(); };
      s.onerror = () => { clearTimeout(timer); reject(new Error('Không tải được Google Identity Services. Kiểm tra kết nối mạng hoặc trình chặn quảng cáo.')); };
      document.head.appendChild(s);
    });
  },

  msUntilExpiry: function () {
    if (!this.accessToken || !this.tokenExpiresAt) return 0;
    return Math.max(0, this.tokenExpiresAt - Date.now());
  },

  renewSession: async function () {
    const cid = this.getClientId();
    if (!cid) throw new Error('Chưa cấu hình Google OAuth Client ID.');
    return this.signIn(cid, this.getScope(), '', this.userEmail || '');
  },

  signIn: async function (clientId, scope, promptMode, loginHint) {
    const cid = String(clientId || this.getClientId()).trim();
    if (!cid) throw new Error('Hãy nhập Google OAuth Client ID trước khi đăng nhập.');
    if (location.protocol === 'file:') {
      throw new Error('Google không cho đăng nhập từ file:/// — hãy mở app qua HTTPS (GitHub Pages) hoặc http://localhost:8080.');
    }
    await this.loadGisScript();
    const useScope = scope || this.getScope();

    const tokenResp = await new Promise((resolve, reject) => {
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: cid,
        scope: useScope,
        // v6.5.1: GIS dùng login_hint (hint đã bị khai tử); chỉ gửi khi đúng là địa chỉ email
        ...(loginHint && /^[^\s@]+@[^\s@]+$/.test(loginHint) ? { login_hint: loginHint } : {}),
        callback: (resp) => {
          if (resp && resp.error) {
            reject(new Error('Đăng nhập Google thất bại: ' + (resp.error_description || resp.error)));
          } else if (resp && resp.access_token) {
            resolve(resp);
          } else {
            reject(new Error('Không nhận được mã truy cập từ Google.'));
          }
        },
        error_callback: (err) => {
          if (err && err.type === 'popup_closed') {
            const e = new Error('Bạn đã đóng cửa sổ đăng nhập Google.');
            e.name = 'AbortError';
            reject(e);
          } else {
            reject(new Error('Trình duyệt chặn cửa sổ đăng nhập Google (popup). Hãy cho phép popup cho trang này rồi thử lại.'));
          }
        }
      });
      this._tokenClient = client;
      client.requestAccessToken({ prompt: promptMode || '' });
    });

    this.accessToken = tokenResp.access_token;
    this.tokenExpiresAt = Date.now() + Math.max(60, (Number(tokenResp.expires_in) || 3600) - 90) * 1000;
    this.setClientId(cid);
    this.setScope(useScope);

    try {
      const about = await this.apiJson('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)');
      this.userEmail = (about.user && (about.user.emailAddress || about.user.displayName)) || 'Google Drive';
    } catch {
      this.userEmail = 'Google Drive';
    }
    this._saveSession();
    return { email: this.userEmail };
  },

  signOut: function () {
    const tok = this.accessToken;
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.userEmail = '';
    try { sessionStorage.removeItem(this.SESSION_TOKEN_KEY); } catch {}
    if (tok && window.google && window.google.accounts && window.google.accounts.oauth2) {
      try { window.google.accounts.oauth2.revoke(tok, () => {}); } catch {}
    }
  },

  _headers: function (extra) {
    if (!this.isSignedIn()) {
      const err = new Error('Phiên đăng nhập Google Drive đã hết hạn. Hãy bấm Kết nối Google Drive để đăng nhập lại.');
      err.code = 'GDRIVE_AUTH_EXPIRED';
      throw err;
    }
    return { Authorization: 'Bearer ' + this.accessToken, ...(extra || {}) };
  },

  apiFetch: async function (url, opts) {
    const res = await fetch(url, {
      ...(opts || {}),
      headers: this._headers(opts && opts.headers)
    });
    if (res.status === 401) {
      this.accessToken = null;
      this.tokenExpiresAt = 0;
      try { sessionStorage.removeItem(this.SESSION_TOKEN_KEY); } catch {}
      const err = new Error('Phiên Google Drive đã hết hạn (401). Vui lòng đăng nhập lại.');
      err.code = 'GDRIVE_AUTH_EXPIRED';
      throw err;
    }
    if (!res.ok) {
      let detail = 'HTTP ' + res.status;
      try {
        const j = await res.json();
        if (j && j.error && j.error.message) detail = j.error.message;
      } catch {}
      throw new Error('Google Drive API: ' + detail);
    }
    return res;
  },

  apiJson: async function (url, opts) {
    const res = await this.apiFetch(url, opts);
    return res.json();
  },

  listChildren: async function (parentId) {
    const all = [];
    let pageToken = '';
    do {
      const q = `'${parentId}' in parents and trashed = false`;
      const url = 'https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({
        q,
        fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime)',
        pageSize: '1000',
        orderBy: 'folder,name',
        ...(pageToken ? { pageToken } : {})
      }).toString();
      const data = await this.apiJson(url);
      if (Array.isArray(data.files)) all.push(...data.files);
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    return all;
  },

  listMyDriveFolders: async function () {
    const q = `mimeType = '${this.FOLDER_MIME}' and 'root' in parents and trashed = false`;
    const url = 'https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({
      q,
      fields: 'files(id,name,modifiedTime)',
      pageSize: '200',
      orderBy: 'modifiedTime desc'
    }).toString();
    const data = await this.apiJson(url);
    const folders = Array.isArray(data.files) ? data.files : [];

    // Tìm thêm các thư mục có chứa _system để gắn nhãn "Kho Research Hub"
    const vaultParentIds = new Set();
    try {
      const sysQ = `mimeType = '${this.FOLDER_MIME}' and name = '_system' and trashed = false`;
      const sysUrl = 'https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({
        q: sysQ,
        fields: 'files(id,parents)',
        pageSize: '50'
      }).toString();
      const sysData = await this.apiJson(sysUrl);
      (sysData.files || []).forEach(f => {
        if (Array.isArray(f.parents)) f.parents.forEach(pid => vaultParentIds.add(pid));
      });
    } catch {}

    // Nếu có kho Research Hub nằm sâu trong thư mục con của My Drive, lấy thông tin đưa lên đầu danh sách
    const knownIds = new Set(folders.map(f => f.id));
    for (const pid of vaultParentIds) {
      if (!knownIds.has(pid)) {
        try {
          const meta = await this.apiJson(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(pid)}?fields=id,name,modifiedTime,trashed`);
          if (meta && meta.id && !meta.trashed) {
            folders.unshift({ id: meta.id, name: meta.name, modifiedTime: meta.modifiedTime, isVault: true });
            knownIds.add(meta.id);
          }
        } catch {}
      }
    }

    return folders.map(f => ({
      ...f,
      isVault: Boolean(f.isVault || vaultParentIds.has(f.id))
    })).sort((a, b) => Number(b.isVault) - Number(a.isVault));
  },

  createFolder: async function (parentId, name) {
    return this.apiJson('https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: this.FOLDER_MIME,
        parents: [parentId]
      })
    });
  },

  downloadFile: async function (fileId, filename, mimeType) {
    const res = await this.apiFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
    const blob = await res.blob();
    const type = mimeType || blob.type || 'application/octet-stream';
    try {
      return new File([blob], filename || 'file', { type });
    } catch {
      blob.name = filename || 'file';
      return blob;
    }
  },

  uploadFile: async function (parentId, existingFileId, name, data, mimeType) {
    const isText = typeof data === 'string';
    const contentType = mimeType || (data && data.type) || (isText ? 'text/plain; charset=utf-8' : 'application/octet-stream');
    const bodyBlob = isText ? new Blob([data], { type: contentType }) : data;

    if (existingFileId) {
      const url = `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=media&fields=id,name,mimeType,size,modifiedTime`;
      return this.apiJson(url, {
        method: 'PATCH',
        headers: { 'Content-Type': contentType },
        body: bodyBlob
      });
    }

    const boundary = 'rh_boundary_' + Math.random().toString(36).slice(2);
    const metadata = JSON.stringify({ name, parents: [parentId] });
    const multipartBody = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
      `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
      bodyBlob,
      `\r\n--${boundary}--`
    ]);
    const url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime';
    return this.apiJson(url, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipartBody
    });
  },

  moveFile: async function (fileId, fromParentId, toParentId) {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?` + new URLSearchParams({
      addParents: toParentId,
      removeParents: fromParentId,
      fields: 'id,parents'
    }).toString();
    return this.apiJson(url, { method: 'PATCH' });
  },

  deleteFile: async function (fileId) {
    await this.apiFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE'
    });
  },

  /** Tạo bộ chuyển đổi tương thích hoàn toàn FileSystemDirectoryHandle cho DriveStorage */
  createDirectoryHandle: function (folderId, folderName) {
    const api = this;

    const makeFileHandle = (parentDir, meta) => ({
      kind: 'file',
      name: meta.name,
      id: meta.id || null,
      mimeType: meta.mimeType || '',
      modifiedTime: meta.modifiedTime || '',
      size: Number(meta.size) || 0,
      getFile: async function () {
        if (!this.id) {
          const e = new Error('Tệp chưa tồn tại trên Google Drive: ' + this.name);
          e.name = 'NotFoundError';
          throw e;
        }
        return api.downloadFile(this.id, this.name, this.mimeType);
      },
      createWritable: async function () {
        let payload = null;
        const self = this;
        return {
          write: async function (chunk) { payload = chunk; },
          close: async function () {
            const mime = self.name.endsWith('.json')
              ? 'application/json'
              : (self.name.endsWith('.md') || self.name.endsWith('.jsonl') ? 'text/markdown; charset=utf-8' : (payload && payload.type) || '');
            const saved = await api.uploadFile(parentDir.id, self.id, self.name, payload == null ? '' : payload, mime);
            self.id = saved.id;
            self.mimeType = saved.mimeType || mime;
            self.modifiedTime = saved.modifiedTime || '';
            parentDir._upsertCache({ id: saved.id, name: self.name, mimeType: self.mimeType, modifiedTime: self.modifiedTime, size: Number(saved.size) || 0 });
          }
        };
      }
    });

    const dirObj = {
      kind: 'directory',
      isCloud: true,
      id: folderId,
      name: folderName,
      _cache: null,
      _subDirs: new Map(),

      clearCache: function () {
        this._cache = null;
        this._subDirs.forEach(sub => sub.clearCache());
        this._subDirs.clear();
      },

      refresh: async function () {
        const list = await api.listChildren(this.id);
        const map = new Map();
        // Nếu Google Drive có bản trùng tên, giữ bản mới hơn trong lookup chính
        for (const f of list) {
          if (!map.has(f.name)) map.set(f.name, f);
        }
        this._cache = { list, map };
        return this._cache;
      },

      _ensureCache: async function () {
        if (!this._cache) await this.refresh();
        return this._cache;
      },

      _upsertCache: function (fileMeta) {
        if (!this._cache) return;
        this._cache.map.set(fileMeta.name, fileMeta);
        const idx = this._cache.list.findIndex(x => x.id === fileMeta.id || x.name === fileMeta.name);
        if (idx >= 0) this._cache.list[idx] = fileMeta;
        else this._cache.list.push(fileMeta);
      },

      _removeFromCache: function (name) {
        if (!this._cache) return;
        this._cache.map.delete(name);
        this._cache.list = this._cache.list.filter(x => x.name !== name);
        this._subDirs.delete(name);
      },

      getDirectoryHandle: async function (name, opts) {
        if (this._subDirs.has(name)) return this._subDirs.get(name);
        const c = await this._ensureCache();
        let found = c.list.find(f => f.name === name && f.mimeType === api.FOLDER_MIME);
        if (!found) {
          if (opts && opts.create) {
            found = await api.createFolder(this.id, name);
            this._upsertCache(found);
          } else {
            const e = new Error('Không tìm thấy thư mục: ' + name);
            e.name = 'NotFoundError';
            throw e;
          }
        }
        const sub = api.createDirectoryHandle(found.id, found.name);
        this._subDirs.set(name, sub);
        return sub;
      },

      getFileHandle: async function (name, opts) {
        const c = await this._ensureCache();
        const found = c.list.find(f => f.name === name && f.mimeType !== api.FOLDER_MIME);
        if (found) return makeFileHandle(this, found);
        if (opts && opts.create) return makeFileHandle(this, { id: null, name, mimeType: '' });
        const e = new Error('Không tìm thấy tệp: ' + name);
        e.name = 'NotFoundError';
        throw e;
      },

      removeEntry: async function (name) {
        const c = await this._ensureCache();
        const found = c.list.find(f => f.name === name);
        if (!found) {
          const e = new Error('Không tìm thấy mục cần xóa: ' + name);
          e.name = 'NotFoundError';
          throw e;
        }
        await api.deleteFile(found.id);
        this._removeFromCache(name);
      },

      entries: async function* () {
        const c = await this._ensureCache();
        for (const f of c.list) {
          if (f.mimeType === api.FOLDER_MIME) {
            yield [f.name, api.createDirectoryHandle(f.id, f.name)];
          } else {
            yield [f.name, makeFileHandle(this, f)];
          }
        }
      }
    };
    return dirObj;
  }
};

/* ==========================================================================
 * MODULE 2c: OfflineCache — Bộ đệm đọc ngoại tuyến trên iPad & PC (IndexedDB)
 *            Lưu bản chụp metadata/config và ghi chú .md để xem khi mất mạng
 * ========================================================================== */
const OfflineCache = {
  DB_NAME: 'ResearchHubOfflineCacheDB',
  DB_VER: 2,
  SNAP_STORE: 'snapshots',
  NOTE_STORE: 'notes',
  DRAFT_STORE: 'drafts',          // v6.5.1: bản nháp ghi chú chưa lưu lên kho (xóa ngay khi lưu thành công)
  PREF_KEY: 'rh_offline_cache',   // 'off' = máy này không lưu bản đệm xem offline

  isEnabled: function () {
    try { return localStorage.getItem(this.PREF_KEY) !== 'off'; } catch { return true; }
  },

  setEnabled: function (on) {
    try { localStorage.setItem(this.PREF_KEY, on ? 'on' : 'off'); } catch {}
  },

  _dbPromise: null,

  _open: function () {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB không khả dụng'));
        return;
      }
      const req = indexedDB.open(this.DB_NAME, this.DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(this.SNAP_STORE)) db.createObjectStore(this.SNAP_STORE, { keyPath: 'wsKey' });
        if (!db.objectStoreNames.contains(this.NOTE_STORE)) db.createObjectStore(this.NOTE_STORE, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(this.DRAFT_STORE)) db.createObjectStore(this.DRAFT_STORE, { keyPath: 'key' });
      };
      req.onblocked = () => reject(new Error('IndexedDB đang bị một tab khác giữ — đóng các tab Research Hub khác rồi thử lại'));
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); this._dbPromise = null; };
        db.onclose = () => { this._dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    }).catch((err) => { this._dbPromise = null; throw err; });
    return this._dbPromise;
  },

  saveSnapshot: async function (wsKey, meta) {
    if (!wsKey || !this.isEnabled()) return;
    try {
      const db = await this._open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(this.SNAP_STORE, 'readwrite');
        tx.objectStore(this.SNAP_STORE).put({
          wsKey,
          name: meta.name || '',
          kind: meta.kind || 'gdrive',
          savedAt: new Date().toISOString(),
          config: meta.config || { schema_version: 2, folders: [], presets: [] },
          papers: meta.papers || []
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('OfflineCache.saveSnapshot:', err);
    }
  },

  getSnapshot: async function (wsKey) {
    if (!wsKey) return null;
    try {
      const db = await this._open();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.SNAP_STORE, 'readonly');
        const req = tx.objectStore(this.SNAP_STORE).get(wsKey);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  },

  listCachedKeys: async function () {
    try {
      const db = await this._open();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.SNAP_STORE, 'readonly');
        const req = tx.objectStore(this.SNAP_STORE).getAllKeys();
        req.onsuccess = () => resolve(new Set(req.result || []));
        req.onerror = () => reject(req.error);
      });
    } catch {
      return new Set();
    }
  },

  saveNote: async function (wsKey, paperId, text) {
    if (!wsKey || !paperId || !this.isEnabled()) return;
    try {
      const db = await this._open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(this.NOTE_STORE, 'readwrite');
        tx.objectStore(this.NOTE_STORE).put({
          key: `${wsKey}::${paperId}`,
          wsKey,
          paperId,
          text: String(text || ''),
          savedAt: new Date().toISOString()
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('OfflineCache.saveNote:', err);
    }
  },

  getNote: async function (wsKey, paperId) {
    if (!wsKey || !paperId) return null;
    try {
      const db = await this._open();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.NOTE_STORE, 'readonly');
        const req = tx.objectStore(this.NOTE_STORE).get(`${wsKey}::${paperId}`);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  },

  _tx: async function (stores, mode, fn, _retried = false) {
    const db = await this._open();
    const dbp = this._dbPromise;
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(stores, mode);
        let out;
        Promise.resolve(fn(tx, (v) => { out = v; })).catch(reject);
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch (err) {
      // Kết nối dùng chung đã bị đóng (tab khác nâng cấp/xóa CSDL) → mở lại một lần rồi thử lại
      if (err && err.name === 'InvalidStateError' && !_retried) {
        // Chỉ bỏ kết nối hỏng; nếu thao tác song song khác đã mở lại thì dùng chung kết nối mới
        if (this._dbPromise === dbp) this._dbPromise = null;
        return await this._tx(stores, mode, fn, true);
      }
      throw err;
    }
  },

  /** Bản nháp: lưu mọi lúc (kể cả khi tắt bản đệm) vì là bản duy nhất của chữ chưa lưu; xóa ngay khi lưu xong */
  saveDraft: async function (wsKey, paperId, text, baseHash) {
    if (!wsKey || !paperId) return;
    try {
      await this._tx(this.DRAFT_STORE, 'readwrite', (tx) => {
        tx.objectStore(this.DRAFT_STORE).put({
          key: `${wsKey}::${paperId}`, wsKey, paperId,
          text: String(text || ''), baseHash: baseHash || '', savedAt: new Date().toISOString()
        });
      });
    } catch (err) {
      console.warn('OfflineCache.saveDraft:', err);
    }
  },

  getDraft: async function (wsKey, paperId) {
    if (!wsKey || !paperId) return null;
    try {
      return await this._tx(this.DRAFT_STORE, 'readonly', (tx, set) => {
        const req = tx.objectStore(this.DRAFT_STORE).get(`${wsKey}::${paperId}`);
        req.onsuccess = () => set(req.result || null);
      });
    } catch {
      return null;
    }
  },

  deleteDraft: async function (wsKey, paperId) {
    if (!wsKey || !paperId) return;
    try {
      await this._tx(this.DRAFT_STORE, 'readwrite', (tx) => {
        tx.objectStore(this.DRAFT_STORE).delete(`${wsKey}::${paperId}`);
      });
    } catch {}
  },

  /** Xóa bản đệm xem offline (danh mục + ghi chú) của mọi kho; includeDrafts = xóa cả bản nháp chưa lưu */
  clearAll: async function (includeDrafts) {
    // v6.6.1: trang đang đọc dở (mã bài = tác giả + từ khóa tiêu đề) cũng là dấu vết trên máy → dọn cùng
    if (typeof PdfJsReader !== 'undefined') PdfJsReader.clearSavedPages();
    if (typeof DriveStorage !== 'undefined' && DriveStorage._memMetaCache) DriveStorage._memMetaCache.clear();
    const stores = [this.SNAP_STORE, this.NOTE_STORE].concat(includeDrafts ? [this.DRAFT_STORE] : []);
    await this._tx(stores, 'readwrite', (tx) => {
      stores.forEach(n => tx.objectStore(n).clear());
    });
  },

  countDrafts: async function () {
    try {
      return await this._tx(this.DRAFT_STORE, 'readonly', (tx, set) => {
        const req = tx.objectStore(this.DRAFT_STORE).count();
        req.onsuccess = () => set(req.result || 0);
      });
    } catch {
      return 0;
    }
  },

  clearWorkspace: async function (wsKey) {
    if (!wsKey) return;
    if (typeof DriveStorage !== 'undefined' && DriveStorage._memMetaCache) {
      for (const k of Array.from(DriveStorage._memMetaCache.keys())) {
        if (k.startsWith(wsKey + '::')) DriveStorage._memMetaCache.delete(k);
      }
    }
    try {
      const db = await this._open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction([this.SNAP_STORE, this.NOTE_STORE], 'readwrite');
        tx.objectStore(this.SNAP_STORE).delete(wsKey);
        const noteStore = tx.objectStore(this.NOTE_STORE);
        const curReq = noteStore.openCursor();
        curReq.onsuccess = () => {
          const cur = curReq.result;
          if (cur) {
            if (cur.value && cur.value.wsKey === wsKey) cur.delete();
            cur.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {}
  }
};

/* ==========================================================================
 * MODULE 3: DriveStorage — File System Access API + Google Drive Cloud BYOS,
 *           Quản lý config.json (folders), Ghi nguyên tử, Xóa an toàn
 * ========================================================================== */
const DriveStorage = {
  rootHandle: null,
  mode: 'local', // 'local' | 'gdrive'
  activeWorkspaceKey: null,
  _memMetaCache: new Map(), // bộ nhớ tạm theo phiên: wsKey::name -> { sig, meta }
  SUBDIRS: ['_system', 'papers', 'meta', 'notes', 'figures', 'backups', '_trash'],

  isCloudMode: function () {
    return this.mode === 'gdrive';
  },

  IDB_NAME: 'ResearchHubHandleDB',
  IDB_STORE: 'handles',
  IDB_LEGACY_KEY: 'rootDirectory',
  IDB_WS_LIST_KEY: 'workspaces',

  isSupported: function () {
    return typeof window.showDirectoryPicker === 'function';
  },

  /** Chỉ cho phép nhánh thư mục cục bộ trên máy tính localhost (hoặc kho giả lập kiểm thử); ẩn hoàn toàn trên iPad & GitHub Pages */
  isLocalAllowed: function () {
    if (!this.isSupported()) return false;
    if (typeof window !== 'undefined' && window.__mockRoot) return true;
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    const isTouch = /iPad|iPhone|iPod|Android/.test(ua) ||
      (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isTouch) return false;
    const host = (typeof location !== 'undefined' && location.hostname) || '';
    return host === 'localhost' || host === '127.0.0.1';
  },

  _idbPromise: null,

  _openIDB: function () {
    if (this._idbPromise) return this._idbPromise;
    this._idbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(this.IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(this.IDB_STORE)) {
          req.result.createObjectStore(this.IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); this._idbPromise = null; };
        db.onclose = () => { this._idbPromise = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    }).catch((err) => { this._idbPromise = null; throw err; });
    return this._idbPromise;
  },

  _idbGet: async function (key) {
    try {
      const db = await this._openIDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(this.IDB_STORE, 'readonly');
        const req = tx.objectStore(this.IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  },

  _idbPut: async function (key, value) {
    const db = await this._openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.IDB_STORE, 'readwrite');
      tx.objectStore(this.IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  /** Lấy danh sách các kho gốc đã lưu (cả kho cục bộ trên PC và kho Google Drive Cloud) */
  getSavedWorkspaces: async function () {
    let localList = [];
    if (this.isLocalAllowed()) {
      localList = await this._idbGet(this.IDB_WS_LIST_KEY);
      if (!Array.isArray(localList)) {
        localList = [];
        const legacyHandle = await this._idbGet(this.IDB_LEGACY_KEY);
        if (legacyHandle) {
          localList.push({
            key: 'ws_legacy_' + Date.now(),
            kind: 'local',
            name: legacyHandle.name || 'Research_Hub',
            handle: legacyHandle,
            lastOpened: new Date().toISOString()
          });
          await this._idbPut(this.IDB_WS_LIST_KEY, localList);
        }
      }
      // v6.6.2: tự dọn bản ghi không có thư mục cục bộ hoặc kho Google Drive bị ghi lẫn vào danh sách kho PC (bản cũ)
      const cleaned = localList.filter(w => w && w.handle && !String(w.key || '').startsWith('gdrive_'));
      if (cleaned.length !== localList.length) {
        await this._idbPut(this.IDB_WS_LIST_KEY, cleaned);
      }
      localList = cleaned.map(w => ({ ...w, kind: 'local' }));
    }
    const cloudList = GDriveCloud.getSavedCloudWorkspaces().map(w => ({ ...w, kind: 'gdrive' }));
    return [...localList, ...cloudList].sort((a, b) => (b.lastOpened || '').localeCompare(a.lastOpened || ''));
  },

  _registerWorkspaceHandle: async function (handle) {
    // v6.6.2: chỉ làm việc trên danh sách kho PC (trước đây ghi cả danh sách gộp PC + Drive → kho Drive hiện thành dòng "PC" trùng)
    await this.getSavedWorkspaces();   // chuyển kho từ bản rất cũ (khóa rootDirectory) và dọn bản ghi thừa trước
    const raw = await this._idbGet(this.IDB_WS_LIST_KEY);
    const list = Array.isArray(raw)
      ? raw.filter(w => w && w.handle && !String(w.key || '').startsWith('gdrive_'))
      : [];
    let existing = null;
    for (const item of list) {
      try {
        if (item.handle && await item.handle.isSameEntry(handle)) {
          existing = item;
          break;
        }
      } catch {}
    }
    const now = new Date().toISOString();
    if (existing) {
      existing.name = handle.name;
      existing.handle = handle;
      existing.kind = 'local';
      existing.lastOpened = now;
    } else {
      existing = {
        key: 'ws_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        kind: 'local',
        name: handle.name,
        handle: handle,
        lastOpened: now
      };
      list.unshift(existing);
    }
    await this._idbPut(this.IDB_WS_LIST_KEY, list);
    await this._idbPut(this.IDB_LEGACY_KEY, handle);
    return existing;
  },

  removeSavedWorkspace: async function (wsKey) {
    if (String(wsKey).startsWith('gdrive_')) {
      GDriveCloud.removeCloudWorkspace(wsKey);
      return this.getSavedWorkspaces();
    }
    const localOnly = (await this._idbGet(this.IDB_WS_LIST_KEY)) || [];
    const filtered = localOnly.filter(w => w.key !== wsKey);
    await this._idbPut(this.IDB_WS_LIST_KEY, filtered);
    return this.getSavedWorkspaces();
  },

  connectNewDirectory: async function () {
    const handle = await window.showDirectoryPicker({
      id: 'research-hub-workspace',
      mode: 'readwrite'
    });
    this.mode = 'local';
    this.rootHandle = handle;
    await this.ensureStructure();
    const entry = await this._registerWorkspaceHandle(handle);
    this.activeWorkspaceKey = entry.key;
    return { ...entry, kind: 'local' };
  },

  connectCloudFolder: async function (folderId, folderName) {
    if (!GDriveCloud.isSignedIn()) {
      const err = new Error('Cần đăng nhập Google Drive trước khi mở kho.');
      err.code = 'GDRIVE_AUTH_EXPIRED';
      throw err;
    }
    this.mode = 'gdrive';
    this.rootHandle = GDriveCloud.createDirectoryHandle(folderId, folderName);
    await this.ensureStructure();
    const entry = GDriveCloud.saveCloudWorkspace(folderId, folderName, GDriveCloud.userEmail);
    this.activeWorkspaceKey = entry.key;
    return { ...entry, kind: 'gdrive' };
  },

  connectSavedWorkspaceByKey: async function (wsKey) {
    const list = await this.getSavedWorkspaces();
    const target = list.find(w => w.key === wsKey);
    if (!target) throw new Error('Không tìm thấy thông tin kho đã lưu.');

    if (target.kind === 'gdrive') {
      return this.connectCloudFolder(target.folderId, target.name);
    }

    if (!target.handle) throw new Error('Không tìm thấy quyền thư mục cục bộ đã lưu.');
    let perm = await target.handle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      perm = await target.handle.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') {
      throw new Error('Bạn chưa cấp quyền đọc/ghi cho thư mục "' + target.name + '".');
    }

    this.mode = 'local';
    this.rootHandle = target.handle;
    await this.ensureStructure();
    const entry = await this._registerWorkspaceHandle(target.handle);
    this.activeWorkspaceKey = entry.key;
    return { ...entry, kind: 'local' };
  },

  ensureStructure: async function () {
    for (const dirName of this.SUBDIRS) {
      await this.rootHandle.getDirectoryHandle(dirName, { create: true });
    }
    const sysDir = await this.rootHandle.getDirectoryHandle('_system');
    try {
      await sysDir.getFileHandle('config.json');
    } catch {
      const defaultConfig = {
        schema_version: 2,
        revision: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        updated_by: AppUtils.getDeviceId(),
        folders: [],
        presets: []
      };
      await this.writeTextAtomic(sysDir, 'config.json', JSON.stringify(defaultConfig, null, 2), true);
    }
  },

  loadConfig: async function () {
    const sysDir = await this.rootHandle.getDirectoryHandle('_system');
    try {
      const fh = await sysDir.getFileHandle('config.json');
      const cfg = JSON.parse(await (await fh.getFile()).text());
      if (!Array.isArray(cfg.folders)) cfg.folders = [];
      if (!Array.isArray(cfg.presets)) cfg.presets = [];
      if (typeof cfg.revision !== 'number') cfg.revision = 0;
      return cfg;
    } catch {
      return { schema_version: 2, revision: 0, folders: [], presets: [] };
    }
  },

  saveConfig: async function (configObj, forceOverwrite) {
    const sysDir = await this.rootHandle.getDirectoryHandle('_system');
    if (sysDir.isCloud) await sysDir.refresh();
    const expectedRev = typeof configObj.revision === 'number' ? configObj.revision : 0;

    // Khóa lạc quan: chặn ghi đè nếu máy khác vừa sửa thư mục hoặc bộ cột trên Google Drive
    if (!forceOverwrite) {
      try {
        const fh = await sysDir.getFileHandle('config.json');
        const diskCfg = JSON.parse(await (await fh.getFile()).text());
        const diskRev = typeof diskCfg.revision === 'number' ? diskCfg.revision : 0;
        if (diskRev > expectedRev) {
          const by = diskCfg.updated_by || 'thiết bị khác';
          const err = new Error(`Cấu hình kho (thư mục / bộ cột) vừa được cập nhật trên ${by}. Hãy bấm "↻ Đồng bộ" trước khi lưu.`);
          err.code = 'CONFIG_CONFLICT';
          throw err;
        }
      } catch (err) {
        if (err.code === 'CONFIG_CONFLICT') throw err;
      }
    }

    const toSave = {
      ...configObj,
      schema_version: 2,
      revision: expectedRev + 1,
      updated_at: new Date().toISOString(),
      updated_by: AppUtils.getDeviceId()
    };
    await this.writeTextAtomic(sysDir, 'config.json', JSON.stringify(toSave, null, 2), true);
    return toSave;
  },

  writeTextAtomic: async function (dirHandle, filename, content, validateJson) {
    if (validateJson) JSON.parse(content);

    // Ở chế độ Google Drive Cloud, API upload/PATCH đã là thao tác nguyên tử phía máy chủ — bỏ bước tạo .tmp để nhanh gấp 3 lần
    if (dirHandle && dirHandle.isCloud) {
      const targetHandle = await dirHandle.getFileHandle(filename, { create: true });
      const targetWritable = await targetHandle.createWritable();
      await targetWritable.write(content);
      await targetWritable.close();
      return;
    }

    const tmpName = filename + '.tmp';

    const tmpHandle = await dirHandle.getFileHandle(tmpName, { create: true });
    const tmpWritable = await tmpHandle.createWritable();
    await tmpWritable.write(content);
    await tmpWritable.close();

    const targetHandle = await dirHandle.getFileHandle(filename, { create: true });
    const targetWritable = await targetHandle.createWritable();
    await targetWritable.write(content);
    await targetWritable.close();

    try { await dirHandle.removeEntry(tmpName); } catch {}
  },

  appendSyncLog: async function (eventType, targetId) {
    return this.appendSyncLogBatch([{ event: eventType, id: targetId }]);
  },

  appendSyncLogBatch: async function (entries) {
    if (!Array.isArray(entries) || entries.length === 0) return;
    try {
      const sysDir = await this.rootHandle.getDirectoryHandle('_system');
      const deviceId = AppUtils.getDeviceId();
      const logFileName = `sync_log_${deviceId}.jsonl`;
      let existing = '';
      try {
        const fh = await sysDir.getFileHandle(logFileName);
        existing = await (await fh.getFile()).text();
      } catch {}
      const now = new Date().toISOString();
      const lines = entries.map(item => JSON.stringify({
        at: now,
        by: deviceId,
        event: item.event,
        id: item.id
      })).join('\n');
      await this.writeTextAtomic(sysDir, logFileName, existing + lines + '\n', false);
    } catch (err) {
      console.warn('Không ghi được sync_log:', err);
    }
  },

  loadAllPapers: async function (onProgress) {
    if (this.rootHandle && this.rootHandle.isCloud) {
      this.rootHandle.clearCache();
    }
    const [sysDir, metaDir, papersDir, notesDir] = await Promise.all([
      this.rootHandle.getDirectoryHandle('_system'),
      this.rootHandle.getDirectoryHandle('meta'),
      this.rootHandle.getDirectoryHandle('papers'),
      this.rootHandle.getDirectoryHandle('notes')
    ]);

    if (this.isCloudMode()) {
      await Promise.all([sysDir.refresh(), metaDir.refresh(), papersDir.refresh(), notesDir.refresh()]);
    }

    const config = await this.loadConfig();

    const pdfFiles = new Map();
    for await (const [name, handle] of papersDir.entries()) {
      if (handle.kind === 'file') pdfFiles.set(name, handle.id || true);
    }
    const noteFiles = new Set();
    for await (const [name, handle] of notesDir.entries()) {
      if (handle.kind === 'file') noteFiles.add(name);
    }

    const papers = [];
    const conflicts = [];
    const conflictPattern = /\(\d+\)\.json$|conflict/i;

    // Quét thêm file bản sao xung đột trong _system/ (VD: config (1).json)
    for await (const [name, handle] of sysDir.entries()) {
      if (handle.kind === 'file' && !name.endsWith('.tmp') && conflictPattern.test(name)) {
        conflicts.push('_system/' + name);
      }
    }

    const metaEntries = [];
    for await (const [name, handle] of metaDir.entries()) {
      if (handle.kind !== 'file' || !name.endsWith('.json') || name.endsWith('.tmp')) continue;
      if (conflictPattern.test(name)) {
        conflicts.push('meta/' + name);
        continue;
      }
      metaEntries.push([name, handle]);
    }

    // v6.7.1: Delta Sync cho kho Google Drive lớn (800+ bài) trên iPad:
    // Đối chiếu chữ ký id|modifiedTime từ danh sách thư mục với bản đệm sẵn có để chỉ tải các tệp mới hoặc vừa sửa.
    const wsKey = this.activeWorkspaceKey || '';
    const cachedByName = new Map();
    if (this.isCloudMode() && wsKey) {
      for (const [k, v] of this._memMetaCache.entries()) {
        if (k.startsWith(wsKey + '::') && v && v.sig && v.meta) {
          cachedByName.set(k.slice(wsKey.length + 2), v);
        }
      }
      if (OfflineCache.isEnabled()) {
        const snap = await OfflineCache.getSnapshot(wsKey);
        if (snap && Array.isArray(snap.papers)) {
          for (const p of snap.papers) {
            const sig = p && p._runtime && p._runtime.cloudMetaSig;
            if (p && p.id && sig) {
              const fname = p.id + '.json';
              if (!cachedByName.has(fname)) {
                const cleanCopy = JSON.parse(JSON.stringify(p));
                delete cleanCopy._runtime;
                cachedByName.set(fname, { sig, meta: cleanCopy });
              }
            }
          }
        }
      }
    }

    const attachRuntime = (meta, sig) => {
      if (!Array.isArray(meta.folders)) meta.folders = [];
      const pdfName = (meta.pdf_file || '').replace(/^papers\//, '');
      const noteName = (meta.note_file || '').replace(/^notes\//, '');
      const pdfHit = pdfName ? pdfFiles.get(pdfName) : null;
      meta._runtime = {
        hasPdf: Boolean(pdfHit),
        hasNote: noteName ? noteFiles.has(noteName) : false,
        cloudPdfId: typeof pdfHit === 'string' ? pdfHit : '',
        ...(sig ? { cloudMetaSig: sig } : {})
      };
      return meta;
    };

    const toFetch = [];
    for (const [name, handle] of metaEntries) {
      const sig = (this.isCloudMode() && handle.id && handle.modifiedTime)
        ? `${handle.id}|${handle.modifiedTime}`
        : '';
      const hit = sig ? cachedByName.get(name) : null;
      if (hit && hit.sig === sig && hit.meta) {
        const cloned = JSON.parse(JSON.stringify(hit.meta));
        papers.push(attachRuntime(cloned, sig));
      } else {
        toFetch.push([name, handle, sig]);
      }
    }

    const readMetaEntry = async ([name, handle, sig]) => {
      try {
        const meta = JSON.parse(await (await handle.getFile()).text());
        if (sig && wsKey) {
          const cleanCopy = JSON.parse(JSON.stringify(meta));
          delete cleanCopy._runtime;
          this._memMetaCache.set(`${wsKey}::${name}`, { sig, meta: cleanCopy });
        }
        papers.push(attachRuntime(meta, sig));
      } catch (err) {
        console.error('Lỗi đọc file metadata:', name, err);
      }
    };

    // Tải song song tối đa 12 file mới/thay đổi ở chế độ Cloud (HTTP/2 multiplexing)
    const poolSize = this.isCloudMode() ? 12 : 1;
    let loadedCount = 0;
    if (typeof onProgress === 'function' && toFetch.length > 0) onProgress(0, toFetch.length);
    for (let i = 0; i < toFetch.length; i += poolSize) {
      await Promise.all(toFetch.slice(i, i + poolSize).map(readMetaEntry));
      loadedCount = Math.min(toFetch.length, i + poolSize);
      if (typeof onProgress === 'function') onProgress(loadedCount, toFetch.length);
    }

    // Dọn các mục đã xóa khỏi _memMetaCache của kho hiện hành
    if (this.isCloudMode() && wsKey) {
      const aliveNames = new Set(metaEntries.map(([n]) => n));
      for (const k of Array.from(this._memMetaCache.keys())) {
        if (k.startsWith(wsKey + '::') && !aliveNames.has(k.slice(wsKey.length + 2))) {
          this._memMetaCache.delete(k);
        }
      }
    }

    // Không ghi _system/index_cache.json khi chỉ đọc để tránh 3 máy tranh ghi trên Google Drive
    return { config, papers, conflicts };
  },

  /** Giữ hàm rỗng để tương thích ngược nếu nơi khác còn gọi */
  _rebuildIndexCache: async function () {
    return;
  },

  addNewPaper: async function (payload) {
    const metaDir = await this.rootHandle.getDirectoryHandle('meta');
    const papersDir = await this.rootHandle.getDirectoryHandle('papers');
    const notesDir = await this.rootHandle.getDirectoryHandle('notes');

    let paperId = AppUtils.generatePaperId(payload.year, payload.authors, payload.title);
    try {
      await metaDir.getFileHandle(paperId + '.json');
      paperId += '_' + Math.random().toString(36).substring(2, 6);
    } catch {}

    let pdfRelPath = '';
    let cloudPdfId = '';
    if (payload.pdfFile) {
      const ext = AppUtils.getFileExt(payload.pdfFile.name) || 'pdf';
      const assetFileName = paperId + '.' + ext;
      const assetHandle = await papersDir.getFileHandle(assetFileName, { create: true });
      const writable = await assetHandle.createWritable();
      await writable.write(payload.pdfFile);
      await writable.close();
      pdfRelPath = 'papers/' + assetFileName;
      cloudPdfId = assetHandle.id || '';
    }

    const noteRelPath = 'notes/' + paperId + '.md';
    const noteContent = AppUtils.createDefaultNoteMarkdown(payload);
    await this.writeTextAtomic(notesDir, paperId + '.md', noteContent, false);

    const noteHash = await AppUtils.sha256Short(noteContent);
    const metaObj = {
      id: paperId,
      doc_type: AppUtils.getDocType(payload),
      doi: payload.doi || '',
      isbn: payload.isbn || '',
      title: payload.title,
      authors: payload.authors,
      year: Number(payload.year),
      journal: payload.journal || '',
      book_title: payload.book_title || '',
      publisher: payload.publisher || '',
      pages: payload.pages || '',
      edition: payload.edition || '',
      venue: payload.venue || '',
      location: payload.location || '',
      pdf_file: pdfRelPath,
      note_file: noteRelPath,
      status: payload.status || 'unread',
      folders: Array.isArray(payload.folders) ? [...new Set(payload.folders)] : [],
      tags: payload.tags || [],
      params: {},
      highlights: [],
      sync: {
        revision: 1,
        updated_at: new Date().toISOString(),
        updated_by: AppUtils.getDeviceId(),
        meta_hash: '',
        note_hash: noteHash,
        parent_meta_hash: null,
        parent_note_hash: null
      }
    };

    metaObj.sync.meta_hash = await this._computeMetaHash(metaObj);
    await this.writeTextAtomic(metaDir, paperId + '.json', JSON.stringify(metaObj, null, 2), true);
    if (!payload.skipSyncLog) await this.appendSyncLog('CREATE', paperId);

    let cloudMetaSig = '';
    if (metaDir.isCloud && metaDir._cache && metaDir._cache.map) {
      const m = metaDir._cache.map.get(paperId + '.json');
      if (m && m.id && m.modifiedTime) cloudMetaSig = `${m.id}|${m.modifiedTime}`;
    }
    if (cloudMetaSig && this.activeWorkspaceKey) {
      this._memMetaCache.set(`${this.activeWorkspaceKey}::${paperId}.json`, { sig: cloudMetaSig, meta: JSON.parse(JSON.stringify(metaObj)) });
    }
    metaObj._runtime = {
      hasPdf: Boolean(pdfRelPath),
      hasNote: true,
      cloudPdfId,
      ...(cloudMetaSig ? { cloudMetaSig } : {})
    };
    return metaObj;
  },

  savePaperMeta: async function (paperObj, newPdfFile, forceOverwrite) {
    const metaDir = await this.rootHandle.getDirectoryHandle('meta');
    if (metaDir.isCloud) await metaDir.refresh();
    const filename = paperObj.id + '.json';
    const expectedRev = paperObj.sync ? (paperObj.sync.revision || 0) : 0;

    if (!forceOverwrite) {
      try {
        const fh = await metaDir.getFileHandle(filename);
        const diskMeta = JSON.parse(await (await fh.getFile()).text());
        const diskRev = diskMeta.sync ? (diskMeta.sync.revision || 0) : 0;
        if (diskRev > expectedRev) {
          const err = new Error(`Bài "${paperObj.id}" vừa được cập nhật trên thiết bị khác (${diskMeta.sync.updated_by}). Hãy bấm "↻ Đồng bộ" trước khi sửa.`);
          err.code = 'REVISION_CONFLICT';
          throw err;
        }
      } catch (err) {
        if (err.code === 'REVISION_CONFLICT') throw err;
      }
    }

    const toSave = JSON.parse(JSON.stringify(paperObj));
    delete toSave._runtime;
    if (!Array.isArray(toSave.folders)) toSave.folders = [];

    let nextCloudPdfId = (paperObj._runtime && paperObj._runtime.cloudPdfId) || '';
    if (newPdfFile) {
      const papersDir = await this.rootHandle.getDirectoryHandle('papers');
      const ext = AppUtils.getFileExt(newPdfFile.name) || 'pdf';
      const newFileName = toSave.id + '.' + ext;
      const oldFileName = (toSave.pdf_file || '').replace(/^papers\//, '');
      const assetHandle = await papersDir.getFileHandle(newFileName, { create: true });
      const writable = await assetHandle.createWritable();
      await writable.write(newPdfFile);
      await writable.close();
      nextCloudPdfId = assetHandle.id || '';
      if (oldFileName && oldFileName !== newFileName) {
        try { await papersDir.removeEntry(oldFileName); } catch {}
      }
      toSave.pdf_file = 'papers/' + newFileName;
    }

    const prevHash = toSave.sync ? toSave.sync.meta_hash : null;
    toSave.sync = {
      ...(toSave.sync || {}),
      revision: expectedRev + 1,
      updated_at: new Date().toISOString(),
      updated_by: AppUtils.getDeviceId(),
      parent_meta_hash: prevHash
    };
    toSave.sync.meta_hash = await this._computeMetaHash(toSave);

    await this.writeTextAtomic(metaDir, filename, JSON.stringify(toSave, null, 2), true);
    await this.appendSyncLog('UPDATE_META', toSave.id);

    let cloudMetaSig = '';
    if (metaDir.isCloud && metaDir._cache && metaDir._cache.map) {
      const m = metaDir._cache.map.get(filename);
      if (m && m.id && m.modifiedTime) cloudMetaSig = `${m.id}|${m.modifiedTime}`;
    }
    if (cloudMetaSig && this.activeWorkspaceKey) {
      this._memMetaCache.set(`${this.activeWorkspaceKey}::${filename}`, { sig: cloudMetaSig, meta: JSON.parse(JSON.stringify(toSave)) });
    }
    toSave._runtime = {
      hasPdf: Boolean(toSave.pdf_file) || Boolean(paperObj._runtime && paperObj._runtime.hasPdf),
      hasNote: Boolean(paperObj._runtime && paperObj._runtime.hasNote),
      cloudPdfId: nextCloudPdfId,
      ...(cloudMetaSig ? { cloudMetaSig } : {})
    };
    return toSave;
  },

  /** Lưu file ghi chú Markdown có kiểm tra xung đột đĩa (Obsidian / máy tính khác) */
  savePaperNote: async function (paperObj, newNoteText, expectedDiskNoteHash, forceOverwrite) {
    const notesDir = await this.rootHandle.getDirectoryHandle('notes');
    const metaDir = await this.rootHandle.getDirectoryHandle('meta');
    if (notesDir.isCloud) await Promise.all([notesDir.refresh(), metaDir.refresh()]);
    const noteFileName = paperObj.id + '.md';
    const metaFileName = paperObj.id + '.json';
    const expectedRev = paperObj.sync ? (paperObj.sync.revision || 0) : 0;

    // 1. Kiểm tra file .md trên đĩa có bị sửa từ ngoài app hoặc máy khác không
    let currentDiskNoteHash = null;
    try {
      const nfh = await notesDir.getFileHandle(noteFileName);
      const diskText = await (await nfh.getFile()).text();
      currentDiskNoteHash = await AppUtils.sha256Short(diskText);
    } catch {}

    if (!forceOverwrite && expectedDiskNoteHash && currentDiskNoteHash && currentDiskNoteHash !== expectedDiskNoteHash) {
      const err = new Error('File ghi chú .md trên ổ đĩa đã thay đổi từ thiết bị hoặc trình soạn thảo khác.');
      err.code = 'NOTE_CONFLICT';
      throw err;
    }

    // 2. Kiểm tra khóa lạc quan trên metadata
    let latestRev = expectedRev;
    try {
      const mfh = await metaDir.getFileHandle(metaFileName);
      const diskMeta = JSON.parse(await (await mfh.getFile()).text());
      const diskRev = diskMeta.sync ? (diskMeta.sync.revision || 0) : 0;
      if (!forceOverwrite && diskRev > expectedRev) {
        const err = new Error(`Metadata bài "${paperObj.id}" đã tăng phiên bản trên ${diskMeta.sync.updated_by}.`);
        err.code = 'NOTE_CONFLICT';
        throw err;
      }
      latestRev = Math.max(expectedRev, diskRev);
    } catch (err) {
      if (err.code === 'NOTE_CONFLICT') throw err;
    }

    // 3. Ghi nguyên tử file .md
    await this.writeTextAtomic(notesDir, noteFileName, newNoteText, false);
    if (this.activeWorkspaceKey) OfflineCache.saveNote(this.activeWorkspaceKey, paperObj.id, newNoteText);
    const newNoteHash = await AppUtils.sha256Short(newNoteText);

    // 4. Cập nhật sync block trong meta/[id].json
    const toSave = JSON.parse(JSON.stringify(paperObj));
    delete toSave._runtime;
    const prevNoteHash = toSave.sync ? toSave.sync.note_hash : null;
    toSave.note_file = 'notes/' + noteFileName;
    toSave.sync = {
      ...(toSave.sync || {}),
      revision: latestRev + 1,
      updated_at: new Date().toISOString(),
      updated_by: AppUtils.getDeviceId(),
      note_hash: newNoteHash,
      parent_note_hash: prevNoteHash
    };
    toSave.sync.meta_hash = await this._computeMetaHash(toSave);

    await this.writeTextAtomic(metaDir, metaFileName, JSON.stringify(toSave, null, 2), true);
    await this.appendSyncLog('UPDATE_NOTE', toSave.id);

    let cloudMetaSig = '';
    if (metaDir.isCloud && metaDir._cache && metaDir._cache.map) {
      const m = metaDir._cache.map.get(metaFileName);
      if (m && m.id && m.modifiedTime) cloudMetaSig = `${m.id}|${m.modifiedTime}`;
    }
    if (cloudMetaSig && this.activeWorkspaceKey) {
      this._memMetaCache.set(`${this.activeWorkspaceKey}::${metaFileName}`, { sig: cloudMetaSig, meta: JSON.parse(JSON.stringify(toSave)) });
    }
    toSave._runtime = {
      hasPdf: Boolean(paperObj._runtime && paperObj._runtime.hasPdf),
      hasNote: true,
      cloudPdfId: (paperObj._runtime && paperObj._runtime.cloudPdfId) || '',
      ...(cloudMetaSig ? { cloudMetaSig } : {})
    };
    return { savedPaper: toSave, newNoteHash };
  },

  /** Xóa bài báo an toàn (mặc định chuyển sang _trash/[timestamp]_[id]/ + ghi deleted_ids.json) */
  deletePaper: async function (paperObj, moveToTrash) {
    const id = paperObj.id;
    const metaDir = await this.rootHandle.getDirectoryHandle('meta');
    const notesDir = await this.rootHandle.getDirectoryHandle('notes');
    const papersDir = await this.rootHandle.getDirectoryHandle('papers');
    const figuresDir = await this.rootHandle.getDirectoryHandle('figures');

    const copyFileIfExists = async (srcDir, filename, destDir) => {
      if (!filename) return;
      try {
        const srcFh = await srcDir.getFileHandle(filename);
        if (srcDir.isCloud && srcFh.id && destDir.id) {
          await GDriveCloud.moveFile(srcFh.id, srcDir.id, destDir.id);
          srcDir._removeFromCache(filename);
          return;
        }
        const file = await srcFh.getFile();
        const dstFh = await destDir.getFileHandle(filename, { create: true });
        const w = await dstFh.createWritable();
        await w.write(file);
        await w.close();
      } catch {}
    };

    const pdfFileName = (paperObj.pdf_file || '').replace(/^papers\//, '') || (id + '.pdf');
    const noteFileName = (paperObj.note_file || '').replace(/^notes\//, '') || (id + '.md');
    const metaFileName = id + '.json';

    if (moveToTrash) {
      const trashRoot = await this.rootHandle.getDirectoryHandle('_trash', { create: true });
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15); // VD: 20261125_143005
      const itemTrashDir = await trashRoot.getDirectoryHandle(`${stamp}_${id}`, { create: true });

      await copyFileIfExists(metaDir, metaFileName, itemTrashDir);
      await copyFileIfExists(notesDir, noteFileName, itemTrashDir);
      await copyFileIfExists(papersDir, pdfFileName, itemTrashDir);

      // Sao chép thư mục ảnh figures/[id]/ nếu có
      try {
        const srcFigSub = await figuresDir.getDirectoryHandle(id);
        const dstFigSub = await itemTrashDir.getDirectoryHandle('figures', { create: true });
        for await (const [fname, fhandle] of srcFigSub.entries()) {
          if (fhandle.kind === 'file') await copyFileIfExists(srcFigSub, fname, dstFigSub);
        }
      } catch {}
    }

    // Gỡ các file gốc
    try { await metaDir.removeEntry(metaFileName); } catch {}
    try { await notesDir.removeEntry(noteFileName); } catch {}
    try { await papersDir.removeEntry(pdfFileName); } catch {}
    try { await figuresDir.removeEntry(id, { recursive: true }); } catch {}

    // Ghi tombstone vào _system/deleted_ids.json phục vụ Smart Merge sau này
    try {
      const sysDir = await this.rootHandle.getDirectoryHandle('_system');
      let deletedList = [];
      try {
        const fh = await sysDir.getFileHandle('deleted_ids.json');
        deletedList = JSON.parse(await (await fh.getFile()).text());
        if (!Array.isArray(deletedList)) deletedList = [];
      } catch {}
      deletedList.push({
        id: id,
        doi: paperObj.doi || '',
        deleted_at: new Date().toISOString(),
        deleted_by: AppUtils.getDeviceId(),
        trashed: Boolean(moveToTrash)
      });
      await this.writeTextAtomic(sysDir, 'deleted_ids.json', JSON.stringify(deletedList, null, 2), true);
    } catch {}

    await this.appendSyncLog(moveToTrash ? 'TRASH_DELETE' : 'PERM_DELETE', id);
  },

  _computeMetaHash: async function (metaObj) {
    const clone = JSON.parse(JSON.stringify(metaObj));
    delete clone.sync;
    delete clone._runtime;
    return AppUtils.sha256Short(JSON.stringify(clone));
  },

  readPaperNote: async function (paperId) {
    try {
      const notesDir = await this.rootHandle.getDirectoryHandle('notes');
      const fh = await notesDir.getFileHandle(paperId + '.md');
      const text = await (await fh.getFile()).text();
      if (this.activeWorkspaceKey) OfflineCache.saveNote(this.activeWorkspaceKey, paperId, text);
      return { text, exists: true };
    } catch (err) {
      if (err && err.code === 'GDRIVE_AUTH_EXPIRED') throw err;
      return { text: '', exists: false };
    }
  },

  /** v6.6: Lưu ảnh đồ thị/minh họa vào figures/[paperId]/ (chỉ cho phép PNG/JPG/WEBP) */
  saveFigureImage: async function (paperId, fileOrBlob) {
    if (!this.rootHandle) throw new Error('Chưa kết nối kho.');
    const MAX_BYTES = 10 * 1024 * 1024;
    if (fileOrBlob && fileOrBlob.size > MAX_BYTES) {
      throw new Error('Ảnh quá lớn (tối đa 10 MB). Hãy cắt gọn trước khi dán.');
    }
    const SAFE_IMG = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/webp': 'webp'
    };
    let ext = SAFE_IMG[(fileOrBlob && fileOrBlob.type || '').toLowerCase()] || '';
    if (!ext && fileOrBlob && fileOrBlob.name) {
      const fe = AppUtils.getFileExt(fileOrBlob.name);
      if (['png', 'jpg', 'jpeg', 'webp'].includes(fe)) ext = fe === 'jpeg' ? 'jpg' : fe;
    }
    if (!ext) throw new Error('Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.');

    // v6.6.3: Thu gọn ảnh Retina quá rộng (> 2000 px) để giảm dung lượng Drive & RAM xem trước trên iPad
    let outBlob = fileOrBlob;
    try {
      if (typeof createImageBitmap === 'function' && fileOrBlob.size > 400 * 1024) {
        const bmp = await createImageBitmap(fileOrBlob);
        const maxW = 2000;
        if (bmp.width > maxW) {
          const scale = maxW / bmp.width;
          const c = document.createElement('canvas');
          c.width = maxW;
          c.height = Math.max(1, Math.round(bmp.height * scale));
          c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
          const mime = ext === 'png' ? 'image/png' : (ext === 'webp' ? 'image/webp' : 'image/jpeg');
          const resized = await new Promise(res => c.toBlob(res, mime, 0.88));
          // Safari chưa mã hóa được WEBP (trả về PNG) → chỉ nhận khi đúng định dạng đã chọn
          if (resized && resized.type === mime && resized.size < fileOrBlob.size) outBlob = resized;
        }
        bmp.close();
      }
    } catch {}

    const figuresDir = await this.rootHandle.getDirectoryHandle('figures', { create: true });
    const paperFigDir = await figuresDir.getDirectoryHandle(paperId, { create: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
    const rand = Math.random().toString(36).slice(2, 6);
    const fileName = `fig_${stamp}_${rand}.${ext}`;
    const fh = await paperFigDir.getFileHandle(fileName, { create: true });
    const w = await fh.createWritable();
    await w.write(outBlob);
    await w.close();
    await this.appendSyncLog('ADD_FIGURE', `${paperId}/${fileName}`);
    return `figures/${paperId}/${fileName}`;
  },

  /** v6.6: Đọc ảnh an toàn từ figures/[paperId]/[file] với kiểm tra đường dẫn và ép kiểu MIME */
  loadFigureBlob: async function (relPath) {
    if (!this.rootHandle) throw new Error('Chưa kết nối kho.');
    const m = String(relPath || '').match(/^figures\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+\.(png|jpe?g|webp))$/i);
    if (!m) throw new Error('Đường dẫn ảnh không hợp lệ.');
    const [, paperId, fileName, extRaw] = m;
    const ext = extRaw.toLowerCase();
    const mime = ext === 'png' ? 'image/png' : (ext === 'webp' ? 'image/webp' : 'image/jpeg');
    const figuresDir = await this.rootHandle.getDirectoryHandle('figures');
    const paperFigDir = await figuresDir.getDirectoryHandle(paperId);
    const fh = await paperFigDir.getFileHandle(fileName);
    const raw = await fh.getFile();
    return new File([raw], fileName, { type: mime });
  },

  /** Lấy tệp an toàn để hiển thị nội tuyến (Split-View) hoặc tải xuống — giữ chặt INLINE_TYPES */
  getSafeInlineAsset: async function (pdfRelPath) {
    const ext = AppUtils.getFileExt(pdfRelPath);
    const INLINE_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
    const raw = await this.getPaperPdfFile(pdfRelPath);
    const safeType = INLINE_TYPES[ext];
    const file = safeType ? new File([raw], raw.name || ('tai-lieu.' + ext), { type: safeType }) : raw;
    return { file, ext, safeType: safeType || '', isInline: Boolean(safeType) };
  },

  getPaperPdfFile: async function (pdfRelPath) {
    if (!pdfRelPath) throw new Error('Tài liệu này chưa gắn tệp.');
    const fileName = pdfRelPath.replace(/^papers\//, '');
    const papersDir = await this.rootHandle.getDirectoryHandle('papers');
    const fh = await papersDir.getFileHandle(fileName);
    return fh.getFile();
  },

  getCloudPdfViewUrl: async function (pdfRelPath) {
    if (!this.isCloudMode() || !pdfRelPath) return '';
    try {
      const fileName = pdfRelPath.replace(/^papers\//, '');
      const papersDir = await this.rootHandle.getDirectoryHandle('papers');
      const fh = await papersDir.getFileHandle(fileName);
      return fh && fh.id ? `https://drive.google.com/file/d/${encodeURIComponent(fh.id)}/view` : '';
    } catch {
      return '';
    }
  },

  openPaperPdfInTab: async function (pdfRelPath, preOpenedWin) {
    const ext = AppUtils.getFileExt(pdfRelPath);
    // v6.3.1: chỉ mở trực tiếp PDF và ảnh, với kiểu tệp do app ép — không tin kiểu lấy từ tên file hay từ Drive.
    // Tệp .html/.svg/.js… nếu mở trong tab sẽ chạy dưới địa chỉ của app và đọc được token Google Drive.
    const INLINE_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
    const raw = await this.getPaperPdfFile(pdfRelPath);
    const safeType = INLINE_TYPES[ext];
    const file = safeType ? new File([raw], raw.name || ('tai-lieu.' + ext), { type: safeType }) : raw;
    const blobUrl = URL.createObjectURL(file);
    if (!safeType) {
      if (preOpenedWin && !preOpenedWin.closed) preOpenedWin.close();
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = file.name || ('tai-lieu.' + ext);
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(blobUrl); a.remove(); }, 2000);
      return { mode: 'download', ext };
    }
    if (preOpenedWin && !preOpenedWin.closed) {
      preOpenedWin.location.href = blobUrl;
    } else {
      const opened = window.open(blobUrl, '_blank');
      if (!opened) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.target = '_blank';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 1000);
      }
    }
    return { mode: 'tab', ext };
  }
};
