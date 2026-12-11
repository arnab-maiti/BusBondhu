import { useState } from "react";
import SettingsToggle from "./SettingsToggle.jsx";
import ConfirmationDialog from "./ConfirmationDialog.jsx";
import "./Profile.css";

export function AccountSettingsPage({ profile, onUpdatePreferences, onNavigate }) {
  // Preferences state
  const [preferences, setPreferences] = useState({
    language: profile?.preferences?.language || "English",
    emailNotifications: profile?.preferences?.emailNotifications ?? true,
    smsNotifications: profile?.preferences?.smsNotifications ?? true,
    profileVisibility: profile?.preferences?.profileVisibility || "transit-only",
    dataSharing: profile?.preferences?.dataSharing ?? true,
  });

  const [prefSaveNotice, setPrefSaveNotice] = useState(false);

  // Password state
  const [passwordState, setPasswordState] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [passwordErrors, setPasswordErrors] = useState({});
  const [passwordSuccess, setPasswordSuccess] = useState("");

  // Modals & Action states
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [actionAlert, setActionAlert] = useState("");

  const handlePrefToggle = (field, val) => {
    const updated = { ...preferences, [field]: val };
    setPreferences(updated);
    setPrefSaveNotice(true);
    if (onUpdatePreferences) {
      onUpdatePreferences(updated);
    }
    setTimeout(() => setPrefSaveNotice(false), 3000);
  };

  const handleLanguageChange = (e) => {
    const val = e.target.value;
    const updated = { ...preferences, language: val };
    setPreferences(updated);
    setPrefSaveNotice(true);
    if (onUpdatePreferences) {
      onUpdatePreferences(updated);
    }
    setTimeout(() => setPrefSaveNotice(false), 3000);
  };

  const handleVisibilityChange = (e) => {
    const val = e.target.value;
    const updated = { ...preferences, profileVisibility: val };
    setPreferences(updated);
    setPrefSaveNotice(true);
    if (onUpdatePreferences) {
      onUpdatePreferences(updated);
    }
    setTimeout(() => setPrefSaveNotice(false), 3000);
  };

  const handlePasswordSubmit = (e) => {
    e.preventDefault();
    const errs = {};
    if (!passwordState.currentPassword) {
      errs.currentPassword = "Enter your current password";
    }
    if (!passwordState.newPassword) {
      errs.newPassword = "Enter a new password";
    } else if (passwordState.newPassword.length < 8) {
      errs.newPassword = "Password must be at least 8 characters long";
    }
    if (passwordState.newPassword !== passwordState.confirmPassword) {
      errs.confirmPassword = "Passwords do not match";
    }

    setPasswordErrors(errs);
    if (Object.keys(errs).length === 0) {
      setPasswordSuccess("Password updated successfully! (Demo mode: no credentials sent to server)");
      setPasswordState({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setTimeout(() => setPasswordSuccess(""), 4000);
    }
  };

  const handleLogout = () => {
    setActionAlert("Logged out of demo passenger session.");
    setTimeout(() => {
      onNavigate && onNavigate("login");
    }, 1200);
  };

  const handleDeleteConfirm = () => {
    setIsDeleteModalOpen(false);
    setActionAlert("Account deletion requested (Demo only: local profile cleared).");
    if (onNavigate) {
      setTimeout(() => onNavigate("home"), 1500);
    }
  };

  return (
    <div className="profile-page-shell">
      {/* Top Strip */}
      <div className="profile-top-strip">
        <button
          type="button"
          className="profile-back-pill-btn"
          onClick={() => onNavigate && onNavigate("profile")}
          aria-label="Back to profile overview"
        >
          <span aria-hidden="true">←</span>
          <span>Back to Profile</span>
        </button>

        <div className="profile-tab-switcher" role="tablist">
          <button
            type="button"
            className="profile-tab-btn"
            role="tab"
            aria-selected="false"
            onClick={() => onNavigate && onNavigate("profile")}
          >
            <span aria-hidden="true">👤</span>
            <span>Profile Overview</span>
          </button>
          <button
            type="button"
            className="profile-tab-btn"
            role="tab"
            aria-selected="false"
            onClick={() => onNavigate && onNavigate("profile-edit")}
          >
            <span aria-hidden="true">✏️</span>
            <span>Edit Profile</span>
          </button>
          <button
            type="button"
            className="profile-tab-btn active"
            role="tab"
            aria-selected="true"
          >
            <span aria-hidden="true">⚙️</span>
            <span>Account Settings</span>
          </button>
        </div>
      </div>

      {actionAlert && (
        <div
          style={{
            padding: "12px 18px",
            background: "#FCEFE8",
            border: "1.5px solid #C96535",
            borderRadius: "16px",
            color: "#55372D",
            fontSize: "0.88rem",
            fontWeight: 750,
          }}
          role="status"
        >
          {actionAlert}
        </div>
      )}

      {prefSaveNotice && (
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
          ✓ Preferences automatically saved for this session.
        </div>
      )}

      <div className="settings-stack">
        {/* 1. Account Preferences */}
        <section className="settings-group-card" aria-label="Account Preferences">
          <div className="settings-card-header">
            <div className="settings-icon-badge" aria-hidden="true">
              ⚙️
            </div>
            <div className="settings-card-title-block">
              <h3>Account Preferences</h3>
              <p>Customize your language and passenger notification channels</p>
            </div>
          </div>

          <div className="settings-items-list">
            {/* Preferred Language */}
            <div className="settings-toggle-row">
              <div className="toggle-info-text">
                <label htmlFor="pref-language" className="toggle-main-label">
                  Preferred App Language
                </label>
                <span className="toggle-sub-hint">
                  Selected language will be used across ticket receipts & SMS alerts
                </span>
              </div>
              <div style={{ minWidth: 160 }}>
                <select
                  id="pref-language"
                  className="clay-form-input form-select-input"
                  style={{ padding: "8px 36px 8px 14px", fontSize: "0.86rem" }}
                  value={preferences.language}
                  onChange={handleLanguageChange}
                >
                  <option value="English">English</option>
                  <option value="বাংলা">বাংলা (Bengali)</option>
                  <option value="हिन्दी">हिन्दी (Hindi)</option>
                </select>
              </div>
            </div>

            {/* Email Notifications */}
            <SettingsToggle
              id="pref-email-notif"
              label="Email Notifications"
              description="Receive e-tickets, booking receipts, and schedule updates via email"
              checked={preferences.emailNotifications}
              onChange={(val) => handlePrefToggle("emailNotifications", val)}
            />

            {/* SMS Notifications */}
            <SettingsToggle
              id="pref-sms-notif"
              label="SMS Boarding Alerts"
              description="Receive conductor boarding reminders and live tracking links via SMS"
              checked={preferences.smsNotifications}
              onChange={(val) => handlePrefToggle("smsNotifications", val)}
            />
          </div>
        </section>

        {/* 2. Privacy Settings */}
        <section className="settings-group-card" aria-label="Privacy Settings">
          <div className="settings-card-header">
            <div className="settings-icon-badge" aria-hidden="true">
              🔒
            </div>
            <div className="settings-card-title-block">
              <h3>Privacy & Data Sharing</h3>
              <p>Control profile visibility and journey research data options</p>
            </div>
          </div>

          <div className="settings-items-list">
            <div className="settings-toggle-row">
              <div className="toggle-info-text">
                <label htmlFor="pref-visibility" className="toggle-main-label">
                  Passenger Profile Visibility
                </label>
                <span className="toggle-sub-hint">
                  Defines who can verify your passenger name during transit
                </span>
              </div>
              <div style={{ minWidth: 190 }}>
                <select
                  id="pref-visibility"
                  className="clay-form-input form-select-input"
                  style={{ padding: "8px 36px 8px 14px", fontSize: "0.86rem" }}
                  value={preferences.profileVisibility}
                  onChange={handleVisibilityChange}
                >
                  <option value="transit-only">Transit Crew Only (Conductor)</option>
                  <option value="private">Private (Only Ticket ID)</option>
                  <option value="public">Public Passenger</option>
                </select>
              </div>
            </div>

            <SettingsToggle
              id="pref-data-sharing"
              label="Anonymous Transit Route Optimization"
              description="Contribute anonymized journey times to help WBTC & SBSTC optimize bus frequencies"
              checked={preferences.dataSharing}
              onChange={(val) => handlePrefToggle("dataSharing", val)}
            />
          </div>
        </section>

        {/* 3. Security Settings (Change Password) */}
        <section className="settings-group-card" aria-label="Security Settings">
          <div className="settings-card-header">
            <div className="settings-icon-badge" aria-hidden="true">
              🛡️
            </div>
            <div className="settings-card-title-block">
              <h3>Security & Password</h3>
              <p>Update your login credentials to keep your passenger account secure</p>
            </div>
          </div>

          {passwordSuccess && (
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
              role="alert"
            >
              ✓ {passwordSuccess}
            </div>
          )}

          <form className="security-password-box" onSubmit={handlePasswordSubmit}>
            {/* Current Password */}
            <div className="form-field-group">
              <label htmlFor="curr-pass" className="form-field-label">
                Current Password <span className="required-star">*</span>
              </label>
              <div className="password-input-with-eye">
                <input
                  id="curr-pass"
                  type={showCurrent ? "text" : "password"}
                  placeholder="Enter current password"
                  value={passwordState.currentPassword}
                  onChange={(e) =>
                    setPasswordState((prev) => ({ ...prev, currentPassword: e.target.value }))
                  }
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent(!showCurrent)}
                  style={{ background: "none", border: "none", cursor: "pointer", padding: "6px" }}
                  aria-label={showCurrent ? "Hide current password" : "Show current password"}
                >
                  {showCurrent ? "🙈" : "👁️"}
                </button>
              </div>
              {passwordErrors.currentPassword && (
                <span className="field-error-hint">{passwordErrors.currentPassword}</span>
              )}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 16 }}>
              {/* New Password */}
              <div className="form-field-group">
                <label htmlFor="new-pass" className="form-field-label">
                  New Password (min 8 chars) <span className="required-star">*</span>
                </label>
                <div className="password-input-with-eye">
                  <input
                    id="new-pass"
                    type={showNew ? "text" : "password"}
                    placeholder="Enter new password"
                    value={passwordState.newPassword}
                    onChange={(e) =>
                      setPasswordState((prev) => ({ ...prev, newPassword: e.target.value }))
                    }
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew(!showNew)}
                    style={{ background: "none", border: "none", cursor: "pointer", padding: "6px" }}
                    aria-label={showNew ? "Hide new password" : "Show new password"}
                  >
                    {showNew ? "🙈" : "👁️"}
                  </button>
                </div>
                {passwordErrors.newPassword && (
                  <span className="field-error-hint">{passwordErrors.newPassword}</span>
                )}
              </div>

              {/* Confirm New Password */}
              <div className="form-field-group">
                <label htmlFor="conf-pass" className="form-field-label">
                  Confirm New Password <span className="required-star">*</span>
                </label>
                <div className="password-input-with-eye">
                  <input
                    id="conf-pass"
                    type={showConfirm ? "text" : "password"}
                    placeholder="Repeat new password"
                    value={passwordState.confirmPassword}
                    onChange={(e) =>
                      setPasswordState((prev) => ({ ...prev, confirmPassword: e.target.value }))
                    }
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm(!showConfirm)}
                    style={{ background: "none", border: "none", cursor: "pointer", padding: "6px" }}
                    aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                  >
                    {showConfirm ? "🙈" : "👁️"}
                  </button>
                </div>
                {passwordErrors.confirmPassword && (
                  <span className="field-error-hint">{passwordErrors.confirmPassword}</span>
                )}
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
              <button type="submit" className="btn-clay-primary" style={{ fontSize: "0.84rem", padding: "9px 20px" }}>
                <span>Update Password</span>
              </button>
            </div>
          </form>
        </section>

        {/* 4. Danger Zone & Account Management */}
        <section className="settings-group-card danger-zone-card" aria-label="Account Management">
          <div className="settings-card-header danger-zone-header">
            <div
              className="settings-icon-badge"
              style={{ background: "#FDF0ED", borderColor: "#F1BFB5" }}
              aria-hidden="true"
            >
              ⚠️
            </div>
            <div className="settings-card-title-block">
              <h3>Account Management & Session</h3>
              <p>Manage your active passenger session or close your BusBondhu profile</p>
            </div>
          </div>

          <div className="settings-items-list">
            {/* Logout Action */}
            <div className="danger-action-row" style={{ background: "#FAF4EB", borderColor: "var(--clay-border)" }}>
              <div className="danger-action-info">
                <h4 style={{ color: "var(--clay-brown-deep)" }}>Log Out of BusBondhu</h4>
                <p style={{ color: "var(--text-muted)" }}>End your passenger session on this device</p>
              </div>
              <button
                type="button"
                className="btn-clay-secondary"
                onClick={handleLogout}
              >
                <span>Log Out (Demo)</span>
              </button>
            </div>

            {/* Delete Account Action */}
            <div className="danger-action-row">
              <div className="danger-action-info">
                <h4>Delete Passenger Account</h4>
                <p>Permanently remove your passenger profile, booking records, and stored preferences</p>
              </div>
              <button
                type="button"
                className="btn-danger-clay"
                onClick={() => setIsDeleteModalOpen(true)}
              >
                <span>Delete Account</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Confirmation Dialog for Delete Account */}
      <ConfirmationDialog
        isOpen={isDeleteModalOpen}
        title="Delete Passenger Account?"
        message="Are you sure you want to permanently delete your BusBondhu passenger account? This will erase your personal details and trip history. (Note: This is a frontend demonstration action)."
        confirmLabel="Yes, Delete Account"
        cancelLabel="Keep My Account"
        isDanger={true}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setIsDeleteModalOpen(false)}
      />
    </div>
  );
}

export default AccountSettingsPage;
