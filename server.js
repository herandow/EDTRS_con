const express = require('express');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const crypto  = require('crypto');
const https   = require('https');
const http    = require('http');
const os      = require('os');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0'; // LAN-сценарий: доступ с рабочих мест клиники
const PASSWORD = process.env.APP_PASSWORD || '1235';
const TOKEN_TTL = 8 * 60 * 60 * 1000;
const tokens = new Map();

// Защита от перебора пароля: не более 5 неудачных попыток на IP за 15 минут
const LOGIN_MAX = 5, LOGIN_WINDOW = 15 * 60 * 1000;
const loginFails = new Map();

const pad = n => String(n).padStart(2, '0');
function lanIPs() {
  const out = new Set();
  for (const addrs of Object.values(os.networkInterfaces()))
    for (const a of addrs || [])
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.add(a.address);
  return [...out];
}

if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.json({ limit: '10kb' }));
app.use('/vendor', express.static(path.join(__dirname, 'public', 'vendor'), { maxAge: '7d', immutable: true }));
app.use(express.static(path.join(__dirname, 'public')));

/* ---------- вход по паролю с защитой от перебора ---------- */
app.post('/api/login', (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || '?';
  const now = Date.now();
  const rec = loginFails.get(ip);
  if (rec && rec.count >= LOGIN_MAX && rec.resetAt > now) {
    return res.status(429).json({ ok: false, error: 'Слишком много попыток входа. Подождите 15 минут.' });
  }
  const { password } = req.body || {};
  const a = crypto.createHash('sha256').update(String(password)).digest();
  const b = crypto.createHash('sha256').update(PASSWORD).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    const r = (rec && rec.resetAt > now) ? rec : { count: 0, resetAt: now + LOGIN_WINDOW };
    r.count++;
    loginFails.set(ip, r);
    return res.status(401).json({ ok: false, error: 'Неверный пароль' });
  }
  loginFails.delete(ip);
  const token = crypto.randomBytes(24).toString('hex');
  tokens.set(token, now + TOKEN_TTL);
  res.json({ ok: true, token });
});

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.replace(/^Bearer\s+/i, '');
  const exp = tokens.get(token);
  if (!exp || exp < Date.now()) {
    tokens.delete(token);
    return res.status(401).json({ ok: false, error: 'Требуется вход' });
  }
  next();
}

app.get('/api/ping', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

/* ---------- приём xlsx ---------- */
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, 'uploads');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const d = new Date();
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
                  `_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
    cb(null, `zrenie_${stamp}.xlsx`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/\.xlsx$/i.test(file.originalname)) cb(null, true);
    else cb(new Error('Только .xlsx'));
  }
});

app.post('/api/upload', auth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'Файл не получен' });
  const meta = {
    filename: req.file.filename,
    size: req.file.size,
    receivedAt: new Date().toISOString(),
    ip: req.ip || req.socket.remoteAddress,
    note: req.body.info || ''
  };
  fs.appendFileSync(path.join(__dirname, 'uploads', 'log.jsonl'), JSON.stringify(meta) + '\n');
  console.log(`[${meta.receivedAt}] ${meta.ip} → ${meta.filename} (${meta.size} байт)`);
  res.json({ ok: true, filename: req.file.filename });
});

app.use((err, req, res, next) => {
  if (err) return res.status(400).json({ ok: false, error: err.message });
  next();
});

/* ---------- периодическая очистка токенов и счётчиков ---------- */
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [t, exp] of tokens) if (exp < now) tokens.delete(t);
  for (const [ip, r] of loginFails) if (r.resetAt < now) loginFails.delete(ip);
}, 10 * 60 * 1000);
cleanupTimer.unref();

/* ---------- запуск: HTTPS из certs/ + HTTP-редирект на соседнем порту ---------- */
const keyPath  = process.env.HTTPS_KEY  || path.join(__dirname, 'certs', 'server.key');
const certPath = process.env.HTTPS_CERT || path.join(__dirname, 'certs', 'server.crt');
const useHttps = fs.existsSync(keyPath) && fs.existsSync(certPath);

const server = useHttps
  ? https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, app)
  : app;
let redirectServer = null;

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE'
    ? `Порт ${PORT} уже занят. Закройте другой экземпляр сервера или задайте PORT.`
    : 'Ошибка сервера: ' + e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const proto = useHttps ? 'https' : 'http';
  console.log('ОПТОГРАФ запущен (режим: локальная сеть клиники).');
  console.log('Адреса для рабочих мест:');
  lanIPs().forEach(ip => console.log(`   ${proto}://${ip}:${PORT}`));
  console.log(`   ${proto}://${os.hostname().toLowerCase()}:${PORT}`);
  console.log(`   ${proto}://localhost:${PORT}   (на самом сервере)`);
  if (useHttps) {
    console.log(`Порт ${PORT + 1}: http-адрес автоматически переадресуется на https.`);
    redirectServer = http.createServer((req, res) => {
      const host = (req.headers.host || 'localhost').split(':')[0];
      res.writeHead(301, { Location: `https://${host}:${PORT}${req.url}` });
      res.end();
    });
    redirectServer.on('error', e => console.warn('⚠ Редирект-порт не запущен:', e.message));
    redirectServer.listen(PORT + 1, HOST);
  } else {
    console.warn('⚠ ВНИМАНИЕ: сертификаты не найдены — работа по HTTP. Пароль и данные пациентов');
    console.warn('  передаются открытым текстом. Выполните: npm run setup:lan');
  }
  console.log('Остановка: Ctrl+C в этом окне или stop-server.cmd.');
});

/* ---------- корректное завершение ---------- */
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[${signal}] Остановка: завершаю текущие запросы (не более 5 с)…`);
  const force = setTimeout(() => {
    if (server.closeAllConnections) server.closeAllConnections();
    if (redirectServer && redirectServer.closeAllConnections) redirectServer.closeAllConnections();
    console.log('Сервер остановлен (по таймауту).');
    process.exit(0);
  }, 5000);
  force.unref();
  server.close(() => {
    if (redirectServer) redirectServer.close(() => {});
    clearInterval(cleanupTimer);
    console.log('Сервер остановлен. Все принятые файлы сохранены в uploads/.');
    process.exit(0);
  });
  if (server.closeIdleConnections) server.closeIdleConnections();
  if (redirectServer && redirectServer.closeIdleConnections) redirectServer.closeIdleConnections();
}
process.on('SIGINT',  () => shutdown('SIGINT'));   // Ctrl+C
process.on('SIGTERM', () => shutdown('SIGTERM'));  // taskkill / службы
process.on('SIGHUP',  () => shutdown('SIGHUP'));   // закрытие окна консоли