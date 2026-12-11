import ProfileHeader from "./ProfileHeader.jsx";
import ProfileStats from "./ProfileStats.jsx";
import ProfileInformation from "./ProfileInformation.jsx";
import "./Profile.css";

export function PassengerProfilePage({ profile, onNavigate }) {
  return (
    <div className="profile-page-shell">
      {/* Top Navigation Strip */}
      <div className="profile-top-strip">
        <button
          type="button"
          className="profile-back-pill-btn"
          onClick={() => onNavigate && onNavigate("home")}
          aria-label="Back to home page"
        >
          <span aria-hidden="true">←</span>
          <span>Back to Home</span>
        </button>

        <div className="profile-tab-switcher" role="tablist" aria-label="Profile navigation tabs">
          <button
            type="button"
            className="profile-tab-btn active"
            role="tab"
            aria-selected="true"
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
            className="profile-tab-btn"
            role="tab"
            aria-selected="false"
            onClick={() => onNavigate && onNavigate("profile-settings")}
          >
            <span aria-hidden="true">⚙️</span>
            <span>Account Settings</span>
          </button>
        </div>
      </div>

      {/* Main Profile Header */}
      <ProfileHeader
        profile={profile}
        onNavigate={onNavigate}
        showActions={true}
      />

      {/* Account Overview Stats */}
      <ProfileStats
        onNavigate={onNavigate}
      />

      {/* Personal Information Grid */}
      <ProfileInformation
        profile={profile}
        onNavigate={onNavigate}
      />

      {/* Support / Government transit note */}
      <aside className="clay-section-card" style={{ padding: "20px 24px", background: "var(--clay-cream-surface)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span style={{ fontSize: "1.6rem" }} aria-hidden="true">ℹ️</span>
          <div>
            <h3 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 850, color: "var(--clay-brown-deep)" }}>
              West Bengal State Transit Passenger Guarantee
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: "0.8rem", color: "var(--text-muted)" }}>
              Your profile details are kept confidential in accordance with WB State Transport guidelines.
              For name corrections on booked tickets, contact the SBSTC / WBTC passenger helpline at <strong>1800-345-3933</strong>.
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}

export default PassengerProfilePage;
