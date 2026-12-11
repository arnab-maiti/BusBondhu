import { prisma } from "../config/database.js";
import { verifyAccessToken } from "../utils/passengerTokens.js";

function unauthorized(res, message = "Authentication required") {
  res.set("WWW-Authenticate", "Bearer");

  return res.status(401).json({
    success: false,
    message,
  });
}

export async function requirePassengerAuth(req, res, next) {
  const header = req.get("authorization");

  if (!header || !/^Bearer\s+\S+/i.test(header)) {
    return unauthorized(res);
  }

  const token = header.replace(/^Bearer\s+/i, "").trim();

  try {
    const claims = verifyAccessToken(token);

    // Access tokens are bound to a live session and the passenger's current
    // token version, so logout/logout-all/password changes take effect
    // immediately rather than waiting for JWT expiry.
    const session = await prisma.passengerSession.findUnique({
      where: { id: claims.sessionId },
      select: {
        passengerId: true,
        revokedAt: true,
        expiresAt: true,
        passenger: {
          select: {
            id: true,
            email: true,
            isActive: true,
            tokenVersion: true,
          },
        },
      },
    });

    const now = Date.now();

    if (
      !session ||
      session.passengerId !== claims.passengerId ||
      session.revokedAt ||
      session.expiresAt.getTime() <= now ||
      !session.passenger.isActive ||
      session.passenger.tokenVersion !== claims.tokenVersion
    ) {
      return unauthorized(res, "Invalid or inactive account");
    }

    req.passenger = {
      id: session.passenger.id,
      email: session.passenger.email,
    };
    req.authSessionId = claims.sessionId;

    return next();
  } catch {
    // Never log or return token verification details.
    return unauthorized(res, "Invalid or expired access token");
  }
}

export default requirePassengerAuth;
