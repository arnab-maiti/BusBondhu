import { useState } from "react";
import AdminSidebar from "./AdminSidebar";
import AdminMetricsCards from "./AdminMetricsCards";
import AdminRevenueChart from "./AdminRevenueChart";
import AdminFleetOverview from "./AdminFleetOverview";
import AdminBookingsTable from "./AdminBookingsTable";
import "./Admin.css";

export default function AdminDashboardPage({ onNavigate }) {
  const [activeTab, setActiveTab] = useState("dashboard");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [viewState, setViewState] = useState("loaded"); // "loaded" | "loading" | "error"

  const isLoading = viewState === "loading";
  const isError = viewState === "error";

  const handleNavigatePassenger = () => {
    if (onNavigate) {
      onNavigate("dashboard");
    } else {
      window.location.hash = "/";
    }
  };

  const getBreadcrumbLabel = () => {
    switch (activeTab) {
      case "buses": return "Fleet & Buses";
      case "routes": return "Transit Routes";
      case "trips": return "Trips & Schedules";
      case "staff": return "Drivers & Conductors";
      case "bookings": return "Passenger Bookings";
      case "passengers": return "Passenger Directory";
      case "reports": return "Analytics & Reports";
      case "settings": return "System Settings";
      default: return "Operations Dashboard";
    }
  };

  return (
    <div className="admin-layout-shell">
      {/* 1. Dedicated Admin Sidebar (Requirement 2 & 9) */}
      <AdminSidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onNavigatePassenger={handleNavigatePassenger}
      />

      {/* 2. Main Admin Workspace Area */}
      <div className="admin-workspace">
        {/* Top Header Bar */}
        <header className="admin-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-sidebar-toggle"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open admin navigation menu"
            >
              ☰
            </button>

            <nav className="admin-breadcrumbs" aria-label="Breadcrumb">
              <span>Admin Portal</span>
              <span className="crumb-sep" aria-hidden="true">/</span>
              <span className="crumb-current">{getBreadcrumbLabel()}</span>
            </nav>
          </div>

          <div className="topbar-right">
            <div className="admin-user-profile">
              <span className="profile-avatar" aria-hidden="true">WB</span>
              <div className="profile-info">
                <span className="profile-name">State Transit Admin</span>
                <span className="profile-role">SBSTC &amp; WBTC Operations</span>
              </div>
            </div>
          </div>
        </header>

        {/* Scrollable Content Container */}
        <main className="admin-content-scroll" id="admin-main">
          {/* Requirement 8: Clearly labelled Development Fixture Warning */}
          <section className="admin-fixture-notice" aria-label="Development environment disclosure">
            <div className="fixture-notice-content">
              <span className="fixture-icon" aria-hidden="true">⚠️</span>
              <div>
                <span className="fixture-title">Demonstration Admin Environment</span>
                <span className="fixture-subtitle">
                  {" "}— Displaying simulated management telemetry and development fixtures for prototype evaluation.
                </span>
              </div>
            </div>

            {/* Requirement 7: UI State Toggle Simulator (Normal / Loading / Error) */}
            <div className="fixture-state-simulator" aria-label="Preview UI states">
              <span className="simulator-label">Simulate State:</span>
              <button
                type="button"
                className={`state-pill-btn ${viewState === "loaded" ? "active" : ""}`}
                onClick={() => setViewState("loaded")}
              >
                Populated
              </button>
              <button
                type="button"
                className={`state-pill-btn ${viewState === "loading" ? "active" : ""}`}
                onClick={() => setViewState("loading")}
              >
                Loading
              </button>
              <button
                type="button"
                className={`state-pill-btn ${viewState === "error" ? "active" : ""}`}
                onClick={() => setViewState("error")}
              >
                Error
              </button>
            </div>
          </section>

          {/* Error State Banner */}
          {isError ? (
            <section className="admin-error-card" role="alert">
              <div className="error-card-msg">
                <strong>Unable to Synchronize with Central Dispatch Gateway</strong>
                <p>
                  A temporary connection timeout occurred while fetching fleet telemetry and booking logs.
                </p>
              </div>
              <button
                type="button"
                className="error-retry-btn"
                onClick={() => setViewState("loaded")}
              >
                ↻ Retry Connection
              </button>
            </section>
          ) : activeTab === "dashboard" ? (
            <>
              {/* Requirement 3: Metrics Overview Cards */}
              <AdminMetricsCards isLoading={isLoading} />

              {/* Requirement 5 & 6: Two-Column Section (Charts + Fleet Overview) */}
              <section className="admin-grid-two-col">
                <AdminRevenueChart isLoading={isLoading} />
                <AdminFleetOverview isLoading={isLoading} />
              </section>

              {/* Requirement 4: Recent Passenger Bookings Table */}
              <AdminBookingsTable isLoading={isLoading} />
            </>
          ) : (
            /* Sub-tab view placeholder for other sidebar links */
            <article className="clay-panel-card" style={{ padding: "48px 32px", textAlign: "center" }}>
              <div style={{ fontSize: "2.5rem", marginBottom: "12px" }}>
                {activeTab === "buses" ? "🚌" : activeTab === "routes" ? "🛣️" : activeTab === "trips" ? "🗓️" : activeTab === "staff" ? "👨‍✈️" : activeTab === "bookings" ? "🎟️" : activeTab === "passengers" ? "👥" : activeTab === "reports" ? "📈" : "⚙️"}
              </div>
              <h2 style={{ margin: "0 0 8px", color: "var(--clay-brown-deep)" }}>
                {getBreadcrumbLabel()} Management
              </h2>
              <p style={{ margin: "0 0 24px", color: "var(--text-muted)", maxWidth: "480px", marginInline: "auto" }}>
                This administration module is scoped for Phase 10 overview. Live configuration and record editing will be activated in upcoming transit management phases.
              </p>
              <button
                type="button"
                className="return-passenger-btn"
                style={{ width: "fit-content", marginInline: "auto" }}
                onClick={() => setActiveTab("dashboard")}
              >
                ← Return to Main Operations Dashboard
              </button>
            </article>
          )}
        </main>
      </div>
    </div>
  );
}
