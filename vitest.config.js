import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: ".",
    include: ["tests/**/*.test.js"],
    globalSetup: ["./tests/setup/global-setup.js"],
    // Every worker process can create its own Prisma connection pool. Keeping
    // two workers avoids exhausting a small local PostgreSQL max_connections
    // (100 by default) during the full integration suite.
    maxWorkers: 2,
    hookTimeout: 60000,
    testTimeout: 30000,
    env: {
      NODE_ENV: "test",
      ADMIN_API_KEY:
        "test-only-admin-api-key-not-for-production-0123456789",
      JWT_ACCESS_SECRET:
        "test-only-passenger-access-secret-not-for-production-0123456789",
      PASSWORD_HASH_COST: "10",
      RAZORPAY_KEY_ID: "rzp_test_only_key_id",
      RAZORPAY_KEY_SECRET: "test-only-razorpay-key-secret",
      RAZORPAY_WEBHOOK_SECRET: "test-only-razorpay-webhook-secret",
    },
  },
});
