import { useState, useEffect, useRef } from "react";
import { countUnreadNotifications } from "./notificationFixtures";
import "./Notifications.css";

export default function NotificationBell({
  notifications = [],
  onUpdateNotifications,
  onNavigate,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef(null);

  const unreadCount = countUnreadNotifications(notifications);
  const latestNotifications = notifications.slice(0, 5);

  // Close when clicking outside or pressing Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const handleMarkAllRead = (e) => {
    e.stopPropagation();
    if (onUpdateNotifications) {
      const updated = notifications.map((n) => ({ ...n, isRead: true }));
      onUpdateNotifications(updated);
    }
  };

  const handleItemClick = (notif) => {
    // Mark as read
    if (!notif.isRead && onUpdateNotifications) {
      const updated = notifications.map((n) =>
        n.id === notif.id ? { ...n, isRead: true } : n
      );
      onUpdateNotifications(updated);
    }

    setIsOpen(false);

    // Navigate to related target route if applicable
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
    } else if (onNavigate) {
      onNavigate("notifications");
    }
  };

  const handleViewAll = () => {
    setIsOpen(false);
    if (onNavigate) {
      onNavigate("notifications");
    }
  };

  return (
    <div className="notif-bell-container" ref={containerRef}>
      <button
        type="button"
        className={`notif-bell-btn ${isOpen ? "active" : ""}`}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={isOpen}
        aria-haspopup="true"
      >
        <span aria-hidden="true">🔔</span>
        {unreadCount > 0 && (
          <span className="notif-badge" aria-label={`${unreadCount} unread alerts`}>
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {/* Compact Dropdown Panel */}
      {isOpen && (
        <div
          className="notif-dropdown-pane"
          role="dialog"
          aria-label="Recent Passenger Alerts"
        >
          <div className="dropdown-header">
            <div className="dropdown-title-row">
              <h3 className="dropdown-title">Notifications</h3>
              {unreadCount > 0 && (
                <span className="dropdown-badge">{unreadCount} new</span>
              )}
            </div>

            {unreadCount > 0 && (
              <button
                type="button"
                className="dropdown-mark-read-btn"
                onClick={handleMarkAllRead}
              >
                Mark all read
              </button>
            )}
          </div>

          <div className="dropdown-list" role="list">
            {latestNotifications.length > 0 ? (
              latestNotifications.map((notif) => (
                <button
                  key={notif.id}
                  type="button"
                  className={`dropdown-item ${!notif.isRead ? "unread" : ""}`}
                  onClick={() => handleItemClick(notif)}
                  role="listitem"
                >
                  <div className="dropdown-item-icon" aria-hidden="true">
                    {notif.categoryIcon || "🔔"}
                  </div>
                  <div className="dropdown-item-content">
                    <span className="dropdown-item-title">{notif.title}</span>
                    <span className="dropdown-item-msg">{notif.message}</span>
                    <span className="dropdown-item-time">{notif.timestamp}</span>
                  </div>
                </button>
              ))
            ) : (
              <div className="dropdown-empty">
                <span>No alerts right now.</span>
              </div>
            )}
          </div>

          <div className="dropdown-footer">
            <button
              type="button"
              className="dropdown-view-all-link"
              onClick={handleViewAll}
            >
              <span>View All Notifications</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
