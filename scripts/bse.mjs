// ---------------------------------------------------------------------------
// BSE forthcoming results — the results-date source that works from CI.
//
// NSE's /api/* endpoints stopped answering GitHub runners around mid-Nov 2026:
// the HTML pages still load, but every event-calendar call hangs until it is
// killed (measured 16 Dec: 20 s timeout on SBIN and RVNL, while BSE answered
// in 0.5 s). From then on almost no exact results dates reached the build and
// the "skip known results" rule ran mostly on news headlines.
//
// BSE publishes one list of every company's upcoming results meetings, so a
// single call per run covers the whole universe. Stocks are matched by ISIN —
// the NSE cash-equity instrument key is `NSE_EQ|<ISIN>`, and BSE's scrip list
// carries the ISIN of every scrip — so there is no name matching to get wrong.
// Every helper fails soft: null on failure, never an empty "no results" answer,
// because a failed fetch must never read as "nothing scheduled".
// ---------------------------------------------------------------------------

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.bseindia.com/",
  Origin: "https://www.bseindia.com",
};
const API = "https://api.bseindia.com/BseIndiaAPI/api";

async function bseJson(path, timeoutMs) {
  const res = await fetch(`${API}/${path}`, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** Upcoming results meetings for every BSE company: [{ scrip_Code, short_name, Long_Name, meeting_date }]. */
export async function fetchForthcomingResults() {
  try {
    const rows = await bseJson("Corpforthresults/w", 20000);
    const list = Array.isArray(rows) ? rows : Array.isArray(rows?.Table) ? rows.Table : null;
    if (!list) throw new Error("not a list");
    return list;
  } catch (e) {
    console.warn(`bse forthcoming results: ${e.message}`);
    return null;
  }
}

/** Every active BSE equity scrip: [{ SCRIP_CD, ISIN_NUMBER, scrip_id, ... }] (~5,000 rows, ~1.8 MB). */
export async function fetchScripList() {
  try {
    const rows = await bseJson("ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active", 45000);
    if (!Array.isArray(rows) || !rows.length) throw new Error("empty scrip list");
    return rows;
  } catch (e) {
    console.warn(`bse scrip list: ${e.message}`);
    return null;
  }
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** "16 Dec 2026" (also "16-Dec-2026", "16/12/2026") -> "2026-12-16", or null. */
export function parseBseDate(s) {
  const t = String(s ?? "").trim();
  let m = /^(\d{1,2})[\s\-/]([A-Za-z]{3})[A-Za-z]*[\s\-/](\d{4})$/.exec(t);
  if (m && MONTHS[m[2].toLowerCase()] != null) return iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = /^(\d{1,2})[\-/](\d{1,2})[\-/](\d{4})$/.exec(t);
  if (m) return iso(+m[3], +m[2] - 1, +m[1]);
  return null;
}
function iso(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
}

/**
 * Results events per NSE symbol. `equityKeys` is { SYMBOL: "NSE_EQ|<ISIN>" } from
 * the instrument master. Pure — the tests pin it.
 * @returns {Record<string, {kind,title,date,approx,source}[]>}
 */
export function resultsBySymbol(forthcoming, scrips, equityKeys) {
  const isinByCode = new Map();
  for (const s of scrips ?? []) {
    const code = String(s?.SCRIP_CD ?? "").trim(), isin = String(s?.ISIN_NUMBER ?? "").trim().toUpperCase();
    if (code && isin) isinByCode.set(code, isin);
  }
  const symByIsin = new Map();
  for (const [sym, key] of Object.entries(equityKeys ?? {})) {
    const isin = String(key ?? "").split("|")[1]?.trim().toUpperCase();
    if (isin) symByIsin.set(isin, sym);
  }
  const out = {};
  for (const r of forthcoming ?? []) {
    const sym = symByIsin.get(isinByCode.get(String(r?.scrip_Code ?? r?.scrip_code ?? "").trim()));
    const date = parseBseDate(r?.meeting_date ?? r?.Meeting_Date);
    if (!sym || !date) continue;
    (out[sym] ??= []).push({ kind: "Results", title: "Financial Results (BSE board meeting)", date, approx: false, source: "bse" });
  }
  for (const k of Object.keys(out)) out[k] = [...new Map(out[k].map((e) => [e.date, e])).values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  return out;
}

/** One call per run: { ok, bySymbol, dates } — ok false means BSE did not answer. */
export async function loadBseResults(equityKeys) {
  const [forthcoming, scrips] = await Promise.all([fetchForthcomingResults(), fetchScripList()]);
  if (!forthcoming || !scrips) return { ok: false, bySymbol: {}, dates: 0 };
  const bySymbol = resultsBySymbol(forthcoming, scrips, equityKeys);
  return { ok: true, bySymbol, dates: Object.values(bySymbol).reduce((a, v) => a + v.length, 0), listed: forthcoming.length };
}
