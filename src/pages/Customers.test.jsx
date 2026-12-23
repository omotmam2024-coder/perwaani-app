import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("../lib/supabase", async original => ({ ...(await original()), sb: { rpc: vi.fn() } }));
import { customersOf } from "../lib/customers";
import { sb, sbFail } from "../lib/supabase";
import { Customers } from "./Customers";

beforeEach(() => vi.resetAllMocks());
const data = {
  cargo: [
    { id: "C1", customerId: 1, senderName: "Test Person", receiverName: "Mary", description: "Box", receivingDate: "2026-07-01", amount: 5000, amountPaid: 2000 },
    { id: "C2", customerId: 2, senderName: "Tset Person", receiverName: "Mary", description: "Box", receivingDate: "2026-07-02", amount: 700, amountPaid: null },
  ],
  bookings: [
    { id: "B1", customerId: 1, bookingId: "BKG-0001", passengerName: "TEST  person", phone: "0911", bookingDate: "2026-07-03", from: "Juba", to: "Pochalla", total: 300, amountPaid: 100, status: "Booked" },
    { id: "B2", customerId: 1, bookingId: "BKG-0002", passengerName: "Test Person", bookingDate: "2026-07-04", from: "Juba", to: "Pochalla", total: 900, amountPaid: 0, status: "Cancelled" },
  ],
  tickets: [{ id: "T1", customerId: null, fromBooking: "B1", passengerName: "Test Person", fees: 300 }],
  transfers: [{ id: "X1", customerId: 1, ref: "TRF-0001", senderName: "Test Person", receiverName: "R", date: "2026-07-05", amountSent: 1000, fee: 50, amountPaid: 1000, sentCurrency: "SSP", status: "Waiting" }],
};

test("adds up what one customer has sent and owes, by currency", () => {
  const person = customersOf(data).find(c => c.id === 1);
  expect(person).toMatchObject({ name: "Test Person", phone: "0911", names: [], last: "2026-07-05", billed: { SSP: 6050, $: 300 }, owed: { SSP: 3050, $: 200 } });
  expect(person.entries.map(e => e.r.id)).toEqual(["X1", "B2", "B1", "C1"]);
});

test("a joined customer goes by the name that was kept", () => {
  const joined = data.cargo.map(c => ({ ...c, customerId: 1 }));
  expect(customersOf({ cargo: joined }, { 1: "Test Person" })[0]).toMatchObject({ name: "Test Person", names: ["Tset Person"] });
});

test("joins two spellings after asking", async () => {
  sb.rpc.mockResolvedValue(null);
  const onMerged = vi.fn();
  const { rerender } = render(<Customers {...data} onMerged={onMerged} toast={() => {}} can={() => true}/>);
  await userEvent.click(screen.getByRole("button", { name: "Test Person" }));
  await userEvent.selectOptions(screen.getByLabelText("Is this person listed twice?"), "2");
  await userEvent.click(screen.getByRole("button", { name: "Join" }));
  expect(sb.rpc).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Yes, join them" }));
  await waitFor(() => expect(onMerged).toHaveBeenCalledWith(1, 2));
  expect(sb.rpc).toHaveBeenCalledWith("merge_customers", { p_keep: 1, p_merge: 2 });
  rerender(<Customers {...data} cargo={data.cargo.map(c => ({ ...c, customerId: 1 }))} onMerged={onMerged} toast={() => {}} can={() => true}/>);
  expect(within(screen.getByRole("dialog")).getByText("Also written as Tset Person")).toBeInTheDocument();
});

test("staff can look but not join", async () => {
  render(<Customers {...data} onMerged={() => {}} toast={() => {}} can={a => a === "create"}/>);
  await userEvent.click(screen.getByRole("button", { name: "Test Person" }));
  expect(screen.getByText(/TRF-0001/)).toBeInTheDocument();
  expect(screen.queryByLabelText("Is this person listed twice?")).toBeNull();
});

test("deleting an invoiced record is explained", async () => {
  const res = new Response(JSON.stringify({ code: "23503", message: 'update or delete on table "cargo" violates foreign key constraint "invoices_cargo_fkey" on table "invoices"' }), { status: 409 });
  await expect(sbFail(res)).rejects.toThrow(/has an invoice/);
});
