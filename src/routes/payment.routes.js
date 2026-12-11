import { Router } from "express";
import express from "express";
import { razorpayWebhookController } from "../controllers/payment.controller.js";

const router = Router();

// Razorpay signs the exact raw request bytes, so this route must bypass the
// global JSON parser. It is mounted before express.json() in app.js.
router.post(
  "/webhook",
  express.raw({ type: "application/json", limit: "256kb" }),
  razorpayWebhookController
);

export default router;
