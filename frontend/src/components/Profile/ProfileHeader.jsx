function getInitials(name) {
  if (!name || typeof name !== "string") return "BB";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "BB";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function ProfileHeader({ profile, onNavigate, showActions = true }) {
  const initials = getInitials(profile?.fullName);
  const fullName = profile?.fullName || "Passenger";
  const email = profile?.email || "No email registered";
  const phone = profile?.phone ? `+91 ${profile.phone}` : "No mobile registered";
  const memberSince = profile?.memberSince || "October 2026";
  const accountStatus = profile?.accountStatus || "Verified Passenger (Demo)";

  return (
    <section className="clay-profile-header-card" aria-label="Passenger profile header">
      <div className="profile-avatar-row">
        <div className="profile-avatar-circle" aria-label={`Avatar for ${fullName}`}>
          <span>{initials}</span>
        </div>

        <div className="profile-meta-col">
          <div className="profile-role-badge">
            <span aria-hidden="true">✓</span>
            <span>{accountStatus}</span>
          </div>

          <h1 className="profile-name-text">{fullName}</h1>

          <div className="profile-contacts-strip">
            <span className="profile-contact-item">
              <span aria-hidden="true">📧</span>
              <span>{email}</span>
            </span>
            <span className="profile-contact-item">
              <span aria-hidden="true">📞</span>
              <span>{phone}</span>
            </span>
            <span className="profile-contact-item">
              <span aria-hidden="true">🗓️</span>
              <span>Member since {memberSince}</span>
            </span>
          </div>
        </div>
      </div>

      {showActions && (
        <div className="profile-header-actions">
          <button
            type="button"
            className="btn-clay-primary"
            onClick={() => onNavigate && onNavigate("profile-edit")}
            aria-label="Edit personal profile"
          >
            <span aria-hidden="true">✏️</span>
            <span>Edit Profile</span>
          </button>
          <button
            type="button"
            className="btn-clay-secondary"
            onClick={() => onNavigate && onNavigate("profile-settings")}
            aria-label="Open account settings"
          >
            <span aria-hidden="true">⚙️</span>
            <span>Account Settings</span>
          </button>
        </div>
      )}
    </section>
  );
}

export default ProfileHeader;
