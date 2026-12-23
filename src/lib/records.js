import { sb } from "./supabase";



export const fromDB = {
  cargo: r => ({ id:r.id, receivingDate:r.receiving_date, description:r.description, unitKg:r.unit_kg, unitPrice:r.unit_price, qty:r.qty, senderName:r.sender_name, senderLocation:r.sender_location, senderContact:r.sender_contact, receiverName:r.receiver_name, receiverLocation:r.receiver_location, receiverContact:r.receiver_contact, paymentMethod:r.payment_method, amount:r.amount, amountPaid:r.amount_paid, flightId:r.flight_id ?? null }),
  tickets: r => ({ id:r.id, ticketNo:r.ticket_no, date:r.date, passengerName:r.passenger_name, phone:r.phone, fees:r.fees, weightKg:r.weight_kg, checkInTime:r.check_in_time, departureTime:r.departure_time, arrivalTime:r.arrival_time, from:r.from_location, to:r.to_location, flightNo:r.flight_no, paymentStatus:r.payment_status, remarks:r.remarks, amountPaid:r.amount_paid, flightId:r.flight_id ?? null, fromBooking:r.from_booking ?? null }),
  bookings: r => ({ id:r.id, bookingId:r.booking_id, bookingDate:r.booking_date, passengerName:r.passenger_name, phone:r.phone, idPassport:r.id_passport, from:r.from_location, to:r.to_location, flightNo:r.flight_no, departureDate:r.departure_date, departureTime:r.departure_time, checkInTime:r.check_in_time, arrivalTime:r.arrival_time, remarks:r.remarks, seatClass:r.seat_class, luggageKg:r.luggage_kg, fare:r.fare, taxes:r.taxes, total:r.total, status:r.status, amountPaid:r.amount_paid, flightId:r.flight_id ?? null }),
};

export const toDB = {
  cargo: r => ({ id:r.id, receiving_date:r.receivingDate||null, description:r.description, unit_kg:r.unitKg, unit_price:Number(r.unitPrice)||0, qty:Number(r.qty)||0, spec:r.spec||"", sender_name:r.senderName, sender_location:r.senderLocation, sender_contact:r.senderContact, receiver_name:r.receiverName, receiver_location:r.receiverLocation, receiver_contact:r.receiverContact, payment_method:r.paymentMethod, amount:Number(r.amount)||0, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.amount)||0):(Number(r.amountPaid)||0) }),
  tickets: r => ({ id:r.id, ticket_no:Number(r.ticketNo), date:r.date||null, passenger_name:r.passengerName, phone:r.phone, fees:Number(r.fees)||0, weight_kg:r.weightKg, check_in_time:r.checkInTime, departure_time:r.departureTime, arrival_time:r.arrivalTime, from_location:r.from, to_location:r.to, flight_no:r.flightNo, payment_status:r.paymentStatus, remarks:r.remarks, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.fees)||0):(Number(r.amountPaid)||0) }),
  bookings: r => ({ id:r.id, booking_id:r.bookingId, booking_date:r.bookingDate||null, passenger_name:r.passengerName, phone:r.phone, id_passport:r.idPassport, from_location:r.from, to_location:r.to, flight_no:r.flightNo, departure_date:r.departureDate||null, departure_time:r.departureTime, check_in_time:r.checkInTime||"", arrival_time:r.arrivalTime||"", remarks:r.remarks||"", seat_class:r.seatClass, luggage_kg:r.luggageKg, fare:Number(r.fare)||0, taxes:Number(r.taxes)||0, total:Number(r.total)||0, status:r.status, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.total)||0):(Number(r.amountPaid)||0) }),
};

// Columns added by database scripts. If one hasn't been run yet, save without
// the missing column and say so, rather than losing the whole record.
const NEWER_COLUMNS = /'(amount_paid|check_in_time|arrival_time|remarks)' column/;
export async function saveWithPaid(method,table,id,payload,toast){
  let row=payload;
  for(;;){
    try{
      const saved=method==="insert"?await sb.insert(table,row):await sb.update(table,id,row);
      if(row!==payload&&toast)toast("Saved, but the database can't store part payments or check-in details yet","info");
      return saved;
    }catch(e){
      const column=String(e.message||"").match(NEWER_COLUMNS)?.[1];
      if(!column||!(column in row))throw e;
      row={...row};delete row[column];
    }
  }
}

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

// A value from the row the database returned after an insert (return=representation)
export const savedField = (saved, col) => { const r = Array.isArray(saved) ? saved[0] : saved; return r && r[col] != null ? r[col] : null; };
