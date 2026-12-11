import { getAuthConfig } from "./authConfig.js";

// The refresh token is only sent to auth endpoints that need it, which limits
// its exposure compared with a path of "/".
export function getRefreshCookieOptions(config = getAuthConfig()) {
  return {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
    path: config.cookie.path,
    domain: config.cookie.domain,
    maxAge: config.cookie.maxAgeMs,
  };
}

export function setRefreshCookie(res, refreshToken, config) {
  const resolved = config ?? getAuthConfig();

  res.cookie(
    resolved.cookie.name,
    refreshToken,
    getRefreshCookieOptions(resolved)
  );
}

export function clearRefreshCookie(res, config) {
  const resolved = config ?? getAuthConfig();

  res.clearCookie(resolved.cookie.name, {
    httpOnly: true,
    secure: resolved.cookie.secure,
    sameSite: resolved.cookie.sameSite,
    path: resolved.cookie.path,
    domain: resolved.cookie.domain,
  });
}

export function readRefreshCookie(req, config = getAuthConfig()) {
  const value = req.cookies?.[config.cookie.name];

  return typeof value === "string" && value.trim() ? value : null;
}
