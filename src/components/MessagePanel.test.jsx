import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { cargoText, fillIn, flightText, longDate, waLink, waNumber } from "../lib/whatsapp";
import { MessagePanel } from "./MessagePanel";

test("numbers get the country code, and unclear ones are never guessed", () => {
  for (const n of ["0921234567", "921234567", "+211 921 234 567", "+211 (0) 921 234 567", "00211921234567", "211921234567"]) expect(waNumber(n)).toBe("211921234567");
  expect(waNumber("+251 911 234 567")).toBe("251911234567");
  for (const n of ["", null, "23159363", "09812345678", "0811", "abc", "0000000000"]) expect(waNumber(n)).toBe("");
  expect(waLink("23159363", "hi")).toBe("");
});

test("each person gets their own details", () => {
  expect(longDate("2099-12-25")).toBe("Friday, 25 Dec 2099");
  const t = fillIn(flightText({ date: "2099-12-25", time: "10:00", checkIn: "05:00" }), { name: " Test  Person ", from: "Juba", to: "Pochalla", booking: "BKG-0001" });
  expect(t).toContain("Hello Test Person,");
  expect(t).toContain("Your flight from Juba to Pochalla leaves on *Friday, 25 Dec 2099* at *10:00*. Please check in by *05:00*.");
  expect(t).toContain("BKG-0001");
  expect(fillIn("[name] [trip]", { name: "[booking]" })).toBe("[booking] ");
  expect(cargoText({ date: "2099-12-25", bringBy: "2099-12-24" })).toContain("bring your goods by *Thursday, 24 Dec 2099*");
});

const people = [
  { id: "1", name: "No Phone", phone: "", booking: "BKG-1", date: "" },
  { id: "2", name: "Same Day", phone: "0921234567", booking: "BKG-2", date: "2099-12-25", from: "Juba", to: "Pochalla" },
  { id: "3", name: "Other Day", phone: "0927654321", booking: "BKG-3", date: "2099-12-30" },
  { id: "4", name: "Short Number", phone: "23159363", booking: "BKG-4", date: "" },
];

test("a flight's passengers are listed, and each link opens WhatsApp with their text", async () => {
  render(<MessagePanel kind="flight" people={people} onClose={() => {}}/>);
  expect(screen.queryByRole("link")).toBeNull();
  fireEvent.change(screen.getByLabelText(/Departure date/), { target: { value: "2099-12-25" } });
  expect(screen.queryByText("Other Day")).toBeNull();
  expect(screen.getByText("No number")).toBeInTheDocument();
  expect(screen.getByText("Check number")).toBeInTheDocument();
  const link = screen.getByRole("link", { name: "WhatsApp Same Day" });
  const url = new URL(link.href);
  expect(url.origin + url.pathname).toBe("https://wa.me/211921234567");
  expect(url.searchParams.get("text")).toContain("Hello Same Day,");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await userEvent.click(link);
  expect(screen.getByRole("link", { name: "WhatsApp Same Day, opened" })).toHaveTextContent("Opened");
});

test("a passed date can't be sent, and one person's number can be corrected", () => {
  render(<MessagePanel kind="flight" one people={[people[3]]} start={{ date: "2020-01-01" }} onClose={() => {}}/>);
  expect(screen.getByText(/date has passed/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Departure date/), { target: { value: "2099-12-25" } });
  expect(screen.queryByRole("link")).toBeNull();
  fireEvent.change(screen.getByLabelText("WhatsApp number"), { target: { value: "+251911234567" } });
  expect(screen.getByRole("link").href).toContain("wa.me/251911234567");
});

test("changed wording is what gets sent", () => {
  render(<MessagePanel kind="cargo" people={[people[1]]} onClose={() => {}}/>);
  fireEvent.change(screen.getByLabelText(/Leaves on/), { target: { value: "2099-12-25" } });
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi [name] & co" } });
  expect(new URL(screen.getByRole("link").href).searchParams.get("text")).toBe("Hi Same Day & co");
});
