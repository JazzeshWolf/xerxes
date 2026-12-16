// ---------------------------------------------------------------------------
// NSE public option-chain API — the free, token-less fallback source.
//
// nseindia.com sits behind Akamai bot protection: a cookie-priming GET on the
// HTML page usually earns a session that the /api/* endpoints accept. From
// GitHub Actions runners this works intermittently — every helper fails soft
// (returns null) so the builder can keep last-good data instead.
//
// IV from NSE is annualized % (e.g. 12.5); OI/volume are in contracts.
// ---------------------------------------------------------------------------

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://www.nseindia.com/option-chain",
};

// A primed session is reused for a couple of minutes. A news pass now makes
// three NSE calls per name (event calendar, corporate actions, announcements)
// across ~25 names; priming before every one of them would double the request
// count against a bot-protected host for nothing. Only a successful prime is
// cached, so one bad answer doesn't poison the next two minutes.
// The in-flight promise is what's cached, so the three calls a name fires in
// parallel share one prime instead of racing three.
const COOKIE_TTL_MS = 2 * 60 * 1000;
let cookieCache = null; // { promise, at }

async function primeOnce() {
  try {
    const r = await fetch("https://www.nseindia.com/option-chain", {
      headers: { ...HEADERS, Accept: "text/html,*/*" },
      signal: AbortSignal.timeout(15000),
    });
    const cookies = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]);
    return cookies.length ? cookies.join("; ") : null;
  } catch {
    return null;
  }
}

async function primeCookies() {
  if (cookieCache && Date.now() - cookieCache.at < COOKIE_TTL_MS) return cookieCache.promise;
  const entry = { promise: primeOnce(), at: Date.now() };
  cookieCache = entry;
  const value = await entry.promise;
  if (!value && cookieCache === entry) cookieCache = null;
  return value;
}

/** GET an NSE /api path as JSON with a primed session. Throws on failure. */
async function nseJson(path) {
  const cookie = await primeCookies();
  // Since mid-Nov 2026 the /api/* endpoints hang from GitHub runners instead of
  // answering; without a timeout each call waited until the socket died. The
  // cause is kept in the message so the run log says why, not just "fetch failed".
  let res;
  try {
    res = await fetch(`https://www.nseindia.com/api/${path}`, {
      headers: cookie ? { ...HEADERS, Cookie: cookie } : HEADERS,
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    throw new Error(e?.name === "TimeoutError" ? "timeout" : `${e.message}${e.cause?.code ? ` (${e.cause.code})` : ""}`);
  }
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/**
 * Fetch the NIFTY (or BANKNIFTY) chain from NSE and normalize it to the same
 * flat shape as the Upstox path. Returns null on any failure.
 * `symbol`: "NIFTY" | "BANKNIFTY" | "FINNIFTY" …
 */
export async function fetchNseChain(symbol) {
  const cookie = await primeCookies();
  const url = `https://www.nseindia.com/api/option-chain-indices?symbol=${encodeURIComponent(symbol)}`;
  try {
    const res = await fetch(url, { headers: cookie ? { ...HEADERS, Cookie: cookie } : HEADERS });
    if (!res.ok) throw new Error(`-> ${res.status}`);
    const j = await res.json();
    const all = j?.records?.data ?? [];
    const expiries = (j?.records?.expiryDates ?? [])
      .map(nseDateToIso)
      .filter(Boolean)
      .sort();
    if (!all.length || !expiries.length) throw new Error("empty payload");
    const today = new Date().toISOString().slice(0, 10);
    const upcoming = expiries.filter((e) => e >= today);
    const expiry = upcoming[0] ?? expiries[expiries.length - 1];
    const spot = Number(j?.records?.underlyingValue) || null;
    const chain = [];
    for (const row of all) {
      if (nseDateToIso(row.expiryDate) !== expiry) continue;
      for (const [side, type] of [["CE", "CE"], ["PE", "PE"]]) {
        const o = row[side];
        if (!o) continue;
        const oi = Number(o.openInterest ?? 0) || 0;
        const ltp = Number(o.lastPrice) || null;
        if (!(ltp > 0) && !(oi > 0)) continue;
        const chg = Number(o.changeinOpenInterest);
        chain.push({
          strike: Number(row.strikePrice),
          type,
          ltp,
          iv: Number(o.impliedVolatility) > 0 ? Number(o.impliedVolatility) / 100 : null,
          oi,
          prevOi: Number.isFinite(chg) ? oi - chg : null,
          volume: Number(o.totalTradedVolume ?? 0) || 0,
          // Top of book, for parity with the Upstox mapper so a fallback
          // snapshot doesn't lose the quote gate. Note NSE's inconsistent
          // casing: `bidprice` lowercase, `askPrice` camel. Null, never 0 —
          // the gate distinguishes "no book" from "bid of zero".
          bid: posOrNull(o.bidprice ?? o.bidPrice),
          ask: posOrNull(o.askPrice ?? o.askprice),
          bidQty: posOrNull(o.bidQty),
          askQty: posOrNull(o.askQty),
          close: null, // NSE's chain payload carries no previous close per strike
          delta: null,
          theta: null,
          pop: null,
        });
      }
    }
    if (!chain.length) throw new Error("no rows for nearest expiry");
    console.log(`nse: ${symbol} chain ${chain.length} rows, expiry ${expiry}, spot ${spot}`);
    return { chain, spot, expiry, optionExpiries: upcoming };
  } catch (e) {
    console.warn(`nse chain ${symbol}: ${e.message}`);
    return null;
  }
}

/** "24-Jul-2026" -> "2026-07-24" */
/** Positive finite number, else null — an absent or zeroed quote must not read as 0. */
const posOrNull = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

function nseDateToIso(s) {
  if (!s) return null;
  const m = String(s).match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!m) return null;
  const months = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
  const mm = months[m[2]];
  return mm ? `${m[3]}-${mm}-${m[1].padStart(2, "0")}` : null;
}

/** India VIX from the NSE all-indices endpoint. Returns null on failure. */
export async function fetchNseVix() {
  const cookie = await primeCookies();
  try {
    const res = await fetch("https://www.nseindia.com/api/allIndices", {
      headers: cookie ? { ...HEADERS, Cookie: cookie } : HEADERS,
    });
    if (!res.ok) throw new Error(`-> ${res.status}`);
    const j = await res.json();
    const vix = (j?.data ?? []).find((d) => /india vix/i.test(d.index ?? d.indexSymbol ?? ""));
    const v = Number(vix?.last ?? vix?.lastPrice);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch (e) {
    console.warn(`nse vix: ${e.message}`);
    return null;
  }
}

// Yahoo Finance v8 chart API — keyless daily history (server-side only).
// Used for index/VIX history when Upstox is unavailable. ^NSEI / ^INDIAVIX.
export async function yahooHistory(symbol, range = "1y") {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/124.0" } });
    if (!res.ok) throw new Error(`-> ${res.status}`);
    const j = await res.json();
    const r = j?.chart?.result?.[0];
    const ts = r?.timestamp ?? [];
    const closes = r?.indicators?.quote?.[0]?.close ?? [];
    const out = [];
    for (let i = 0; i < ts.length; i++) {
      const v = closes[i];
      if (Number.isFinite(v) && v > 0) out.push({ t: new Date(ts[i] * 1000).toISOString().slice(0, 10), v });
    }
    return out;
  } catch (e) {
    console.warn(`yahoo ${symbol}: ${e.message}`);
    return [];
  }
}

/**
 * Upcoming corporate events for one symbol from NSE's event calendar —
 * board meetings, results, dividends, with EXACT dates, which none of the other
 * sources can give. Behind the same Akamai protection as the chain endpoints and
 * about as reliable from a runner, so it fails soft and is treated as one of
 * several event sources rather than the truth.
 *
 * Returns `null` when the request FAILED (403, network, a bot-wall page that
 * isn't a JSON array) and `[]` only when NSE answered with nothing upcoming.
 * The difference is load-bearing: on 9 Nov the calendar 403'd for KALYANKJIL
 * while the other NSE calls worked, the failure read as "no events", the build
 * dropped the known results date for 10 Nov, and three premium cards went out
 * on a stock reporting the next day. The caller carries the previous dates
 * forward on `null`.
 */
export async function fetchEventCalendar(symbol) {
  try {
    const rows = await nseJson(`event-calendar?symbol=${encodeURIComponent(symbol)}`);
    if (!Array.isArray(rows)) throw new Error("not an event list");
    // NSE returns the company's ENTIRE event history — SBIN's list runs back to
    // 2005, ~90 entries. Only what's ahead of us (plus the last week, since a
    // result that just landed still explains today's move) is worth keeping;
    // storing the rest would bloat every per-stock file and bury the next event.
    const from = Date.now() - 7 * 86400000;
    const out = [];
    for (const r of rows) {
      // NSE returns dd-MMM-yyyy; purpose is free text ("Quarterly Results").
      const raw = String(r?.date ?? r?.eventDate ?? "").trim();
      const d = raw ? new Date(raw) : null;
      const date = d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
      const purpose = String(r?.purpose ?? r?.subject ?? "").trim();
      if (!purpose || !date) continue;
      if (Date.parse(`${date}T00:00:00Z`) < from) continue;
      out.push({
        kind: /result/i.test(purpose) ? "Results" : /board/i.test(purpose) ? "Board meeting" : purpose.slice(0, 40),
        title: purpose,
        date,
        approx: false,
        source: "nse",
      });
    }
    out.sort((a, b) => (a.date < b.date ? -1 : 1));
    return out.slice(0, 6);
  } catch (e) {
    console.warn(`nse event calendar ${symbol}: ${e.message}`);
    return null;
  }
}

/** dd-mm-yyyy, the format NSE's announcement filters take. */
const ddmmyyyy = (ms) => {
  const d = new Date(ms);
  return `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;
};

/**
 * Raw corporate actions (dividends, bonus, splits, buybacks, rights) with their
 * ex/record dates. Returned unparsed — `parseCorporateActions` in
 * stock-news.mjs turns them into events, and is what the tests pin. Fails soft
 * to [] like every other NSE helper.
 */
export async function fetchCorporateActions(symbol) {
  try {
    const rows = await nseJson(`corporates-corporateActions?index=equities&symbol=${encodeURIComponent(symbol)}`);
    return Array.isArray(rows) ? rows : Array.isArray(rows?.data) ? rows.data : [];
  } catch (e) {
    console.warn(`nse corporate actions ${symbol}: ${e.message}`);
    return [];
  }
}

/**
 * Raw exchange filings for the last `days` days — con-call schedules,
 * shareholder-meeting notices, board outcomes, order wins. This is the primary
 * source the headlines are written from, and often lands first. Parsed by
 * `parseAnnouncements` in stock-news.mjs.
 */
export async function fetchAnnouncements(symbol, days = 21, now = Date.now()) {
  const q =
    `corporate-announcements?index=equities&symbol=${encodeURIComponent(symbol)}` +
    `&from_date=${ddmmyyyy(now - days * 86400000)}&to_date=${ddmmyyyy(now)}`;
  try {
    const rows = await nseJson(q);
    return Array.isArray(rows) ? rows : Array.isArray(rows?.data) ? rows.data : [];
  } catch (e) {
    console.warn(`nse announcements ${symbol}: ${e.message}`);
    return [];
  }
}
