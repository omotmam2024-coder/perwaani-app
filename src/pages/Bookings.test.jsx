import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("../lib/supabase", () => ({ sb: { insert: vi.fn(), update: vi.fn(), remove: vi.fn(), selectWhere: vi.fn() } }));
vi.mock("../print/print", async importOriginal => ({ ...(await importOriginal()), printInNewWindow: vi.fn() }));
import { flightProfit } from "../lib/flights";
import { counted, ownMoney } from "../lib/records";
import { sb } from "../lib/supabase";
import { printInNewWindow } from "../print/print";
import { Bookings } from "./Bookings";
import { Ticketing } from "./Tickets";

beforeEach(() => vi.resetAllMocks());

const all = () => true;
const booking = { id: "B1", bookingId: "BKG-0001", bookingDate: "2026-12-01", passengerName: "Akol Deng", from: "Juba", to: "Pochalla", fare: 300, taxes: 0, total: 300, amountPaid: 100, status: "Booked" };
const ticket = { id: "TKT-B1", fromBooking: "B1", ticketNo: 1004, passengerName: "Akol Deng", from: "Juba", to: "Pochalla", fees: 300, amountPaid: 100, paymentStatus: "Partial" };
const oldTicket = { id: "T1", fromBooking: null, ticketNo: 1001, passengerName: "Mary Ajak", from: "Juba", to: "Pochalla", fees: 400, amountPaid: null, paymentStatus: "Paid" };

let state;
function BookingsPage({ bookings = [], tickets = [], toast = () => {}, ...rest }) {
  const [b, setB] = useState(bookings), [t, setT] = useState(tickets);
  state = { b, t };
  return <Bookings data={b} setData={setB} tickets={t} setTickets={setT} toast={toast} can={all} {...rest}/>;
}

async function book() {
  await userEvent.click(screen.getAllByRole("button", { name: "New booking" })[0]);
  await userEvent.type(screen.getByLabelText(/Passenger name/), "Akol Deng");
  await userEvent.type(screen.getByLabelText(/^From/), "Juba");
  await userEvent.type(screen.getByLabelText(/^To\b(?!tal)/), "Pochalla");
  await userEvent.type(screen.getByLabelText(/^Fare/), "300");
  await userEvent.click(screen.getByRole("button", { name: "Book and issue ticket" }));
}

test("saving a booking shows the ticket the database issued, and the app never writes one", async () => {
  sb.insert.mockImplementation(async (_t, row) => [{ ...row, booking_id: "BKG-0007" }]);
  sb.selectWhere.mockImplementation(async (_t, _c, id) => [{ id: "TKT-" + id, from_booking: id, ticket_no: 1026, passenger_name: "Akol Deng", fees: 300 }]);
  const toast = vi.fn();
  render(<BookingsPage toast={toast}/>);
  await book();
  expect(sb.insert.mock.calls.map(c => c[0])).toEqual(["bookings"]);
  expect(state.t).toHaveLength(1);
  expect(state.t[0].fromBooking).toBe(state.b[0].id);
  expect(toast).toHaveBeenLastCalledWith("Booking BKG-0007 created, ticket #1026 issued", "success");
  await userEvent.click(screen.getByRole("button", { name: /^Print/ }));
  expect(printInNewWindow.mock.calls[0][0]).toContain("#1026");
});

test("a booking stays saved, and isn't reported as failed, when its ticket can't be read", async () => {
  sb.insert.mockImplementation(async (_t, row) => [{ ...row, booking_id: "BKG-0007" }]);
  sb.selectWhere.mockRejectedValue(new Error("offline"));
  const toast = vi.fn();
  render(<BookingsPage toast={toast}/>);
  await book();
  expect(state.b).toHaveLength(1);
  expect(toast).toHaveBeenLastCalledWith(expect.stringMatching(/is saved, but its ticket/), "info");
});

test("deleting a booking warns about its ticket and removes both", async () => {
  sb.remove.mockResolvedValue([{ id: "B1" }]);
  render(<BookingsPage bookings={[booking]} tickets={[ticket, oldTicket]}/>);
  await userEvent.click(screen.getByRole("button", { name: /^Delete booking/ }));
  const box = screen.getByRole("alertdialog");
  expect(box).toHaveTextContent("ticket #1004 will be deleted too");
  await userEvent.click(within(box).getByRole("button", { name: "Delete" }));
  await vi.waitFor(() => expect(state.b).toHaveLength(0));
  expect(state.t.map(t => t.id)).toEqual(["T1"]);
});

test("the ticket page can't issue tickets; a booking's ticket is edited through its booking", async () => {
  const onEditBooking = vi.fn();
  render(<Ticketing data={[ticket, oldTicket]} setData={() => {}} bookings={[booking]} toast={() => {}} can={all} onEditBooking={onEditBooking} onNavigate={() => {}}/>);
  expect(screen.queryByRole("button", { name: /issue ticket/i })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Delete.*1004/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Delete ticket 1001" })).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "Edit booking for ticket 1004" }));
  expect(onEditBooking).toHaveBeenCalledWith("B1");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("openId opens that booking for editing", () => {
  render(<BookingsPage bookings={[booking]} openId="B1"/>);
  expect(screen.getByRole("dialog")).toHaveTextContent("Edit booking BKG-0001");
});

test("a booking and its ticket count as one passenger and one payment", () => {
  const p = flightProfit({}, { bookings: [booking], tickets: ownMoney([ticket, oldTicket]) });
  expect(p.travelUsd.billed).toBe(700);
  expect(p.counts.tickets + p.counts.bookings).toBe(2);
});

test("a cancelled booking stays listed but isn't counted", () => {
  const off = { ...booking, id: "B2", bookingId: "BKG-0002", status: "Cancelled" };
  render(<BookingsPage bookings={[booking, off]}/>);
  expect(screen.getAllByRole("row").filter(r => /BKG-000/.test(r.textContent))).toHaveLength(2);
  expect(screen.getByText(/still owed/)).toHaveTextContent("$200 still owed");
  expect(counted([booking, off])).toEqual([booking]);
  expect(counted([ticket, { ...ticket, paymentStatus: "Cancelled" }])).toHaveLength(1);
});

test("trying again after a lost connection sends the same ID", async () => {
  sb.insert.mockRejectedValueOnce(new Error("No reply")).mockImplementation(async (_t, row) => [{ ...row, booking_id: "BKG-0007" }]);
  sb.selectWhere.mockResolvedValue([]);
  render(<BookingsPage/>);
  await book();
  await userEvent.click(screen.getByRole("button", { name: "Book and issue ticket" }));
  const [first, second] = sb.insert.mock.calls.map(c => c[1].id);
  expect(first).toBeTruthy();
  expect(second).toBe(first);
  expect(state.b).toHaveLength(1);
});

test("leaving a form asks first, but only when something was typed", async () => {
  render(<BookingsPage/>);
  await userEvent.click(screen.getAllByRole("button", { name: "New booking" })[0]);
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await userEvent.click(screen.getAllByRole("button", { name: "New booking" })[0]);
  await userEvent.type(screen.getByLabelText(/Passenger name/), "Akol");
  await userEvent.keyboard("{Escape}");
  await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Keep editing" }));
  expect(screen.getByLabelText(/Passenger name/)).toHaveValue("Akol");
  await userEvent.keyboard("{Escape}");
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
