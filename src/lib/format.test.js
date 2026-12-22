import { describe, it, expect } from "vitest";
import { usd, niceDate, money } from "./format";

describe("usd", () => {
  it("drops decimals on whole dollars", () => expect(usd(250)).toBe("$250"));
  it("shows two decimals otherwise", () => expect(usd(611.666)).toBe("$611.67"));
  it("puts the minus before the $", () => expect(usd(-500)).toBe("-$500"));
  it("groups thousands", () => expect(usd(1234567.5)).toBe("$1,234,567.50"));
  it("treats blank as zero", () => expect(usd(null)).toBe("$0"));
  it("leaves money() alone", () => expect(money("$", 250)).toBe("$ 250"));
});

describe("niceDate", () => {
  it("formats", () => expect(niceDate("2026-12-23")).toBe("23 Dec 2026"));
  it("returns invalid months and days unchanged", () => {
    expect(niceDate("2026-13-01")).toBe("2026-13-01");
    expect(niceDate("2026-00-05")).toBe("2026-00-05");
    expect(niceDate("2026-12-00")).toBe("2026-12-00");
  });
  it("checks the day against the real month length", () => {
    expect(niceDate("2026-02-30")).toBe("2026-02-30");
    expect(niceDate("2026-02-28")).toBe("28 Feb 2026");
    expect(niceDate("2028-02-29")).toBe("29 Feb 2028");
    expect(niceDate("2026-04-31")).toBe("2026-04-31");
  });
  it("dashes bad input", () => { expect(niceDate("")).toBe("—"); expect(niceDate(undefined)).toBe("—"); });
});
