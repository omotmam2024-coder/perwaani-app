import { listsAreStale, sb } from "./supabase";



export const fromDB = {
  cargo: r => ({ id:r.id, receivingDate:r.receiving_date, description:r.description, unitKg:r.unit_kg, unitPrice:r.unit_price, qty:r.qty, senderName:r.sender_name, senderLocation:r.sender_location, senderContact:r.sender_contact, receiverName:r.receiver_name, receiverLocation:r.receiver_location, receiverContact:r.receiver_contact, paymentMethod:r.payment_method, amount:r.amount, amountPaid:r.amount_paid, flightId:r.flight_id ?? null, updatedAt:r.updated_at, customerId:r.customer_id ?? null }),
  tickets: r => ({ id:r.id, ticketNo:r.ticket_no, date:r.date, passengerName:r.passenger_name, phone:r.phone, fees:r.fees, weightKg:r.weight_kg, checkInTime:r.check_in_time, departureTime:r.departure_time, arrivalTime:r.arrival_time, from:r.from_location, to:r.to_location, flightNo:r.flight_no, paymentStatus:r.payment_status, remarks:r.remarks, amountPaid:r.amount_paid, flightId:r.flight_id ?? null, updatedAt:r.updated_at, customerId:r.customer_id ?? null, fromBooking:r.from_booking ?? null }),
  bookings: r => ({ id:r.id, bookingId:r.booking_id, bookingDate:r.booking_date, passengerName:r.passenger_name, phone:r.phone, idPassport:r.id_passport, from:r.from_location, to:r.to_location, flightNo:r.flight_no, departureDate:r.departure_date, departureTime:r.departure_time, checkInTime:r.check_in_time, arrivalTime:r.arrival_time, remarks:r.remarks, seatClass:r.seat_class, luggageKg:r.luggage_kg, fare:r.fare, taxes:r.taxes, total:r.total, status:r.status, amountPaid:r.amount_paid, flightId:r.flight_id ?? null, updatedAt:r.updated_at, customerId:r.customer_id ?? null }),
};

export const toDB = {
  cargo: r => ({ id:r.id, receiving_date:r.receivingDate||null, description:r.description, unit_kg:r.unitKg, unit_price:Number(r.unitPrice)||0, qty:Number(r.qty)||0, sender_name:r.senderName, sender_location:r.senderLocation, sender_contact:r.senderContact, receiver_name:r.receiverName, receiver_location:r.receiverLocation, receiver_contact:r.receiverContact, payment_method:r.paymentMethod, amount:Number(r.amount)||0, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.amount)||0):(Number(r.amountPaid)||0) }),
  tickets: r => ({ id:r.id, ticket_no:Number(r.ticketNo), date:r.date||null, passenger_name:r.passengerName, phone:r.phone, fees:Number(r.fees)||0, weight_kg:r.weightKg, check_in_time:r.checkInTime, departure_time:r.departureTime, arrival_time:r.arrivalTime, from_location:r.from, to_location:r.to, flight_no:r.flightNo, payment_status:r.paymentStatus, remarks:r.remarks, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.fees)||0):(Number(r.amountPaid)||0) }),
  bookings: r => ({ id:r.id, booking_id:r.bookingId, booking_date:r.bookingDate||null, passenger_name:r.passengerName, phone:r.phone, id_passport:r.idPassport, from_location:r.from, to_location:r.to, flight_no:r.flightNo, departure_date:r.departureDate||null, departure_time:r.departureTime, check_in_time:r.checkInTime||"", arrival_time:r.arrivalTime||"", remarks:r.remarks||"", seat_class:r.seatClass, luggage_kg:r.luggageKg, fare:Number(r.fare)||0, taxes:Number(r.taxes)||0, total:Number(r.total)||0, status:r.status, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.total)||0):(Number(r.amountPaid)||0) }),
};

// Does a saved row hold what we tried to save? Blank and missing are the same,
// and numbers are compared as numbers. Values the database assigns are skipped.
const ASSIGNED = new Set(["ticket_no", "booking_id", "ref", "pickup_code"]);
const same = (a, b) => {
  const x = a ?? "", y = b ?? "";
  return String(x) === String(y) || (x !== "" && y !== "" && Number(x) === Number(y));
};
const alreadySaved = (row, wanted) => Object.keys(wanted).every(k => ASSIGNED.has(k) || wanted[k] === undefined || same(row[k], wanted[k]));

// Save a form and return the row as the database stored it.
// New records carry the ID given when the form was opened. If the connection
// drops after the database saved but before it answered, trying again finds
// that ID in use instead of adding the record twice.
export async function saveRecord(table, row, { editing = false, updatedAt = null, columns = "" } = {}) {
  const one = rows => (Array.isArray(rows) ? rows[0] : rows) || null;
  if (editing) return one(await sb.update(table, row.id, row, columns, updatedAt));
  try {
    return one(await sb.insert(table, row, columns));
  } catch (e) {
    if (e.code !== "23505") throw e;
    const saved = one(await sb.selectWhere(table, "id", row.id, columns));
    if (!saved) throw e;
    if (!alreadySaved(saved, row)) {
      listsAreStale();
      throw new Error("your first try was saved before the connection dropped, without your latest changes. Close this form and edit the record in the list.");
    }
    return saved;
  }
}

// Cancelled bookings and tickets stay listed, but aren't income, debt or passengers.
export const isCancelled = r => (r.status ?? r.paymentStatus) === "Cancelled";
export const counted = list => list.filter(r => !isCancelled(r));

// Tickets that carry their own money: the few issued by hand before bookings
// issued them. A booking's ticket repeats the booking's price, so counting it
// too would count the same money (and passenger) twice.
export const ownMoney = tickets => tickets.filter(t => !t.fromBooking);

// The ticket the database issued for a booking (supabase/booking-tickets.sql).
// Null if it can't be read; the booking itself is already saved by then.
export async function ticketForBooking(bookingId) {
  try {
    const rows = await sb.selectWhere("tickets", "from_booking", bookingId);
    return rows[0] ? fromDB.tickets(rows[0]) : null;
  } catch { return null; }
}
