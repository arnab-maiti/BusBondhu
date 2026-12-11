import { useState, useMemo } from "react";
import { findBookingById, recordDemoCancellation } from "./bookingFixtures";
import ConfirmationDialog from "../Profile/ConfirmationDialog";
import "./Cancellation.css";

export default function CancellationPage({ bookingId, onNavigate }) {
  const booking = useMemo(() => {
    return findBookingById(bookingId);
  }, [bookingId]);

  // Passenger-wise seat selection
  const [selectedSeats, setSelectedSeats] = useState(() => {
    return booking?.seats || [];
  });

  const [reason, setReason] = useState("");
  const [comments, setComments] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [cancellationComplete, setCancellationComplete] = useState(false);

  if (!booking) {
    return (
      <main className="cancel-page-shell" aria-labelledby="cancel-notfound-title">
        <div className="cancel-top-bar no-print">
          <button
            type="button"
            className="cancel-back-pill-btn"
            onClick={() => onNavigate && onNavigate("my-bookings")}
            aria-label="Back to My Bookings"
          >
            <span aria-hidden="true">←</span>
            <span>Back to My Bookings</span>
          </button>
        </div>

        <section className="clay-cancel-card" style={{ textAlign: "center", alignItems: "center" }}>
          <div style={{ fontSize: "2.4rem", margin: "10px 0" }}>🎫</div>
          <h1 id="cancel-notfound-title">Booking Record Not Found</h1>
          <p style={{ maxWidth: 440, color: "var(--text-muted)", fontSize: "0.9rem" }}>
            No booking record exists for reference <strong>{bookingId || "unspecified"}</strong>.
            Please verify the reference code or return to your bookings list.
          </p>
          <button
            type="button"
            className="btn-details-primary"
            onClick={() => onNavigate && onNavigate("my-bookings")}
          >
            Return to My Bookings
          </button>
        </section>
      </main>
    );
  }

  const {
    id,
    pnr,
    status,
    operatorName,
    busType,
    busNumber,
    origin,
    destination,
    departureTime,
    arrivalTime,
    travelDate,
    seats = [],
    passengers = [],
    baseFare,
    totalAmount,
    isSampleFixture,
  } = booking;

  // Single seat fare estimate
  const seatFareEstimate = seats.length > 0 ? Math.round(baseFare / seats.length) : baseFare;
  const estimatedRefund = selectedSeats.length * seatFareEstimate;

  const handleToggleSeat = (seatId) => {
    setSelectedSeats((prev) => {
      if (prev.includes(seatId)) {
        return prev.filter((s) => s !== seatId);
      } else {
        return [...prev, seatId];
      }
    });
    setErrorMsg("");
  };

  const handleSelectAll = () => {
    if (selectedSeats.length === seats.length) {
      setSelectedSeats([]);
    } else {
      setSelectedSeats([...seats]);
    }
    setErrorMsg("");
  };

  const handleOpenConfirm = (e) => {
    e.preventDefault();
    if (selectedSeats.length === 0) {
      setErrorMsg("Please select at least one passenger seat to cancel.");
      return;
    }
    if (!reason) {
      setErrorMsg("Please select a cancellation reason from the dropdown.");
      return;
    }
    setErrorMsg("");
    setConfirmModalOpen(true);
  };

  const handleConfirmCancellation = () => {
    setConfirmModalOpen(false);

    // Record demo cancellation in session storage
    recordDemoCancellation(id, {
      pnr: pnr || id,
      reason,
      comments,
      cancelledSeats: selectedSeats,
      refundAmount: estimatedRefund,
      refundMethod: booking.paymentMethod || "Original Payment Method",
      refundStatus: "Processing",
    });

    setCancellationComplete(true);
  };

  // If already cancelled
  if (status === "cancelled" && !cancellationComplete) {
    return (
      <main className="cancel-page-shell">
        <div className="cancel-top-bar no-print">
          <button
            type="button"
            className="cancel-back-pill-btn"
            onClick={() => onNavigate && onNavigate("booking-details", { bookingId: id })}
          >
            <span aria-hidden="true">←</span>
            <span>Back to Booking Details</span>
          </button>
        </div>

        <section className="clay-cancel-card">
          <div className="cancel-card-header">
            <div className="cancel-card-title-block">
              <h1>Booking Already Cancelled</h1>
              <p>Reference: {pnr || id}</p>
            </div>
            <span className="details-status-badge status-cancelled">
              ● Cancelled
            </span>
          </div>

          <p style={{ fontSize: "0.92rem", color: "var(--clay-brown)", margin: "8px 0" }}>
            This reservation for <strong>{origin} → {destination}</strong> has already been cancelled.
            You can review the refund audit log, transaction reference, and credit status on the refund page.
          </p>

          <div style={{ display: "flex", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-details-primary"
              onClick={() => onNavigate && onNavigate("booking-refund", { bookingId: id })}
            >
              <span>View Refund Details</span>
              <span aria-hidden="true">→</span>
            </button>
            <button
              type="button"
              className="btn-details-secondary"
              onClick={() => onNavigate && onNavigate("my-bookings")}
            >
              Back to My Bookings
            </button>
          </div>
        </section>
      </main>
    );
  }

  // If journey is already completed
  if (status === "completed") {
    return (
      <main className="cancel-page-shell">
        <div className="cancel-top-bar no-print">
          <button
            type="button"
            className="cancel-back-pill-btn"
            onClick={() => onNavigate && onNavigate("booking-details", { bookingId: id })}
          >
            <span aria-hidden="true">←</span>
            <span>Back to Booking Details</span>
          </button>
        </div>

        <section className="clay-cancel-card">
          <div className="cancel-card-header">
            <div className="cancel-card-title-block">
              <h1>Cancellation Unavailable</h1>
              <p>Reference: {pnr || id}</p>
            </div>
            <span className="details-status-badge status-completed">
              ● Journey Completed
            </span>
          </div>

          <p style={{ fontSize: "0.92rem", color: "var(--clay-brown)", margin: "8px 0" }}>
            This trip on <strong>{travelDate}</strong> from <strong>{origin}</strong> to{" "}
            <strong>{destination}</strong> has already been completed. Completed travel permits cannot be cancelled or refunded.
          </p>

          <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
            <button
              type="button"
              className="btn-details-secondary"
              onClick={() => onNavigate && onNavigate("booking-details", { bookingId: id })}
            >
              Return to Booking Details
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="cancel-page-shell" aria-labelledby="cancel-page-title">
      {/* Top Navigation Strip */}
      <div className="cancel-top-bar no-print">
        <button
          type="button"
          className="cancel-back-pill-btn"
          onClick={() => onNavigate && onNavigate("booking-details", { bookingId: id })}
          aria-label="Back to booking details"
        >
          <span aria-hidden="true">←</span>
          <span>Back to Booking Details</span>
        </button>

        <span className="details-status-badge status-upcoming">
          PNR: {pnr || id}
        </span>
      </div>

      {/* Development Fixture Alert */}
      {isSampleFixture && (
        <div className="cancel-demo-banner no-print" role="status">
          <span className="cancel-banner-icon" aria-hidden="true">ℹ️</span>
          <div className="cancel-banner-text">
            <strong>Demonstration Simulation:</strong> Real booking cancellations require integration with the
            state transport gateway. Submitting this request simulates the cancellation flow without modifying bank accounts.
          </div>
        </div>
      )}

      {cancellationComplete ? (
        <section className="clay-cancel-card" role="alert">
          <div className="cancel-card-header">
            <div className="cancel-card-title-block">
              <h1 style={{ color: "#C0392B" }}>Cancellation Requested (Demo)</h1>
              <p>Reference: {pnr || id}</p>
            </div>
            <span className="details-status-badge status-cancelled">
              ● Cancelled (Demo)
            </span>
          </div>

          <p style={{ fontSize: "0.95rem", color: "var(--clay-brown)", lineHeight: 1.5 }}>
            Your cancellation request for <strong>{selectedSeats.length} seat(s) ({selectedSeats.join(", ")})</strong> has been recorded
            for this browser session.
          </p>

          <div className="policy-info-box">
            <div className="policy-title-row">
              <span>🧾 Next Steps & Refund Audit:</span>
            </div>
            <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--clay-brown)" }}>
              The simulated refund tracking has been initialized. You can inspect the refund schedule,
              simulated bank reversal method, and cancellation timeline on the Refund Details page.
            </p>
          </div>

          <div style={{ display: "flex", gap: 14, marginTop: 14, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-details-primary"
              onClick={() => onNavigate && onNavigate("booking-refund", { bookingId: id })}
            >
              <span>View Refund Details</span>
              <span aria-hidden="true">→</span>
            </button>

            <button
              type="button"
              className="btn-details-secondary"
              onClick={() => onNavigate && onNavigate("my-bookings")}
            >
              Back to My Bookings
            </button>
          </div>
        </section>
      ) : (
        <form onSubmit={handleOpenConfirm} noValidate className="cancel-form-grid">
          {/* 1. Journey Summary Card */}
          <section className="clay-cancel-card" aria-label="Journey Summary">
            <div className="cancel-card-header">
              <div className="cancel-card-title-block">
                <h1 id="cancel-page-title" style={{ fontSize: "1.3rem" }}>
                  Request Ticket Cancellation
                </h1>
                <p>Review journey information and select passengers for cancellation</p>
              </div>
              <div className="payment-method-chip">
                <span>{operatorName}</span>
                {busNumber && <span> • {busNumber}</span>}
              </div>
            </div>

            <div className="journey-visual-row">
              <div className="journey-endpoint-col origin">
                <span className="endpoint-role">Origin</span>
                <span className="endpoint-city">{origin}</span>
                {departureTime && <span className="endpoint-time">{departureTime}</span>}
              </div>

              <div className="journey-mid-col">
                <span className="mid-date-text">🗓️ {travelDate}</span>
                <div className="mid-path-graphic" aria-hidden="true">
                  <span className="mid-path-line" />
                  <span>🚌</span>
                  <span className="mid-path-line" />
                </div>
                <span className="mid-duration-pill">{busType || "Standard Seater"}</span>
              </div>

              <div className="journey-endpoint-col destination">
                <span className="endpoint-role">Destination</span>
                <span className="endpoint-city">{destination}</span>
                {arrivalTime && <span className="endpoint-time">{arrivalTime}</span>}
              </div>
            </div>
          </section>

          {/* 2. Passenger-wise Seat Selection */}
          <section className="clay-cancel-card" aria-label="Passenger Selection">
            <div className="cancel-card-header">
              <div className="cancel-card-title-block">
                <h2>Select Passenger(s) to Cancel</h2>
                <p>Choose individual seats or cancel the entire reservation</p>
              </div>
              <button
                type="button"
                className="btn-details-secondary"
                style={{ padding: "6px 14px", fontSize: "0.8rem" }}
                onClick={handleSelectAll}
              >
                {selectedSeats.length === seats.length ? "Deselect All" : "Select All Seats"}
              </button>
            </div>

            <div className="passenger-selection-list">
              <div className="select-all-row">
                <span>Selected Seats: <strong>{selectedSeats.length} of {seats.length}</strong></span>
                <span>Total Booking Fare: ₹{totalAmount}</span>
              </div>

              {seats.map((seatId, idx) => {
                const passenger = passengers.find((p) => p.seatId === seatId) || passengers[idx];
                const isSelected = selectedSeats.includes(seatId);

                return (
                  <label
                    key={seatId}
                    className={`passenger-checkbox-row ${isSelected ? "selected" : ""}`}
                  >
                    <div className="passenger-checkbox-left">
                      <input
                        type="checkbox"
                        className="clay-checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSeat(seatId)}
                        aria-label={`Select seat ${seatId} for cancellation`}
                      />
                      <span className="passenger-seat-tag">Seat {seatId}</span>
                      <span className="passenger-name-text">
                        {passenger?.fullName || `Passenger ${idx + 1}`}
                      </span>
                      {passenger?.age && (
                        <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                          ({passenger.age} yrs{passenger.gender ? `, ${passenger.gender}` : ""})
                        </span>
                      )}
                    </div>

                    <div className="passenger-seat-fare">
                      ₹{seatFareEstimate}
                    </div>
                  </label>
                );
              })}
            </div>
          </section>

          {/* 3. Reason & Comments Card */}
          <section className="clay-cancel-card" aria-label="Cancellation Reason">
            <div className="cancel-card-header">
              <div className="cancel-card-title-block">
                <h2>Reason for Cancellation</h2>
                <p>Please tell us why you are cancelling this booking</p>
              </div>
            </div>

            <div className="form-field-group">
              <label htmlFor="cancel-reason" className="form-field-label">
                Cancellation Reason <span className="required-star">*</span>
              </label>
              <select
                id="cancel-reason"
                className="clay-select-input"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setErrorMsg("");
                }}
                required
              >
                <option value="">-- Select a reason --</option>
                <option value="Change of travel plans">Change of travel plans</option>
                <option value="Bus timing or schedule mismatch">Bus timing or schedule mismatch</option>
                <option value="Personal or medical emergency">Personal or medical emergency</option>
                <option value="Booked alternate transportation">Booked alternate transportation</option>
                <option value="Accidental duplicate booking">Accidental duplicate booking</option>
                <option value="Other reason">Other reason</option>
              </select>
            </div>

            <div className="form-field-group">
              <label htmlFor="cancel-comments" className="form-field-label">
                Additional Comments (Optional)
              </label>
              <textarea
                id="cancel-comments"
                className="clay-textarea-input"
                rows={3}
                placeholder="Share any additional details regarding your cancellation..."
                value={comments}
                onChange={(e) => setComments(e.target.value)}
              />
            </div>
          </section>

          {/* 4. Cancellation Policy Card */}
          <section className="clay-cancel-card" aria-label="Operator Cancellation Policy">
            <div className="cancel-card-header">
              <div className="cancel-card-title-block">
                <h2>Transport Operator Cancellation Policy</h2>
                <p>Governing rules for West Bengal state bus bookings</p>
              </div>
              <span className="payment-method-chip">Official Rules</span>
            </div>

            <div className="policy-info-box">
              <div className="policy-title-row">
                <span aria-hidden="true">📋</span>
                <span>SBSTC / WBTC / NBSTC Fare Regulations</span>
              </div>
              <ul className="policy-list">
                <li>
                  Cancellations submitted more than 24 hours prior to scheduled departure are eligible for standard refund processing.
                </li>
                <li>
                  Service taxes and convenience fees are non-refundable per state government transit guidelines.
                </li>
                <li>
                  <strong>Policy Disclaimer:</strong> Actual deduction percentages and refund amounts depend on the transport operator&apos;s verified cancellation policy at the time of processing.
                </li>
              </ul>
            </div>

            {/* Estimated Refund Breakdown */}
            <div className="estimated-refund-card">
              <div className="refund-calc-row">
                <span>Selected Seat(s) Fare ({selectedSeats.length} seat{selectedSeats.length > 1 ? "s" : ""}):</span>
                <span className="bold">₹{estimatedRefund}</span>
              </div>
              <div className="refund-calc-row">
                <span>Estimated Deduction:</span>
                <span style={{ color: "var(--text-muted)" }}>Subject to operator policy</span>
              </div>
              <div className="refund-calc-row total-est">
                <span>Estimated Refundable Base:</span>
                <span className="refund-amount-text">₹{estimatedRefund}*</span>
              </div>
              <p className="refund-policy-disclaimer">
                * Note: The final credited refund amount will depend on the operator&apos;s departure cutoff timeline and applicable cancellation charges.
              </p>
            </div>
          </section>

          {errorMsg && (
            <div
              style={{
                padding: "12px 18px",
                background: "#FFF8F7",
                border: "1.5px solid #E74C3C",
                borderRadius: "16px",
                color: "#C0392B",
                fontSize: "0.86rem",
                fontWeight: 750,
              }}
              role="alert"
            >
              ⚠️ {errorMsg}
            </div>
          )}

          {/* 5. Actions Bar */}
          <section className="cancel-actions-bar no-print" aria-label="Cancellation Submission">
            <div>
              <button
                type="button"
                className="btn-details-secondary"
                onClick={() => onNavigate && onNavigate("booking-details", { bookingId: id })}
              >
                Back to Booking Details
              </button>
            </div>

            <button
              type="submit"
              className="btn-danger-confirm"
              disabled={selectedSeats.length === 0}
            >
              <span aria-hidden="true">✕</span>
              <span>Confirm Cancellation ({selectedSeats.length} Seat{selectedSeats.length > 1 ? "s" : ""})</span>
            </button>
          </section>
        </form>
      )}

      {/* Confirmation Dialog before Submission */}
      <ConfirmationDialog
        isOpen={confirmModalOpen}
        title="Confirm Cancellation Request?"
        message={`Are you sure you want to cancel ${selectedSeats.length} seat(s) for booking reference ${pnr || id}? (Demo Simulation: No real transit tickets will be modified).`}
        confirmLabel="Yes, Submit Cancellation"
        cancelLabel="Keep Booking"
        isDanger={true}
        onConfirm={handleConfirmCancellation}
        onCancel={() => setConfirmModalOpen(false)}
      />
    </main>
  );
}
