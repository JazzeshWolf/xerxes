import { describe, it, expect } from "vitest";
import { parseBseDate, resultsBySymbol } from "./bse.mjs";
import { mergeEvents, carryBseEvents, nextResults } from "./stock-news.mjs";

// Shapes captured from GitHub Actions on 16 Dec 2026 (BSE answered in ~0.5 s).
const FORTHCOMING = [
  { scrip_Code: "544348", short_name: "GBLOGISTIC", Long_Name: "GB Logistics Commerce Ltd", meeting_date: "16 Dec 2026", URL: "x" },
  { scrip_Code: "543257", short_name: "IRFC", Long_Name: "Indian Railway Finance Corporation Ltd", meeting_date: "05 Jan 2027", URL: "x" },
  { scrip_Code: "543257", short_name: "IRFC", Long_Name: "Indian Railway Finance Corporation Ltd", meeting_date: "05 Jan 2027", URL: "x" },
  { scrip_Code: "542649", short_name: "RVNL", Long_Name: "Rail Vikas Nigam Ltd", meeting_date: "not a date", URL: "x" },
];
const SCRIPS = [
  { SCRIP_CD: "500002", ISIN_NUMBER: "INE117A01022", scrip_id: "ABB" },
  { SCRIP_CD: "543257", ISIN_NUMBER: "INE053F01010", scrip_id: "IRFC" },
  { SCRIP_CD: "542649", ISIN_NUMBER: "INE415G01027", scrip_id: "RVNL" },
  { SCRIP_CD: "544348", ISIN_NUMBER: "INE0ABC01011", scrip_id: "GBLOGISTIC" },
];
const KEYS = { IRFC: "NSE_EQ|INE053F01010", RVNL: "NSE_EQ|INE415G01027", ABB: "NSE_EQ|INE117A01022" };

describe("parseBseDate", () => {
  it("reads BSE's formats and rejects junk", () => {
    expect(parseBseDate("16 Dec 2026")).toBe("2026-12-16");
    expect(parseBseDate("05-Jan-2027")).toBe("2027-01-05");
    expect(parseBseDate("05/01/2027")).toBe("2027-01-05");
    expect(parseBseDate("31 Feb 2027")).toBeNull();
    expect(parseBseDate("")).toBeNull();
    expect(parseBseDate(undefined)).toBeNull();
  });
});

describe("resultsBySymbol", () => {
  it("matches BSE scrips to our NSE symbols by ISIN only", () => {
    const out = resultsBySymbol(FORTHCOMING, SCRIPS, KEYS);
    // GBLOGISTIC is not one of ours; RVNL's row has no usable date; IRFC's duplicate collapses.
    expect(Object.keys(out)).toEqual(["IRFC"]);
    expect(out.IRFC).toEqual([{ kind: "Results", title: "Financial Results (BSE board meeting)", date: "2027-01-05", approx: false, source: "bse" }]);
  });
  it("is empty, not an error, when inputs are missing", () => {
    expect(resultsBySymbol(null, null, null)).toEqual({});
  });
});

describe("BSE dates in the results rules", () => {
  it("counts for nextResults, so the premium gate and the screener marker see it", () => {
    const ev = resultsBySymbol(FORTHCOMING, SCRIPS, KEYS).IRFC;
    expect(nextResults(mergeEvents(ev), "2026-12-16", "2026-12-29")).toBeNull();
    expect(nextResults(mergeEvents(ev), "2026-12-16", "2027-01-25")).toBe("2027-01-05");
  });
  it("ranks with NSE over a news-derived date for the same day", () => {
    const news = { kind: "Results", title: "headline", date: "2027-01-05", approx: true, source: "news" };
    const bse = { kind: "Results", title: "BSE", date: "2027-01-05", approx: false, source: "bse" };
    expect(mergeEvents([news], [bse])).toEqual([bse]);
  });
  it("carries a known BSE date forward on a run where BSE fails or drops it", () => {
    const prev = [
      { kind: "Results", date: "2027-01-05", source: "bse" },
      { kind: "Results", date: "2027-01-07", source: "news" },
      { kind: "Event priced in", date: "2026-12-29", source: "options" },
    ];
    expect(carryBseEvents(prev)).toEqual([prev[0]]);
    expect(carryBseEvents(undefined)).toEqual([]);
  });
});
