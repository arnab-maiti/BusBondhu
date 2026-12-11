import { useState } from "react";

const WEEKLY_DATA = [
  { day: "Mon", fullDay: "Monday", revenue: 112400, bookings: 245, heightPct: 58 },
  { day: "Tue", fullDay: "Tuesday", revenue: 98600, bookings: 218, heightPct: 50 },
  { day: "Wed", fullDay: "Wednesday", revenue: 134200, bookings: 290, heightPct: 68 },
  { day: "Thu", fullDay: "Thursday", revenue: 122800, bookings: 268, heightPct: 62 },
  { day: "Fri", fullDay: "Friday", revenue: 178500, bookings: 382, heightPct: 92 },
  { day: "Sat", fullDay: "Saturday", revenue: 194800, bookings: 420, heightPct: 100 },
  { day: "Sun", fullDay: "Sunday", revenue: 156400, bookings: 335, heightPct: 80 },
];

export default function AdminRevenueChart({ isLoading }) {
  const [activeRange, setActiveRange] = useState("7d");

  const totalWeeklyRevenue = WEEKLY_DATA.reduce((acc, curr) => acc + curr.revenue, 0);

  if (isLoading) {
    return (
      <article className="clay-panel-card" aria-label="Loading revenue chart">
        <div className="skeleton-box skeleton-text" style={{ width: "40%", height: "20px" }} />
        <div className="skeleton-box" style={{ width: "100%", height: "180px", marginTop: "12px" }} />
      </article>
    );
  }

  return (
    <article className="clay-panel-card" aria-labelledby="revenue-chart-title">
      <div className="panel-title-row">
        <div className="panel-title-block">
          <h3 id="revenue-chart-title">Booking & Revenue Trend</h3>
          <p>Daily ticketing volume across all West Bengal bus routes</p>
        </div>

        <div className="fixture-state-simulator">
          <button
            type="button"
            className={`state-pill-btn ${activeRange === "7d" ? "active" : ""}`}
            onClick={() => setActiveRange("7d")}
          >
            Last 7 Days
          </button>
          <button
            type="button"
            className={`state-pill-btn ${activeRange === "30d" ? "active" : ""}`}
            onClick={() => setActiveRange("30d")}
          >
            30 Days
          </button>
        </div>
      </div>

      <div className="css-chart-wrapper">
        <div className="chart-header-summary">
          <div className="chart-metric-callout">
            <span className="chart-amount">
              ₹{totalWeeklyRevenue.toLocaleString("en-IN")}
            </span>
            <span className="chart-sub-tag">
              Past 7 days total • 2,158 tickets confirmed
            </span>
          </div>

          <div className="chart-legend" aria-hidden="true">
            <span className="legend-item">
              <span className="legend-color rev" /> Daily Revenue
            </span>
          </div>
        </div>

        {/* CSS-Based Bar Chart Pillars */}
        <div className="css-bars-graphic" role="img" aria-label="Bar chart showing daily revenues from Monday to Sunday">
          {WEEKLY_DATA.map((item) => (
            <div key={item.day} className="bar-col">
              <div className="bar-tooltip">
                <strong>{item.fullDay}</strong>
                <div>₹{item.revenue.toLocaleString("en-IN")} ({item.bookings} tix)</div>
              </div>

              <div
                className="bar-pillar"
                style={{ height: `${item.heightPct}%` }}
                aria-label={`${item.fullDay}: ₹${item.revenue}`}
              />
              <span className="bar-label-day">{item.day}</span>
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}
