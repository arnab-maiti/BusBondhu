export default function AdminSidebar({
  activeTab,
  onSelectTab,
  isOpen,
  onCloseMobile,
  onNavigatePassenger,
}) {
  const navItems = [
    { id: "dashboard", label: "Dashboard", icon: "📊", badge: "Live" },
    { id: "buses", label: "Buses", icon: "🚌", badge: "148" },
    { id: "routes", label: "Routes", icon: "🛣️", badge: "36" },
    { id: "trips", label: "Trips & Schedules", icon: "🗓️", badge: "312" },
    { id: "staff", label: "Drivers & Conductors", icon: "👨‍✈️", badge: null },
    { id: "bookings", label: "Bookings", icon: "🎟️", badge: "3.8k" },
    { id: "passengers", label: "Passengers", icon: "👥", badge: null },
    { id: "reports", label: "Reports", icon: "📈", badge: null },
    { id: "settings", label: "Settings", icon: "⚙️", badge: null },
  ];

  const handleTabClick = (tabId) => {
    onSelectTab(tabId);
    if (onCloseMobile) {
      onCloseMobile();
    }
  };

  return (
    <>
      {/* Mobile Drawer Backdrop */}
      {isOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside className={`admin-sidebar ${isOpen ? "open" : ""}`} aria-label="Admin navigation sidebar">
        {/* Sidebar Brand Header */}
        <div className="admin-sidebar-header">
          <div className="admin-brand">
            <span className="admin-brand-icon" aria-hidden="true">B</span>
            <div className="admin-brand-text">
              <span className="admin-brand-title">BusBondhu</span>
              <span className="admin-brand-subtitle">Transit Operations</span>
            </div>
          </div>

          <button
            type="button"
            className="sidebar-close-btn"
            onClick={onCloseMobile}
            aria-label="Close admin menu"
          >
            ✕
          </button>
        </div>

        {/* Navigation List */}
        <nav className="admin-sidebar-nav">
          <p className="sidebar-section-title">Navigation</p>
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`admin-nav-item ${isActive ? "active" : ""}`}
                onClick={() => handleTabClick(item.id)}
                aria-current={isActive ? "page" : undefined}
              >
                <div className="nav-item-left">
                  <span className="nav-item-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </div>
                {item.badge && (
                  <span className="nav-badge-pill">{item.badge}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Footer with Operator Badge & Switch Link */}
        <div className="admin-sidebar-footer">
          <div className="admin-operator-tag">
            <span className="operator-online-dot" aria-hidden="true" />
            <span>WB Transport Gateway: <strong>Active</strong></span>
          </div>

          <button
            type="button"
            className="return-passenger-btn"
            onClick={onNavigatePassenger}
            title="Go to passenger-facing app"
          >
            <span aria-hidden="true">←</span> Switch to Passenger View
          </button>
        </div>
      </aside>
    </>
  );
}
