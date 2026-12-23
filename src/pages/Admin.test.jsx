import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("../lib/supabase", async original => ({ ...(await original()), sb: { select: vi.fn(), query: vi.fn(), rpc: vi.fn(), insert: vi.fn(), update: vi.fn() } }));
vi.mock("../print/print", async original => ({ ...(await original()), printInNewWindow: vi.fn() }));
import { GlobalSearch } from "../components/GlobalSearch";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { PasswordDialog } from "../components/PasswordDialog";
import { sb } from "../lib/supabase";
import { buildInvoiceHTML, printInNewWindow } from "../print/print";
import { History, changesOf } from "./History";
import { Invoice, invoiceFromDB } from "./Invoices";
import { PayOutDialog, Transfers, payoutError } from "./Transfers";
import { UserManagement } from "./Users";

beforeEach(() => vi.resetAllMocks());
const all = () => true;
const cargo = [{ id: "C1", senderName: "Akol", receiverName: "Mary", description: "Box", amount: 5000, amountPaid: 2000 }];
const inv = (o = {}) => ({ id: 1, invoice_no: "INV-2026-0001", record_type: "cargo", record_id: "C1", invoice_date: "2026-12-23", tax_pct: 10, currency: "SSP", subtotal: 5000, tax: 500, total: 5500, issued_by: "Achol",
  details: { bill: { name: "Akol", phone: "", route: "Juba to Pochalla" }, lines: [{ desc: "Box", amount: 5000, qty: 1, unitPrice: 5000 }], paid: 2000, method: "Cash" }, ...o });

test("an invoice shows what was paid and what is due", () => {
  const html = buildInvoiceHTML(invoiceFromDB(inv()));
  expect(html).toContain("Balance due");
  expect(html).toContain("SSP 3,500");
  expect(html).not.toContain("official proof of payment");
  expect(buildInvoiceHTML(invoiceFromDB(inv({ tax: 0, total: 5000, details: { ...inv().details, paid: 5000 } })))).toContain("official proof of payment");
});

test("issued invoices can be printed again, and a second one asks first", async () => {
  sb.select.mockResolvedValue([inv(), inv({ id: 2, invoice_no: "INV-2026-0002", record_id: "gone", details: null })]);
  sb.rpc.mockResolvedValue(inv({ id: 3, invoice_no: "INV-2026-0003" }));
  render(<Invoice cargo={cargo} tickets={[]} bookings={[]} toast={() => {}} can={all}/>);
  await userEvent.click(await screen.findByRole("button", { name: "Print invoice INV-2026-0001" }));
  expect(printInNewWindow.mock.calls[0][0]).toContain("INV-2026-0001");
  expect(screen.getByRole("button", { name: "Print invoice INV-2026-0002" })).toBeDisabled();
  await userEvent.selectOptions(screen.getByLabelText(/^Record/), "C1");
  await userEvent.click(screen.getByRole("button", { name: "Create invoice" }));
  expect(sb.rpc).not.toHaveBeenCalled();
  expect(screen.getByRole("alertdialog")).toHaveTextContent("INV-2026-0001");
  await userEvent.click(screen.getByRole("button", { name: "Create another" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Print invoice INV-2026-0003" })).toBeEnabled());
  expect(sb.rpc).toHaveBeenCalledTimes(1);
});

test("paying out asks for a tick when the sender still owes", async () => {
  sb.rpc.mockResolvedValue([{ id: "T1", status: "Paid out" }]);
  const onPaid = vi.fn();
  render(<PayOutDialog transfer={{ id: "T1", ref: "TRF-0001", status: "Waiting", receiverName: "Mary", amountSent: 1000, fee: 50, amountPaid: 400, sentCurrency: "SSP", payoutCurrency: "ETB", payoutAmount: 28 }} onClose={() => {}} onPaid={onPaid}/>);
  expect(screen.getByText(/still owes SSP 650/)).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("Pickup code"), "123456");
  await userEvent.type(screen.getByLabelText(/ID or passport/), "A1");
  await userEvent.click(screen.getByRole("button", { name: "Pay out" }));
  expect(sb.rpc).not.toHaveBeenCalled();
  await userEvent.click(screen.getByLabelText("Pay out anyway"));
  await userEvent.click(screen.getByRole("button", { name: "Pay out" }));
  await waitFor(() => expect(onPaid).toHaveBeenCalled());
});

test("only the remarks of a paid-out transfer can be changed", async () => {
  const t = { id: "T1", ref: "TRF-0001", status: "Paid out", senderName: "Akol", receiverName: "Mary", amountSent: 1000, fee: 0, amountPaid: 1000, sentCurrency: "SSP", payoutCurrency: "SSP", payoutAmount: 1000, remarks: "", updatedAt: "u1" };
  sb.update.mockResolvedValue([{ id: "T1", ref: "TRF-0001", status: "Paid out", remarks: "ok" }]);
  render(<Transfers data={[t]} setData={() => {}} toast={() => {}} can={all}/>);
  await userEvent.click(screen.getByRole("button", { name: "Edit TRF-0001" }));
  expect(screen.getByLabelText(/Amount sent/)).toBeDisabled();
  await userEvent.type(screen.getByLabelText("Remarks"), "ok");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(sb.update.mock.calls[0][2]).toEqual({ id: "T1", remarks: "ok" });
  expect(sb.update.mock.calls[0][4]).toBe("u1");
});

test("history lists who changed what", async () => {
  const row = { id: 9, at: "2026-12-23T10:00:00Z", user_name: "Achol", action: "changed", table_name: "cargo", record_id: "C1", label: "Akol to Mary", old_values: { amount_paid: 2000, sender_contact: null }, new_values: { amount_paid: 5000, sender_contact: "0911" } };
  expect(changesOf(row)).toEqual([{ k: "amount_paid", from: "2,000", to: "5,000" }, { k: "sender_contact", from: "blank", to: "0911" }]);
  sb.query.mockResolvedValue([row]);
  render(<History/>);
  expect(await screen.findByText("Akol to Mary")).toBeInTheDocument();
  expect(screen.getAllByText("Amount paid")[0].parentElement).toHaveTextContent("Amount paid 2,000 changed to 5,000");
});

test("search and the users page say so when they fail", async () => {
  sb.query.mockRejectedValue(new Error("offline"));
  sb.select.mockRejectedValue(new Error("offline"));
  render(<><GlobalSearch onNavigate={() => {}}/><UserManagement session={{ userId: "u" }} toast={() => {}}/></>);
  expect(await screen.findByText(/load users/)).toBeInTheDocument();
  expect(screen.queryByText(/people have/)).toBeNull();
  await userEvent.type(screen.getByLabelText("Search all records"), "#1026");
  expect(await screen.findByText(/Couldn.t search/)).toBeInTheDocument();
  expect(sb.query.mock.calls.find(c => c[0].startsWith("tickets"))[0]).toContain("ticket_no.eq.1026");
});

test("a new password needs 8 characters, typed the same twice", async () => {
  const onSave = vi.fn().mockResolvedValue();
  render(<PasswordDialog title="Reset" onSave={onSave} onClose={() => {}}/>);
  const save = () => userEvent.click(screen.getByRole("button", { name: "Save password" }));
  await userEvent.type(screen.getByLabelText("New password"), "short12"); await save();
  expect(screen.getByRole("alert")).toHaveTextContent("at least 8");
  await userEvent.type(screen.getByLabelText("New password"), "3"); await save();
  expect(screen.getByRole("alert")).toHaveTextContent("don't match");
  await userEvent.type(screen.getByLabelText("New password again"), "short123"); await save();
  expect(onSave).toHaveBeenCalledWith("short123", "");
});

test("a screen that fails shows a message, not a blank page", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const Broken = () => { throw new Error("boom"); };
  render(<ErrorBoundary><Broken/></ErrorBoundary>);
  expect(screen.getByRole("alert")).toHaveTextContent("Your saved records are safe");
  quiet.mockRestore();
});

test("a wrong pickup code says how many tries are left, then how long to wait", () => {
  expect(payoutError("wrong code, 4 left")).toContain("4 tries left");
  expect(payoutError("wrong code, 1 left")).toContain("1 try left");
  expect(payoutError("too many wrong codes, wait 15 min")).toContain("Try again in 15 minutes");
  expect(payoutError("already closed")).toContain("no longer waiting");
  expect(payoutError("something else")).toBe("something else");
});
