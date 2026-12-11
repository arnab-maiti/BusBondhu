import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import http from "node:http";
import dotenv from "dotenv";
import { OPERATOR_MAIN_ID } from "./support/fixtures.js";
import { assertTestDatabaseIdentity } from "./support/database-safety.js";
import { createGuardedTestPrisma } from "./support/test-prisma.js";

dotenv.config({ quiet: true });

// The Razorpay SDK is replaced with an in-memory fake. The test suite starts
// its own HTTP server so this worker's mock is the one the app imports.
const razorpayMock = vi.hoisted(() => {
  const state = {
    orderCalls: [],
    fetchCalls: [],
    refundCalls: [],
    orderError: null,
    fetchError: null,
    refundError: null,
    orderId: null,
    nextOrderId: 1,
    nextRefundId: 1,
    paymentResult: null,
    refundResult: null,
  };

  state.createOrder = async (args) => {
    state.orderCalls.push(args);

    if (state.orderError) {
      throw state.orderError;
    }

    const id = state.orderId ?? `order_phase7_${state.nextOrderId++}`;
    state.orderId = null;

    return {
      id,
      amount: args.amount,
      currency: args.currency,
      status: "created",
    };
  };

  state.fetchPayment = async (paymentId) => {
    state.fetchCalls.push(paymentId);

    if (state.fetchError) {
      throw state.fetchError;
    }

    return state.paymentResult;
  };

  state.refundPayment = async (paymentId, args) => {
    state.refundCalls.push({ paymentId, args });

    if (state.refundError) {
      throw state.refundError;
    }

    if (state.refundResult) {
      return state.refundResult;
    }

    return {
      id: `rfnd_phase7_${state.nextRefundId++}`,
      payment_id: paymentId,
      amount: args.amount,
      currency: args.currency,
      status: "processed",
    };
  };

  return state;
});

vi.mock("../src/config/razorpay.js", () => ({
  getRazorpayInstance: () => ({
    orders: { create: razorpayMock.createOrder },
    payments: {
      fetch: razorpayMock.fetchPayment,
      refund: razorpayMock.refundPayment,
    },
  }),
}));

const PAYMENT_BUS_ID = 940112;
const PAYMENT_BUS_NUMBER = "FIXTURE-PAYMENT-012";
const PAYMENT_TRIP_ID = 940440;
const PAYMENT_TRIP_DATE = "2032-01-10";
const OWNER_EMAIL = "phase7-owner@busbondhu.test";
const OWNER_PHONE = "+919400007001";
const OTHER_EMAIL = "phase7-other@busbondhu.test";
const OTHER_PHONE = "+919400007002";
const PASSWORD = "StrongPassword123!";

const SEAT_DEFINITIONS = [
  { seatNumber: "A1", rowNumber: 1, columnNumber: 1 },
  { seatNumber: "A2", rowNumber: 1, columnNumber: 2 },
  { seatNumber: "A3", rowNumber: 2, columnNumber: 1 },
  { seatNumber: "A4", rowNumber: 2, columnNumber: 2 },
].map((seat) => ({
  ...seat,
  deck: 1,
  seatType: "SEATER",
}));

let server;
let BASE_URL;
let prisma;
let servicePrisma;
let confirmBooking;
let ownerToken;
let otherToken;
let seatsByNumber = new Map();
let idempotencyCounter = 0;
let paymentIdCounter = 0;

function uniq(prefix) {
  idempotencyCounter += 1;
  return `${prefix}-${Date.now()}-${idempotencyCounter}`;
}

function newPaymentId() {
  paymentIdCounter += 1;
  return `pay_phase7_${Date.now()}_${paymentIdCounter}`;
}

async function api(
  path,
  { token = ownerToken, body, headers = {}, ...options } = {}
) {
  const requestHeaders = { ...headers };

  if (token) {
    requestHeaders.Authorization = `Bearer ${token}`;
  }

  if (body !== undefined && !requestHeaders["Content-Type"]) {
    requestHeaders["Content-Type"] = "application/json";
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: requestHeaders,
    body,
  });

  const text = await response.text();
  let parsed = null;

  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  return { response, body: parsed };
}

function signCheckout(orderId, paymentId) {
  return createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

function signWebhook(rawBody) {
  return createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");
}

function postWebhook(
  payload,
  { eventId = uniq("evt_phase7"), signature } = {}
) {
  const rawBody =
    typeof payload === "string" ? payload : JSON.stringify(payload);
  const headers = { "Content-Type": "application/json" };

  if (eventId) {
    headers["X-Razorpay-Event-Id"] = eventId;
  }

  if (signature !== null) {
    headers["X-Razorpay-Signature"] =
      signature === undefined ? signWebhook(rawBody) : signature;
  }

  return api("/api/payments/webhook", {
    method: "POST",
    token: null,
    body: rawBody,
    headers,
  });
}

function capturedPayload({
  orderId,
  paymentId = newPaymentId(),
  amount,
  currency = "INR",
  status = "captured",
  overrides = {},
}) {
  return {
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: paymentId,
          order_id: orderId,
          amount,
          currency,
          status,
          method: "card",
          ...overrides,
        },
      },
    },
  };
}

function failedPayload({
  orderId,
  paymentId = newPaymentId(),
  amount,
  currency = "INR",
  overrides = {},
}) {
  return {
    event: "payment.failed",
    payload: {
      payment: {
        entity: {
          id: paymentId,
          order_id: orderId,
          amount,
          currency,
          status: "failed",
          error_code: "BAD_REQUEST_ERROR",
          error_description: "Payment declined by the issuer.",
          method: "card",
          ...overrides,
        },
      },
    },
  };
}

function gatewayPayment({
  orderId,
  paymentId = newPaymentId(),
  amount,
  currency = "INR",
  status = "captured",
}) {
  return {
    id: paymentId,
    order_id: orderId,
    amount,
    currency,
    status,
    method: "card",
  };
}

function refundPayload({
  paymentId,
  refundId = `rfnd_phase7_${Date.now()}_${paymentIdCounter}`,
  amount,
  currency = "INR",
  event = "refund.processed",
  overrides = {},
}) {
  return {
    event,
    payload: {
      refund: {
        entity: {
          id: refundId,
          payment_id: paymentId,
          amount,
          currency,
          status: event === "refund.failed" ? "failed" : "processed",
          ...overrides,
        },
      },
    },
  };
}

function seatId(number) {
  return seatsByNumber.get(number).tripSeatId;
}

function createBookingRequest(seatNumbers, token = ownerToken) {
  return api(`/api/trips/${PAYMENT_TRIP_ID}/bookings`, {
    method: "POST",
    token,
    body: JSON.stringify({
      seatIds: seatNumbers.map((number) => seatId(number)),
    }),
  });
}

async function createBooking(seatNumbers, token = ownerToken) {
  const result = await createBookingRequest(seatNumbers, token);

  if (result.response.status !== 201) {
    throw new Error(
      `Could not create booking: ${result.response.status} ${JSON.stringify(
        result.body
      )}`
    );
  }

  return result.body.data;
}

function createOrderRequest(
  bookingId,
  { key, token = ownerToken, body } = {}
) {
  const headers = {};

  if (key !== null) {
    headers["Idempotency-Key"] = key ?? uniq("idem-phase7");
  }

  return api(`/api/bookings/${bookingId}/payments`, {
    method: "POST",
    token,
    headers,
    body,
  });
}

async function createOrder(bookingId, options = {}) {
  const result = await createOrderRequest(bookingId, options);

  if (result.response.status !== 200) {
    throw new Error(
      `Could not create payment order: ${result.response.status} ${JSON.stringify(
        result.body
      )}`
    );
  }

  return result.body.data;
}

async function createPaidBooking(seatNumbers = ["A1"]) {
  const booking = await createBooking(seatNumbers);
  const order = await createOrder(booking.id);
  const paymentId = newPaymentId();

  razorpayMock.paymentResult = gatewayPayment({
    orderId: order.orderId,
    paymentId,
    amount: order.amount,
  });

  const verification = await verifyRequest(booking.id, {
    orderId: order.orderId,
    paymentId,
    signature: signCheckout(order.orderId, paymentId),
  });

  if (verification.response.status !== 200) {
    throw new Error(
      `Could not verify payment: ${verification.response.status} ${JSON.stringify(
        verification.body
      )}`
    );
  }

  return { booking, order, paymentId };
}

function verifyRequest(bookingId, { orderId, paymentId, signature, token }) {
  return api(`/api/bookings/${bookingId}/payments/verify`, {
    method: "POST",
    token,
    body: JSON.stringify({
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    }),
  });
}

async function cleanupFixtures() {
  await assertTestDatabaseIdentity(prisma);

  await prisma.webhookEvent.deleteMany({
    where: { eventId: { startsWith: "evt_phase7" } },
  });
  // Refund has RESTRICT FK to Payment, so it must be deleted first.
  await prisma.refund.deleteMany({
    where: { payment: { booking: { tripId: PAYMENT_TRIP_ID } } },
  });
  await prisma.payment.deleteMany({
    where: { booking: { tripId: PAYMENT_TRIP_ID } },
  });
  await prisma.booking.deleteMany({
    where: { tripId: PAYMENT_TRIP_ID },
  });
  await prisma.tripSeat.deleteMany({
    where: { tripId: PAYMENT_TRIP_ID },
  });
  await prisma.trip.deleteMany({
    where: { id: PAYMENT_TRIP_ID },
  });
  await prisma.busSeat.deleteMany({
    where: { busId: PAYMENT_BUS_ID },
  });
  await prisma.bus.deleteMany({
    where: { id: PAYMENT_BUS_ID },
  });
  await prisma.passenger.deleteMany({
    where: { email: { in: [OWNER_EMAIL, OTHER_EMAIL] } },
  });
}

async function resetPaymentState() {
  await assertTestDatabaseIdentity(prisma);

  await prisma.webhookEvent.deleteMany({
    where: { eventId: { startsWith: "evt_phase7" } },
  });
  // Refund has RESTRICT FK to Payment, so it must be deleted first.
  await prisma.refund.deleteMany({
    where: { payment: { booking: { tripId: PAYMENT_TRIP_ID } } },
  });
  await prisma.payment.deleteMany({
    where: { booking: { tripId: PAYMENT_TRIP_ID } },
  });
  await prisma.booking.deleteMany({
    where: { tripId: PAYMENT_TRIP_ID },
  });
  await prisma.tripSeat.updateMany({
    where: { tripId: PAYMENT_TRIP_ID },
    data: { status: "AVAILABLE" },
  });
  await prisma.busSeat.updateMany({
    where: { busId: PAYMENT_BUS_ID },
    data: { isActive: true },
  });

  razorpayMock.orderCalls.length = 0;
  razorpayMock.fetchCalls.length = 0;
  razorpayMock.refundCalls.length = 0;
  razorpayMock.orderError = null;
  razorpayMock.fetchError = null;
  razorpayMock.refundError = null;
  razorpayMock.orderId = null;
  razorpayMock.nextOrderId = 1;
  razorpayMock.nextRefundId = 1;
  razorpayMock.paymentResult = null;
  razorpayMock.refundResult = null;
}

function listenOnRandomPort(target) {
  return new Promise((resolve, reject) => {
    target.once("error", reject);
    target.once("listening", resolve);
    target.listen(0, "127.0.0.1");
  });
}

function closeServer(target) {
  return new Promise((resolve) => {
    target.close(() => resolve());

    if (typeof target.closeAllConnections === "function") {
      target.closeAllConnections();
    }
  });
}

beforeAll(async () => {
  prisma = await createGuardedTestPrisma();
  await assertTestDatabaseIdentity(prisma);

  const databaseModule = await import("../src/config/database.js");
  servicePrisma = databaseModule.prisma;

  const bookingService = await import(
    "../src/services/booking.service.js"
  );
  confirmBooking = bookingService.confirmBooking;

  const { default: app } = await import("../src/app.js");
  server = http.createServer(app);
  await listenOnRandomPort(server);

  BASE_URL = `http://127.0.0.1:${server.address().port}`;

  await cleanupFixtures();

  const ownerRegistration = await api("/api/auth/register", {
    method: "POST",
    token: null,
    body: JSON.stringify({
      fullName: "Phase Seven Owner",
      email: OWNER_EMAIL,
      phone: OWNER_PHONE,
      password: PASSWORD,
    }),
  });

  if (ownerRegistration.response.status !== 201) {
    throw new Error("Could not create the Phase 7 owner passenger");
  }

  const otherRegistration = await api("/api/auth/register", {
    method: "POST",
    token: null,
    body: JSON.stringify({
      fullName: "Phase Seven Other",
      email: OTHER_EMAIL,
      phone: OTHER_PHONE,
      password: PASSWORD,
    }),
  });

  if (otherRegistration.response.status !== 201) {
    throw new Error("Could not create the Phase 7 other passenger");
  }

  ownerToken = ownerRegistration.body.data.accessToken;
  otherToken = otherRegistration.body.data.accessToken;

  await prisma.bus.create({
    data: {
      id: PAYMENT_BUS_ID,
      busNumber: PAYMENT_BUS_NUMBER,
      operatorId: OPERATOR_MAIN_ID,
    },
  });

  const busSeats = await prisma.busSeat.createManyAndReturn({
    data: SEAT_DEFINITIONS.map((seat) => ({
      busId: PAYMENT_BUS_ID,
      ...seat,
    })),
  });

  await prisma.trip.create({
    data: {
      id: PAYMENT_TRIP_ID,
      busId: PAYMENT_BUS_ID,
      routeId: 940301,
      journeyDate: new Date(`${PAYMENT_TRIP_DATE}T00:00:00.000Z`),
      departureTime: new Date(`${PAYMENT_TRIP_DATE}T03:30:00.000Z`),
      arrivalTime: new Date(`${PAYMENT_TRIP_DATE}T07:30:00.000Z`),
    },
  });

  const tripSeats = await prisma.tripSeat.createManyAndReturn({
    data: busSeats.map((seat) => ({
      tripId: PAYMENT_TRIP_ID,
      busSeatId: seat.id,
    })),
  });

  const busSeatsById = new Map(
    busSeats.map((seat) => [seat.id, seat])
  );

  seatsByNumber = new Map(
    tripSeats.map((tripSeat) => {
      const busSeat = busSeatsById.get(tripSeat.busSeatId);

      return [
        busSeat.seatNumber,
        { busSeatId: busSeat.id, tripSeatId: tripSeat.id },
      ];
    })
  );
});

beforeEach(async () => {
  await resetPaymentState();
});

afterAll(async () => {
  try {
    await cleanupFixtures();
  } finally {
    if (server) {
      await closeServer(server);
    }

    await servicePrisma?.$disconnect().catch(() => {});
    await prisma?.$disconnect();
  }
});

describe("Phase 7 payment order creation", () => {
  it("creates a Razorpay order from the server-side booking amount", async () => {
    const booking = await createBooking(["A1", "A2"]);

    const result = await createOrderRequest(booking.id, {
      body: JSON.stringify({ amount: 1, currency: "USD" }),
    });

    expect(result.response.status).toBe(200);
    expect(result.body.success).toBe(true);
    expect(result.body.data).toMatchObject({
      bookingId: booking.id,
      currency: "INR",
      status: "PENDING",
      amount: Math.round(Number(booking.totalAmount) * 100),
      keyId: process.env.RAZORPAY_KEY_ID,
    });
    expect(result.body.data.orderId).toMatch(/^order_phase7_/);

    expect(razorpayMock.orderCalls).toHaveLength(1);
    expect(razorpayMock.orderCalls[0]).toMatchObject({
      amount: Math.round(Number(booking.totalAmount) * 100),
      currency: "INR",
      notes: {
        bookingId: String(booking.id),
        paymentId: String(result.body.data.paymentId),
      },
    });

    const stored = await prisma.payment.findUnique({
      where: { id: result.body.data.paymentId },
    });

    expect(stored.gatewayOrderId).toBe(result.body.data.orderId);
    expect(stored.status).toBe("PENDING");
    expect(stored.currency).toBe("INR");
  });

  it("requires an Idempotency-Key header", async () => {
    const booking = await createBooking(["A1"]);

    const result = await createOrderRequest(booking.id, {
      key: null,
    });

    expect(result.response.status).toBe(400);
    expect(result.body.message).toContain("Idempotency-Key");
    expect(razorpayMock.orderCalls).toHaveLength(0);
    expect(await prisma.payment.count({
      where: { bookingId: booking.id },
    })).toBe(0);
  });

  it("rejects invalid booking IDs and unauthenticated requests", async () => {
    const invalid = await createOrderRequest("not-a-number");

    expect(invalid.response.status).toBe(400);

    const unauthenticated = await createOrderRequest(1, {
      token: null,
    });

    expect(unauthenticated.response.status).toBe(401);
  });

  it("returns 404 for missing bookings and ownership violations", async () => {
    const missing = await createOrderRequest(99_999_999);

    expect(missing.response.status).toBe(404);

    const booking = await createBooking(["A1"]);
    const notOwner = await createOrderRequest(booking.id, {
      token: otherToken,
    });

    expect(notOwner.response.status).toBe(404);
    expect(razorpayMock.orderCalls).toHaveLength(0);
  });

  it("rejects expired and non-pending bookings", async () => {
    const expiredBooking = await createBooking(["A1"]);

    await prisma.booking.update({
      where: { id: expiredBooking.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const expired = await createOrderRequest(expiredBooking.id);

    expect(expired.response.status).toBe(409);
    expect(expired.body.message).toBe("Booking has expired.");

    const confirmedBooking = await createBooking(["A2"]);

    await prisma.booking.update({
      where: { id: confirmedBooking.id },
      data: { status: "CONFIRMED", confirmedAt: new Date() },
    });

    const notPending = await createOrderRequest(confirmedBooking.id);

    expect(notPending.response.status).toBe(409);
    expect(notPending.body.message).toContain("not eligible");
    expect(razorpayMock.orderCalls).toHaveLength(0);
  });

  it("rejects bookings whose seats are no longer locked", async () => {
    const booking = await createBooking(["A1"]);

    await prisma.tripSeat.update({
      where: { id: seatId("A1") },
      data: { status: "AVAILABLE" },
    });

    const result = await createOrderRequest(booking.id);

    expect(result.response.status).toBe(409);
    expect(result.body.message).toBe(
      "Seats are no longer locked by this booking."
    );
    expect(razorpayMock.orderCalls).toHaveLength(0);
  });

  it("rejects invalid booking amounts", async () => {
    const booking = await createBooking(["A1"]);

    await prisma.booking.update({
      where: { id: booking.id },
      data: { totalAmount: 0 },
    });

    const result = await createOrderRequest(booking.id);

    expect(result.response.status).toBe(400);
    expect(result.body.message).toBe("Invalid booking amount.");
    expect(razorpayMock.orderCalls).toHaveLength(0);
  });

  it("returns the same order for a repeated idempotency key", async () => {
    const booking = await createBooking(["A1"]);
    const key = uniq("idem-repeat");

    const first = await createOrderRequest(booking.id, { key });
    const second = await createOrderRequest(booking.id, { key });

    expect(first.response.status).toBe(200);
    expect(second.response.status).toBe(200);
    expect(second.body.data.orderId).toBe(first.body.data.orderId);
    expect(second.body.data.paymentId).toBe(
      first.body.data.paymentId
    );
    expect(razorpayMock.orderCalls).toHaveLength(1);
    expect(
      await prisma.payment.count({ where: { bookingId: booking.id } })
    ).toBe(1);
  });

  it("rejects an idempotency key reused by another booking", async () => {
    const firstBooking = await createBooking(["A1"]);
    const secondBooking = await createBooking(["A2"]);
    const key = uniq("idem-shared");

    const first = await createOrderRequest(firstBooking.id, { key });

    expect(first.response.status).toBe(200);

    const conflict = await createOrderRequest(secondBooking.id, { key });

    expect(conflict.response.status).toBe(409);
    expect(conflict.body.message).toBe("Idempotency key already used.");
  });

  it("blocks concurrent active attempts without a gateway order", async () => {
    const booking = await createBooking(["A1"]);
    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    await prisma.payment.create({
      data: {
        bookingId: booking.id,
        amount: storedBooking.totalAmount,
        currency: "INR",
        status: "CREATED",
        idempotencyKey: uniq("idem-stuck"),
      },
    });

    const result = await createOrderRequest(booking.id);

    expect(result.response.status).toBe(409);
    expect(result.body.message).toBe(
      "Another payment attempt is being processed."
    );
    expect(razorpayMock.orderCalls).toHaveLength(0);
  });

  it("handles Razorpay failures and allows retry with the same key", async () => {
    const booking = await createBooking(["A1"]);
    const key = uniq("idem-retry");

    razorpayMock.orderError = new Error("gateway unavailable");

    const failed = await createOrderRequest(booking.id, { key });

    expect(failed.response.status).toBe(502);
    expect(failed.body.message).toBe(
      "Unable to create payment order. Please try again."
    );

    const storedAfterFailure = await prisma.payment.findFirst({
      where: { bookingId: booking.id },
    });

    expect(storedAfterFailure.status).toBe("FAILED");
    expect(storedAfterFailure.gatewayOrderId).toBeNull();

    razorpayMock.orderError = null;

    const retried = await createOrderRequest(booking.id, { key });

    expect(retried.response.status).toBe(200);
    expect(retried.body.data.orderId).toMatch(/^order_phase7_/);
    expect(razorpayMock.orderCalls).toHaveLength(2);
    expect(
      await prisma.payment.count({ where: { bookingId: booking.id } })
    ).toBe(1);

    const stored = await prisma.payment.findFirst({
      where: { bookingId: booking.id },
    });

    expect(stored.status).toBe("PENDING");
    expect(stored.gatewayOrderId).toBe(retried.body.data.orderId);
  });
});

describe("Phase 7 checkout verification", () => {
  it("verifies the signature, captures the payment and confirms the booking", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();

    razorpayMock.paymentResult = gatewayPayment({
      orderId: order.orderId,
      paymentId,
      amount: order.amount,
    });

    const result = await verifyRequest(booking.id, {
      orderId: order.orderId,
      paymentId,
      signature: signCheckout(order.orderId, paymentId),
    });

    expect(result.response.status).toBe(200);
    expect(result.body.data).toMatchObject({
      status: "CAPTURED",
      gatewayPaymentId: paymentId,
      bookingStatus: "CONFIRMED",
      idempotent: false,
    });

    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const storedPayment = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });
    const storedSeat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
    });

    expect(storedBooking.status).toBe("CONFIRMED");
    expect(storedBooking.confirmedAt).toBeInstanceOf(Date);
    expect(storedBooking.expiresAt).toBeNull();
    expect(storedPayment.status).toBe("CAPTURED");
    expect(storedPayment.gatewayPaymentId).toBe(paymentId);
    expect(storedPayment.capturedAt).toBeInstanceOf(Date);
    expect(storedSeat.status).toBe("BOOKED");
    expect(razorpayMock.fetchCalls).toEqual([paymentId]);
  });

  it("rejects invalid signatures before contacting the gateway", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);

    const result = await verifyRequest(booking.id, {
      orderId: order.orderId,
      paymentId: newPaymentId(),
      signature: "0".repeat(64),
    });

    expect(result.response.status).toBe(400);
    expect(result.body.message).toBe("Invalid payment signature.");
    expect(razorpayMock.fetchCalls).toHaveLength(0);

    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    expect(storedBooking.status).toBe("PENDING");
  });

  it("rejects order IDs that do not belong to the booking", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);

    const result = await verifyRequest(booking.id, {
      orderId: `order_bogus_${Date.now()}`,
      paymentId: newPaymentId(),
      signature: signCheckout("order_bogus", "pay_bogus"),
    });

    expect(result.response.status).toBe(400);
    expect(result.body.message).toBe(
      "Payment not found for this booking."
    );
    expect(order.orderId).not.toContain("bogus");
  });

  it("rejects amount and currency mismatches", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();

    razorpayMock.paymentResult = gatewayPayment({
      orderId: order.orderId,
      paymentId,
      amount: order.amount + 100,
    });

    const wrongAmount = await verifyRequest(booking.id, {
      orderId: order.orderId,
      paymentId,
      signature: signCheckout(order.orderId, paymentId),
    });

    expect(wrongAmount.response.status).toBe(400);
    expect(wrongAmount.body.message).toBe("Payment amount mismatch.");

    razorpayMock.paymentResult = gatewayPayment({
      orderId: order.orderId,
      paymentId,
      amount: order.amount,
      currency: "USD",
    });

    const wrongCurrency = await verifyRequest(booking.id, {
      orderId: order.orderId,
      paymentId,
      signature: signCheckout(order.orderId, paymentId),
    });

    expect(wrongCurrency.response.status).toBe(400);
    expect(wrongCurrency.body.message).toBe("Payment currency mismatch.");

    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    expect(storedBooking.status).toBe("PENDING");
  });

  it("rejects a payment that belongs to a different booking", async () => {
    const firstBooking = await createBooking(["A1"]);
    const secondBooking = await createBooking(["A2"]);
    const order = await createOrder(firstBooking.id);
    const paymentId = newPaymentId();

    razorpayMock.paymentResult = gatewayPayment({
      orderId: order.orderId,
      paymentId,
      amount: order.amount,
    });

    const result = await verifyRequest(secondBooking.id, {
      orderId: order.orderId,
      paymentId,
      signature: signCheckout(order.orderId, paymentId),
    });

    expect(result.response.status).toBe(400);
    expect(result.body.message).toBe(
      "Payment not found for this booking."
    );
    expect(razorpayMock.fetchCalls).toHaveLength(0);
  });

  it("rejects payments that are not captured", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();

    razorpayMock.paymentResult = gatewayPayment({
      orderId: order.orderId,
      paymentId,
      amount: order.amount,
      status: "authorized",
    });

    const result = await verifyRequest(booking.id, {
      orderId: order.orderId,
      paymentId,
      signature: signCheckout(order.orderId, paymentId),
    });

    expect(result.response.status).toBe(409);
    expect(result.body.message).toBe(
      "Payment has not been captured."
    );

    const storedPayment = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });
    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    expect(storedPayment.status).toBe("PENDING");
    expect(storedBooking.status).toBe("PENDING");
  });

  it("handles gateway fetch failures safely", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();

    razorpayMock.fetchError = new Error("gateway timeout");

    const result = await verifyRequest(booking.id, {
      orderId: order.orderId,
      paymentId,
      signature: signCheckout(order.orderId, paymentId),
    });

    expect(result.response.status).toBe(502);
    expect(result.body.message).toContain(
      "Unable to verify payment"
    );

    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    expect(storedBooking.status).toBe("PENDING");
  });

  it("treats duplicate verification as idempotent", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();

    razorpayMock.paymentResult = gatewayPayment({
      orderId: order.orderId,
      paymentId,
      amount: order.amount,
    });

    const payload = {
      orderId: order.orderId,
      paymentId,
      signature: signCheckout(order.orderId, paymentId),
    };

    const first = await verifyRequest(booking.id, payload);

    expect(first.response.status).toBe(200);

    const firstStored = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    const second = await verifyRequest(booking.id, payload);

    expect(second.response.status).toBe(200);
    expect(second.body.data.idempotent).toBe(true);
    expect(second.body.data.status).toBe("CAPTURED");

    const secondStored = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const paymentCount = await prisma.payment.count({
      where: { bookingId: booking.id },
    });
    const bookedSeats = await prisma.tripSeat.count({
      where: { tripId: PAYMENT_TRIP_ID, status: "BOOKED" },
    });

    expect(secondStored.confirmedAt.getTime()).toBe(
      firstStored.confirmedAt.getTime()
    );
    expect(paymentCount).toBe(1);
    expect(bookedSeats).toBe(1);
  });

  it("reconciles an already-confirmed booking without double confirmation", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);

    await confirmBooking(booking.id);

    const confirmed = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    const paymentId = newPaymentId();

    razorpayMock.paymentResult = gatewayPayment({
      orderId: order.orderId,
      paymentId,
      amount: order.amount,
    });

    const result = await verifyRequest(booking.id, {
      orderId: order.orderId,
      paymentId,
      signature: signCheckout(order.orderId, paymentId),
    });

    expect(result.response.status).toBe(200);
    expect(result.body.data.bookingStatus).toBe("CONFIRMED");

    const after = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const storedPayment = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });

    expect(after.confirmedAt.getTime()).toBe(
      confirmed.confirmedAt.getTime()
    );
    expect(storedPayment.status).toBe("CAPTURED");
  });

  it("keeps the passenger confirmation endpoint restricted", async () => {
    const booking = await createBooking(["A1"]);

    const result = await api(`/api/bookings/${booking.id}/confirm`, {
      method: "POST",
    });

    expect(result.response.status).toBe(403);
    expect(result.body.message).toContain("payment verification");

    const stored = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    expect(stored.status).toBe("PENDING");
    expect(stored.confirmedAt).toBeNull();
  });
});

describe("Phase 7 webhook processing", () => {
  it("processes a valid captured event and confirms the booking", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();
    const eventId = uniq("evt_phase7_captured");

    const result = await postWebhook(
      capturedPayload({
        orderId: order.orderId,
        paymentId,
        amount: order.amount,
      }),
      { eventId }
    );

    expect(result.response.status).toBe(200);
    expect(result.body).toMatchObject({
      success: true,
      duplicate: false,
      status: "PROCESSED",
    });

    const storedPayment = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });
    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const storedEvent = await prisma.webhookEvent.findUnique({
      where: { eventId },
    });
    const storedSeat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
    });

    expect(storedPayment.status).toBe("CAPTURED");
    expect(storedPayment.gatewayPaymentId).toBe(paymentId);
    expect(storedBooking.status).toBe("CONFIRMED");
    expect(storedSeat.status).toBe("BOOKED");
    expect(storedEvent.status).toBe("PROCESSED");
    expect(storedEvent.signatureVerified).toBe(true);
    expect(storedEvent.paymentId).toBe(order.paymentId);
  });

  it("rejects invalid signatures without persisting an event", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const eventId = uniq("evt_phase7_badsig");

    const result = await postWebhook(
      capturedPayload({
        orderId: order.orderId,
        amount: order.amount,
      }),
      { eventId, signature: "f".repeat(64) }
    );

    expect(result.response.status).toBe(400);
    expect(result.body.message).toBe("Invalid webhook signature.");
    expect(
      await prisma.webhookEvent.count({ where: { eventId } })
    ).toBe(0);

    const storedPayment = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });

    expect(storedPayment.status).toBe("PENDING");
  });

  it("rejects missing event IDs and missing signatures", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const payload = capturedPayload({
      orderId: order.orderId,
      amount: order.amount,
    });

    const missingEventId = await postWebhook(payload, {
      eventId: null,
    });

    expect(missingEventId.response.status).toBe(400);
    expect(missingEventId.body.message).toBe(
      "Missing webhook event ID."
    );

    const missingSignature = await postWebhook(payload, {
      signature: null,
    });

    expect(missingSignature.response.status).toBe(400);
    expect(missingSignature.body.message).toBe(
      "Invalid webhook signature."
    );
  });

  it("rejects malformed and structurally invalid payloads", async () => {
    const malformed = await postWebhook("{", {
      eventId: uniq("evt_phase7_malformed"),
    });

    expect(malformed.response.status).toBe(400);
    expect(malformed.body.message).toBe("Invalid webhook payload.");

    const invalidShape = await postWebhook(
      { event: "payment.captured", payload: {} },
      { eventId: uniq("evt_phase7_shape") }
    );

    expect(invalidShape.response.status).toBe(400);
    expect(invalidShape.body.message).toBe(
      "Invalid webhook payment payload."
    );
  });

  it("ignores captured events for unknown orders", async () => {
    const eventId = uniq("evt_phase7_unknown");

    const result = await postWebhook(
      capturedPayload({
        orderId: `order_unknown_${Date.now()}`,
        amount: 50_000,
      }),
      { eventId }
    );

    expect(result.response.status).toBe(200);
    expect(result.body.status).toBe("IGNORED");

    const storedEvent = await prisma.webhookEvent.findUnique({
      where: { eventId },
    });

    expect(storedEvent.status).toBe("IGNORED");
    expect(storedEvent.paymentId).toBeNull();
  });

  it("processes a failed event without confirming the booking", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();
    const eventId = uniq("evt_phase7_failed");

    const result = await postWebhook(
      failedPayload({
        orderId: order.orderId,
        paymentId,
        amount: order.amount,
      }),
      { eventId }
    );

    expect(result.response.status).toBe(200);
    expect(result.body.status).toBe("PROCESSED");

    const storedPayment = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });
    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const storedSeat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
    });

    expect(storedPayment.status).toBe("FAILED");
    expect(storedPayment.failureCode).toBe("BAD_REQUEST_ERROR");
    expect(storedPayment.gatewayPaymentId).toBe(paymentId);
    expect(storedBooking.status).toBe("PENDING");
    expect(storedBooking.confirmedAt).toBeNull();
    expect(storedSeat.status).toBe("LOCKED");
  });

  it("ignores unsupported events safely", async () => {
    const eventId = uniq("evt_phase7_unsupported");

    const result = await postWebhook(
      { event: "refund.created", payload: { refund: { entity: {} } } },
      { eventId }
    );

    expect(result.response.status).toBe(200);
    expect(result.body.status).toBe("IGNORED");

    const storedEvent = await prisma.webhookEvent.findUnique({
      where: { eventId },
    });

    expect(storedEvent.status).toBe("IGNORED");
    expect(storedEvent.eventType).toBe("refund.created");
  });

  it("handles duplicate event deliveries idempotently", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();
    const eventId = uniq("evt_phase7_duplicate");
    const payload = capturedPayload({
      orderId: order.orderId,
      paymentId,
      amount: order.amount,
    });

    const first = await postWebhook(payload, { eventId });

    expect(first.response.status).toBe(200);
    expect(first.body.duplicate).toBe(false);

    const storedAfterFirst = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const paymentAfterFirst = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });

    const second = await postWebhook(payload, { eventId });

    expect(second.response.status).toBe(200);
    expect(second.body.duplicate).toBe(true);
    expect(second.body.status).toBe("PROCESSED");
    expect(
      await prisma.webhookEvent.count({ where: { eventId } })
    ).toBe(1);

    const storedAfterSecond = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const paymentAfterSecond = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });

    expect(storedAfterSecond.confirmedAt.getTime()).toBe(
      storedAfterFirst.confirmedAt.getTime()
    );
    expect(paymentAfterSecond.capturedAt.getTime()).toBe(
      paymentAfterFirst.capturedAt.getTime()
    );
    expect(
      await prisma.tripSeat.count({
        where: { tripId: PAYMENT_TRIP_ID, status: "BOOKED" },
      })
    ).toBe(1);
  });

  it("handles a repeated capture with a new event ID without double confirmation", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();
    const payload = capturedPayload({
      orderId: order.orderId,
      paymentId,
      amount: order.amount,
    });

    const first = await postWebhook(payload, {
      eventId: uniq("evt_phase7_repeat_a"),
    });

    expect(first.response.status).toBe(200);

    const storedAfterFirst = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    const second = await postWebhook(payload, {
      eventId: uniq("evt_phase7_repeat_b"),
    });

    expect(second.response.status).toBe(200);
    expect(second.body.status).toBe("PROCESSED");

    const storedAfterSecond = await prisma.booking.findUnique({
      where: { id: booking.id },
    });

    expect(storedAfterSecond.confirmedAt.getTime()).toBe(
      storedAfterFirst.confirmedAt.getTime()
    );
    expect(
      await prisma.tripSeat.count({
        where: { tripId: PAYMENT_TRIP_ID, status: "BOOKED" },
      })
    ).toBe(1);
    expect(
      await prisma.payment.count({ where: { bookingId: booking.id } })
    ).toBe(1);
  });

  it("rejects a captured event whose amount does not match", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const eventId = uniq("evt_phase7_amount");

    const result = await postWebhook(
      capturedPayload({
        orderId: order.orderId,
        amount: order.amount + 1,
      }),
      { eventId }
    );

    expect(result.response.status).toBe(200);
    expect(result.body.status).toBe("FAILED");

    const storedPayment = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });
    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const storedEvent = await prisma.webhookEvent.findUnique({
      where: { eventId },
    });

    expect(storedPayment.status).not.toBe("CAPTURED");
    expect(storedPayment.failureCode).toBe(
      "WEBHOOK_AMOUNT_MISMATCH"
    );
    expect(storedBooking.status).toBe("PENDING");
    expect(storedEvent.status).toBe("FAILED");
  });
});

describe("Phase 7 booking consistency", () => {
  it("books each seat exactly once after a successful payment", async () => {
    const booking = await createBooking(["A1", "A2"]);
    const order = await createOrder(booking.id);
    const paymentId = newPaymentId();

    razorpayMock.paymentResult = gatewayPayment({
      orderId: order.orderId,
      paymentId,
      amount: order.amount,
    });

    const result = await verifyRequest(booking.id, {
      orderId: order.orderId,
      paymentId,
      signature: signCheckout(order.orderId, paymentId),
    });

    expect(result.response.status).toBe(200);

    const seats = await prisma.tripSeat.findMany({
      where: {
        id: { in: [seatId("A1"), seatId("A2")] },
      },
      select: { status: true },
    });
    const activeAssignments = await prisma.bookingSeat.count({
      where: { bookingId: booking.id, isActive: true },
    });
    const confirmedBookings = await prisma.booking.count({
      where: { tripId: PAYMENT_TRIP_ID, status: "CONFIRMED" },
    });

    expect(seats.map((seat) => seat.status)).toEqual([
      "BOOKED",
      "BOOKED",
    ]);
    expect(activeAssignments).toBe(2);
    expect(confirmedBookings).toBe(1);
  });

  it("does not confirm a booking when the payment failed", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);

    await postWebhook(
      failedPayload({
        orderId: order.orderId,
        amount: order.amount,
      })
    );

    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const storedSeat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
    });

    expect(storedBooking.status).toBe("PENDING");
    expect(storedBooking.confirmedAt).toBeNull();
    expect(storedSeat.status).toBe("LOCKED");
  });

  it("does not confirm an expired booking after capture and flags reconciliation", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);
    const eventId = uniq("evt_phase7_expired");

    await prisma.booking.update({
      where: { id: booking.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const result = await postWebhook(
      capturedPayload({
        orderId: order.orderId,
        amount: order.amount,
      }),
      { eventId }
    );

    expect(result.response.status).toBe(200);
    expect(result.body.status).toBe("FAILED");

    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const storedPayment = await prisma.payment.findUnique({
      where: { id: order.paymentId },
    });
    const storedSeat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
    });
    const storedEvent = await prisma.webhookEvent.findUnique({
      where: { eventId },
    });

    expect(storedBooking.status).toBe("EXPIRED");
    expect(storedBooking.confirmedAt).toBeNull();
    expect(storedSeat.status).toBe("AVAILABLE");
    expect(storedPayment.status).not.toBe("CAPTURED");
    expect(storedPayment.failureCode).toBe("RECONCILIATION_REQUIRED");
    expect(storedEvent.status).toBe("FAILED");
  });
});

describe("Phase 7 payment status API", () => {
  it("lists payment attempts with safe fields only", async () => {
    const booking = await createBooking(["A1"]);
    const order = await createOrder(booking.id);

    const result = await api(`/api/bookings/${booking.id}/payments`);

    expect(result.response.status).toBe(200);
    expect(result.body.data.bookingId).toBe(booking.id);
    expect(result.body.data.payments).toHaveLength(1);

    const [payment] = result.body.data.payments;

    expect(payment).toMatchObject({
      id: order.paymentId,
      bookingId: booking.id,
      provider: "RAZORPAY",
      status: "PENDING",
      currency: "INR",
      gatewayOrderId: order.orderId,
    });
    expect(payment.amountPaise).toBe(order.amount);
    expect(payment).not.toHaveProperty("idempotencyKey");
    expect(payment).not.toHaveProperty("gatewayMetadata");

    const serialized = JSON.stringify(result.body);

    expect(serialized).not.toContain(
      process.env.RAZORPAY_KEY_SECRET
    );
    expect(serialized).not.toContain(
      process.env.RAZORPAY_WEBHOOK_SECRET
    );
    expect(serialized).not.toContain("idempotencyKey");
  });

  it("returns multiple attempts in newest-first order", async () => {
    const booking = await createBooking(["A1"]);
    const firstOrder = await createOrder(booking.id);

    await postWebhook(
      failedPayload({
        orderId: firstOrder.orderId,
        amount: firstOrder.amount,
      })
    );

    const secondOrder = await createOrder(booking.id);

    const result = await api(`/api/bookings/${booking.id}/payments`);

    expect(result.response.status).toBe(200);
    expect(result.body.data.payments).toHaveLength(2);
    expect(result.body.data.payments[0].id).toBe(
      secondOrder.paymentId
    );
    expect(result.body.data.payments[1].id).toBe(
      firstOrder.paymentId
    );
    expect(result.body.data.payments[1].status).toBe("FAILED");
  });

  it("enforces authentication, ownership and valid booking IDs", async () => {
    const booking = await createBooking(["A1"]);

    const unauthenticated = await api(
      `/api/bookings/${booking.id}/payments`,
      { token: null }
    );

    expect(unauthenticated.response.status).toBe(401);

    const notOwner = await api(
      `/api/bookings/${booking.id}/payments`,
      { token: otherToken }
    );

    expect(notOwner.response.status).toBe(404);

    const invalid = await api("/api/bookings/not-a-number/payments");

    expect(invalid.response.status).toBe(400);

    expect(await prisma.payment.count({
      where: { bookingId: booking.id },
    })).toBe(0);
  });
});

describe("Phase 5 refund integration", () => {
  it("requests a full Razorpay refund and reports only confirmed success", async () => {
    const { booking, order, paymentId } = await createPaidBooking([
      "A1",
      "A2",
    ]);

    const cancel = await api(`/api/bookings/${booking.id}/cancel`, {
      method: "POST",
    });

    expect(cancel.response.status).toBe(200);
    expect(cancel.body.data.status).toBe("CANCELLED");
    expect(cancel.body.data.refund).toMatchObject({
      paymentId: order.paymentId,
      provider: "RAZORPAY",
      status: "PROCESSED",
      currency: "INR",
      amountPaise: order.amount,
    });
    expect(cancel.body.data.refund.gatewayRefundId).toMatch(
      /^rfnd_phase7_/
    );
    expect(cancel.body.data.refund.processedAt).not.toBeNull();

    expect(razorpayMock.refundCalls).toHaveLength(1);
    expect(razorpayMock.refundCalls[0]).toMatchObject({
      paymentId,
      args: {
        amount: order.amount,
        currency: "INR",
      },
    });

    const storedRefund = await prisma.refund.findUnique({
      where: { paymentId: order.paymentId },
    });

    expect(storedRefund.status).toBe("PROCESSED");
    expect(Number(storedRefund.amount)).toBe(order.amount / 100);

    const payments = await api(
      `/api/bookings/${booking.id}/payments`
    );

    expect(payments.response.status).toBe(200);
    expect(payments.body.data.payments[0].refunds).toHaveLength(1);
    expect(payments.body.data.payments[0].refunds[0].status).toBe(
      "PROCESSED"
    );

    const seat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
      select: { status: true },
    });
    const activeAssignments = await prisma.bookingSeat.count({
      where: { bookingId: booking.id, isActive: true },
    });

    expect(seat.status).toBe("AVAILABLE");
    expect(activeAssignments).toBe(0);
  });

  it("records a gateway refund failure without rolling back cancellation", async () => {
    const { booking, order } = await createPaidBooking(["A2"]);

    razorpayMock.refundError = new Error("refund service unavailable");

    const cancel = await api(`/api/bookings/${booking.id}/cancel`, {
      method: "POST",
    });

    expect(cancel.response.status).toBe(200);
    expect(cancel.body.data.status).toBe("CANCELLED");
    expect(cancel.body.data.refund).toMatchObject({
      status: "FAILED",
      failureCode: "REFUND_REQUEST_FAILED",
    });
    expect(cancel.body.data.refund.processedAt).toBeNull();

    const storedBooking = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    const storedRefund = await prisma.refund.findUnique({
      where: { paymentId: order.paymentId },
    });
    const seat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A2") },
      select: { status: true },
    });

    expect(storedBooking.status).toBe("CANCELLED");
    expect(storedRefund.status).toBe("FAILED");
    expect(seat.status).toBe("AVAILABLE");

    const retry = await api(`/api/bookings/${booking.id}/cancel`, {
      method: "POST",
    });

    expect(retry.response.status).toBe(200);
    expect(retry.body.data.refund.status).toBe("FAILED");
    expect(razorpayMock.refundCalls).toHaveLength(1);
    expect(
      await prisma.refund.count({
        where: { paymentId: order.paymentId },
      })
    ).toBe(1);
  });

  it("promotes a pending refund to PROCESSED only via a verified webhook", async () => {
    const { booking, order, paymentId } = await createPaidBooking([
      "A3",
    ]);

    razorpayMock.refundResult = {
      id: `rfnd_webhook_${paymentId}`,
      payment_id: paymentId,
      amount: order.amount,
      currency: "INR",
      status: "pending",
    };

    const cancel = await api(`/api/bookings/${booking.id}/cancel`, {
      method: "POST",
    });

    expect(cancel.response.status).toBe(200);
    expect(cancel.body.data.refund.status).toBe("PROCESSING");
    expect(cancel.body.data.refund.gatewayRefundId).toBe(
      `rfnd_webhook_${paymentId}`
    );

    const eventId = uniq("evt_phase7_refund_ok");
    const webhook = await postWebhook(
      refundPayload({
        paymentId,
        refundId: `rfnd_webhook_${paymentId}`,
        amount: order.amount,
      }),
      { eventId }
    );

    expect(webhook.response.status).toBe(200);
    expect(webhook.body).toMatchObject({
      success: true,
      duplicate: false,
      status: "PROCESSED",
    });

    const storedRefund = await prisma.refund.findUnique({
      where: { paymentId: order.paymentId },
    });
    const storedEvent = await prisma.webhookEvent.findUnique({
      where: { eventId },
    });

    expect(storedRefund.status).toBe("PROCESSED");
    expect(storedRefund.processedAt).toBeInstanceOf(Date);
    expect(storedEvent.status).toBe("PROCESSED");
    expect(storedEvent.eventType).toBe("refund.processed");
    expect(storedEvent.paymentId).toBe(order.paymentId);
  });

  it("applies refund.failed and rejects mismatched refund webhook amounts", async () => {
    const failed = await createPaidBooking(["A4"]);

    razorpayMock.refundResult = {
      id: `rfnd_failed_${failed.paymentId}`,
      payment_id: failed.paymentId,
      amount: failed.order.amount,
      currency: "INR",
      status: "pending",
    };

    await api(`/api/bookings/${failed.booking.id}/cancel`, {
      method: "POST",
    });

    const failedEvent = await postWebhook(
      refundPayload({
        paymentId: failed.paymentId,
        refundId: `rfnd_failed_${failed.paymentId}`,
        amount: failed.order.amount,
        event: "refund.failed",
        overrides: {
          error_code: "REFUND_REJECTED",
          error_description: "Refund rejected by the provider.",
        },
      })
    );

    expect(failedEvent.response.status).toBe(200);
    expect(failedEvent.body.status).toBe("PROCESSED");

    const failedRefund = await prisma.refund.findUnique({
      where: { paymentId: failed.order.paymentId },
    });

    expect(failedRefund.status).toBe("FAILED");
    expect(failedRefund.failureCode).toBe("REFUND_REJECTED");

    const mismatched = await createPaidBooking(["A1"]);

    razorpayMock.refundResult = {
      id: `rfnd_mismatch_${mismatched.paymentId}`,
      payment_id: mismatched.paymentId,
      amount: mismatched.order.amount,
      currency: "INR",
      status: "pending",
    };

    await api(`/api/bookings/${mismatched.booking.id}/cancel`, {
      method: "POST",
    });

    const mismatchEventId = uniq("evt_phase7_refund_bad_amount");
    const mismatch = await postWebhook(
      refundPayload({
        paymentId: mismatched.paymentId,
        refundId: `rfnd_mismatch_${mismatched.paymentId}`,
        amount: mismatched.order.amount + 1,
      }),
      { eventId: mismatchEventId }
    );

    expect(mismatch.response.status).toBe(200);
    expect(mismatch.body.status).toBe("FAILED");

    const mismatchRefund = await prisma.refund.findUnique({
      where: { paymentId: mismatched.order.paymentId },
    });
    const mismatchEvent = await prisma.webhookEvent.findUnique({
      where: { eventId: mismatchEventId },
    });

    expect(mismatchRefund.status).toBe("FAILED");
    expect(mismatchRefund.failureCode).toBe(
      "WEBHOOK_AMOUNT_MISMATCH"
    );
    expect(mismatchEvent.status).toBe("FAILED");
  });

  it("ignores refund webhooks for unknown payments and malformed payloads", async () => {
    const unknown = await postWebhook(
      refundPayload({
        paymentId: "pay_unknown_refund",
        amount: 50_000,
      }),
      { eventId: uniq("evt_phase7_refund_unknown") }
    );

    expect(unknown.response.status).toBe(200);
    expect(unknown.body.status).toBe("IGNORED");

    const malformed = await postWebhook(
      { event: "refund.processed", payload: {} },
      { eventId: uniq("evt_phase7_refund_shape") }
    );

    expect(malformed.response.status).toBe(400);
    expect(malformed.body.message).toBe(
      "Invalid webhook refund payload."
    );
  });
});
