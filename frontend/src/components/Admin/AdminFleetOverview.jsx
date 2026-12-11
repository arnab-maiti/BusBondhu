const SAMPLE_FLEET_BUSES = [
  {
    id: "bus-1",
    busNumber: "WB-2880-7303",
    operator: "SBSTC Express",
    route: "Kolkata ↔ Durgapur",
    driver: "Subhasish Roy",
    status: "transit",
    statusLabel: "In Transit",
  },
  {
    id: "bus-2",
    busNumber: "WB-5421-9812",
    operator: "NBSTC Royal",
    route: "Kolkata ↔ Siliguri",
    driver: "Ratan Karmakar",
    status: "transit",
    statusLabel: "In Transit",
  },
  {
    id: "bus-3",
    busNumber: "WB-04E-1190",
    operator: "WBTC Green Line",
    route: "Howrah ↔ Asansol",
    driver: "Prabir Mondal",
    status: "depot",
    statusLabel: "Depot / Idle",
  },
  {
    id: "bus-4",
    busNumber: "WB-39A-4019",
    operator: "South Bengal",
    route: "Durgapur ↔ Kolkata",
    driver: "Bikash Ghosh",
    status: "maint",
    statusLabel: "Maintenance",
  },
];

export default function AdminFleetOverview({ isLoading }) {
  if (isLoading) {
    return (
      <article className="clay-panel-card" aria-label="Loading fleet overview">
        <div className="skeleton-box skeleton-text" style={{ width: "50%", height: "20px" }} />
        <div className="skeleton-box" style={{ width: "100%", height: "200px", marginTop: "12px" }} />
      </article>
    );
  }

  return (
    <article className="clay-panel-card" aria-labelledby="fleet-overview-title">
      <div className="panel-title-row">
        <div className="panel-title-block">
          <h3 id="fleet-overview-title">Fleet Operations</h3>
          <p>Real-time vehicle status across 148 state buses</p>
        </div>
      </div>

      {/* Meter Bar Strip */}
      <div>
        <div className="fleet-status-meter-strip" aria-label="Fleet status distribution bar">
          <div className="meter-segment transit" style={{ width: "65%" }} title="In Transit: 65%" />
          <div className="meter-segment depot" style={{ width: "19%" }} title="Depot / Idle: 19%" />
          <div className="meter-segment maint" style={{ width: "9%" }} title="Maintenance: 9%" />
          <div className="meter-segment standby" style={{ width: "7%" }} title="Standby: 7%" />
        </div>
      </div>

      {/* Status Counters */}
      <div className="fleet-status-badges-grid">
        <div className="fleet-status-card">
          <div className="status-card-info">
            <span className="status-dot-sm transit" aria-hidden="true" />
            <span className="status-card-label">In Transit</span>
          </div>
          <span className="status-card-count">96</span>
        </div>

        <div className="fleet-status-card">
          <div className="status-card-info">
            <span className="status-dot-sm depot" aria-hidden="true" />
            <span className="status-card-label">Depot / Idle</span>
          </div>
          <span className="status-card-count">28</span>
        </div>

        <div className="fleet-status-card">
          <div className="status-card-info">
            <span className="status-dot-sm maint" aria-hidden="true" />
            <span className="status-card-label">Maintenance</span>
          </div>
          <span className="status-card-count">14</span>
        </div>

        <div className="fleet-status-card">
          <div className="status-card-info">
            <span className="status-dot-sm standby" aria-hidden="true" />
            <span className="status-card-label">Standby</span>
          </div>
          <span className="status-card-count">10</span>
        </div>
      </div>

      {/* Live Sample Bus Roster */}
      <div className="fleet-quick-list" aria-label="Sample active fleet roster">
        {SAMPLE_FLEET_BUSES.map((bus) => (
          <div key={bus.id} className="fleet-item-row">
            <div className="bus-id-block">
              <span className="bus-num-text">{bus.busNumber}</span>
              <span className="bus-op-pill">{bus.operator}</span>
            </div>
            <span className="bus-route-text">{bus.route}</span>
            <span className={`bus-tag-status ${bus.status}`}>{bus.statusLabel}</span>
          </div>
        ))}
      </div>
    </article>
  );
}
