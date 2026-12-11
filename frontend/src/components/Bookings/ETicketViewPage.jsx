import { useState, useMemo } from "react";
import { findBookingById } from "./bookingFixtures";
import TicketCard from "../Confirmation/TicketCard";
import "../Confirmation/Confirmation.css";
import "./BookingDetails.css";

export default function ETicketViewPage({ bookingId, onNavigate }) {
  const [printFeedback, setPrintFeedback] = useState("");

  const booking = useMemo(() => {
    return findBookingById(bookingId);
  }, [bookingId]);

  if (!booking) {
    return (
      <main className="booking-details-shell" aria-labelledby="tkt-notfound-title">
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
            🎟️
          </div>
          <h1 id="tkt-notfound-title" className="notfound-title">
            E-Ticket Not Available
          </h1>
          <p className="notfound-copy">
            No valid ticket slip could be generated for reference{" "}
            <strong>{bookingId || "unspecified"}</strong>. Please verify the booking reference
            or return to your bookings list.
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

  const handlePrint = () => {
    setPrintFeedback("Preparing print dialog... Choose 'Save as PDF' to download.");
    setTimeout(() => {
      window.print();
      setTimeout(() => setPrintFeedback(""), 3500);
    }, 150);
  };

  const handleBackToDetails = () => {
    if (onNavigate) {
      onNavigate("booking-details", {
        ...booking,
        bookingId: booking.id,
      });
    }
  };

  const handleTrackBus = () => {
    if (onNavigate && booking.tripId) {
      onNavigate("track", {
        tripId: booking.tripId,
        ...booking,
      });
    }
  };

  return (
    <main className="confirmation-page-container" aria-label="E-Ticket Boarding Pass View">
      {/* Top Navigation & Actions Bar (no-print) */}
      <div className="confirmation-top-bar no-print" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <button
            type="button"
            className="back-home-pill-btn"
            onClick={handleBackToDetails}
            aria-label="Back to booking details"
          >
            <span aria-hidden="true">←</span>
            <span>Booking Details</span>
          </button>

          <button
            type="button"
            className="details-back-pill-btn"
            onClick={() => onNavigate && onNavigate("my-bookings")}
            aria-label="Back to My Bookings"
          >
            <span aria-hidden="true">📋</span>
            <span>My Bookings</span>
          </button>
        </div>

        <div className="action-buttons-group">
          {booking.status === "upcoming" && booking.tripId && (
            <button
              type="button"
              className="btn-details-track"
              onClick={handleTrackBus}
              aria-label="Track live bus"
            >
              <span aria-hidden="true">📍</span>
              <span>Track Bus</span>
            </button>
          )}

          <button
            type="button"
            className="btn-print"
            onClick={handlePrint}
            aria-label="Print or download e-ticket as PDF"
          >
            <span aria-hidden="true">🖨️</span>
            <span>Print / Save as PDF</span>
          </button>
        </div>
      </div>

      {printFeedback && (
        <div
          className="no-print"
          style={{
            padding: "10px 16px",
            marginBottom: 16,
            background: "#EAF7EE",
            border: "1.5px solid #27AE60",
            borderRadius: "14px",
            color: "#1E8449",
            fontSize: "0.84rem",
            fontWeight: 750,
          }}
          role="status"
        >
          ✓ {printFeedback}
        </div>
      )}

      {/* Render Reusable E-Ticket Card */}
      <TicketCard ticketData={booking} />
    </main>
  );
}
