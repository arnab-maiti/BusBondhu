// Removes expired PassengerSession rows that are well past their token
// lifetime. Revoked rows that have not expired are kept so reuse detection
// remains reliable. Run with --confirm to apply; without it this is a dry run.
import process from "node:process";
import dotenv from "dotenv";
import { prisma } from "../src/config/database.js";
import { cleanupExpiredSessions } from "../src/services/auth.service.js";

dotenv.config({ quiet: true });

const confirmed = process.argv.includes("--confirm");

try {
  const result = await cleanupExpiredSessions(new Date(), !confirmed);

  if (confirmed) {
    console.log(
      `Deleted ${result.deletedSessions} expired session row(s); cutoff ${result.cutoff.toISOString()}.`
    );
  } else {
    console.log(
      `Dry run: ${result.eligibleSessions} session row(s) are eligible for deletion; cutoff ${result.cutoff.toISOString()}. Re-run with --confirm to apply.`
    );
  }
} finally {
  await prisma.$disconnect();
}
