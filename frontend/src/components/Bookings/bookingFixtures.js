// BusBondhu — Central Booking Fixtures & Data Helpers
// Supports My Bookings, Booking Details, E-Ticket, Cancellation & Refund Views

export const SAMPLE_BOOKINGS_FIXTURE = [
  {
    id: "BB-BK-739201",
    pnr: "BB-BK-739201",
    operatorName: "SBSTC Express",
    busNumber: "WB-39A-7821",
    busType: "Volvo AC Seater (2+2)",
    origin: "Kolkata (Esplanade)",
    destination: "Durgapur (City Centre)",
    departureTime: "07:30 AM",
    arrivalTime: "10:45 AM",
    duration: "3h 15m",
    travelDate: "Tomorrow, Oct 29, 2026",
    bookingDate: "Oct 27, 2026, 04:15 PM",
    boardingPoint: "Esplanade Central Bus Stand, Bay 4",
    droppingPoint: "Durgapur City Centre Bus Stand",
    seats: ["1A", "1B"],
    passengerCount: 2,
    passengers: [
      { fullName: "Arnab Mukherjee", seatId: "1A", age: 29, gender: "male" },
      { fullName: "Priyanka Sen", seatId: "1B", age: 27, gender: "female" },
    ],
    contact: { email: "passenger@example.com", phone: "9876543210" },
    baseFare: 960,
    taxesAndFees: 48,
    discount: 0,
    totalAmount: 1008,
    status: "upcoming",
    statusLabel: "Upcoming • Scheduled",
    paymentStatus: "Paid • Verified (Demo)",
    paymentMethod: "UPI (Google Pay)",
    tripId: "BB-101",
    isSampleFixture: true,
  },
  {
    id: "BB-BK-618492",
    pnr: "BB-BK-618492",
    operatorName: "NBSTC Royal Service",
    busNumber: "WB-74B-4190",
    busType: "AC Sleeper (2+1)",
    origin: "Kolkata (Karunamoyee)",
    destination: "Siliguri (Tenzing Norgay Central)",
    departureTime: "08:00 PM",
    arrivalTime: "07:30 AM",
    duration: "11h 30m",
    travelDate: "Nov 02, 2026",
    bookingDate: "Oct 25, 2026, 11:30 AM",
    boardingPoint: "Karunamoyee International Bus Terminal, Salt Lake",
    droppingPoint: "Tenzing Norgay Central Bus Terminus, Siliguri",
    seats: ["4A"],
    passengerCount: 1,
    passengers: [
      { fullName: "Arnab Mukherjee", seatId: "4A", age: 29, gender: "male" },
    ],
    contact: { email: "passenger@example.com", phone: "9876543210" },
    baseFare: 850,
    taxesAndFees: 43,
    discount: 0,
    totalAmount: 893,
    status: "upcoming",
    statusLabel: "Upcoming • Confirmed",
    paymentStatus: "Paid • Card Verified (Demo)",
    paymentMethod: "Credit Card (HDFC)",
    tripId: "BB-102",
    isSampleFixture: true,
  },
  {
    id: "BB-BK-501239",
    pnr: "BB-BK-501239",
    operatorName: "WBTC Green Line",
    busNumber: "WB-04E-2209",
    busType: "Electric AC Seater",
    origin: "Kolkata (Howrah Station)",
    destination: "Asansol (Bus Terminus)",
    departureTime: "06:15 AM",
    arrivalTime: "10:30 AM",
    duration: "4h 15m",
    travelDate: "Oct 20, 2026",
    bookingDate: "Oct 18, 2026, 09:10 AM",
    boardingPoint: "Howrah Station Inter-State Terminus",
    droppingPoint: "Asansol Bus Terminus",
    seats: ["2B"],
    passengerCount: 1,
    passengers: [
      { fullName: "Arnab Mukherjee", seatId: "2B", age: 29, gender: "male" },
    ],
    contact: { email: "passenger@example.com", phone: "9876543210" },
    baseFare: 420,
    taxesAndFees: 21,
    discount: 0,
    totalAmount: 441,
    status: "completed",
    statusLabel: "Completed",
    paymentStatus: "Paid (UPI)",
    paymentMethod: "UPI (PhonePe)",
    tripId: null,
    isSampleFixture: true,
  },
  {
    id: "BB-BK-420917",
    pnr: "BB-BK-420917",
    operatorName: "South Bengal Royal Express",
    busNumber: "WB-39C-1092",
    busType: "Express Non-AC (3+2)",
    origin: "Durgapur (City Centre)",
    destination: "Kolkata (Esplanade)",
    departureTime: "04:30 PM",
    arrivalTime: "07:45 PM",
    duration: "3h 15m",
    travelDate: "Oct 12, 2026",
    bookingDate: "Oct 10, 2026, 02:40 PM",
    boardingPoint: "Durgapur City Centre Bay 2",
    droppingPoint: "Esplanade Terminus, Platform 1",
    seats: ["3C", "3D"],
    passengerCount: 2,
    passengers: [
      { fullName: "Arnab Mukherjee", seatId: "3C", age: 29, gender: "male" },
      { fullName: "Debanjan Das", seatId: "3D", age: 31, gender: "male" },
    ],
    contact: { email: "passenger@example.com", phone: "9876543210" },
    baseFare: 760,
    taxesAndFees: 38,
    discount: 0,
    totalAmount: 798,
    status: "cancelled",
    statusLabel: "Cancelled • Refund Processed",
    cancellationStatus: "Cancelled (Demo Archive)",
    cancellationReason: "Change of travel plans",
    cancellationDate: "Oct 11, 2026, 06:20 PM",
    refundStatus: "Completed",
    refundAmount: 760,
    refundMethod: "Net Banking (SBI - A/c ending 4821)",
    refundTransactionRef: "REF-SBSTC-829104",
    refundProcessedAt: "Oct 12, 2026, 11:45 AM",
    paymentStatus: "Refunded to SBI Net Banking",
    paymentMethod: "Net Banking (SBI)",
    tripId: null,
    isSampleFixture: true,
  },
];

export function recordDemoCancellation(bookingId, cancellationData = {}) {
  if (!bookingId) return;
  try {
    const raw = sessionStorage.getItem("bb_cancellations");
    const parsed = raw ? JSON.parse(raw) : {};
    const timestamp = new Date().toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    parsed[bookingId] = {
      cancelledAt: timestamp,
      cancellationStatus: "Cancelled (Demo)",
      refundStatus: "Processing",
      ...cancellationData,
    };
    sessionStorage.setItem("bb_cancellations", JSON.stringify(parsed));
  } catch (e) {
    console.error("Failed to store demo cancellation in sessionStorage", e);
  }
}

export function normalizeBookingRecord(raw) {
  if (!raw) return null;
  const id = raw.id || raw.bookingId || "BB-BK-000000";

  // Check for any session cancellation record
  let sessionCancel = null;
  try {
    const savedCancels = sessionStorage.getItem("bb_cancellations");
    if (savedCancels) {
      const parsed = JSON.parse(savedCancels);
      if (parsed[id] || (raw.pnr && parsed[raw.pnr])) {
        sessionCancel = parsed[id] || parsed[raw.pnr];
      }
    }
  } catch {
    // Graceful fallback
  }

  const isCancelled = raw.status === "cancelled" || Boolean(sessionCancel);

  return {
    id,
    pnr: raw.pnr || id,
    bookingDate: raw.bookingDate || "Oct 27, 2026, 04:15 PM",
    status: isCancelled ? "cancelled" : (raw.status || "upcoming"),
    statusLabel: sessionCancel
      ? "Cancelled (Demo)"
      : raw.statusLabel ||
        (isCancelled
          ? "Cancelled • Refund Processed"
          : raw.status === "completed"
            ? "Completed"
            : "Upcoming • Scheduled"),
    paymentStatus: isCancelled
      ? (sessionCancel ? "Refund In Progress (Demo)" : raw.paymentStatus || "Refunded")
      : (raw.paymentStatus || "Paid • Verified (Demo)"),
    paymentMethod: raw.paymentMethod || "UPI (Google Pay)",
    operatorName: raw.operatorName || "SBSTC Express",
    busNumber: raw.busNumber || "WB-39A-7821",
    busType: raw.busType || "Volvo AC Seater (2+2)",
    origin: raw.origin || "Kolkata (Esplanade)",
    destination: raw.destination || "Durgapur (City Centre)",
    departureTime: raw.departureTime || "07:30 AM",
    arrivalTime: raw.arrivalTime || "10:45 AM",
    duration: raw.duration || "3h 15m",
    travelDate: raw.travelDate || raw.date || "Tomorrow, Oct 29, 2026",
    boardingPoint: raw.boardingPoint || "Esplanade Central Bus Stand, Bay 4",
    droppingPoint: raw.droppingPoint || "Durgapur City Centre Terminal",
    seats: raw.seats && raw.seats.length > 0 ? raw.seats : ["1A"],
    passengerCount:
      raw.passengerCount ||
      raw.passengers?.length ||
      raw.seats?.length ||
      1,
    passengers:
      raw.passengers && raw.passengers.length > 0
        ? raw.passengers
        : (raw.seats || ["1A"]).map((seat, i) => ({
            fullName: `Passenger ${i + 1}`,
            seatId: seat,
            age: 28,
            gender: "male",
          })),
    contact: raw.contact || {
      email: "passenger@example.com",
      phone: "9876543210",
    },
    baseFare: Number(raw.baseFare) || 480,
    taxesAndFees: Number(raw.taxesAndFees) || 24,
    discount: Number(raw.discount) || 0,
    totalAmount: Number(raw.totalAmount) || 504,
    tripId: !isCancelled && raw.status === "upcoming" ? (raw.tripId || "BB-101") : null,
    isSampleFixture: Boolean(raw.isSampleFixture),
    isSessionBooking: Boolean(raw.isSessionBooking),

    // Cancellation & Refund Fields
    cancellationStatus: sessionCancel
      ? "Cancelled (Demo)"
      : raw.cancellationStatus || (isCancelled ? "Cancelled (Demo Archive)" : "Active Booking"),
    cancellationDate: sessionCancel?.cancelledAt || raw.cancellationDate || null,
    cancellationReason: sessionCancel?.reason || raw.cancellationReason || (isCancelled ? "Change of travel plans" : null),
    cancellationComments: sessionCancel?.comments || raw.cancellationComments || null,
    cancelledSeats: sessionCancel?.cancelledSeats || (isCancelled ? (raw.seats || ["1A"]) : []),
    refundStatus: sessionCancel?.refundStatus || raw.refundStatus || (isCancelled ? "Completed" : "Not Applicable"),
    refundAmount: sessionCancel?.refundAmount !== undefined
      ? sessionCancel.refundAmount
      : (raw.refundAmount !== undefined ? raw.refundAmount : (isCancelled ? (Number(raw.baseFare) || Number(raw.totalAmount)) : null)),
    refundMethod: sessionCancel?.refundMethod || raw.refundMethod || (isCancelled ? raw.paymentMethod : null),
    refundTransactionRef: sessionCancel?.refundTransactionRef || raw.refundTransactionRef || (isCancelled ? (raw.id === "BB-BK-420917" ? "REF-SBSTC-829104" : `DEMO-REF-${id.slice(-6)}`) : null),
    refundProcessedAt: sessionCancel?.cancelledAt || raw.refundProcessedAt || (isCancelled ? "Oct 12, 2026, 11:45 AM" : null),
  };
}

export function findBookingById(bookingId) {
  if (!bookingId) return null;
  const searchId = decodeURIComponent(bookingId).trim().toUpperCase();

  // 1. Check session storage for currently booked ticket
  try {
    const saved = sessionStorage.getItem("bb_booking_data");
    if (saved) {
      const sessionBooking = JSON.parse(saved);
      const sessionRawId = (
        sessionBooking.bookingId ||
        sessionBooking.id ||
        "BB-BK-RECENT"
      ).toUpperCase();

      if (
        sessionRawId === searchId ||
        searchId === "BB-BK-RECENT" ||
        searchId.includes("RECENT")
      ) {
        return normalizeBookingRecord({
          ...sessionBooking,
          id: sessionBooking.bookingId || "BB-BK-RECENT",
          pnr: sessionBooking.bookingId || "BB-BK-RECENT",
          operatorName: sessionBooking.operatorName || "SBSTC Express",
          busType: sessionBooking.busType || "Volvo AC Seater (2+2)",
          busNumber: sessionBooking.busNumber || "WB-39A-7821",
          origin: sessionBooking.origin || "Kolkata (Esplanade)",
          destination: sessionBooking.destination || "Durgapur (City Centre)",
          departureTime: sessionBooking.departureTime || "07:30 AM",
          arrivalTime: sessionBooking.arrivalTime || "10:45 AM",
          duration: sessionBooking.duration || "3h 15m",
          travelDate: sessionBooking.date || "Today",
          bookingDate: sessionBooking.bookingDate || "Today, Just now",
          boardingPoint:
            sessionBooking.boardingPoint || "Esplanade Central Bus Stand, Bay 4",
          droppingPoint:
            sessionBooking.droppingPoint || "Durgapur City Centre Terminal",
          seats: sessionBooking.seats || ["1A"],
          passengerCount:
            sessionBooking.passengerCount ||
            sessionBooking.seats?.length ||
            1,
          passengers: sessionBooking.passengers || [],
          contact: sessionBooking.contact || {},
          baseFare: sessionBooking.baseFare || 480,
          taxesAndFees: sessionBooking.taxesAndFees || 24,
          discount: sessionBooking.discount || 0,
          totalAmount: sessionBooking.totalAmount || 504,
          status: "upcoming",
          statusLabel: "Upcoming • Just Booked",
          paymentStatus: "Completed (Demo)",
          paymentMethod:
            sessionBooking.selectedMethod === "upi"
              ? "UPI (Instant Transfer)"
              : sessionBooking.selectedMethod === "card"
                ? "Credit / Debit Card"
                : "Simulation Payment",
          tripId: sessionBooking.tripId || "BB-101",
          isSessionBooking: true,
          isSampleFixture: false,
        });
      }
    }
  } catch {
    // Graceful fallback
  }

  // 2. Search sample fixtures
  const found = SAMPLE_BOOKINGS_FIXTURE.find(
    (b) =>
      b.id.toUpperCase() === searchId ||
      (b.pnr && b.pnr.toUpperCase() === searchId)
  );

  return found ? normalizeBookingRecord(found) : null;
}
