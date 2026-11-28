#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Research Hub — Kiểm tra "chỉ đẩy vỏ ứng dụng" lên GitHub.

Chặn mọi thứ không thuộc danh sách trắng (dữ liệu kho, PDF, ghi chú, metadata…),
và quét nội dung tìm thông tin cá nhân / khóa bí mật trước khi commit, push và trên GitHub Actions.

Cách chạy:
  python tools/check_shell.py --staged       # hook pre-commit: kiểm tra file sắp commit
  python tools/check_shell.py --pre-push     # hook pre-push: kiểm tra mọi commit sắp đẩy (đọc stdin của git)
  python tools/check_shell.py --tree .       # kiểm tra thư mục làm việc hiện tại
  python tools/check_shell.py --history      # kiểm tra toàn bộ lịch sử commit (GitHub Actions)

Từ riêng tư của bạn (họ tên, email, mã sinh viên, tên ký túc xá…) đặt trong
  .git/rh-private-words.txt   — mỗi dòng một từ; file nằm trong .git nên KHÔNG BAO GIỜ bị đẩy lên.
Trên GitHub Actions đặt cùng danh sách trong secret RH_PRIVATE_WORDS (mỗi dòng một từ).

Thiếu danh sách từ riêng tư thì KHÔNG báo "sạch" (v6.4.1):
  - GitHub Actions: dừng với lỗi cho tới khi đặt secret RH_PRIVATE_WORDS.
  - pre-push: chặn đẩy cho tới khi có .git/rh-private-words.txt.
  - pre-commit: chỉ cảnh báo (commit vẫn nằm trên máy).
"""
import hashlib
import os
import re
import struct
import subprocess
import sys
import unicodedata

# ---------------------------------------------------------------------------
# 1. DANH SÁCH TRẮNG
# ---------------------------------------------------------------------------
# Vỏ ứng dụng — đúng 8 file này được xuất bản lên GitHub Pages
SHELL_FILES = {
    'index.html', 'manifest.webmanifest', 'sw.js',
    'icon.svg', 'icon-192.png', 'icon-512.png',
    'pdf.min.js', 'pdf.worker.min.js',
    'css/fonts.css', 'css/style.css',
    'js/utils.js', 'js/storage.js', 'js/note-editor.js',
    'js/library-ui.js', 'js/matrix.js', 'js/pdf-reader.js',
    'js/app.js', 'js/app-matrix.js', 'js/app-batch.js', 'js/app-reader.js',
}
# Thư viện bên ngoài (PDF.js 6.5.438, Apache-2.0) — chỉ chấp nhận đúng bản đã kiểm duyệt.
# Đổi phiên bản: dựng lại, kiểm thử, rồi cập nhật mã băm ở đây.
VENDOR_SHA256 = {
    'pdf.min.js': '26caea874af02d60f545c46555e455aef637f64571c11ab4d9fd9b4227c5febc',
    'pdf.worker.min.js': 'f1928970db65c658e056ceb4e85ddd789d057fa0caff9817f3f2384b428f00f6',
}
# File được phép nằm trong repo nhưng KHÔNG xuất bản
# CHANGELOG.md và HUONG_DAN_PWA.md mô tả chi tiết dự án nên CHỈ để ở máy, không đưa vào repo (v6.4).
REPO_FILES = {
    'start_local.bat',
    '.gitignore', '.gitattributes',
    '.githooks/pre-commit', '.githooks/pre-push',
    'tools/check_shell.py',
    '.github/workflows/pages.yml',
}
ALLOWED = SHELL_FILES | REPO_FILES

# Giới hạn dung lượng (byte) — file kho thường lớn bất thường (PDF, ảnh hình vẽ…)
SIZE_LIMIT = {'index.html': 3 * 1024 * 1024, 'pdf.min.js': 1024 * 1024, 'pdf.worker.min.js': 2 * 1024 * 1024}
DEFAULT_SIZE_LIMIT = 300 * 1024

# Tên thư mục / đuôi tệp của kho dữ liệu — báo lý do rõ ràng nếu bị chặn
VAULT_HINTS = ('_system/', 'meta/', 'notes/', 'papers/', 'figures/', 'backups/', '_trash/')
DATA_EXT = ('.pdf', '.json', '.md', '.jsonl', '.epub', '.pptx', '.docx', '.xlsx', '.csv',
            '.jpg', '.jpeg', '.webp', '.zip', '.tmp')

# ---------------------------------------------------------------------------
# 2. MẪU NỘI DUNG BỊ CẤM
# ---------------------------------------------------------------------------
SECRET_PATTERNS = [
    ('Token truy cập Google (ya29.…)', re.compile(r'ya29\.[0-9A-Za-z_\-]{20,}')),
    ('Refresh token Google (1//…)', re.compile(r'\b1//0[0-9A-Za-z_\-]{30,}')),
    ('Client Secret Google (GOCSPX-…)', re.compile(r'GOCSPX-[0-9A-Za-z_\-]{10,}')),
    ('API key Google (AIza…)', re.compile(r'AIza[0-9A-Za-z_\-]{35}')),
    ('API key AI (sk-…)', re.compile(r'\bsk-(?:ant-|proj-)?[0-9A-Za-z_\-]{20,}')),
    ('Token GitHub', re.compile(r'\bgh[pousr]_[0-9A-Za-z]{30,}')),
    ('Khóa riêng (PRIVATE KEY)', re.compile(r'-----BEGIN [A-Z ]*PRIVATE KEY-----')),
    ('Đường dẫn thư mục cá nhân Windows', re.compile(r'[A-Za-z]:\\+Users\\+(?!Public\b)[^\\\s"\'<>]+', re.I)),
    ('Đường dẫn thư mục cá nhân macOS/Linux', re.compile(r'(?<![\w.])/(?:Users|home)/(?!runner\b|user\b)[A-Za-z0-9._-]+/')),
    ('Khối đồng bộ của metadata kho (meta/[id].json)', re.compile(r'"note_hash"\s*:\s*"[0-9a-f]{8,}"')),
]
EMAIL_RE = re.compile(r'[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}')
# Email giả / công khai được phép xuất hiện trong mã và tài liệu
EMAIL_OK = re.compile(r'@(example\.(com|org)|users\.noreply\.github\.com)$|^noreply@|^git@github\.com$', re.I)
# OAuth Client ID là công khai theo thiết kế, nhưng chỉ chấp nhận đúng định dạng
CLIENT_ID_RE = re.compile(r"const DEFAULT_GDRIVE_CLIENT_ID = '([^']*)'")
CLIENT_ID_OK = re.compile(r'^$|^\d{6,}-[0-9a-z]+\.apps\.googleusercontent\.com$')

# v6.7.1: Danh sách trắng nghiêm ngặt cho CSP (không cho mở rộng connect-src/script-src ngoài ý muốn)
ALLOWED_CONNECT_SRC = {
    "'self'",
    'https://www.googleapis.com',
    'https://oauth2.googleapis.com',
    'https://accounts.google.com',
    'https://api.crossref.org',
    'https://openlibrary.org',
}
ALLOWED_SCRIPT_SRC = {
    "'self'",
    "'unsafe-inline'",
    'https://accounts.google.com',
}

PNG_TEXT_CHUNKS = {b'tEXt', b'iTXt', b'zTXt', b'eXIf', b'tIME'}

# Trên GitHub Actions, log của repo public ai cũng đọc được → không in nguyên văn email / từ riêng tư
IN_CI = bool(os.environ.get('GITHUB_ACTIONS'))


def mask(value):
    if not IN_CI:
        return value
    v = str(value)
    if '@' in v:
        user, _, dom = v.partition('@')
        return (user[:1] + '***@' + dom[:1] + '***') if user else '***'
    return v[:1] + '***'


def norm(s):
    """Chữ thường, bỏ dấu tiếng Việt — 'Trần Thị' khớp cả 'tran thi'."""
    s = unicodedata.normalize('NFD', s.lower()).replace('đ', 'd')
    return ''.join(ch for ch in s if unicodedata.category(ch) != 'Mn')


def load_private_words():
    words = []
    path = None
    try:
        git_dir = subprocess.run(['git', 'rev-parse', '--git-dir'], capture_output=True, text=True).stdout.strip()
        if git_dir:
            path = os.path.join(git_dir, 'rh-private-words.txt')
    except Exception:
        pass
    if path and os.path.isfile(path):
        with open(path, encoding='utf-8') as f:
            words += [(w.strip(), 'tệp .git/rh-private-words.txt') for w in f if w.strip() and not w.lstrip().startswith('#')]
    env = os.environ.get('RH_PRIVATE_WORDS', '')
    words += [(w.strip(), 'secret RH_PRIVATE_WORDS') for w in env.splitlines() if w.strip()]
    # Từ ≥ 4 ký tự: so trên chữ đã bỏ dấu, khớp mọi vị trí ('Trần Thị' khớp 'tran thi').
    # Từ 2–3 ký tự (VD: chữ viết tắt): so GIỮ NGUYÊN DẤU và chỉ khớp nguyên từ — tránh viết tắt không dấu
    # khớp nhầm một từ tiếng Việt có dấu.
    out = []
    for i, (w, src) in enumerate(words):
        nw = norm(w)
        if len(nw) < 2:
            continue
        if len(nw) >= 4:
            out.append((w, re.compile(re.escape(nw)), 'norm', src, i + 1))
        else:
            out.append((w, re.compile(r'(?<!\w)' + re.escape(w.lower()) + r'(?!\w)'), 'lower', src, i + 1))
    return out


PRIVATE_WORDS = load_private_words()

# Kiểm tra hồi quy mã (CSP, mở tệp an toàn, service worker…) chỉ áp dụng cho bản sắp commit / sắp xuất bản
# (--staged, --tree). Lịch sử và pre-push chỉ kiểm tra riêng tư — commit cũ hợp lệ lúc đó không bị chặn lại.
CHECK_REGRESSIONS = True


def missing_words_message(where):
    if IN_CI:
        return (f'[Research Hub] DỪNG ({where}): secret RH_PRIVATE_WORDS đang trống, nên chưa quét được họ tên, '
                'trường, đề tài… Không báo "sạch" khi chưa quét đủ.\n'
                '  Vào Settings → Secrets and variables → Actions → New repository secret,\n'
                '  tên RH_PRIVATE_WORDS, dán danh sách từ (mỗi dòng một từ), rồi Re-run jobs.')
    return (f'[Research Hub] DỪNG ({where}): chưa có danh sách từ riêng tư (.git/rh-private-words.txt), '
            'nên chưa quét được họ tên, trường, đề tài…\n'
            '  Chép tệp rh-private-words.txt (thư mục _rieng_tu) vào thư mục .git của repo rồi đẩy lại.')


# ---------------------------------------------------------------------------
# 3. KIỂM TRA TỪNG FILE
# ---------------------------------------------------------------------------
def check_path(path):
    errs = []
    p = path.replace('\\', '/')
    if p not in ALLOWED:
        if any(p.startswith(h) or ('/' + h) in p for h in VAULT_HINTS):
            errs.append('nằm trong thư mục dữ liệu kho — tuyệt đối không đẩy lên GitHub')
        elif p.lower().endswith(DATA_EXT):
            errs.append('là tệp dữ liệu/tài liệu, không thuộc vỏ ứng dụng')
        else:
            errs.append('không có trong danh sách trắng (tools/check_shell.py → SHELL_FILES / REPO_FILES)')
    return errs


def check_png(data):
    errs = []
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        return ['không phải PNG hợp lệ']
    i = 8
    while i + 8 <= len(data):
        n, t = struct.unpack('>I4s', data[i:i + 8])
        if t in PNG_TEXT_CHUNKS:
            errs.append(f'có khối metadata {t.decode()} (có thể chứa tên tác giả, đường dẫn, thời gian) — hãy xuất lại ảnh không kèm metadata')
        i += 12 + n
    return errs


def check_content(path, data):
    errs = []
    p = path.replace('\\', '/')
    limit = SIZE_LIMIT.get(p, DEFAULT_SIZE_LIMIT)
    if len(data) > limit:
        errs.append(f'dung lượng {len(data) // 1024} KB vượt giới hạn {limit // 1024} KB')
    vendor_ok = False
    if p in VENDOR_SHA256:
        vendor_ok = hashlib.sha256(data).hexdigest() == VENDOR_SHA256[p]
        if not vendor_ok:
            errs.append('khác bản PDF.js đã kiểm duyệt (mã băm SHA-256 không khớp) — không được sửa tay thư viện')
    if p.endswith('.png'):
        return errs + check_png(data)
    try:
        text = data.decode('utf-8')
    except UnicodeDecodeError:
        return errs + ['không đọc được dạng văn bản UTF-8']

    # Dữ liệu nhúng base64 (font, ảnh) chỉ là chuỗi ngẫu nhiên → thay bằng khoảng trắng cùng độ dài để giữ số dòng
    text = re.sub(r'data:[a-z0-9/+.\-]+;base64,[A-Za-z0-9+/=]+', lambda m: ' ' * len(m.group(0)), text, flags=re.I)

    for label, rx in SECRET_PATTERNS:
        m = rx.search(text)
        if m:
            line = text.count('\n', 0, m.start()) + 1
            errs.append(f'dòng {line}: {label}')
    # Thư viện đúng mã băm là bản gốc của Mozilla → bỏ qua dò email (bảng mã nén trong đó trông giống email)
    for m in ([] if vendor_ok else EMAIL_RE.finditer(text)):
        email = m.group(0)
        if EMAIL_OK.search(email):
            continue
        # Bỏ qua chuỗi kiểu email nằm trong dữ liệu base64 của font nhúng
        ctx = text[max(0, m.start() - 40):m.end() + 40]
        if re.fullmatch(r'[A-Za-z0-9+/=@._%\-]+', ctx.strip()) and len(ctx.strip()) >= 70:
            continue
        line = text.count('\n', 0, m.start()) + 1
        errs.append(f'dòng {line}: địa chỉ email "{mask(email)}"')
    if CHECK_REGRESSIONS and p == 'sw.js':
        if not re.search(r"const CACHE_PREFIX = 'research-hub-shell-';", text) \
                or not re.search(r'const CACHE_NAME = CACHE_PREFIX \+', text) \
                or not re.search(r'startsWith\(CACHE_PREFIX\)', text):
            errs.append('service worker phải chỉ xóa cache có tiền tố research-hub-shell- '
                        '(không xóa cache của app khác cùng origin) — không được gỡ bỏ')
        if "cache: 'no-cache'" not in text:
            errs.append("service worker thiếu cache: 'no-cache' để chống ghép tệp lệch phiên bản")
    if CHECK_REGRESSIONS and p == 'index.html':
        csp_m = re.search(r'<meta\s+http-equiv=(["\'])Content-Security-Policy\1\s+content=(["\'])(.*?)\2', text, re.I | re.S)
        if not csp_m:
            errs.append('thiếu thẻ Content-Security-Policy (bảo vệ token Google Drive) — không được gỡ bỏ')
        else:
            directives = {}
            for part in csp_m.group(3).split(';'):
                toks = part.strip().split()
                if toks:
                    directives[toks[0].lower()] = set(toks[1:])
            conn = directives.get('connect-src', set())
            extra_conn = conn - ALLOWED_CONNECT_SRC
            if not conn or extra_conn or any('*' in x for x in conn):
                errs.append(f'CSP connect-src chứa nguồn lạ hoặc wildcard không được phép: {sorted(extra_conn or conn)}')
            scr = directives.get('script-src', set())
            extra_scr = scr - ALLOWED_SCRIPT_SRC
            if not scr or extra_scr or any('*' in x for x in scr):
                errs.append(f'CSP script-src chứa nguồn lạ không được phép: {sorted(extra_scr or scr)}')
            for dname in ('style-src', 'font-src'):
                vals = directives.get(dname, set())
                if any('fonts.googleapis.com' in x or 'fonts.gstatic.com' in x for x in vals):
                    errs.append(f'CSP {dname} vẫn mở sang Google Fonts dù phông đã nhúng offline')
        if not re.search(r'<meta\s+name=["\']referrer["\']\s+content=["\'](?:strict-origin-when-cross-origin|no-referrer)["\']', text, re.I):
            errs.append('thiếu thẻ <meta name="referrer"> bảo vệ địa chỉ nguồn khi mở liên kết ngoài')
        if re.search(r'<script[^>]+src=["\']https?://', text, re.I):
            errs.append('có <script src="http…"> nạp mã từ máy chủ ngoài')
        # Kiểm tra đồng bộ hậu tố ?v= với phiên bản trên <title> và .badge-phase
        ver_m = re.search(r'<span class="badge-phase">v([0-9.]+)</span>', text)
        if not ver_m:
            errs.append('thiếu nhãn phiên bản <span class="badge-phase">vX.Y</span>')
        else:
            ver = ver_m.group(1)
            if f'(PWA v{ver})</title>' not in text:
                errs.append(f'<title> chưa khớp phiên bản v{ver} của badge-phase')
            local_refs = re.findall(r'(?:<link[^>]+rel=["\']stylesheet["\'][^>]+href=["\']|<script[^>]+src=["\'])(\./(?:css|js)/[^"\']+)["\']', text, re.I)
            bad_refs = [r for r in local_refs if not r.endswith(f'?v={ver}')]
            if not local_refs or bad_refs:
                errs.append(f'thẻ CSS/JS cục bộ thiếu hoặc lệch hậu tố ?v={ver}: {bad_refs[:4]}')
    if CHECK_REGRESSIONS and p == 'js/storage.js':
        m = CLIENT_ID_RE.search(text)
        if m and not CLIENT_ID_OK.match(m.group(1)):
            errs.append('DEFAULT_GDRIVE_CLIENT_ID không đúng dạng Client ID công khai (…apps.googleusercontent.com)')
        if 'INLINE_TYPES' not in text:
            errs.append('thiếu bản vá mở tệp an toàn (INLINE_TYPES trong openPaperPdfInTab) — không được gỡ bỏ')
    if PRIVATE_WORDS:
        ntext = norm(text)
        ltext = text.lower()
        for raw, rx, mode, src, num in PRIVATE_WORDS:
            hay = ntext if mode == 'norm' else ltext
            mm = rx.search(hay)
            if mm:
                line = hay.count('\n', 0, mm.start()) + 1
                shown = f'từ thứ {num}' if IN_CI else f'"{raw}"'
                errs.append(f'dòng {line}: chứa từ riêng tư {shown} (trong {src})')
    return errs


# ---------------------------------------------------------------------------
# 4. NGUỒN FILE: staged / commit / thư mục
# ---------------------------------------------------------------------------
def git(*args, binary=False):
    r = subprocess.run(['git', *args], capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode('utf-8', 'replace').strip())
    return r.stdout if binary else r.stdout.decode('utf-8', 'replace')


def files_staged():
    names = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z').split('\0')
    return [(n, lambda n=n: git('show', ':' + n, binary=True)) for n in names if n]


def files_of_commit(sha):
    names = git('diff-tree', '--root', '--no-commit-id', '-r', '--name-only', '--diff-filter=ACMR', '-z', sha).split('\0')
    return [(n, lambda n=n, sha=sha: git('show', f'{sha}:{n}', binary=True)) for n in names if n]


def files_tree(root):
    out = []
    for d, dirs, fs in os.walk(root):
        dirs[:] = [x for x in dirs if x != '.git']
        for f in fs:
            full = os.path.join(d, f)
            rel = os.path.relpath(full, root).replace(os.sep, '/')
            out.append((rel, lambda full=full: open(full, 'rb').read()))
    return out


def check_commit_meta(sha):
    """Tên/email tác giả và người commit + nội dung thông điệp commit đều công khai trên GitHub."""
    errs = []
    raw = git('log', '-1', '--format=%an%x00%ae%x00%cn%x00%ce%x00%B', sha)
    an, ae, cn, ce, msg = (raw.split('\0') + [''] * 5)[:5]
    for role, email in (('tác giả', ae), ('người commit', ce)):
        email = email.strip()
        if email and not EMAIL_OK.search(email):
            errs.append(f'email {role} của commit là "{mask(email)}" — sẽ công khai trên GitHub. '
                        'Đặt: git config user.email "<id>+<tên>@users.noreply.github.com" rồi git commit --amend --reset-author')
    text = '\n'.join([an, cn, msg])
    for label, rx in SECRET_PATTERNS:
        if rx.search(text):
            errs.append(f'thông điệp/tên commit chứa {label}')
    for m in EMAIL_RE.finditer(msg):
        if not EMAIL_OK.search(m.group(0)):
            errs.append(f'thông điệp commit chứa email "{mask(m.group(0))}"')
    if PRIVATE_WORDS:
        ntext, ltext = norm(text), text.lower()
        for raw_w, rx, mode, src, num in PRIVATE_WORDS:
            if rx.search(ntext if mode == 'norm' else ltext):
                shown = f'từ thứ {num}' if IN_CI else f'"{raw_w}"'
                errs.append(f'tên/thông điệp commit chứa từ riêng tư {shown} (trong {src})')
    return errs


def run_commit(sha, where):
    """Kiểm tra một commit: siêu dữ liệu (tên, email, thông điệp) + các tệp thêm/sửa."""
    code = run(files_of_commit(sha), where)
    meta = check_commit_meta(sha)
    if meta:
        print(f'\n[Research Hub] ĐÃ CHẶN ({where}) — thông tin commit sẽ công khai trên GitHub:\n', file=sys.stderr)
        for e in dict.fromkeys(meta):
            print(f'  ✗ commit {sha[:8]}: {e}', file=sys.stderr)
        print('', file=sys.stderr)
        code = 1
    return code


def commits_for_push(stdin_text):
    zero = '0' * 40
    shas = []
    for line in stdin_text.splitlines():
        parts = line.split()
        if len(parts) != 4:
            continue
        local_ref, local_sha, remote_ref, remote_sha = parts
        if local_sha == zero:
            continue  # xóa nhánh
        rng = [local_sha, '--not', '--remotes'] if remote_sha == zero else [f'{remote_sha}..{local_sha}']
        shas += [s for s in git('rev-list', *rng).split() if s]
    return list(dict.fromkeys(shas))


def run(file_list, where):
    problems = {}
    for name, loader in file_list:
        errs = check_path(name)
        if not errs:
            try:
                errs = check_content(name, loader())
            except Exception as e:
                errs = [f'không đọc được: {e}']
        if errs:
            problems.setdefault(name, []).extend(errs)
    if problems:
        print(f'\n[Research Hub] ĐÃ CHẶN ({where}) — có nội dung không được đẩy lên GitHub:\n', file=sys.stderr)
        for name, errs in problems.items():
            for e in dict.fromkeys(errs):
                print(f'  ✗ {name}: {e}', file=sys.stderr)
        print('\n  Chỉ vỏ ứng dụng được lên GitHub: ' + ', '.join(sorted(SHELL_FILES)), file=sys.stderr)
        print('  Gỡ file khỏi commit:  git restore --staged <tên-file>', file=sys.stderr)
        print('  Lỡ commit rồi:        git reset --soft HEAD~1   (rồi gỡ file và commit lại)\n', file=sys.stderr)
        return 1
    return 0


def main(argv):
    if not argv or argv[0] in ('-h', '--help'):
        print(__doc__)
        return 0
    global CHECK_REGRESSIONS
    mode = argv[0]
    if mode in ('--pre-push', '--history'):
        CHECK_REGRESSIONS = False
    if not PRIVATE_WORDS and mode in ('--pre-push', '--history', '--tree'):
        if IN_CI or mode == '--pre-push':
            print(missing_words_message({'--pre-push': 'pre-push', '--history': 'lịch sử',
                                         '--tree': 'thư mục'}[mode]), file=sys.stderr)
            return 1
    if not PRIVATE_WORDS and mode == '--staged':
        print('[Research Hub] Cảnh báo: chưa có .git/rh-private-words.txt — commit này chưa được quét họ tên, '
              'trường, đề tài. Lần đẩy lên (pre-push) sẽ bị chặn cho tới khi có tệp này.', file=sys.stderr)
    if mode == '--staged':
        files = files_staged()
        code = run(files, 'pre-commit')
        if code == 0:
            print(f'[Research Hub] Kiểm tra vỏ ứng dụng: {len(files)} file sạch.')
        return code
    if mode == '--pre-push':
        shas = commits_for_push(sys.stdin.read())
        code = 0
        for sha in shas:
            code |= run_commit(sha, f'pre-push, commit {sha[:8]}')
        if code == 0:
            print(f'[Research Hub] Kiểm tra trước khi đẩy: {len(shas)} commit sạch.')
        return code
    if mode == '--history':
        shas = [s for s in git('rev-list', '--all').split() if s]
        code = 0
        for sha in shas:
            code |= run_commit(sha, f'lịch sử, commit {sha[:8]}')
        if code == 0:
            print(f'[Research Hub] Lịch sử: {len(shas)} commit sạch.')
        return code
    if mode == '--tree':
        root = argv[1] if len(argv) > 1 else '.'
        files = files_tree(root)
        code = run(files, f'thư mục {root}')
        if code == 0:
            print(f'[Research Hub] Thư mục {root}: {len(files)} file sạch.')
        return code
    print('Tham số không hợp lệ. Xem: python tools/check_shell.py --help', file=sys.stderr)
    return 2


if __name__ == '__main__':
    try:
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
    except Exception:
        pass
    sys.exit(main(sys.argv[1:]))
