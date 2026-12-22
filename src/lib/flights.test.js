import { describe, it, expect } from "vitest";
import { flightFromDB, flightToDB, validRate, flightLoad, loadCandidates, unflown, flightProfit } from "./flights";

const flight = { id: "FLT-1", flightDate: "2026-12-20", hireUsd: 400, otherCostsUsd: 50, rateSspPerUsd: 1000 };
const load = {
  cargo: [{ id: "c1", amount: 300000, amountPaid: 100000 }],
  tickets: [{ id: "t1", fees: 100 }],
  bookings: [{ id: "b1", total: 200 }],
};

describe("flightProfit", () => {
  it("computes profit with a rate", () => {
    const P = flightProfit(flight, load);
    expect(P.cargoUsd).toBe(300);
    expect(P.incomeUsd).toBe(600);
    expect(P.costsUsd).toBe(450);
    expect(P.profitUsd).toBe(150);
    expect(P.cargoSsp).toEqual({ billed: 300000, collected: 100000, owed: 200000 });
    expect(P.travelUsd).toEqual({ billed: 300, collected: 300, owed: 0 });
    expect(P.counts).toEqual({ cargo: 1, tickets: 1, bookings: 1 });
  });
  it.each([null, 0, -5, "abc", undefined])("no usable rate %s", r => {
    const P = flightProfit({ ...flight, rateSspPerUsd: r }, load);
    expect(P.rate).toBeNull();
    expect(P.cargoUsd).toBeNull();
    expect(P.incomeUsd).toBeNull();
    expect(P.profitUsd).toBeNull();
    expect(P.costsUsd).toBe(450);
    expect(P.cargoSsp.billed).toBe(300000);
  });
  it("never produces NaN", () => {
    const P = flightProfit({ ...flight, hireUsd: "x", otherCostsUsd: undefined }, {
      cargo: [{ amount: "abc", amountPaid: "zz" }], tickets: [{ fees: undefined }], bookings: [{ total: "q", amountPaid: "" }],
    });
    const s = JSON.stringify(P);
    expect(s).not.toMatch(/NaN|Infinity/);
    expect(P.profitUsd).toBe(0);
  });
});

describe("validRate", () => {
  it("accepts numbers and numeric strings", () => {
    expect(validRate(1000)).toBe(1000);
    expect(validRate("1000")).toBe(1000);
    expect(validRate("")).toBeNull();
    expect(validRate(0)).toBeNull();
    expect(validRate(Infinity)).toBeNull();
  });
});

describe("candidates", () => {
  const data = {
    cargo: [
      { id: "a", flightId: "FLT-2", receivingDate: "2026-12-01" },
      { id: "b", flightId: "FLT-1", receivingDate: "2026-12-02" },
      { id: "c", flightId: null, receivingDate: "2026-12-21" },
      { id: "d", flightId: null, receivingDate: "" },
      { id: "e", flightId: null, receivingDate: "2026-12-10" },
      { id: "f", flightId: null, receivingDate: "2026-12-15" },
    ],
    tickets: [{ id: "t", date: "2026-12-20" }],
    bookings: [{ id: "k", bookingDate: "2026-12-25" }],
  };
  it("filters and sorts", () => {
    const r = loadCandidates(flight, data);
    expect(r.cargo.map(x => x.id)).toEqual(["b", "f", "e", "d"]);
    expect(r.tickets.map(x => x.id)).toEqual(["t"]);
    expect(r.bookings).toEqual([]);
  });
  it("new flight gets only unflown", () => {
    const r = loadCandidates({ id: undefined, flightDate: "2026-12-20" }, data);
    expect(r.cargo.map(x => x.id)).toEqual(["f", "e", "d"]);
  });
  it("own items stay listed even when dated after the flight, first", () => {
    const d = { cargo: [{ id: "x", flightId: "FLT-1", receivingDate: "2026-12-25" }, { id: "y", flightId: null, receivingDate: "2026-12-19" }, { id: "z", flightId: "FLT-1", receivingDate: "2026-12-10" }] };
    expect(loadCandidates(flight, d).cargo.map(x => x.id)).toEqual(["x", "z", "y"]);
  });
  it("unflown and flightLoad", () => {
    expect(unflown(data).cargo.map(x => x.id)).toEqual(["c", "d", "e", "f"]);
    expect(flightLoad(flight, data).cargo.map(x => x.id)).toEqual(["b"]);
  });
});

describe("flight rows", () => {
  it("round-trips", () => {
    const row = { id: "FLT-1", flight_date: "2026-12-20", route: "Juba-Pochalla", operator: "X", hire_usd: "400", other_costs_usd: "50", other_costs_note: "fuel", rate_ssp_per_usd: "1000", created_by: "u1", created_at: "t" };
    const f = flightFromDB(row);
    expect(f).toEqual({ id: "FLT-1", flightDate: "2026-12-20", route: "Juba-Pochalla", operator: "X", hireUsd: 400, otherCostsUsd: 50, otherCostsNote: "fuel", rateSspPerUsd: 1000, createdBy: "u1" });
    const back = flightToDB(f);
    expect(back).toEqual({ id: "FLT-1", flight_date: "2026-12-20", route: "Juba-Pochalla", operator: "X", hire_usd: 400, other_costs_usd: 50, other_costs_note: "fuel", rate_ssp_per_usd: 1000 });
    expect("created_by" in back).toBe(false);
  });
  it("blank rate becomes null, blank costs 0, null rate stays null", () => {
    expect(flightFromDB({ id: "x", rate_ssp_per_usd: null }).rateSspPerUsd).toBeNull();
    const b = flightToDB({ id: "x", flightDate: "", hireUsd: "", otherCostsUsd: "abc", rateSspPerUsd: "" });
    expect(b.rate_ssp_per_usd).toBeNull();
    expect(b.hire_usd).toBe(0);
    expect(b.other_costs_usd).toBe(0);
    expect(b.flight_date).toBeNull();
    expect(flightToDB({ id: "x", rateSspPerUsd: 0 }).rate_ssp_per_usd).toBeNull();
  });
});
