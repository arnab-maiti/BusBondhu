// BusBondhu — Central Notification Fixtures & Storage Helpers
// Categories: booking, journey, payment, account

export const DEFAULT_NOTIFICATIONS_FIXTURE = [
  {
    id: "NOTIF-BK-101",
    category: "booking",
    title: "Booking Confirmed: SBSTC Express",
    message: "Your journey from Kolkata to Durgapur is confirmed for Tomorrow, Oct 29. Seats: 1A, 1B.",
    categoryIcon: "🎫",
    timestamp: "15 mins ago",
    isRead: false,
    actionLabel: "View E-Ticket",
    actionRoute: "booking-ticket",
    targetId: "BB-BK-739201",
    bookingId: "BB-BK-739201",
    isDemoFixture: true,
  },
  {
    id: "NOTIF-JN-201",
    category: "journey",
    title: "Live Bus Update: On Schedule",
    message: "SBSTC Express (WB-39A-7821) is tracking active on the Durgapur Expressway. Follow live GPS coordinates.",
    categoryIcon: "🚍",
    timestamp: "1 hour ago",
    isRead: false,
    actionLabel: "Track Bus",
    actionRoute: "track",
    targetId: "BB-101",
    tripId: "BB-101",
    bookingId: "BB-BK-739201",
    isDemoFixture: true,
  },
  {
    id: "NOTIF-JN-202",
    category: "journey",
    title: "Boarding Bay Assigned: Bay 4",
    message: "Please reach Esplanade Central Bus Stand 15 minutes before scheduled departure (07:30 AM).",
    categoryIcon: "📍",
    timestamp: "3 hours ago",
    isRead: true,
    actionLabel: "Booking Details",
    actionRoute: "booking-details",
    targetId: "BB-BK-739201",
    bookingId: "BB-BK-739201",
    isDemoFixture: true,
  },
  {
    id: "NOTIF-PM-301",
    category: "payment",
    title: "Refund Processed: ₹760 Credited",
    message: "Refund for cancelled booking BB-BK-420917 has been processed to your SBI Net Banking account.",
    categoryIcon: "💳",
    timestamp: "Yesterday, 11:45 AM",
    isRead: true,
    actionLabel: "View Refund Audit",
    actionRoute: "booking-refund",
    targetId: "BB-BK-420917",
    bookingId: "BB-BK-420917",
    isDemoFixture: true,
  },
  {
    id: "NOTIF-PM-302",
    category: "payment",
    title: "Payment Received: ₹1,008",
    message: "Instant UPI payment received successfully for Kolkata → Durgapur. Receipt issued.",
    categoryIcon: "✅",
    timestamp: "Oct 27, 2026",
    isRead: true,
    actionLabel: "View Receipt",
    actionRoute: "booking-details",
    targetId: "BB-BK-739201",
    bookingId: "BB-BK-739201",
    isDemoFixture: true,
  },
  {
    id: "NOTIF-AC-401",
    category: "account",
    title: "Passenger Profile Verified",
    message: "Your passenger account details (Arnab Mukherjee) are verified for West Bengal state transit booking.",
    categoryIcon: "🛡️",
    timestamp: "Oct 26, 2026",
    isRead: true,
    actionLabel: "My Account",
    actionRoute: "profile",
    targetId: null,
    isDemoFixture: true,
  },
  {
    id: "NOTIF-AC-402",
    category: "account",
    title: "Notification Preferences Active",
    message: "SMS and Email boarding reminders enabled under Account Settings.",
    categoryIcon: "⚙️",
    timestamp: "Oct 25, 2026",
    isRead: true,
    actionLabel: "Manage Settings",
    actionRoute: "profile-settings",
    targetId: null,
    isDemoFixture: true,
  },
];

const STORAGE_KEY = "bb_passenger_notifications";

export function getStoredNotifications() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.error("Failed to read notifications from localStorage", e);
  }
  return DEFAULT_NOTIFICATIONS_FIXTURE;
}

export function saveStoredNotifications(notifications) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notifications));
  } catch (e) {
    console.error("Failed to save notifications to localStorage", e);
  }
}

export function countUnreadNotifications(notifications = []) {
  return notifications.filter((n) => !n.isRead).length;
}
