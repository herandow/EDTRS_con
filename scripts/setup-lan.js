/* Локальный удостоверяющий центр (CA) + сертификат сервера для HTTPS в сети клиники.
   Запускается автоматически при npm install. Повторный запуск обновляет сертификат
   сервера (например, при смене IP), но НЕ трогает ca.crt — рабочим местам не нужно
   ничего переустанавливать. Внешние утилиты не требуются. */
const forge  = require('node-forge');
const os     = require('os');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, '..', 'certs');
const p   = f => path.join(DIR, f);
const DAY = 86400000;
const serial = () => '00' + crypto.randomBytes(8).toString('hex');

function lanIPs() {
  const out = new Set();
  for (const addrs of Object.values(os.networkInterfaces()))
    for (const a of addrs || [])
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.add(a.address);
  return [...out];
}

function loadOrCreateCA() {
  if (fs.existsSync(p('ca.crt')) && fs.existsSync(p('ca.key'))) {
    return {
      cert: forge.pki.certificateFromPem(fs.readFileSync(p('ca.crt'), 'utf8')),
      key:  forge.pki.privateKeyFromPem(fs.readFileSync(p('ca.key'), 'utf8'))
    };
  }
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * DAY);
  const attrs = [
    { name: 'commonName', value: 'Optograf Clinic CA' },
    { name: 'organizationName', value: 'Optograf' }
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true }
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  fs.writeFileSync(p('ca.crt'), forge.pki.certificateToPem(cert));
  fs.writeFileSync(p('ca.key'), forge.pki.privateKeyToPem(keys.privateKey));
  console.log('✔ Создан локальный удостоверяющий центр: certs/ca.crt');
  return { cert, key: keys.privateKey };
}

function makeServerCert(ca, ips) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - DAY);
  cert.validity.notAfter  = new Date(Date.now() + 825 * DAY);
  cert.setSubject([{ name: 'commonName', value: 'optograf-server' }]);
  cert.setIssuer(ca.cert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [
      { type: 2, value: 'localhost' },
      { type: 2, value: os.hostname().toLowerCase() },
      { type: 7, ip: '127.0.0.1' },
      ...ips.map(ip => ({ type: 7, ip }))
    ] }
  ]);
  cert.sign(ca.key, forge.md.sha256.create());
  fs.writeFileSync(p('server.crt'), forge.pki.certificateToPem(cert));
  fs.writeFileSync(p('server.key'), forge.pki.privateKeyToPem(keys.privateKey));
}

function main() {
  fs.mkdirSync(DIR, { recursive: true });
  const ips  = lanIPs();
  const ca   = loadOrCreateCA();
  makeServerCert(ca, ips);
  const host = os.hostname().toLowerCase();
  const urls = [...ips.map(ip => `https://${ip}:3000`), `https://${host}:3000`, 'https://localhost:3000'];
  fs.writeFileSync(p('instructions.txt'), [
    'ОПТОГРАФ — подключение рабочих мест',
    '',
    'Адрес сервера (открывать в браузере):',
    ...urls.map(u => '  ' + u),
    '',
    'Чтобы браузер доверял серверу, на КАЖДОМ рабочем компьютере один раз:',
    '  1) скопируйте в одну папку файлы ca.crt (из certs) и install-ca.cmd (из scripts),',
    '  2) запустите install-ca.cmd (потребуются права администратора),',
    '  3) перезапустите браузер.',
    '',
    'Файл ca.key никому не передавайте — это секретный ключ удостоверяющего центра.',
    ''
  ].join('\r\n'));
  console.log('✔ Сертификат сервера создан. Адреса для рабочих мест:');
  urls.forEach(u => console.log('   ' + u));
  console.log('✔ Инструкция: certs/instructions.txt');
}

try { main(); }
catch (e) { console.warn('⚠ Не удалось создать сертификаты:', e.message, '— сервер запустится по HTTP.'); }