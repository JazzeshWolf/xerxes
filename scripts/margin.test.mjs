import { describe, it, expect, vi, afterEach } from "vitest";
import { parseMargin, optionKeyIndex, optionKeyOf, shortMargins } from "./upstox.mjs";
import { premiumFromCandidate, premiumCaption } from "./premium.mjs";

describe("parseMargin", () => {
  it("reads the per-instrument total, span and exposure", () => {
    const j = { status: "success", data: { margins: [{ total_margin: 101012.4, span_margin: 88000, exposure_margin: 13012.4 }], required_margin: 101012.4 } };
    expect(parseMargin(j)).toEqual({ total: 101012, span: 88000, exposure: 13012.4 });
  });
  it("falls back to required_margin, and is null with no usable total", () => {
    expect(parseMargin({ data: { margins: [], required_margin: 5000 } })).toEqual({ total: 5000, span: null, exposure: null });
    expect(parseMargin({ data: { margins: [{ total_margin: 0 }] } })).toBeNull();
    expect(parseMargin(null)).toBeNull();
  });
});

describe("optionKeyIndex", () => {
  it("indexes NSE_FO option contracts by symbol|expiry|strike|type", () => {
    const inst = [
      { segment: "NSE_FO", instrument_type: "CE", asset_symbol: "WAAREEENER", expiry: Date.UTC(2026, 11, 29), strike_price: 2240, lot_size: 175, instrument_key: "NSE_FO|1" },
      { segment: "NSE_FO", instrument_type: "FUT", asset_symbol: "WAAREEENER", expiry: Date.UTC(2026, 11, 29), instrument_key: "NSE_FO|2" },
      { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "WAAREEENER", instrument_key: "NSE_EQ|3" },
    ];
    const m = optionKeyIndex(inst);
    expect(m.size).toBe(1);
    expect(m.get(optionKeyOf("WAAREEENER", "2026-12-29", 2240, "CE"))).toEqual({ key: "NSE_FO|1", lot: 175 });
  });
});

describe("shortMargins", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("sells one lot per request and aligns answers with the input", async () => {
    const bodies = [];
    vi.stubGlobal("fetch", async (_u, o) => {
      const b = JSON.parse(o.body); bodies.push(b);
      return new Response(JSON.stringify({ data: { margins: [{ total_margin: b.instruments[0].quantity * 100 }] } }), { status: 200 });
    });
    const out = await shortMargins("t", [{ key: "A", qty: 175 }, { key: null, qty: 10 }, { key: "B", qty: 50 }]);
    expect(out.map((m) => m?.total ?? null)).toEqual([17500, null, 5000]);
    expect(bodies.every((b) => b.instruments.length === 1 && b.instruments[0].transaction_type === "SELL" && b.instruments[0].product === "D")).toBe(true);
  });
  it("stops after a 401/403 instead of hammering the endpoint", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => { calls++; return new Response("forbidden", { status: 403 }); });
    const out = await shortMargins("t", Array.from({ length: 30 }, (_, i) => ({ key: `K${i}`, qty: 1 })), { concurrency: 1 });
    expect(out.every((m) => m === null)).toBe(true);
    expect(calls).toBe(1);
  });
});

describe("premium card with real margin", () => {
  const c = { symbol: "WAAREEENER", strike: 2240, type: "CE", expiry: "2026-12-29", dte: 11, ltp: 11.4, creditPerLot: 1995,
    distancePct: 7, conviction: 67, pProfit: 0.92, cushionSigmaF: 1.34 };
  it("reports the return on real margin beside the estimate", () => {
    const p = premiumFromCandidate({ ...c, margin: 101000 }, { lot: 175, spot: 2093.7 });
    expect(p.rom).toBeCloseTo(3.63, 1);
    expect(p.romReal).toBeCloseTo(1.98, 2);
    expect(premiumCaption(p)).toContain("ROM 2.0% on ₹1.01L margin (est. 3.6%)");
  });
  it("labels the proxy as an estimate when no margin was fetched", () => {
    const p = premiumFromCandidate(c, { lot: 175, spot: 2093.7 });
    expect(p.romReal).toBeNull();
    expect(premiumCaption(p)).toContain("ROM 3.6% (est.)");
  });
});

import { pickIndex } from "./upstox.mjs";
import { collectStocks } from "./alerts.mjs";

describe("lot per expiry (NSE revises lots per series)", () => {
  const D = (m, d) => Date.UTC(2026 + (m > 11 ? 1 : 0), m % 12, d);
  // Listed far month FIRST, as the master may order it: the old code took that lot for every expiry.
  const inst = [
    { segment: "NSE_FO", instrument_type: "CE", asset_symbol: "PFC", expiry: D(12, 25), strike_price: 350, lot_size: 1525, instrument_key: "k1" },
    { segment: "NSE_FO", instrument_type: "CE", asset_symbol: "PFC", expiry: D(11, 29), strike_price: 330, lot_size: 1300, instrument_key: "k2" },
    { segment: "NSE_FO", instrument_type: "FUT", asset_symbol: "PFC", expiry: D(11, 29), lot_size: 1300, instrument_key: "k3" },
  ];
  it("pickIndex returns each expiry's lot and the NEAREST expiry's as lotSize", () => {
    const p = pickIndex(inst, "PFC", "NSE_FO", "2026-12-18");
    expect(p.lotByExpiry).toEqual({ "2027-01-25": 1525, "2026-12-29": 1300 });
    expect(p.lotSize).toBe(1300);
  });
  it("alerts price a contract on its own expiry's lot", () => {
    const file = { index: "PFC", name: "PFC", lotSize: 1300, asOf: "2026-12-18T09:00:00Z", spot: { price: 311 },
      expiries: {
        "2026-12-29": { date: "2026-12-29", dte: 11, lotSize: 1300, candidates: [{ strike: 330, type: "CE", conviction: 60, ltp: 1.25 }] },
        "2027-01-25": { date: "2027-01-25", dte: 38, lotSize: 1525, candidates: [{ strike: 350, type: "CE", conviction: 80, ltp: 3 }] },
      } };
    const cands = { expiries: [{ slot: "next", candidates: [
      { symbol: "PFC", name: "PFC", expiry: "2027-01-25", dte: 38, strike: 350, type: "CE", conviction: 80, ltp: 3, lot: 1525, creditPerLot: 4575 },
    ] }] };
    const { rows } = collectStocks(cands, { PFC: file });
    const get = (e, k) => [...rows.values()].find((r) => r.expiry === e && r.strike === k);
    expect(get("2026-12-29", 330)).toMatchObject({ lot: 1300, credit: 1625 });
    expect(get("2027-01-25", 350)).toMatchObject({ lot: 1525, credit: 4575 });
  });
});
