const DEFAULT_STATS = {
  totalBookings: 14,
  completedJourneys: 11,
  upcomingJourneys: 2,
  cancelledBookings: 1,
};

export function ProfileStats({ stats = DEFAULT_STATS, onNavigate }) {
  const data = { ...DEFAULT_STATS, ...stats };

  const statItems = [
    {
      id: "total",
      label: "Total Bookings",
      val: data.totalBookings,
      sub: "All time passenger journeys",
      icon: "🎫",
    },
    {
      id: "completed",
      label: "Completed",
      val: data.completedJourneys,
      sub: "Safely arrived trips",
      icon: "🏁",
    },
    {
      id: "upcoming",
      label: "Upcoming",
      val: data.upcomingJourneys,
      sub: "Active future departures",
      icon: "🚍",
    },
    {
      id: "cancelled",
      label: "Cancelled",
      val: data.cancelledBookings,
      sub: "Refunded or voided tickets",
      icon: "↩️",
    },
  ];

  return (
    <section className="clay-section-card" aria-label="Account Overview and Journey Statistics">
      <div className="section-card-header">
        <div className="section-card-title-block">
          <h2>Account Activity Overview</h2>
          <p>Summary of your bus ticketing and travel history on BusBondhu</p>
        </div>
        {onNavigate && (
          <button
            type="button"
            className="btn-clay-secondary"
            style={{ fontSize: "0.8rem", padding: "8px 16px" }}
            onClick={() => onNavigate("my-bookings")}
          >
            <span>View My Bookings</span>
            <span aria-hidden="true">→</span>
          </button>
        )}
      </div>

      <div className="profile-stats-grid">
        {statItems.map((item) => (
          <div key={item.id} className="clay-stat-card">
            <div className="stat-card-icon-badge" aria-hidden="true">
              {item.icon}
            </div>
            <div className="stat-card-val">{item.val}</div>
            <div className="stat-card-label">{item.label}</div>
            <div className="stat-card-sub">{item.sub}</div>
          </div>
        ))}
      </div>

      <p style={{ margin: "4px 0 0", fontSize: "0.75rem", color: "var(--text-subtle, #8F7266)", fontStyle: "italic" }}>
        Note: Activity metrics are tied to your registered passenger credentials (simulated demonstration data).
      </p>
    </section>
  );
}

export default ProfileStats;
