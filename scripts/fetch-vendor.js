/* Скачивает Chart.js, ExcelJS и шрифты в public/vendor/ для полностью локальной работы.
   Запускается автоматически после npm install. При отсутствии сети не роняет установку —
   приложение продолжит работать через CDN-резерв (onerror в index.html). */
const fs   = require('node:fs/promises');
const path = require('node:path');

const VENDOR = path.join(__dirname, '..', 'public', 'vendor');
const FORCE  = process.argv.includes('--force');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const LIBS = [
  { url: 'https://cdn.jsdelivr.net/npm/chart.js@4.4.3/dist/chart.umd.js',   file: 'chart.umd.js' },
  { url: 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js',  file: 'exceljs.min.js' }
];
const FONTS_URL = 'https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Manrope:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700&display=swap';

const exists = async p => { try { await fs.access(p); return true; } catch { return false; } };

async function fetchBuffer(url, headers = {}) {
  let last;
  for (let i = 1; i <= 3; i++) {
    try {
      const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) { last = e; await new Promise(r => setTimeout(r, 700 * i)); }
  }
  throw last;
}

async function main() {
  await fs.mkdir(path.join(VENDOR, 'fonts'), { recursive: true });
  const errors = [];

  for (const lib of LIBS) {
    const dest = path.join(VENDOR, lib.file);
    if (!FORCE && await exists(dest)) { console.log('✔ уже есть:', lib.file); continue; }
    try {
      await fs.writeFile(dest, await fetchBuffer(lib.url));
      console.log('✔ скачано:', lib.file);
    } catch (e) { errors.push(lib.file + ': ' + e.message); }
  }

  const cssPath = path.join(VENDOR, 'fonts.css');
  if (FORCE || !(await exists(cssPath))) {
    try {
      let css = (await fetchBuffer(FONTS_URL, { 'User-Agent': UA })).toString('utf8');
      const urls = [...new Set(css.match(/https:\/\/fonts\.gstatic\.com\/[^)\s'"]+/g) || [])];
      const results = await Promise.all(urls.map(async url => {
        const name = new URL(url).pathname.split('/').pop();
        const dest = path.join(VENDOR, 'fonts', name);
        try {
          if (FORCE || !(await exists(dest))) await fs.writeFile(dest, await fetchBuffer(url));
          return { url, name };
        } catch (e) { errors.push(name + ': ' + e.message); return null; }
      }));
      for (const r of results) if (r) css = css.split(r.url).join('fonts/' + r.name);
      await fs.writeFile(cssPath, css);
      console.log(`✔ шрифты: ${results.filter(Boolean).length}/${urls.length} файлов + fonts.css`);
    } catch (e) { errors.push('fonts.css: ' + e.message); }
  } else console.log('✔ уже есть: fonts.css');

  if (errors.length) {
    console.warn('\n⚠ Не всё удалось скачать (приложение использует CDN-резерв):');
    errors.forEach(e => console.warn('  •', e));
    console.warn('Повторить загрузку: npm run vendor');
  } else {
    console.log('\nГотово: все библиотеки и шрифты хранятся локально в public/vendor.');
  }
}

main().catch(e => console.warn('⚠ vendor:', e.message, '— приложение использует CDN-резерв.'));