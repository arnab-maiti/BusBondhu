export function ProfileInformation({ profile, onNavigate }) {
  const fields = [
    { label: "Full Name", value: profile?.fullName || "Not provided", icon: "👤" },
    { label: "Email Address", value: profile?.email || "Not provided", icon: "✉️" },
    { label: "Mobile Number", value: profile?.phone ? `+91 ${profile.phone}` : "Not provided", icon: "📱" },
    { label: "Date of Birth", value: profile?.dateOfBirth || "Not provided", icon: "🎂" },
    { label: "Gender", value: profile?.gender || "Not specified", icon: "🚻" },
    { label: "PIN Code", value: profile?.pinCode || "Not provided", icon: "📮" },
    { label: "City", value: profile?.city || "Not provided", icon: "🏙️" },
    { label: "State", value: profile?.state || "West Bengal", icon: "🗺️" },
    {
      label: "Street Address / Landmark",
      value: profile?.address || "Not provided",
      icon: "📍",
      fullWidth: true,
    },
  ];

  return (
    <section className="clay-section-card" aria-label="Personal Information">
      <div className="section-card-header">
        <div className="section-card-title-block">
          <h2>Personal Details</h2>
          <p>Official passenger information used for government transit permits & ticket issuance</p>
        </div>
        {onNavigate && (
          <button
            type="button"
            className="btn-clay-secondary"
            style={{ fontSize: "0.82rem", padding: "8px 16px" }}
            onClick={() => onNavigate("profile-edit")}
            aria-label="Edit personal details"
          >
            <span aria-hidden="true">✏️</span>
            <span>Edit Details</span>
          </button>
        )}
      </div>

      <div className="info-details-grid">
        {fields.map((f) => (
          <div
            key={f.label}
            className={`info-item-box ${f.fullWidth ? "full-width" : ""}`}
          >
            <div className="info-item-label">
              <span aria-hidden="true" style={{ marginRight: 6 }}>{f.icon}</span>
              <span>{f.label}</span>
            </div>
            <div className="info-item-val">{f.value}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default ProfileInformation;
