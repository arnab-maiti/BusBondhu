import { useState, useMemo } from "react";
import { findBookingById } from "./bookingFixtures";
import "./BookingDetails.css";

export default function BookingDetailsPage({ bookingId, onNavigate }) {
  const [feedbackNotice, setFeedbackNotice] = useState("");

  // Retrieve booking using session storage or fixtures
  const booking = useMemo(() => {
    return findBookingById(bookingId);
  }, [bookingId]);

  if (!booking) {
    return (
      <main className="booking-details-shell" aria-labelledby="notfound-title">
        <div className="details-top-bar no-print">
          <button
            type="button"
            className="details-back-pill-btn"
            onClick={() => onNavigate && onNavigate("my-bookings")}
            aria-label="Back to My Bookings"
          >
            <span aria-hidden="true">←</span>
            <span>Back to My Bookings</span>
          </button>
        </div>

        <section className="booking-notfound-card">
          <div className="notfound-icon" aria-hidden="true">
            🎫
          </div>
          <h1 id="notfound-title" className="notfound-title">
            Booking Record Not Found
          </h1>
          <p className="notfound-copy">
            No booking record was found for reference{" "}
            <strong>{bookingId || "unspecified"}</strong>. The reservation may have expired,
            was cleared from this browser session, or does not exist in the demonstration dataset.
          </p>
          <button
            type="button"
            className="btn-details-primary"
            onClick={() => onNavigate && onNavigate("my-bookings")}
          >
            <span aria-hidden="true">📋</span>
            <span>Return to My Bookings</span>
          </button>
        </section>
      </main>
    );
  }

  const {
    id,
    pnr,
    bookingDate,
    status,
    statusLabel,
    paymentStatus,
    paymentMethod,
    operatorName,
    busNumber,
    busType,
    origin,
    destination,
    departureTime,
    arrivalTime,
    duration,
    travelDate,
    boardingPoint,
    droppingPoint,
    seats = [],
    passengers = [],
    contact = {},
    baseFare,
    taxesAndFees,
    discount,
    totalAmount,
    tripId,
    isSampleFixture,
  } = booking;

  const handlePrint = () => {
    setFeedbackNotice("Opening print dialog. Select 'Save as PDF' to save your slip.");
    setTimeout(() => {
      window.print();
      setTimeout(() => setFeedbackNotice(""), 3000);
    }, 150);
  };

  const handleViewTicket = () => {
    if (onNavigate) {
      onNavigate("booking-ticket", {
        ...booking,
        bookingId: id,
      });
    }
  };

  const handleTrackBus = () => {
    if (onNavigate && tripId) {
      onNavigate("track", {
        tripId,
        ...booking,
      });
    }
  };

  return (
    <main className="booking-details-shell" aria-labelledby="booking-details-heading">
      {/* Top Navigation & Status Badge */}
      <div className="details-top-bar no-print">
        <button
          type="button"
          className="details-back-pill-btn"
          onClick={() => onNavigate && onNavigate("my-bookings")}
          aria-label="Back to all passenger journeys"
        >
          <span aria-hidden="true">←</span>
          <span>Back to My Bookings</span>
        </button>

        <div className="details-badge-group">
          <span className={`details-status-badge status-${status}`}>
            <span aria-hidden="true">●</span>
            <span>{statusLabel}</span>
          </span>
        </div>
      </div>

      {/* Truthful Prototype Alert */}
      {isSampleFixture && (
        <div className="details-fixture-banner no-print" role="status">
          <span className="fixture-banner-icon" aria-hidden="true">
            ℹ️
          </span>
          <div className="fixture-banner-text">
            <strong>Demonstration Booking:</strong> This record is a preloaded development fixture
            for interface evaluation. It is not an active travel permit on West Bengal transport lines.
          </div>
        </div>
      )}

      {feedbackNotice && (
        <div
          className="no-print"
          style={{
            padding: "12px 18px",
            background: "#EAF7EE",
            border: "1.5px solid #27AE60",
            borderRadius: "16px",
            color: "#1E8449",
            fontSize: "0.86rem",
            fontWeight: 750,
          }}
          role="status"
        >
          ✓ {feedbackNotice}
        </div>
      )}

      {/* 1. Booking Information Card */}
      <section className="clay-details-card" aria-label="Booking Reference Information">
        <div className="details-card-header">
          <div className="details-card-title-block">
            <h1 id="booking-details-heading" style={{ fontSize: "1.35rem" }}>
              Booking Details
            </h1>
            <p>Official reservation summary and ticket status</p>
          </div>
          <span className="details-status-badge status-upcoming">
            PNR: {pnr || id}
          </span>
        </div>

        <div className="booking-info-grid">
          <div className="info-stat-block">
            <span className="stat-block-label">Booking Reference / PNR</span>
            <span className="stat-block-value code-font">{pnr || id}</span>
          </div>

          <div className="info-stat-block">
            <span className="stat-block-label">Booking Date & Time</span>
            <span className="stat-block-value">{bookingDate || "Recent"}</span>
          </div>

          <div className="info-stat-block">
            <span className="stat-block-label">Booking Status</span>
            <span className="stat-block-value">{statusLabel}</span>
          </div>

          <div className="info-stat-block">
            <span className="stat-block-label">Payment Status</span>
            <span className="stat-block-value" style={{ color: "#1E8449" }}>
              {paymentStatus || "Paid (Demo)"}
            </span>
          </div>
        </div>
      </section>

      {/* 2. Journey Details Card */}
      <section className="clay-details-card" aria-label="Journey & Route Schedule">
        <div className="details-card-header">
          <div className="details-card-title-block">
            <h2>Journey Details</h2>
            <p>Service operator, route schedule, and boarding point</p>
          </div>
          <div className="payment-method-chip">
            <span aria-hidden="true">🚍</span>
            <span>{busType || "Standard Seater"}</span>
          </div>
        </div>

        {/* Origin to Destination Graphic */}
        <div className="journey-visual-row">
          <div className="journey-endpoint-col origin">
            <span className="endpoint-role">Boarding</span>
            <span className="endpoint-city">{origin}</span>
            {departureTime && <span className="endpoint-time">{departureTime}</span>}
            {boardingPoint && <span className="endpoint-stop-point">📍 {boardingPoint}</span>}
          </div>

          <div className="journey-mid-col">
            {duration && <span className="mid-duration-pill">{duration}</span>}
            <div className="mid-path-graphic" aria-hidden="true">
              <span className="mid-path-dot" />
              <span className="mid-path-line" />
              <span>🚌</span>
              <span className="mid-path-line" />
              <span className="mid-path-dot" />
            </div>
            {travelDate && <span className="mid-date-text">🗓️ {travelDate}</span>}
          </div>

          <div className="journey-endpoint-col destination">
            <span className="endpoint-role">Dropping Point</span>
            <span className="endpoint-city">{destination}</span>
            {arrivalTime && <span className="endpoint-time">{arrivalTime}</span>}
            {droppingPoint && <span className="endpoint-stop-point">🏁 {droppingPoint}</span>}
          </div>
        </div>

        {/* Bus and Service Details */}
        <div className="vehicle-meta-strip">
          <div className="vehicle-meta-item">
            <span className="vehicle-meta-label">Bus Operator</span>
            <span className="vehicle-meta-val">{operatorName || "Bengal State Transit"}</span>
          </div>

          {busNumber && (
            <div className="vehicle-meta-item">
              <span className="vehicle-meta-label">Bus Vehicle Number</span>
              <span className="vehicle-meta-val code-font">{busNumber}</span>
            </div>
          )}

          <div className="vehicle-meta-item">
            <span className="vehicle-meta-label">Bus Category</span>
            <span className="vehicle-meta-val">{busType || "Standard Seater"}</span>
          </div>

          <div className="vehicle-meta-item">
            <span className="vehicle-meta-label">Reserved Seats</span>
            <span className="vehicle-meta-val" style={{ color: "var(--clay-orange)" }}>
              {seats.join(", ")}
            </span>
          </div>
        </div>
      </section>

      {/* 3. Passenger Details Card */}
      <section className="clay-details-card" aria-label="Passenger Information">
        <div className="details-card-header">
          <div className="details-card-title-block">
            <h2>Passenger Details</h2>
            <p>Passengers confirmed for this reservation</p>
          </div>
          <span className="payment-method-chip">
            {seats.length} Seat{seats.length > 1 ? "s" : ""}
          </span>
        </div>

        <div className="passengers-details-table">
          <div className="passenger-table-header">
            <span>Seat</span>
            <span>Passenger Name</span>
            <span>Age / Gender</span>
          </div>

          {passengers && passengers.length > 0 ? (
            passengers.map((p, idx) => (
              <div key={idx} className="passenger-table-row">
                <div>
                  <span className="passenger-seat-badge">
                    {p.seatId || seats[idx] || "—"}
                  </span>
                </div>
                <div className="passenger-name-text">
                  {p.fullName || `Passenger ${idx + 1}`}
                </div>
                <div className="passenger-meta-text">
                  {p.age ? `${p.age} yrs` : "—"}
                  {p.gender ? ` • ${p.gender.charAt(0).toUpperCase() + p.gender.slice(1)}` : ""}
                </div>
              </div>
            ))
          ) : (
            seats.map((seatId, idx) => (
              <div key={seatId} className="passenger-table-row">
                <div>
                  <span className="passenger-seat-badge">{seatId}</span>
                </div>
                <div className="passenger-name-text">Passenger {idx + 1}</div>
                <div className="passenger-meta-text">Standard Ticket</div>
              </div>
            ))
          )}
        </div>

        {contact && (contact.email || contact.phone) && (
          <div className="contact-notice-pill">
            <span aria-hidden="true">✉️</span>
            <span>
              Booking updates sent to <strong>{contact.email || "passenger@example.com"}</strong>
              {contact.phone && ` • +91 ${contact.phone}`}
            </span>
          </div>
        )}
      </section>

      {/* 4. Fare Breakdown Card */}
      <section className="clay-details-card" aria-label="Fare Breakdown">
        <div className="details-card-header">
          <div className="details-card-title-block">
            <h2>Fare Summary & Payment</h2>
            <p>Price breakdown and payment transaction record</p>
          </div>
          <span className="payment-method-chip">
            Mode: {paymentMethod || "UPI"}
          </span>
        </div>

        <div className="fare-breakdown-table">
          <div className="fare-row">
            <span>Base Fare ({seats.length} seat{seats.length > 1 ? "s" : ""}):</span>
            <span className="bold">₹{baseFare || totalAmount}</span>
          </div>

          {taxesAndFees !== undefined && taxesAndFees !== null && (
            <div className="fare-row">
              <span>Taxes & Service Charges:</span>
              <span>₹{taxesAndFees}</span>
            </div>
          )}

          {discount ? (
            <div className="fare-row discount-row">
              <span>Promotional Discount:</span>
              <span>-₹{discount}</span>
            </div>
          ) : null}

          <div className="fare-divider" />

          <div className="fare-row total-row">
            <span>Total Amount Paid:</span>
            <span className="total-amount-highlight">₹{totalAmount}</span>
          </div>
        </div>
      </section>

      {/* 5. Actions Toolbar */}
      <section className="details-actions-bar no-print" aria-label="Booking Actions">
        <div className="actions-group-left">
          <button
            type="button"
            className="btn-details-primary"
            onClick={handleViewTicket}
            aria-label="View printable electronic ticket"
          >
            <span aria-hidden="true">🎟️</span>
            <span>View E-Ticket</span>
          </button>

          <button
            type="button"
            className="btn-details-secondary"
            onClick={handlePrint}
            aria-label="Print or save booking receipt as PDF"
          >
            <span aria-hidden="true">🖨️</span>
            <span>Print / Save as PDF</span>
          </button>

          {status === "upcoming" && tripId && (
            <button
              type="button"
              className="btn-details-track"
              onClick={handleTrackBus}
              aria-label="Open live bus tracking"
            >
              <span aria-hidden="true">📍</span>
              <span>Track Bus</span>
            </button>
          )}
        </div>

        <div className="actions-group-right">
          {status === "cancelled" && (
            <button
              type="button"
              className="btn-details-secondary"
              onClick={() => onNavigate && onNavigate("booking-refund", { bookingId: id })}
              aria-label="View refund audit and disbursement status"
            >
              <span aria-hidden="true">🧾</span>
              <span>View Refund Details</span>
            </button>
          )}

          {status === "upcoming" && (
            <button
              type="button"
              className="btn-details-cancel"
              onClick={() => onNavigate && onNavigate("booking-cancel", { bookingId: id })}
              aria-label="Request ticket cancellation"
            >
              <span aria-hidden="true">✕</span>
              <span>Cancel Booking</span>
            </button>
          )}

          <button
            type="button"
            className="btn-details-secondary"
            onClick={() => onNavigate && onNavigate("my-bookings")}
          >
            <span>Back to My Bookings</span>
          </button>
        </div>
      </section>
    </main>
  );
}
