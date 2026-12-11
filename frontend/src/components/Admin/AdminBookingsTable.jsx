import { useState, useMemo } from "react";

const SAMPLE_BOOKINGS_ADMIN = [
  {
    ref: "BB-BK-739201",
    passenger: "Arnab Mukherjee",
    email: "arnab.m@example.com",
    phone: "+91 98765 43210",
    origin: "Kolkata (Esplanade)",
    destination: "Durgapur (City Centre)",
    operator: "SBSTC Express",
    busNumber: "WB-2880-7303",
    date: "Today, 07:30 AM",
    seats: "1A, 1B",
    amount: 1008,
    status: "confirmed",
    statusLabel: "Confirmed",
  },
  {
    ref: "BB-BK-618492",
    passenger: "Priyanka Sen",
    email: "priyanka.sen@example.com",
    phone: "+91 98301 22910",
    origin: "Kolkata (Karunamoyee)",
    destination: "Siliguri (Central)",
    operator: "NBSTC Royal",
    busNumber: "WB-5421-9812",
    date: "Nov 02, 08:00 PM",
    seats: "4A",
    amount: 893,
    status: "confirmed",
    statusLabel: "Confirmed",
  },
  {
    ref: "BB-BK-501239",
    passenger: "Debanjan Das",
    email: "debanjan.das@example.com",
    phone: "+91 94340 18820",
    origin: "Kolkata (Howrah)",
    destination: "Asansol (Bus Stand)",
    operator: "WBTC Green Line",
    busNumber: "WB-04E-1190",
    date: "Oct 20, 06:15 AM",
    seats: "2B",
    amount: 441,
    status: "completed",
    statusLabel: "Completed",
  },
  {
    ref: "BB-BK-420917",
    passenger: "Souvik Banerjee",
    email: "souvik.b@example.com",
    phone: "+91 91234 56789",
    origin: "Durgapur (City Centre)",
    destination: "Kolkata (Esplanade)",
    operator: "South Bengal Royal",
    busNumber: "WB-39A-4019",
    date: "Oct 12, 04:30 PM",
    seats: "3C, 3D",
    amount: 798,
    status: "cancelled",
    statusLabel: "Cancelled",
  },
  {
    ref: "BB-BK-883104",
    passenger: "Moumita Ganguly",
    email: "moumita.g@example.com",
    phone: "+91 97481 60234",
    origin: "Kolkata (Airport)",
    destination: "Digha (Old Digha)",
    operator: "SBSTC Express",
    busNumber: "WB-19B-5521",
    date: "Today, 11:00 AM",
    seats: "2A",
    amount: 520,
    status: "confirmed",
    statusLabel: "Confirmed",
  },
];

export default function AdminBookingsTable({ isLoading }) {
  const [searchTerm, setSearchTerm] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [selectedBooking, setSelectedBooking] = useState(null);

  const filteredBookings = useMemo(() => {
    return SAMPLE_BOOKINGS_ADMIN.filter((b) => {
      const matchesStatus =
        filterStatus === "all" ? true : b.status === filterStatus;
      const q = searchTerm.toLowerCase().trim();
      const matchesSearch =
        !q ||
        b.ref.toLowerCase().includes(q) ||
        b.passenger.toLowerCase().includes(q) ||
        b.origin.toLowerCase().includes(q) ||
        b.destination.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [searchTerm, filterStatus]);

  if (isLoading) {
    return (
      <article className="clay-panel-card" aria-label="Loading recent bookings">
        <div className="skeleton-box skeleton-text" style={{ width: "30%", height: "20px" }} />
        <div className="skeleton-box" style={{ width: "100%", height: "220px", marginTop: "14px" }} />
      </article>
    );
  }

  return (
    <>
      <article className="clay-panel-card" aria-labelledby="bookings-table-title">
        <div className="panel-title-row">
          <div className="panel-title-block">
            <h3 id="bookings-table-title">Recent Passenger Bookings</h3>
            <p>Live passenger booking activity across scheduled services</p>
          </div>

          <div className="table-toolbar-row">
            <input
              type="search"
              className="table-search-input"
              placeholder="Search reference, name or stop..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              aria-label="Filter bookings"
            />

            <div className="table-filter-pills" role="tablist" aria-label="Booking status filters">
              {["all", "confirmed", "completed", "cancelled"].map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`filter-tab-pill ${filterStatus === st ? "active" : ""}`}
                  onClick={() => setFilterStatus(st)}
                  role="tab"
                  aria-selected={filterStatus === st}
                >
                  {st.charAt(0).toUpperCase() + st.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Table / Empty State */}
        {filteredBookings.length === 0 ? (
          <div className="admin-empty-state" role="status">
            <span className="empty-state-icon" aria-hidden="true">🔍</span>
            <h4 className="empty-state-title">No bookings match your filter</h4>
            <p className="empty-state-copy">
              Try adjusting your search query or reset the status filter to &quot;All&quot;.
            </p>
            <button
              type="button"
              className="filter-tab-pill active"
              onClick={() => {
                setSearchTerm("");
                setFilterStatus("all");
              }}
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="clay-table-responsive">
            <table className="admin-data-table" aria-label="Recent passenger bookings list">
              <thead>
                <tr>
                  <th scope="col">Booking Ref</th>
                  <th scope="col">Passenger</th>
                  <th scope="col">Journey & Operator</th>
                  <th scope="col">Date & Time</th>
                  <th scope="col">Seats</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredBookings.map((bk) => (
                  <tr key={bk.ref}>
                    <td className="ref-code-cell">{bk.ref}</td>
                    <td>
                      <div className="passenger-cell-name">{bk.passenger}</div>
                      <div className="passenger-cell-contact">{bk.phone}</div>
                    </td>
                    <td>
                      <div className="journey-route-name">
                        {bk.origin.split(" ")[0]} → {bk.destination.split(" ")[0]}
                      </div>
                      <div className="journey-op-badge">{bk.operator}</div>
                    </td>
                    <td>{bk.date}</td>
                    <td>{bk.seats}</td>
                    <td style={{ fontWeight: 850 }}>₹{bk.amount}</td>
                    <td>
                      <span className={`table-status-pill ${bk.status}`}>
                        ● {bk.statusLabel}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="table-action-btn"
                        onClick={() => setSelectedBooking(bk)}
                        aria-label={`View booking ${bk.ref}`}
                      >
                        Details
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>

      {/* Booking Detail Modal Preview */}
      {selectedBooking && (
        <div
          className="admin-modal-backdrop"
          onClick={() => setSelectedBooking(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-booking-title"
        >
          <div className="admin-modal-clay" onClick={(e) => e.stopPropagation()}>
            <header className="admin-modal-header">
              <h4 id="modal-booking-title">Booking Details — {selectedBooking.ref}</h4>
              <button
                type="button"
                className="modal-close-icon"
                onClick={() => setSelectedBooking(null)}
                aria-label="Close modal"
              >
                ✕
              </button>
            </header>

            <div className="admin-modal-body">
              <div className="modal-detail-grid">
                <div className="modal-field-block">
                  <span className="field-label">Passenger Name</span>
                  <span className="field-value">{selectedBooking.passenger}</span>
                </div>
                <div className="modal-field-block">
                  <span className="field-label">Contact</span>
                  <span className="field-value">{selectedBooking.phone}</span>
                </div>
                <div className="modal-field-block">
                  <span className="field-label">Origin</span>
                  <span className="field-value">{selectedBooking.origin}</span>
                </div>
                <div className="modal-field-block">
                  <span className="field-label">Destination</span>
                  <span className="field-value">{selectedBooking.destination}</span>
                </div>
                <div className="modal-field-block">
                  <span className="field-label">Operator</span>
                  <span className="field-value">{selectedBooking.operator}</span>
                </div>
                <div className="modal-field-block">
                  <span className="field-label">Assigned Vehicle</span>
                  <span className="field-value">{selectedBooking.busNumber}</span>
                </div>
                <div className="modal-field-block">
                  <span className="field-label">Seat Numbers</span>
                  <span className="field-value">{selectedBooking.seats}</span>
                </div>
                <div className="modal-field-block">
                  <span className="field-label">Fare Paid</span>
                  <span className="field-value" style={{ color: "var(--clay-orange)" }}>
                    ₹{selectedBooking.amount}
                  </span>
                </div>
              </div>
            </div>

            <footer className="admin-modal-footer">
              <button
                type="button"
                className="modal-dismiss-btn"
                onClick={() => setSelectedBooking(null)}
              >
                Close Preview
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
