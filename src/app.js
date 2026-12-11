
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

import healthRoutes from "./routes/health.routes.js";
import busRoutes from "./routes/bus.routes.js";
import operatorRoutes from "./routes/operator.routes.js";
import routeRoutes from "./routes/route.routes.js";
import stopRoutes from "./routes/stop.routes.js";
import tripRoutes from "./routes/trip.routes.js";
import searchRoutes from "./routes/search.routes.js";
import bookingRoutes from "./routes/booking.routes.js";
import authRoutes from "./routes/auth.routes.js";
import passengerRoutes from "./routes/passenger.routes.js";
import paymentRoutes from "./routes/payment.routes.js";

import { getAuthConfig } from "./utils/authConfig.js";

const app = express();

app.disable("x-powered-by");

// Credentialed CORS must echo an explicit trusted origin.
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        return callback(null, true);
      }

      return callback(
        null,
        getAuthConfig().frontendOrigins.includes(origin)
      );
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "Idempotency-Key",
      "X-Admin-Api-Key",
    ],
    maxAge: 600,
  })
);

// The Razorpay webhook verifies its signature over the raw body, so it must be
// mounted before the global JSON parser.
app.use("/api/payments", paymentRoutes);

app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

app.use("/api/health", healthRoutes);
app.use("/api/stops", stopRoutes);
app.use("/api/buses", busRoutes);
app.use("/api/operators", operatorRoutes);
app.use("/api/routes", routeRoutes);
app.use("/api/trips", tripRoutes);
app.use("/api/search", searchRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/passengers", passengerRoutes);

// Keep API failures JSON-shaped instead of exposing Express HTML errors.
app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error?.type === "entity.parse.failed") {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON body",
    });
  }

  if (error?.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      message: "Request body is too large",
    });
  }

  if (process.env.NODE_ENV !== "test") {
    console.error("Unhandled API error:", error);
  }

  return res.status(500).json({
    success: false,
    message: "Internal server error",
  });
});

export default app;
