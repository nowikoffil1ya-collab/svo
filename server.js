const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');

const app = express();
const PORT = process.env.PORT || 3000;

const dataDir = path.join(__dirname, 'data');
const publicDir = path.join(__dirname, 'public');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'photoschool.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  branch TEXT NOT NULL,
  parent_name TEXT NOT NULL,
  parent_phone TEXT NOT NULL,
  child_name TEXT NOT NULL,
  age_group TEXT NOT NULL,
  child_age INTEGER NOT NULL,
  date TEXT NOT NULL,
  time TEXT DEFAULT '',
  comments TEXT DEFAULT '',
  manager TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS application_audits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  manager TEXT NOT NULL,
  details TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

/* ---------- Миграция существующей БД ---------- */
const appCols = db.prepare('PRAGMA table_info(applications)').all().map(c => c.name);
if (!appCols.includes('updated_by')) db.exec('ALTER TABLE applications ADD COLUMN updated_by TEXT');
if (!appCols.includes('updated_at')) db.exec('ALTER TABLE applications ADD COLUMN updated_at TEXT');
if (!appCols.includes('time')) db.exec("ALTER TABLE applications ADD COLUMN time TEXT DEFAULT ''");

db.prepare("UPDATE applications SET age_group = 'Средняя' WHERE age_group = 'Младшая'").run();

/* ---------- Два менеджера ---------- */
const SEED_MANAGERS = [
  { username: 'manager1', password: 'photo123' },
  { username: 'manager2', password: 'photo456' }
];
const findUser = db.prepare('SELECT id FROM users WHERE username = ?');
const addUser  = db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)');
for (const m of SEED_MANAGERS) {
  if (!findUser.get(m.username)) {
    addUser.run(m.username, bcrypt.hashSync(m.password, 10));
  }
}

/* ---------- Время в UTC (исправленный часовой пояс) ---------- */
function nowStr() {
  return new Date().toISOString();
}

/* ---------- Валидация и авто-группа ---------- */
const BRANCHES   = ['Некст', 'Ровесник', 'Спарта', 'Волжский'];
const TIME_SLOTS = ['10:00', '12:30', '15:00'];
const NAME_RE    = /^[А-Яа-яЁёA-Za-z\-\s]+$/;
const PHONE_RE   = /^8\d{10}$/;

function groupByAge(age) {
  const a = Number(age);
  if (!Number.isInteger(a)) return '';
  if (a >= 7 && a <= 12) return 'Средняя';
  if (a >= 13 && a <= 18) return 'Старшая';
  return '';
}

function validateApplication(b, opts = {}) {
  const e = [];
  const { branch, parentName, parentPhone, childName, childAge, date, time, comments } = b || {};

  if (!BRANCHES.includes(branch)) e.push('Некорректный филиал');
  if (typeof parentName !== 'string' || !parentName.trim() || !NAME_RE.test(parentName.trim()))
    e.push('ФИО родителя: только буквы и дефис');
  if (typeof childName !== 'string' || !childName.trim() || !NAME_RE.test(childName.trim()))
    e.push('ФИО ребенка: только буквы и дефис');
  if (typeof parentPhone !== 'string' || !PHONE_RE.test(parentPhone))
    e.push('Телефон: 11 цифр, начинается с 8 (пример: 89000000000)');

  const age = Number(childAge);
  if (!Number.isInteger(age) || age < 7 || age > 18)
    e.push('Возраст ученика должен быть от 7 до 18 лет');

  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    e.push('Некорректная дата');
  } else {
    const d = new Date(date + 'T00:00:00');
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (isNaN(d.getTime())) e.push('Некорректная дата');
    else {
      if (d.getDay() !== 0) e.push('Дата должна быть воскресеньем');
      if (!opts.allowPastDate && d < today) e.push('Дата не может быть в прошлом');
    }
  }

  if (!TIME_SLOTS.includes(time)) e.push('Выберите время: 10:00, 12:30 или 15:00');
  if (comments != null && String(comments).length > 200)
    e.push('Комментарий не более 200 символов');

  return e;
}

/* ---------- Middleware ---------- */
app.use(express.json({ limit: '5mb' }));
app.use(session({
  name: 'photoschool.sid',
  secret: process.env.SESSION_SECRET || 'change-me-to-random-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 8 * 60 * 60 * 1000 }
}));

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Требуется авторизация' });
  next();
}

/* ---------- Авторизация ---------- */
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password)
    return res.status(400).json({ error: 'Введите логин и пароль' });

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username).trim());
  if (!user || !bcrypt.compareSync(String(password), user.password_hash))
    return res.status(401).json({ error: 'Неверный логин или пароль' });

  req.session.userId = user.id;
  req.session.username = user.username;
  res.json({ ok: true, username: user.username });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/me', (req, res) => {
  if (!req.session.userId) return res.json({ loggedIn: false });
  res.json({ loggedIn: true, username: req.session.username });
});

/* ---------- Заявки ---------- */
app.get('/api/applications', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT id, branch, parent_name, parent_phone, child_name,
           age_group, child_age, date, time, comments,
           manager AS created_by, created_at,
           updated_by, updated_at
    FROM applications
    ORDER BY date ASC, time ASC, id ASC
  `).all();
  res.json(rows);
});

app.post('/api/applications', requireAuth, (req, res) => {
  const b = req.body || {};
  const errors = validateApplication(b);
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });

  const manager = req.session.username;
  const ts = nowStr();
  const age = Number(b.childAge);
  const ageGroup = groupByAge(age);

  const tx = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO applications
        (branch, parent_name, parent_phone, child_name, age_group, child_age, date, time, comments, manager, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      b.branch, b.parentName.trim(), b.parentPhone, b.childName.trim(),
      ageGroup, age, b.date, b.time, (b.comments || '').trim(), manager, ts
    );

    db.prepare(`
      INSERT INTO application_audits (application_id, action, manager, details, created_at)
      VALUES (?, 'CREATE', ?, ?, ?)
    `).run(info.lastInsertRowid, manager, `Заявка создана: ${b.date} в ${b.time} (${ageGroup}, ${age} лет)`, ts);

    return info.lastInsertRowid;
  });

  res.json({ ok: true, id: tx() });
});

app.put('/api/applications/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM applications WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Заявка не найдена' });

  const b = req.body || {};
  const allowPast = b.date === existing.date;
  const errors = validateApplication(b, { allowPastDate: allowPast });
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });

  const manager = req.session.username;
  const ts = nowStr();
  const age = Number(b.childAge);
  const ageGroup = groupByAge(age);

  const next = {
    branch: b.branch,
    parent_name: b.parentName.trim(),
    parent_phone: b.parentPhone,
    child_name: b.childName.trim(),
    age_group: ageGroup,
    child_age: age,
    date: b.date,
    time: b.time,
    comments: (b.comments || '').trim()
  };

  const labels = {
    branch: 'Филиал', parent_name: 'ФИО родителя', parent_phone: 'Телефон',
    child_name: 'ФИО ребенка', age_group: 'Группа', child_age: 'Возраст',
    date: 'Дата', time: 'Время', comments: 'Комментарий'
  };

  const changes = [];
  for (const key of Object.keys(next)) {
    if (String(existing[key] ?? '') !== String(next[key] ?? '')) {
      changes.push(`${labels[key]}: «${existing[key] ?? ''}» → «${next[key] ?? ''}»`);
    }
  }

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE applications
      SET branch = ?, parent_name = ?, parent_phone = ?, child_name = ?,
          age_group = ?, child_age = ?, date = ?, time = ?, comments = ?,
          updated_by = ?, updated_at = ?
      WHERE id = ?
    `).run(
      next.branch, next.parent_name, next.parent_phone, next.child_name,
      next.age_group, next.child_age, next.date, next.time, next.comments,
      manager, ts, id
    );

    db.prepare(`
      INSERT INTO application_audits (application_id, action, manager, details, created_at)
      VALUES (?, 'UPDATE', ?, ?, ?)
    `).run(id, manager, changes.length ? changes.join('; ') : 'Без изменений полей (пересохранение)', ts);
  });

  tx();
  res.json({ ok: true });
});

app.delete('/api/applications/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM applications WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Заявка не найдена' });

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM application_audits WHERE application_id = ?').run(id);
    db.prepare('DELETE FROM applications WHERE id = ?').run(id);
  });
  tx();
  res.json({ ok: true });
});

app.get('/api/applications/:id/audits', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const rows = db.prepare(`
    SELECT id, application_id, action, manager, details, created_at
    FROM application_audits
    WHERE application_id = ?
    ORDER BY id DESC
  `).all(id);
  res.json(rows);
});

/* ============================================================
   ЛОГОТИП
   ============================================================ */
const LOGO_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'svg'];

function findLogoFile() {
  for (const ext of LOGO_EXTS) {
    const p = path.join(dataDir, `logo.${ext}`);
    if (fs.existsSync(p)) {
      const mtime = Math.floor(fs.statSync(p).mtimeMs);
      return { source: 'upload', ext, filePath: p, url: `/logo-img?v=${mtime}` };
    }
  }
  for (const ext of LOGO_EXTS) {
    const p = path.join(publicDir, `logo.${ext}`);
    if (fs.existsSync(p)) {
      const mtime = Math.floor(fs.statSync(p).mtimeMs);
      return { source: 'public', ext, filePath: p, url: `/logo.${ext}?v=${mtime}` };
    }
  }
  return { source: 'default', ext: 'svg', filePath: null, url: '/icon.svg' };
}

function mimeByExt(ext) {
  switch (ext) {
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'webp': return 'image/webp';
    case 'svg': return 'image/svg+xml';
    default: return 'application/octet-stream';
  }
}

const DEFAULT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
<rect width="400" height="400" fill="#ffffff"/>
<circle cx="200" cy="200" r="152" fill="none" stroke="#234a73" stroke-width="7"/>
<g fill="none" stroke="#254b73" stroke-width="15" stroke-linecap="round" stroke-linejoin="round">
<line x1="124" y1="112" x2="124" y2="188"/>
<ellipse cx="124" cy="150" rx="20" ry="30" stroke-width="14"/>
<ellipse cx="180" cy="150" rx="20" ry="30"/>
<line x1="212" y1="120" x2="246" y2="120"/>
<line x1="229" y1="120" x2="229" y2="184"/>
<ellipse cx="276" cy="150" rx="20" ry="30"/>
</g>
<g fill="none" stroke-width="13" stroke-linecap="round" stroke-linejoin="round">
<g stroke="#a5ce2b">
<line x1="104" y1="218" x2="104" y2="276"/>
<line x1="120" y1="218" x2="120" y2="276"/>
<line x1="136" y1="218" x2="136" y2="276"/>
<line x1="104" y1="276" x2="136" y2="276"/>
</g>
<g stroke="#f37021">
<line x1="156" y1="218" x2="156" y2="276"/>
<line x1="176" y1="218" x2="158" y2="248"/>
<line x1="164" y1="242" x2="180" y2="276"/>
</g>
<ellipse cx="208" cy="247" rx="16" ry="28" stroke="#f7e652"/>
<g stroke="#e31e74">
<line x1="228" y1="276" x2="231" y2="224"/>
<line x1="231" y1="222" x2="248" y2="222"/>
<line x1="248" y1="222" x2="250" y2="276"/>
</g>
<g stroke="#8ed8f8">
<line x1="266" y1="276" x2="278" y2="222"/>
<line x1="290" y1="276" x2="278" y2="222"/>
<line x1="270" y1="258" x2="286" y2="258" stroke-width="12"/>
</g>
</g>
</svg>`;

app.get('/icon.svg', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('image/svg+xml').send(DEFAULT_SVG);
});

app.get('/api/logo', (req, res) => {
  const info = findLogoFile();
  res.json({ url: info.url, source: info.source, ext: info.ext });
});

app.get('/logo-img', (req, res) => {
  for (const ext of LOGO_EXTS) {
    const p = path.join(dataDir, `logo.${ext}`);
    if (fs.existsSync(p)) {
      res.setHeader('Cache-Control', 'no-cache');
      return res.type(mimeByExt(ext)).sendFile(p);
    }
  }
  res.status(404).end();
});

app.post('/api/logo', (req, res) => {
  const { dataUrl } = req.body || {};
  if (typeof dataUrl !== 'string' || !/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(dataUrl))
    return res.status(400).json({ error: 'Поддерживаются PNG, JPG, WEBP, SVG' });

  const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,(.+)$/i);
  if (!m) return res.status(400).json({ error: 'Некорректный файл' });

  const extMap = { png: 'png', jpeg: 'jpg', jpg: 'jpg', webp: 'webp', 'svg+xml': 'svg' };
  const ext = extMap[m[1].toLowerCase()] || 'png';
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2500000)
    return res.status(400).json({ error: 'Файл слишком большой (макс ~2.5 МБ)' });

  for (const oldExt of LOGO_EXTS) {
    const p = path.join(dataDir, `logo.${oldExt}`);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  fs.writeFileSync(path.join(dataDir, `logo.${ext}`), buf);
  res.json({ ok: true, ...findLogoFile() });
});

app.delete('/api/logo', (req, res) => {
  for (const oldExt of LOGO_EXTS) {
    const p = path.join(dataDir, `logo.${oldExt}`);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  res.json({ ok: true, ...findLogoFile() });
});

/* ---------- Favicon и manifest ---------- */
app.get('/favicon.ico', (req, res) => {
  const info = findLogoFile();
  if (info.filePath) {
    res.setHeader('Cache-Control', 'no-cache');
    return res.type(mimeByExt(info.ext)).sendFile(info.filePath);
  }
  res.type('image/svg+xml').send(DEFAULT_SVG);
});

app.get('/manifest.json', (req, res) => {
  const info = findLogoFile();
  const iconType =
    info.ext === 'png' ? 'image/png' :
    info.ext === 'svg' ? 'image/svg+xml' :
    info.ext === 'webp' ? 'image/webp' : 'image/jpeg';

  res.type('application/manifest+json').json({
    name: 'Фотошкола — Заявки',
    short_name: 'Фотошкола',
    description: 'Учёт заявок фотошколы',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#f4f6fb',
    theme_color: '#2f5bea',
    lang: 'ru',
    icons: [
      { src: info.url, sizes: 'any', type: iconType, purpose: 'any' },
      { src: info.url, sizes: 'any', type: iconType, purpose: 'maskable' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }
    ]
  });
});

/* ---------- Fallback PNG-иконки для PWA ---------- */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function makeSimplePng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const c = size / 2, r = size * 0.42, w = Math.max(2, size * 0.04);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const d = Math.abs(Math.hypot(x - c, y - c) - r);
      if (d <= w) {
        rgba[i] = 35; rgba[i + 1] = 74; rgba[i + 2] = 115;
      } else {
        rgba[i] = 255; rgba[i + 1] = 255; rgba[i + 2] = 255;
      }
      rgba[i + 3] = 255;
    }
  }
  return encodePNG(size, size, rgba);
}

const iconCache = {};
const getIcon = (s) => (iconCache[s] || (iconCache[s] = makeSimplePng(s)));

app.get('/icon-192.png', (req, res) => res.type('image/png').send(getIcon(192)));
app.get('/icon-512.png', (req, res) => res.type('image/png').send(getIcon(512)));
app.get('/apple-touch-icon.png', (req, res) => res.type('image/png').send(getIcon(180)));

/* ---------- Статика ---------- */
app.use(express.static(publicDir));

app.listen(PORT, () => {
  console.log(`✅ Фотошкола запущена: http://localhost:${PORT}`);
  console.log('👤 Менеджеры: manager1 / photo123, manager2 / photo456');
});