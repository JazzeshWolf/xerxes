// Opens an assembled lab page in headless Chromium, clicks every preset and prints its numbers,
// plus overflow and script errors at desktop and phone width.
//   node analysis/check-page.mjs <page.html>
// Uses the Playwright that ships in the cloud session image; set PLAYWRIGHT to override.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT || '/opt/node-tools/node_modules/playwright/index.js');
const file = path.resolve(process.argv[2]);
const wrap = file.replace(/\.html$/, '.render.html');
fs.writeFileSync(wrap, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' + fs.readFileSync(file, 'utf8') + '</body></html>');
const b = await pw.chromium.launch();
for (const w of [1400, 390]) {
  const p = await (await b.newContext({ viewport: { width: w, height: 900 } })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.route('**/fonts.googleapis.com/**', (r) => r.abort());
  await p.goto('file://' + wrap); await p.waitForTimeout(900);
  const names = await p.$$eval('#presets [data-p]', (e) => e.map((x) => x.dataset.p));
  for (const n of w === 1400 ? names : names.slice(0, 1)) {
    await p.click(`[data-p="${n}"]`); await p.waitForTimeout(300);
    const s = await p.$$eval('#stats .stat', (e) => e.slice(0, 6).map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
    console.log(`[${w}] ${n}: ${s.join(' | ').slice(0, 300)}`);
  }
  if (await p.$('#premstats')) console.log(`[${w}] premium: ${(await p.$$eval('#premstats .stat', (e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').trim()))).join(' | ').slice(0, 300)}`);
  const ov = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  console.log(`[${w}] overflow ${ov}px, script errors: ${errs.length ? errs.join('; ') : 'none'}`);
}
await b.close();
fs.unlinkSync(wrap);
