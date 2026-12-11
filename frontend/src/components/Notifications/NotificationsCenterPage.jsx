import { useState, useMemo } from "react";
import NotificationCard from "./NotificationCard";
import ConfirmationDialog from "../Profile/ConfirmationDialog";
import { DEFAULT_NOTIFICATIONS_FIXTURE } from "./notificationFixtures";
import "./Notifications.css";

export default function NotificationsCenterPage({
  notifications = [],
  onUpdateNotifications,
  onNavigate,
}) {
  const [activeFilter, setActiveFilter] = useState("all");
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [bannerFeedback, setBannerFeedback] = useState("");

  // Counts for filter pills
  const counts = useMemo(() => {
    return {
      all: notifications.length,
      unread: notifications.filter((n) => !n.isRead).length,
      booking: notifications.filter((n) => n.category === "booking").length,
      journey: notifications.filter((n) => n.category === "journey").length,
      payment: notifications.filter((n) => n.category === "payment").length,
      account: notifications.filter((n) => n.category === "account").length,
    };
  }, [notifications]);

  // Filtered notifications
  const filteredNotifications = useMemo(() => {
    if (activeFilter === "unread") {
      return notifications.filter((n) => !n.isRead);
    }
    if (activeFilter === "all") {
      return notifications;
    }
    return notifications.filter((n) => n.category === activeFilter);
  }, [notifications, activeFilter]);

  const handleToggleRead = (id, currentIsRead) => {
    if (!onUpdateNotifications) return;
    const updated = notifications.map((n) =>
      n.id === id ? { ...n, isRead: !currentIsRead } : n
    );
    onUpdateNotifications(updated);
  };

  const handleDelete = (id) => {
    if (!onUpdateNotifications) return;
    const updated = notifications.filter((n) => n.id !== id);
    onUpdateNotifications(updated);
  };

  const handleMarkAllRead = () => {
    if (!onUpdateNotifications) return;
    const updated = notifications.map((n) => ({ ...n, isRead: true }));
    onUpdateNotifications(updated);
    setBannerFeedback("All notifications marked as read.");
    setTimeout(() => setBannerFeedback(""), 3000);
  };

  const handleClearAllConfirmed = () => {
    setClearModalOpen(false);
    if (onUpdateNotifications) {
      onUpdateNotifications([]);
    }
  };

  const handleRestoreFixtures = () => {
    if (onUpdateNotifications) {
      onUpdateNotifications(DEFAULT_NOTIFICATIONS_FIXTURE);
      setBannerFeedback("Demo notifications restored to default state.");
      setTimeout(() => setBannerFeedback(""), 3000);
    }
  };

  const handleActionClick = (notif) => {
    if (onNavigate && notif.actionRoute) {
      if (notif.actionRoute === "booking-ticket" && notif.targetId) {
        onNavigate("booking-ticket", { bookingId: notif.targetId });
      } else if (notif.actionRoute === "booking-details" && notif.targetId) {
        onNavigate("booking-details", { bookingId: notif.targetId });
      } else if (notif.actionRoute === "booking-refund" && notif.targetId) {
        onNavigate("booking-refund", { bookingId: notif.targetId });
      } else if (notif.actionRoute === "track" && notif.tripId) {
        onNavigate("track", { tripId: notif.tripId });
      } else {
        onNavigate(notif.actionRoute);
      }
    }
  };

  return (
    <main className="notifications-page-shell" aria-labelledby="notif-center-title">
      {/* Top Navigation Strip */}
      <div className="notif-top-bar">
        <button
          type="button"
          className="notif-back-btn"
          onClick={() => onNavigate && onNavigate("dashboard")}
          aria-label="Back to home dashboard"
        >
          <span aria-hidden="true">←</span>
          <span>Back to Home</span>
        </button>

        <div className="notif-header-actions">
          {counts.unread > 0 && (
            <button
              type="button"
              className="btn-details-secondary"
              style={{ padding: "7px 16px", fontSize: "0.82rem" }}
              onClick={handleMarkAllRead}
            >
              <span aria-hidden="true">✓</span>
              <span>Mark All as Read ({counts.unread})</span>
            </button>
          )}

          {notifications.length > 0 ? (
            <button
              type="button"
              className="notif-action-btn-ghost notif-action-btn-delete"
              style={{ fontSize: "0.82rem", padding: "6px 12px" }}
              onClick={() => setClearModalOpen(true)}
            >
              <span>Clear All</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn-details-secondary"
              style={{ padding: "7px 16px", fontSize: "0.82rem" }}
              onClick={handleRestoreFixtures}
            >
              <span>Restore Demo Alerts</span>
            </button>
          )}
        </div>
      </div>

      {/* Header Heading */}
      <header>
        <h1 id="notif-center-title" className="notif-header-heading">
          Notifications Center
        </h1>
        <p className="notif-header-sub">
          Stay updated on your ticket bookings, live bus schedules, and refunds across West Bengal transit routes.
        </p>
      </header>

      {/* Truthful Prototype Alert */}
      <div className="cancel-demo-banner" role="status">
        <span className="cancel-banner-icon" aria-hidden="true">ℹ️</span>
        <div className="cancel-banner-text">
          <strong>Development Fixture Data:</strong> These notifications are preloaded sample fixtures for
          interface demonstration. Real dispatch notices and delay warnings will be issued by authorized SBSTC / WBTC transit networks.
        </div>
      </div>

      {bannerFeedback && (
        <div
          style={{
            padding: "10px 16px",
            background: "#EAF7EE",
            border: "1.5px solid #27AE60",
            borderRadius: "14px",
            color: "#1E8449",
            fontSize: "0.84rem",
            fontWeight: 750,
          }}
          role="status"
        >
          ✓ {bannerFeedback}
        </div>
      )}

      {/* Filter Tabs */}
      <nav className="notif-filter-nav" aria-label="Filter notifications by category">
        <button
          type="button"
          className={`notif-filter-tab ${activeFilter === "all" ? "active" : ""}`}
          onClick={() => setActiveFilter("all")}
          aria-selected={activeFilter === "all"}
          role="tab"
        >
          <span>All Alerts</span>
          <span className="notif-tab-count">{counts.all}</span>
        </button>

        <button
          type="button"
          className={`notif-filter-tab ${activeFilter === "unread" ? "active" : ""}`}
          onClick={() => setActiveFilter("unread")}
          aria-selected={activeFilter === "unread"}
          role="tab"
        >
          <span>Unread</span>
          <span className="notif-tab-count">{counts.unread}</span>
        </button>

        <button
          type="button"
          className={`notif-filter-tab ${activeFilter === "booking" ? "active" : ""}`}
          onClick={() => setActiveFilter("booking")}
          aria-selected={activeFilter === "booking"}
          role="tab"
        >
          <span>Bookings</span>
          <span className="notif-tab-count">{counts.booking}</span>
        </button>

        <button
          type="button"
          className={`notif-filter-tab ${activeFilter === "journey" ? "active" : ""}`}
          onClick={() => setActiveFilter("journey")}
          aria-selected={activeFilter === "journey"}
          role="tab"
        >
          <span>Journey & Live</span>
          <span className="notif-tab-count">{counts.journey}</span>
        </button>

        <button
          type="button"
          className={`notif-filter-tab ${activeFilter === "payment" ? "active" : ""}`}
          onClick={() => setActiveFilter("payment")}
          aria-selected={activeFilter === "payment"}
          role="tab"
        >
          <span>Payments & Refunds</span>
          <span className="notif-tab-count">{counts.payment}</span>
        </button>

        <button
          type="button"
          className={`notif-filter-tab ${activeFilter === "account" ? "active" : ""}`}
          onClick={() => setActiveFilter("account")}
          aria-selected={activeFilter === "account"}
          role="tab"
        >
          <span>Account</span>
          <span className="notif-tab-count">{counts.account}</span>
        </button>
      </nav>

      {/* Notification Cards List */}
      {filteredNotifications.length > 0 ? (
        <div className="notif-cards-stack" role="feed" aria-label="Notifications list">
          {filteredNotifications.map((notif) => (
            <NotificationCard
              key={notif.id}
              notification={notif}
              onToggleRead={handleToggleRead}
              onDelete={handleDelete}
              onAction={handleActionClick}
            />
          ))}
        </div>
      ) : (
        /* Empty State */
        <div className="notif-empty-state-card" role="status">
          <div className="notif-empty-icon-circle" aria-hidden="true">
            🔔
          </div>
          <h2 className="notif-empty-title">
            {activeFilter === "unread"
              ? "All caught up!"
              : activeFilter === "all"
                ? "No notifications right now"
                : `No ${activeFilter} notifications`}
          </h2>
          <p className="notif-empty-desc">
            {activeFilter === "unread"
              ? "You don't have any unread notifications. Check other tabs or return to your journey dashboard."
              : notifications.length === 0
                ? "You have cleared all alerts. You can restore the demonstration fixtures at any time."
                : `No notifications recorded under the ${activeFilter} category.`}
          </p>

          <div style={{ display: "flex", gap: 12, marginTop: 8, flexWrap: "wrap" }}>
            {activeFilter !== "all" && (
              <button
                type="button"
                className="btn-details-secondary"
                onClick={() => setActiveFilter("all")}
              >
                View All Notifications
              </button>
            )}

            {notifications.length === 0 ? (
              <button
                type="button"
                className="btn-details-primary"
                onClick={handleRestoreFixtures}
              >
                Restore Demo Alerts
              </button>
            ) : (
              <button
                type="button"
                className="btn-details-primary"
                onClick={() => onNavigate && onNavigate("search")}
              >
                Find Buses →
              </button>
            )}
          </div>
        </div>
      )}

      {/* Clear All Confirmation Modal */}
      <ConfirmationDialog
        isOpen={clearModalOpen}
        title="Clear All Notifications?"
        message="Are you sure you want to dismiss and clear all notification cards? You can restore the demo fixtures at any time."
        confirmLabel="Yes, Clear All"
        cancelLabel="Keep Alerts"
        isDanger={true}
        onConfirm={handleClearAllConfirmed}
        onCancel={() => setClearModalOpen(false)}
      />
    </main>
  );
}
