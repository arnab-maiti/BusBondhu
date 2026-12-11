import { useEffect } from "react";

export function ConfirmationDialog({
  isOpen,
  title = "Confirm Action",
  message = "Are you sure you want to proceed?",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  isDanger = false,
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        onCancel && onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  return (
    <div
      className="clay-modal-overlay"
      role="presentation"
      onClick={onCancel}
    >
      <div
        className="clay-modal-box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirmation-dialog-title"
        aria-describedby="confirmation-dialog-message"
        onClick={(e) => e.stopPropagation()}
      >
        {isDanger && (
          <div className="modal-danger-icon" aria-hidden="true">
            ⚠️
          </div>
        )}

        <h3 id="confirmation-dialog-title" className="modal-title-text">
          {title}
        </h3>

        <p id="confirmation-dialog-message" className="modal-body-copy">
          {message}
        </p>

        <div className="modal-actions-row">
          <button
            type="button"
            className="btn-clay-secondary"
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={isDanger ? "btn-danger-clay" : "btn-clay-primary"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ConfirmationDialog;
