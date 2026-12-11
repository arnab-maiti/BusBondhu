export default function AdminMetricsCards({ stats, isLoading }) {
  const metrics = [
    {
      id: "total-buses",
      label: "Total Fleet Buses",
      value: stats?.totalBuses ?? 148,
      subDetail: "Registered state transit fleet",
      icon: "🚌",
      trend: "+8 new",
      trendType: "positive",
      isPrimary: false,
    },
    {
      id: "active-buses",
      label: "Active on Road",
      value: stats?.activeBuses ?? 96,
      subDetail: "64.8% fleet utilization",
      icon: "📡",
      trend: "Live GPS",
      trendType: "positive",
      isPrimary: true,
    },
    {
      id: "total-bookings",
      label: "Total Bookings",
      value: stats?.totalBookings?.toLocaleString("en-IN") ?? "3,842",
      subDetail: "Past 30 days volume",
      icon: "🎟️",
      trend: "+14.2%",
      trendType: "positive",
      isPrimary: false,
    },
    {
      id: "todays-trips",
      label: "Today's Trips",
      value: stats?.todaysTrips ?? 312,
      subDetail: "97.4% on-time departures",
      icon: "🗓️",
      trend: "36 routes",
      trendType: "neutral",
      isPrimary: false,
    },
    {
      id: "revenue-overview",
      label: "Revenue Overview",
      value: `₹${(stats?.revenueTotal ?? 1845200).toLocaleString("en-IN")}`,
      subDetail: `₹${(stats?.revenueToday ?? 124650).toLocaleString("en-IN")} collected today`,
      icon: "💰",
      trend: "+18.6%",
      trendType: "positive",
      isPrimary: true,
    },
  ];

  if (isLoading) {
    return (
      <section className="admin-metrics-grid" aria-label="Loading overview metrics">
        {[1, 2, 3, 4, 5].map((idx) => (
          <div key={idx} className="clay-metric-card skeleton-card">
            <div className="skeleton-box" style={{ width: "40px", height: "40px" }} />
            <div className="skeleton-box skeleton-text" style={{ width: "60%" }} />
            <div className="skeleton-box skeleton-text" style={{ width: "85%", height: "24px" }} />
          </div>
        ))}
      </section>
    );
  }

  return (
    <section className="admin-metrics-grid" aria-label="Key operational metrics">
      {metrics.map((m) => (
        <article
          key={m.id}
          className={`clay-metric-card ${m.isPrimary ? "highlight" : ""}`}
        >
          <div className="metric-top-row">
            <div className="metric-icon-badge" aria-hidden="true">
              {m.icon}
            </div>
            <span className={`metric-trend-pill ${m.trendType}`}>
              {m.trend}
            </span>
          </div>

          <div className="metric-body">
            <span className="metric-label">{m.label}</span>
            <span className="metric-value-huge">{m.value}</span>
            <span className="metric-sub-detail">{m.subDetail}</span>
          </div>
        </article>
      ))}
    </section>
  );
}
