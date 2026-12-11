import http from "node:http";
import process from "node:process";
import dotenv from "dotenv";
import { Server } from "socket.io";
import app from "./app.js";
import { initBusSocket } from "./sockets/bus.socket.js";
import { initSeatSocket } from "./sockets/seat.socket.js";
import { setSeatEventsIo } from "./sockets/seatEvents.js";
import { validateAuthConfig } from "./utils/authConfig.js";
import { validateAdminConfig } from "./utils/adminConfig.js";
import { validateEmailConfig } from "./utils/emailConfig.js";

dotenv.config();

// Fail fast when production authentication or email configuration is invalid.
validateAuthConfig();
validateAdminConfig();
validateEmailConfig();

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: process.env.CORS_ORIGIN || "http://localhost:5173",
    methods: ["GET", "POST"],
  },
});

app.set("io", io);

// Service-layer booking transitions publish through the same Socket.IO
// instance that serves direct HTTP seat mutations.
setSeatEventsIo(io);

initBusSocket(io);
initSeatSocket(io);

const PORT = process.env.PORT || 5000;

server.listen(PORT, () => {
  console.log(`BusBondhu server running on port ${PORT}`);
});

export { server, io };
export default server;
