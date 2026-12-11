import { useMemo } from "react";
import { findBookingById } from "./bookingFixtures";
import "./Cancellation.css";

export default function RefundDetailsPage({ bookingId, onNavigate }) {
  const booking = useMemo(() => {
    return findBookingById(bookingId);
  }, [bookingId]);

  if (!booking) {
    return (
      <main className="cancel-page-shell" aria-labelledby="refund-notfound-title">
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
          <h1 id="refund-notfound-title">Booking Record Not Found</h1>
          <p style={{ maxWidth: 440, color: "var(--text-muted)", fontSize: "0.9rem" }}>
            No refund or reservation record exists for reference{" "}
            <strong>{bookingId || "unspecified"}</strong>.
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
    origin,
    destination,
    travelDate,
    totalAmount,
    cancellationStatus,
    cancellationDate,
    cancellationReason,
    cancelledSeats = [],
    refundStatus,
    refundAmount,
    refundMethod,
    refundTransactionRef,
    refundProcessedAt,
    isSampleFixture,
  } = booking;

  const isCancelled = status === "cancelled";

  const handlePrint = () => {
    window.print();
  };

  // Determine active step in tracker stepper
  // 1: Submitted, 2: Operator Review, 3: Processing, 4: Completed
  const currentStep = refundStatus === "Completed"
    ? 4
    : refundStatus === "Processing"
      ? 3
      : refundStatus === "Pending"
        ? 2
        : 1;

  const getStatusBadgeClass = (statusStr) => {
    switch (statusStr?.toLowerCase()) {
      case "completed":
        return "status-completed";
      case "processing":
        return "status-processing";
      case "pending":
        return "status-pending";
      case "failed":
        return "status-failed";
      default:
        return "status-na";
    }
  };

  return (
    <main className="cancel-page-shell" aria-labelledby="refund-details-title">
      {/* Top Navigation */}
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

        <span className={`refund-status-pill ${getStatusBadgeClass(refundStatus)}`}>
          ● Refund: {refundStatus || "Not Applicable"}
        </span>
      </div>

      {/* Truthful Prototype Alert */}
      {isSampleFixture && (
        <div className="cancel-demo-banner no-print" role="status">
          <span className="cancel-banner-icon" aria-hidden="true">ℹ️</span>
          <div className="cancel-banner-text">
            <strong>Demonstration Refund Audit:</strong> Refund tracking data shown here reflects interface prototype
            fixtures and simulated session cancellations. No actual bank transfers or debit reversals occur.
          </div>
        </div>
      )}

      {/* 1. Refund Summary Card */}
      <section className="clay-cancel-card" aria-label="Refund Overview">
        <div className="cancel-card-header">
          <div className="cancel-card-title-block">
            <h1 id="refund-details-title" style={{ fontSize: "1.35rem" }}>
              Refund Audit & Status
            </h1>
            <p>Official cancellation transaction record and disbursement progress</p>
          </div>
          <span className="details-status-badge status-upcoming">
            PNR: {pnr || id}
          </span>
        </div>

        {/* If booking is NOT cancelled */}
        {!isCancelled ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="policy-info-box" style={{ background: "#FFFDF9" }}>
              <div className="policy-title-row">
                <span>ℹ️ Refund Status: Not Applicable</span>
              </div>
              <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--clay-brown)" }}>
                This reservation is currently <strong>active and confirmed</strong> for{" "}
                <strong>{origin} → {destination}</strong> on <strong>{travelDate}</strong>.
                Refund tracking will be initiated only if a cancellation request is submitted.
              </p>
            </div>

            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6 }}>
              <button
                type="button"
                className="btn-danger-confirm"
                onClick={() => onNavigate && onNavigate("booking-cancel", { bookingId: id })}
              >
                Request Cancellation
              </button>
              <button
                type="button"
                className="btn-details-secondary"
                onClick={() => onNavigate && onNavigate("my-bookings")}
              >
                Back to My Bookings
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Visual Stepper Tracker */}
            <div className="refund-tracker-stepper" aria-label="Refund Progress Stepper">
              <div className={`tracker-step-item ${currentStep >= 1 ? "step-done" : ""}`}>
                <div className="tracker-step-bubble">{currentStep > 1 ? "✓" : "1"}</div>
                <span className="tracker-step-label">Cancellation Requested</span>
              </div>

              <div className={`tracker-step-item ${currentStep >= 2 ? "step-done" : (currentStep === 1 ? "step-active" : "")}`}>
                <div className="tracker-step-bubble">{currentStep > 2 ? "✓" : "2"}</div>
                <span className="tracker-step-label">Operator Fare Audit</span>
              </div>

              <div className={`tracker-step-item ${currentStep >= 3 ? "step-done" : (currentStep === 2 ? "step-active" : "")}`}>
                <div className="tracker-step-bubble">{currentStep > 3 ? "✓" : "3"}</div>
                <span className="tracker-step-label">Bank Gateway Reversal</span>
              </div>

              <div className={`tracker-step-item ${currentStep === 4 ? "step-done" : ""}`}>
                <div className="tracker-step-bubble">{currentStep === 4 ? "✓" : "4"}</div>
                <span className="tracker-step-label">Refund Completed</span>
              </div>
            </div>

            {/* Refund Meta Grid */}
            <div className="refund-meta-grid">
              <div className="refund-meta-card">
                <span className="refund-meta-lbl">Cancellation Status</span>
                <span className="refund-meta-val" style={{ color: "#C0392B" }}>
                  {cancellationStatus || "Cancelled"}
                </span>
              </div>

              <div className="refund-meta-card">
                <span className="refund-meta-lbl">Original Amount Paid</span>
                <span className="refund-meta-val">₹{totalAmount}</span>
              </div>

              <div className="refund-meta-card">
                <span className="refund-meta-lbl">Refund Status</span>
                <span className="refund-meta-val" style={{ color: refundStatus === "Completed" ? "#1E8449" : "var(--clay-orange)" }}>
                  {refundStatus}
                </span>
              </div>

              <div className="refund-meta-card">
                <span className="refund-meta-lbl">Approved Refund Amount</span>
                <span className="refund-meta-val" style={{ color: "#1E8449", fontSize: "1.2rem" }}>
                  {refundAmount !== null && refundAmount !== undefined ? `₹${refundAmount}` : "Subject to policy"}
                </span>
              </div>

              <div className="refund-meta-card">
                <span className="refund-meta-lbl">Disbursement Method</span>
                <span className="refund-meta-val" style={{ fontSize: "0.92rem" }}>
                  {refundMethod || "Original Payment Source"}
                </span>
              </div>

              <div className="refund-meta-card">
                <span className="refund-meta-lbl">Refund Transaction Ref</span>
                <span className="refund-meta-val code-font" style={{ fontSize: "0.88rem" }}>
                  {refundTransactionRef || "PENDING-GATEWAY-REF"}
                </span>
              </div>
            </div>
          </>
        )}
      </section>

      {/* 2. Cancellation Context Card (if cancelled) */}
      {isCancelled && (
        <section className="clay-cancel-card" aria-label="Cancellation Log Details">
          <div className="cancel-card-header">
            <div className="cancel-card-title-block">
              <h2>Cancellation Log & Audit Details</h2>
              <p>Recorded timestamp and operator reference</p>
            </div>
            <span className="payment-method-chip">
              Operator: {operatorName || "Bengal State Transit"}
            </span>
          </div>

          <div className="info-stat-block" style={{ background: "#FFFFFF" }}>
            <span className="stat-block-label">Cancellation Requested At</span>
            <span className="stat-block-value" style={{ fontSize: "0.95rem" }}>
              {cancellationDate || refundProcessedAt || "Recent Session Request"}
            </span>
          </div>

          <div className="info-stat-block" style={{ background: "#FFFFFF" }}>
            <span className="stat-block-label">Reason Stated</span>
            <span className="stat-block-value" style={{ fontSize: "0.95rem" }}>
              {cancellationReason || "Change of travel plans"}
            </span>
          </div>

          {cancelledSeats && cancelledSeats.length > 0 && (
            <div className="info-stat-block" style={{ background: "#FFFFFF" }}>
              <span className="stat-block-label">Cancelled Seats</span>
              <span className="stat-block-value" style={{ color: "var(--clay-orange)", fontSize: "0.95rem" }}>
                {cancelledSeats.join(", ")}
              </span>
            </div>
          )}

          <div className="policy-info-box">
            <div className="policy-title-row">
              <span aria-hidden="true">⏱️</span>
              <span>Banking TAT (Turnaround Time) Information:</span>
            </div>
            <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--clay-brown)", lineHeight: 1.5 }}>
              UPI refunds typically reflect in bank accounts within 2–4 hours of operator reconciliation.
              Credit card and Net Banking refunds take 3–5 working days depending on the issuing bank.
            </p>
          </div>
        </section>
      )}

      {/* 3. Actions Bar */}
      <section className="cancel-actions-bar no-print" aria-label="Refund Page Actions">
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn-details-secondary"
            onClick={() => onNavigate && onNavigate("booking-details", { bookingId: id })}
          >
            ← Back to Booking Details
          </button>

          <button
            type="button"
            className="btn-details-secondary"
            onClick={() => onNavigate && onNavigate("my-bookings")}
          >
            My Bookings
          </button>
        </div>

        {isCancelled && (
          <button
            type="button"
            className="btn-details-primary"
            onClick={handlePrint}
            aria-label="Print refund receipt"
          >
            <span aria-hidden="true">🖨️</span>
            <span>Print Refund Slip</span>
          </button>
        )}
      </section>
    </main>
  );
}
