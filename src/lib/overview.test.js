import { describe, it, expect } from "vitest";
import { RANGES, overviewRange, flightRows, profitSummary, profitSeries, attentionItems } from "./overview";

const now = new Date(2026, 11, 22);
const flight = (o = {}) => ({ id: "f1", flightDate: "2026-12-10", hireUsd: 500, otherCostsUsd: 100, rateSspPerUsd: 1000, ...o });
const data = {
  cargo: [{ id: "c1", amount: 600000, flightId: "f1" }],
  tickets: [{ id: "t1", fees: 200, flightId: "f1" }],
  bookings: [{ id: "b1", total: 300, flightId: "f1" }],
};

describe("overviewRange", () => {
  it("1m", () => expect(overviewRange("1m", now)).toEqual({ start: "2026-12-01", end: "2026-12-23", prevStart: "2026-11-01", prevEnd: "2026-11-23" }));
  it("3m", () => {
    const r = overviewRange("3m", now);
    expect(r.start).toBe("2026-10-01");
    expect(r.prevStart).toBe("2026-07-01");
    expect(r.prevEnd).toBe("2026-09-23");
  });
  it("6m", () => expect(overviewRange("6m", now)).toEqual({ start: "2026-07-01", end: "2026-12-23", prevStart: "2026-01-01", prevEnd: "2026-06-23" }));
  it("1y", () => expect(overviewRange("1y", now)).toEqual({ start: "2026-01-01", end: "2026-12-23", prevStart: "2025-01-01", prevEnd: "2025-12-23" }));
  it("3m across a year boundary", () => {
    const r = overviewRange("3m", new Date(2026, 1, 10));
    expect([r.start, r.prevStart, r.prevEnd]).toEqual(["2025-12-01", "2025-09-01", "2025-11-11"]);
  });
  it("3m clamps a 31st to a short month", () => expect(overviewRange("3m", new Date(2026, 4, 31)).prevEnd).toBe("2026-03-01"));
  it("clamps previous month", () => expect(overviewRange("1m", new Date(2026, 2, 31)).prevEnd).toBe("2026-03-01"));
  it("lists ranges", () => expect(RANGES.map(r => r.id)).toEqual(["1m", "3m", "6m", "1y"]));
});

describe("flightRows", () => {
  it("rated flight", () => {
    expect(flightRows([flight()], data)[0]).toMatchObject({
      date: "2026-12-10", rated: true, cargoUsd: 600, ticketsUsd: 200, bookingsUsd: 300, incomeUsd: 1100, costsUsd: 600, profitUsd: 500,
    });
  });
  it("unrated flight", () => {
    expect(flightRows([flight({ rateSspPerUsd: null })], data)[0]).toMatchObject({
      rated: false, incomeUsd: null, profitUsd: null, cargoUsd: null, costsUsd: 600,
    });
  });
  it("rounds to cents", () => {
    const d = { cargo: [{ id: "c", amount: 1000, flightId: "f1" }] };
    expect(flightRows([flight({ rateSspPerUsd: 3 })], d)[0].cargoUsd).toBe(333.33);
  });
  it("invalid date becomes null", () => expect(flightRows([flight({ flightDate: "" })], data)[0].date).toBeNull());
});

describe("profitSummary", () => {
  const range = overviewRange("1m", now);
  const rated = flightRows([flight()], data)[0];
  const unrated = { ...flightRows([flight({ id: "f2", rateSspPerUsd: null })], {})[0] };
  it("rated plus unrated", () => {
    expect(profitSummary([rated, unrated], range)).toMatchObject({ count: 2, rated: 1, unrated: 1, incomeUsd: 1100, profitUsd: 500, costsUsd: 1200 });
  });
  it("only unrated", () => {
    const s = profitSummary([unrated], range);
    expect(s.profitUsd).toBeNull();
    expect(s.incomeUsd).toBeNull();
    expect(s.costsUsd).toBe(600);
  });
  it("none", () => expect(profitSummary([], range)).toMatchObject({ count: 0, profitUsd: 0, incomeUsd: 0 }));
  it("ignores null dates and out of range", () => {
    expect(profitSummary([{ ...rated, date: null }, { ...rated, date: "2026-11-30" }], range).count).toBe(0);
  });
  it("split", () => expect(profitSummary([rated], range).split).toEqual({ cargo: 600, tickets: 200, bookings: 300 }));
});

describe("profitSeries", () => {
  const rows = flightRows([flight(), flight({ id: "f3", flightDate: "2026-12-15" })], {});
  it("1m daily cumulative", () => {
    const s = profitSeries(rows, "1m", now);
    expect(s).toHaveLength(22);
    expect(s[0].label).toBe("1 Dec");
    expect(s[21].value).toBe(-1200);
    expect(profitSeries(flightRows([flight()], data), "1m", now)[21].value).toBe(500);
  });
  it("6m monthly", () => {
    const s = profitSeries(rows, "6m", now);
    expect(s.map(p => p.label)).toEqual(["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
    expect(s[5].value).toBe(-1200);
  });
  it("monthly buckets leave out flights dated after today", () => {
    const r = flightRows([flight({ id: "a", flightDate: "2026-12-22" }), flight({ id: "b", flightDate: "2026-12-23" })], {});
    expect(profitSeries(r, "3m", now).at(-1).value).toBe(-600);
  });
  it("ignores unrated and bad dates", () => {
    const r = flightRows([flight({ rateSspPerUsd: null }), flight({ flightDate: "x" }), flight()], data);
    expect(profitSeries(r, "1m", now).at(-1).value).toBe(500);
  });
});

describe("attentionItems", () => {
  const rowsUnrated = [{ id: "f", rated: false }];
  const full = () => ({
    rows: rowsUnrated,
    data: { cargo: [{ id: "c", flightId: null }], tickets: [], bookings: [] },
    entries: [{ kind: "Cargo", id: "c", name: "Ann", cur: "SSP", owed: 5000, date: "2026-12-01", page: "cargo" }],
    transfersSummary: { waiting: { ETB: { amount: 10, count: 1 } } },
    transfersMissing: false,
  });
  it("all four in order", () => {
    const items = attentionItems(full(), now);
    expect(items.map(i => i.id)).toEqual(["rate", "debt", "fly", "payout"]);
    expect(items[0].title).toBe("1 flight needs a rate");
    expect(items[1].title).toBe("SSP 5,000 owed by Ann");
    expect(items[1].page).toBe("cargo");
    expect(items[3].title).toBe("1 transfer waiting for payout");
  });
  it("clear", () => {
    const items = attentionItems({ rows: [], data: {}, entries: [], transfersSummary: { waiting: {} } }, now);
    expect(items).toEqual([{ id: "clear", title: "All clear", detail: "Nothing needs your attention right now.", page: null }]);
  });
  it("transfers missing", () => {
    expect(attentionItems({ ...full(), transfersMissing: true }, now).some(i => i.id === "payout")).toBe(false);
  });
  it("plural wording", () => {
    const f = full();
    f.rows = [{ rated: false }, { rated: false }];
    expect(attentionItems(f, now)[0].title).toBe("2 flights need a rate");
  });
});
