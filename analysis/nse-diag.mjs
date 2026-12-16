// Temporary diagnostic: why do NSE calls fail from GitHub runners, and is BSE a usable fallback?
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const why = (e) => `${e.message}${e.cause ? ' | cause: ' + (e.cause.code || '') + ' ' + (e.cause.message || '') : ''}`;
async function tryFetch(label, url, headers) {
  const t = Date.now();
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    const body = await r.text();
    console.log(`${label}: HTTP ${r.status} ${body.length}B ${Date.now() - t}ms set-cookie ${(r.headers.getSetCookie?.() || []).length} | ${body.slice(0, 160).replace(/\s+/g, ' ')}`);
    return { r, body };
  } catch (e) { console.log(`${label}: FAILED ${Date.now() - t}ms — ${why(e)}`); return null; }
}
console.log('== NSE');
const p = await tryFetch('nse prime /option-chain', 'https://www.nseindia.com/option-chain', { 'User-Agent': UA, Accept: 'text/html,*/*', 'Accept-Language': 'en-US,en;q=0.9' });
await tryFetch('nse home /', 'https://www.nseindia.com/', { 'User-Agent': UA, Accept: 'text/html,*/*' });
const cookie = p?.r ? (p.r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ') : '';
for (const s of ['SBIN', 'RVNL'])
  await tryFetch(`nse event-calendar ${s}`, `https://www.nseindia.com/api/event-calendar?symbol=${s}`, { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', Referer: 'https://www.nseindia.com/option-chain', ...(cookie ? { Cookie: cookie } : {}) });
console.log('\n== BSE');
const BH = { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', Referer: 'https://www.bseindia.com/', Origin: 'https://www.bseindia.com' };
const fr = await tryFetch('bse forthcoming results', 'https://api.bseindia.com/BseIndiaAPI/api/Corpforthresults/w', BH);
if (fr) { try { const j = JSON.parse(fr.body); const a = Array.isArray(j) ? j : j.Table || j.data || []; console.log('  rows', a.length, 'keys', Object.keys(a[0] || {}).join(','), '| sample', JSON.stringify(a.slice(0, 2))); } catch (e) { console.log('  not json'); } }
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const now = new Date(), past = new Date(Date.now() - 3 * 864e5), fut = new Date(Date.now() + 45 * 864e5);
const bm = await tryFetch('bse board meetings', `https://api.bseindia.com/BseIndiaAPI/api/BoardMeeting/w?scripcode=&fromdate=${ymd(now)}&todate=${ymd(fut)}&purposecode=&industry=&segment=0`, BH);
if (bm) { try { const j = JSON.parse(bm.body); const a = Array.isArray(j) ? j : j.Table || []; console.log('  rows', a.length, 'keys', Object.keys(a[0] || {}).join(','), '| sample', JSON.stringify(a.slice(0, 2))); } catch { console.log('  not json'); } }
const sl = await tryFetch('bse scrip list', 'https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active', BH);
if (sl) { try { const a = JSON.parse(sl.body); console.log('  rows', a.length, 'keys', Object.keys(a[0] || {}).join(','), '| sample', JSON.stringify(a.slice(0, 2))); } catch { console.log('  not json'); } }
await tryFetch('bse announcements', `https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=1&strCat=-1&strPrevDate=${ymd(past)}&strScrip=&strSearch=P&strToDate=${ymd(now)}&strType=C&subcategory=-1`, BH);
