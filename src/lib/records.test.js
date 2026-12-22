import { describe, it, expect } from "vitest";
import { fromDB, toDB } from "./records";

describe("flight_id on records", () => {
  it.each(["cargo", "tickets", "bookings"])("%s reads flight_id and never writes it", t => {
    expect(fromDB[t]({ id: "1", flight_id: "FLT-1" }).flightId).toBe("FLT-1");
    expect(fromDB[t]({ id: "1" }).flightId).toBeNull();
    expect("flight_id" in toDB[t]({ id: "1", flightId: "FLT-1" })).toBe(false);
  });
});
