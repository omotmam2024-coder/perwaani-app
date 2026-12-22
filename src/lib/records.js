import { sb } from "./supabase";



export const fromDB = {
  cargo: r => ({ id:r.id, receivingDate:r.receiving_date, description:r.description, unitKg:r.unit_kg, unitPrice:r.unit_price, qty:r.qty, senderName:r.sender_name, senderLocation:r.sender_location, senderContact:r.sender_contact, receiverName:r.receiver_name, receiverLocation:r.receiver_location, receiverContact:r.receiver_contact, paymentMethod:r.payment_method, amount:r.amount, amountPaid:r.amount_paid, flightId:r.flight_id ?? null }),
  tickets: r => ({ id:r.id, ticketNo:r.ticket_no, date:r.date, passengerName:r.passenger_name, phone:r.phone, fees:r.fees, weightKg:r.weight_kg, checkInTime:r.check_in_time, departureTime:r.departure_time, arrivalTime:r.arrival_time, from:r.from_location, to:r.to_location, flightNo:r.flight_no, paymentStatus:r.payment_status, remarks:r.remarks, amountPaid:r.amount_paid, flightId:r.flight_id ?? null }),
  bookings: r => ({ id:r.id, bookingId:r.booking_id, bookingDate:r.booking_date, passengerName:r.passenger_name, phone:r.phone, idPassport:r.id_passport, from:r.from_location, to:r.to_location, flightNo:r.flight_no, departureDate:r.departure_date, departureTime:r.departure_time, seatClass:r.seat_class, luggageKg:r.luggage_kg, fare:r.fare, taxes:r.taxes, total:r.total, status:r.status, amountPaid:r.amount_paid, flightId:r.flight_id ?? null }),
};

export const toDB = {
  cargo: r => ({ id:r.id, receiving_date:r.receivingDate||null, description:r.description, unit_kg:r.unitKg, unit_price:Number(r.unitPrice)||0, qty:Number(r.qty)||0, spec:r.spec||"", sender_name:r.senderName, sender_location:r.senderLocation, sender_contact:r.senderContact, receiver_name:r.receiverName, receiver_location:r.receiverLocation, receiver_contact:r.receiverContact, payment_method:r.paymentMethod, amount:Number(r.amount)||0, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.amount)||0):(Number(r.amountPaid)||0) }),
  tickets: r => ({ id:r.id, ticket_no:Number(r.ticketNo), date:r.date||null, passenger_name:r.passengerName, phone:r.phone, fees:Number(r.fees)||0, weight_kg:r.weightKg, check_in_time:r.checkInTime, departure_time:r.departureTime, arrival_time:r.arrivalTime, from_location:r.from, to_location:r.to, flight_no:r.flightNo, payment_status:r.paymentStatus, remarks:r.remarks, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.fees)||0):(Number(r.amountPaid)||0) }),
  bookings: r => ({ id:r.id, booking_id:r.bookingId, booking_date:r.bookingDate||null, passenger_name:r.passengerName, phone:r.phone, id_passport:r.idPassport, from_location:r.from, to_location:r.to, flight_no:r.flightNo, departure_date:r.departureDate||null, departure_time:r.departureTime, seat_class:r.seatClass, luggage_kg:r.luggageKg, fare:Number(r.fare)||0, taxes:Number(r.taxes)||0, total:Number(r.total)||0, status:r.status, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.total)||0):(Number(r.amountPaid)||0) }),
};

// save helper: if the amount_paid column isn't migrated yet, retry without it
export async function saveWithPaid(method,table,id,payload,toast){
  try{return method==="insert"?await sb.insert(table,payload):await sb.update(table,id,payload);}
  catch(e){if(String(e.message||"").includes("amount_paid")){const {amount_paid,...rest}=payload;if(toast)toast("Saved — run the amount_paid migration to store partial payments","info");return method==="insert"?await sb.insert(table,rest):await sb.update(table,id,rest);}throw e;}
}

// A value from the row the database returned after an insert (return=representation)
export const savedField = (saved, col) => { const r = Array.isArray(saved) ? saved[0] : saved; return r && r[col] != null ? r[col] : null; };
