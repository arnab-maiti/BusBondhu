import "./Notifications.css";

export default function NotificationCard({
  notification,
  onToggleRead,
  onDelete,
  onAction,
}) {
  const {
    id,
    category,
    title,
    message,
    categoryIcon,
    timestamp,
    isRead,
    actionLabel,
  } = notification;

  const handleActionClick = () => {
    if (!isRead && onToggleRead) {
      onToggleRead(id, false);
    }
    if (onAction) {
      onAction(notification);
    }
  };

  return (
    <article
      className={`notif-clay-card ${!isRead ? "unread" : ""}`}
      aria-label={`${title} (${category} notification)`}
    >
      {/* Category Icon */}
      <div className="notif-card-icon-circle" aria-hidden="true">
        {categoryIcon || "🔔"}
      </div>

      {/* Main Content Area */}
      <div className="notif-card-main">
        <div className="notif-card-meta-row">
          <span className={`notif-category-tag cat-${category}`}>
            {category}
          </span>
          {timestamp && <span className="notif-card-timestamp">{timestamp}</span>}
          {!isRead && (
            <span
              className="notif-unread-dot"
              title="Unread alert"
              aria-label="Unread alert"
            />
          )}
        </div>

        <h3 className="notif-card-title">{title}</h3>
        <p className="notif-card-message">{message}</p>

        {/* Action Buttons */}
        <div className="notif-card-actions">
          {actionLabel && (
            <button
              type="button"
              className="notif-action-btn-primary"
              onClick={handleActionClick}
            >
              <span>{actionLabel}</span>
              <span aria-hidden="true">→</span>
            </button>
          )}

          <button
            type="button"
            className="notif-action-btn-ghost"
            onClick={() => onToggleRead && onToggleRead(id, isRead)}
            aria-label={isRead ? `Mark "${title}" as unread` : `Mark "${title}" as read`}
          >
            <span aria-hidden="true">{isRead ? "✉️" : "✓"}</span>
            <span>{isRead ? "Mark Unread" : "Mark as Read"}</span>
          </button>

          <button
            type="button"
            className="notif-action-btn-ghost notif-action-btn-delete"
            onClick={() => onDelete && onDelete(id)}
            aria-label={`Delete notification "${title}"`}
          >
            <span aria-hidden="true">🗑️</span>
            <span>Delete</span>
          </button>
        </div>
      </div>
    </article>
  );
}
