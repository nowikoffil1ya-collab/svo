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

/* ---------- Миграция ---------- */
const appCols = db.prepare('PRAGMA table_info(applications)').all().map(c => c.name);
if (!appCols.includes('updated_by')) db.exec('ALTER TABLE applications ADD COLUMN updated_by TEXT');
if (!appCols.includes('updated_at')) db.exec('ALTER TABLE applications ADD COLUMN updated_at TEXT');
if (!appCols.includes('time')) db.exec("ALTER TABLE applications ADD COLUMN time TEXT DEFAULT ''");

db.prepare("UPDATE applications SET age_group = 'Средняя' WHERE age_group = 'Младшая'").run();
db.prepare("UPDATE applications SET age_group = 'Взрослая' WHERE age_group = 'Старшая'").run();

/* ---------- Менеджеры ---------- */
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

function nowISO() {
  return new Date().toISOString();
}

/* ---------- Валидация и авто-группа ---------- */
const BRANCHES = ['Некст', 'Ровесник', 'Спарта', 'Волжский'];
const GROUPS   = ['Средняя', 'Взрослая'];
const NAME_RE  = /^[А-Яа-яЁёA-Za-z\-\s]+$/;
const PHONE_RE = /^8\d{10}$/;

function groupByAge(age) {
  const a = Number(age);
  if (!Number.isInteger(a)) return '';
  if (a >= 5 && a <= 12) return 'Средняя';
  if (a >= 13 && a <= 25) return 'Взрослая';
  return '';
}

function validateApplication(b, opts = {}) {
  const e = [];
  const { branch, parentName, parentPhone, childName, childAge, date, comments, ageGroup } = b || {};

  if (!BRANCHES.includes(branch)) e.push('Некорректный филиал');

  if (parentName != null && String(parentName).trim() !== '' && !NAME_RE.test(String(parentName).trim()))
    e.push('ФИО родителя: только буквы и дефис');
  if (childName != null && String(childName).trim() !== '' && !NAME_RE.test(String(childName).trim()))
    e.push('ФИО ребенка: только буквы и дефис');

  if (typeof parentPhone !== 'string' || !PHONE_RE.test(parentPhone))
    e.push('Телефон: 11 цифр, начинается с 8 (пример: 89000000000)');

  const age = Number(childAge);
  if (!Number.isInteger(age) || age < 5 || age > 25)
    e.push('Возраст ученика должен быть от 5 до 25 лет');

  if (ageGroup != null && String(ageGroup).trim() !== '' && !GROUPS.includes(String(ageGroup).trim()))
    e.push('Некорректная возрастная группа');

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

  if (comments != null && String(comments).length > 200)
    e.push('Комментарий не более 200 символов');

  return e;
}

/* ---------- Middleware ---------- */
app.use(express.json({ limit: '6mb' }));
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
           age_group, child_age, date, comments,
           manager AS created_by, created_at,
           updated_by, updated_at
    FROM applications
    ORDER BY date ASC, id ASC
  `).all();
  res.json(rows);
});

app.post('/api/applications', requireAuth, (req, res) => {
  const b = req.body || {};
  const errors = validateApplication(b);
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });

  const manager = req.session.username;
  const ts = nowISO();
  const age = Number(b.childAge);
  const ageGroup = GROUPS.includes(b.ageGroup) ? b.ageGroup : groupByAge(age);
  const parentName = (b.parentName || '').trim();
  const childName = (b.childName || '').trim();

  const tx = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO applications
        (branch, parent_name, parent_phone, child_name, age_group, child_age, date, comments, manager, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      b.branch,
      parentName,
      b.parentPhone,
      childName,
      ageGroup,
      age,
      b.date,
      (b.comments || '').trim(),
      manager,
      ts
    );

    db.prepare(`
      INSERT INTO application_audits (application_id, action, manager, details, created_at)
      VALUES (?, 'CREATE', ?, ?, ?)
    `).run(
      info.lastInsertRowid,
      manager,
      `Заявка создана: ${b.date} (${ageGroup}, ${age} лет)`,
      ts
    );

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
  const ts = nowISO();
  const age = Number(b.childAge);
  const ageGroup = GROUPS.includes(b.ageGroup) ? b.ageGroup : groupByAge(age);

  const next = {
    branch: b.branch,
    parent_name: (b.parentName || '').trim(),
    parent_phone: b.parentPhone,
    child_name: (b.childName || '').trim(),
    age_group: ageGroup,
    child_age: age,
    date: b.date,
    comments: (b.comments || '').trim()
  };

  const labels = {
    branch: 'Филиал',
    parent_name: 'ФИО родителя',
    parent_phone: 'Телефон',
    child_name: 'ФИО ребенка',
    age_group: 'Группа',
    child_age: 'Возраст',
    date: 'Дата',
    comments: 'Комментарий'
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
          age_group = ?, child_age = ?, date = ?, comments = ?,
          updated_by = ?, updated_at = ?
      WHERE id = ?
    `).run(
      next.branch, next.parent_name, next.parent_phone, next.child_name,
      next.age_group, next.child_age, next.date, next.comments,
      manager, ts, id
    );

    db.prepare(`
      INSERT INTO application_audits (application_id, action, manager, details, created_at)
      VALUES (?, 'UPDATE', ?, ?, ?)
    `).run(
      id,
      manager,
      changes.length ? changes.join('; ') : 'Без изменений полей (пересохранение)',
      ts
    );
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
   Логотип-баннер (фиксированный)
   ============================================================ */
const LOGO_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'svg'];

function findLogoFile() {
  for (const ext of LOGO_EXTS) {
    const p = path.join(publicDir, `banner.${ext}`);
    if (fs.existsSync(p)) {
      const mtime = Math.floor(fs.statSync(p).mtimeMs);
      return { source: 'banner', ext, filePath: p, url: `/banner.${ext}?v=${mtime}` };
    }
  }
  for (const ext of LOGO_EXTS) {
    const p = path.join(publicDir, `logo.${ext}`);
    if (fs.existsSync(p)) {
      const mtime = Math.floor(fs.statSync(p).mtimeMs);
      return { source: 'logo', ext, filePath: p, url: `/logo.${ext}?v=${mtime}` };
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

const DEFAULT_BANNER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 360">
  <rect width="1200" height="360" fill="#ffffff"/>
  <g font-family="Arial, Helvetica, sans-serif" font-weight="900" text-anchor="middle">
    <g fill="#223f8f" stroke="#223f8f" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">
      <text x="165" y="195" font-size="150">Ф</text>
      <text x="270" y="195" font-size="150">О</text>
      <text x="370" y="195" font-size="150">Т</text>
      <text x="465" y="195" font-size="150">О</text>
    </g>
    <text x="575" y="195" font-size="150" fill="#a8d672" stroke="#a8d672" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">Ш</text>
    <text x="675" y="195" font-size="150" fill="#ef7d22" stroke="#ef7d22" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">К</text>
    <text x="775" y="195" font-size="150" fill="#f9ec2b" stroke="#f9ec2b" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">О</text>
    <text x="870" y="195" font-size="150" fill="#e61779" stroke="#e61779" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">Л</text>
    <text x="965" y="195" font-size="150" fill="#8ed8f8" stroke="#8ed8f8" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">А</text>
    <text x="600" y="305" font-size="64" fill="#223f8f" stroke="#223f8f" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">ВРОО «Мир искусства»</text>
  </g>
</svg>`;

app.get('/icon.svg', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('image/svg+xml').send(DEFAULT_BANNER_SVG);
});

app.get('/api/logo', (req, res) => {
  const info = findLogoFile();
  res.json({ url: info.url, source: info.source, ext: info.ext });
});

app.post('/api/logo', (req, res) => {
  res.status(403).json({ error: 'Логотип зафиксирован и не может быть изменён' });
});
app.delete('/api/logo', (req, res) => {
  res.status(403).json({ error: 'Логотип зафиксирован и не может быть изменён' });
});

app.get('/favicon.ico', (req, res) => {
  const info = findLogoFile();
  if (info.filePath) {
    res.setHeader('Cache-Control', 'no-cache');
    return res.type(mimeByExt(info.ext)).sendFile(info.filePath);
  }
  res.type('image/svg+xml').send(DEFAULT_BANNER_SVG);
});

/* ---------- Manifest и иконки PWA ---------- */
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
    background_color: '#f4f8fc',
    theme_color: '#254b73',
    lang: 'ru',
    icons: [
      { src: info.url, sizes: 'any', type: iconType, purpose: 'any' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }
    ]
  });
});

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
  const c = size / 2, r = size * 0.42, w = Math.max(2, size * 0.045);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const d = Math.abs(Math.hypot(x - c, y - c) - r);
      if (d <= w) { rgba[i] = 37; rgba[i + 1] = 75; rgba[i + 2] = 115; }
      else { rgba[i] = 255; rgba[i + 1] = 255; rgba[i + 2] = 255; }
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