import { createHash, randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import { getAuthConfig } from "./authConfig.js";

const ACCESS_TOKEN_TYPE = "access";
const INVALID_TYPE_MESSAGE = "Invalid access token type";
const INVALID_CLAIMS_MESSAGE = "Invalid access token claims";

// `sub`, `sid`, `ver` and `type` are mandatory in every access token this
// service signs. A token minted before session binding (no `sid`/`ver`) is a
// retired format, not an alternative valid format: accepting it would remove
// the per-session and tokenVersion revocation guarantees added in Phase 6.1.
// There is deliberately no compatibility bypass. The client migration path is
// documented in docs/phase-6-step2-token-compatibility.md.
export class LegacyAccessTokenFormatError extends Error {
  constructor() {
    super(INVALID_CLAIMS_MESSAGE);
    this.name = "LegacyAccessTokenFormatError";
  }
}

export function generateOpaqueToken(prefix) {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export function hashOpaqueToken(token) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function signAccessToken({ passengerId, sessionId, tokenVersion }) {
  const config = getAuthConfig();

  return jwt.sign(
    {
      sub: String(passengerId),
      sid: sessionId,
      ver: tokenVersion,
      type: ACCESS_TOKEN_TYPE,
    },
    config.accessSecret,
    {
      algorithm: "HS256",
      expiresIn: config.accessTokenTtl,
      issuer: config.accessIssuer,
      audience: config.accessAudience,
    }
  );
}

export function verifyAccessToken(token) {
  const config = getAuthConfig();
  const payload = jwt.verify(token, config.accessSecret, {
    algorithms: ["HS256"],
    issuer: config.accessIssuer,
    audience: config.accessAudience,
  });

  if (!payload || payload.type !== ACCESS_TOKEN_TYPE) {
    throw new Error(INVALID_TYPE_MESSAGE);
  }

  if (payload.sid === undefined || payload.ver === undefined) {
    throw new LegacyAccessTokenFormatError();
  }

  const passengerId = Number(payload.sub);
  const sessionId = Number(payload.sid);
  const tokenVersion = Number(payload.ver);

  if (
    !Number.isSafeInteger(passengerId) ||
    passengerId <= 0 ||
    !Number.isSafeInteger(sessionId) ||
    sessionId <= 0 ||
    !Number.isSafeInteger(tokenVersion) ||
    tokenVersion < 0
  ) {
    throw new Error(INVALID_CLAIMS_MESSAGE);
  }

  return { passengerId, sessionId, tokenVersion };
}
