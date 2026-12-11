import { getAuthConfig } from "../utils/authConfig.js";
import { readRefreshCookie } from "../utils/authCookies.js";

const FORBIDDEN_MESSAGE = "Request origin is not allowed";

function rejectOrigin(res) {
  return res.status(403).json({
    success: false,
    message: FORBIDDEN_MESSAGE,
  });
}

// Returns:
//   null   - the header was not sent
//   ""     - the header was sent but cannot be trusted
//   string - the canonical scheme://host[:port] origin
function canonicalOrigin(value) {
  if (value === undefined) {
    return null;
  }

  if (typeof value !== "string" || value.trim() === "") {
    return "";
  }

  let parsed;

  try {
    parsed = new URL(value.trim());
  } catch {
    return "";
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    return "";
  }

  // User information is never part of a browser-generated Origin and would
  // otherwise be stripped by URL.origin, hiding a malformed input.
  if (parsed.username || parsed.password) {
    return "";
  }

  return parsed.origin;
}

// State-changing requests that carry the refresh cookie must prove a trusted
// browser origin. A Bearer-only API client has no ambient credential, so it
// remains compatible even when it cannot send Origin/Referer.
export function requireTrustedOrigin(req, res, next) {
  const config = getAuthConfig();
  const trustedOrigins = config.frontendOrigins;

  const origin = canonicalOrigin(req.get("origin"));
  const referer = canonicalOrigin(req.get("referer"));

  if (origin === "" || referer === "") {
    return rejectOrigin(res);
  }

  // Two different origins in one request are ambiguous; fail closed instead of
  // choosing whichever header happens to be checked first.
  if (origin !== null && referer !== null && origin !== referer) {
    return rejectOrigin(res);
  }

  const requestOrigin = origin ?? referer;

  if (requestOrigin !== null) {
    if (!trustedOrigins.includes(requestOrigin)) {
      return rejectOrigin(res);
    }

    return next();
  }

  // Neither header was sent. This is only safe when there is no browser
  // credential attached to the request.
  if (readRefreshCookie(req, config)) {
    return rejectOrigin(res);
  }

  return next();
}

export default requireTrustedOrigin;
