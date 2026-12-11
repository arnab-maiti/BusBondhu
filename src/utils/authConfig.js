const TEST_ACCESS_SECRET =
  "test-only-passenger-access-secret-not-for-production-0123456789";

const DEFAULT_ACCESS_TTL = "15m";
const DEFAULT_ACCESS_ISSUER = "busbondhu";
const DEFAULT_ACCESS_AUDIENCE = "busbondhu-passenger";
const DEFAULT_REFRESH_TTL = "30d";
const DEFAULT_FAMILY_MAX_TTL = "90d";
const DEFAULT_RESET_TTL = "30m";
const DEFAULT_VERIFICATION_TTL = "24h";
const DEFAULT_HASH_COST = 12;
const DEFAULT_CHANGE_PASSWORD_RATE_LIMIT = 10;
const MAX_CHANGE_PASSWORD_RATE_LIMIT = 100;
const DEFAULT_COOKIE_NAME = "bb_refresh";
const DEFAULT_COOKIE_PATH = "/api/auth";
const DEFAULT_SAME_SITE = "lax";
const DEFAULT_FRONTEND_ORIGIN = "http://localhost:5173";
const SAME_SITE_VALUES = new Set(["lax", "strict", "none"]);

function createConfigurationError(message) {
  const error = new Error(message);
  error.statusCode = 500;
  error.isConfigurationError = true;
  return error;
}

function isProduction() {
  return process.env.NODE_ENV === "production";
}

function readDuration(name, fallback) {
  const value = (process.env[name] ?? fallback).trim();

  if (!/^\d+[smhd]$/i.test(value)) {
    throw createConfigurationError(
      `${name} must use a duration such as 15m, 12h or 30d`
    );
  }

  return value.toLowerCase();
}

export function durationToMs(value) {
  const match = /^(\d+)([smhd])$/i.exec(String(value).trim());

  if (!match) {
    return null;
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };

  const result = amount * multipliers[unit];

  return Number.isSafeInteger(result) && result > 0 ? result : null;
}

function readHashCost() {
  const raw = process.env.PASSWORD_HASH_COST;

  if (raw === undefined || raw === "") {
    return DEFAULT_HASH_COST;
  }

  const cost = Number(raw);

  if (!Number.isInteger(cost) || cost < 10 || cost > 15) {
    throw createConfigurationError(
      "PASSWORD_HASH_COST must be an integer between 10 and 15"
    );
  }

  return cost;
}

function readPositiveInteger(name, fallback, min, max) {
  const raw = process.env[name];

  if (raw === undefined || raw === "") {
    return fallback;
  }

  const value = Number(raw);

  if (!Number.isInteger(value) || value < min || value > max) {
    throw createConfigurationError(
      `${name} must be an integer between ${min} and ${max}`
    );
  }

  return value;
}

function readBoolean(name, fallback) {
  const raw = process.env[name];

  if (raw === undefined || raw === "") {
    return fallback;
  }

  const value = raw.trim().toLowerCase();

  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  throw createConfigurationError(`${name} must be true or false`);
}

function readSameSite() {
  const value = (process.env.AUTH_COOKIE_SAME_SITE ?? DEFAULT_SAME_SITE)
    .trim()
    .toLowerCase();

  if (!SAME_SITE_VALUES.has(value)) {
    throw createConfigurationError(
      "AUTH_COOKIE_SAME_SITE must be one of: lax, strict, none"
    );
  }

  return value;
}

function readCookieName() {
  const value = (process.env.AUTH_COOKIE_NAME ?? DEFAULT_COOKIE_NAME).trim();

  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw createConfigurationError(
      "AUTH_COOKIE_NAME must contain only letters, digits, underscores or dashes"
    );
  }

  return value;
}

function readCookiePath() {
  const value = (process.env.AUTH_COOKIE_PATH ?? DEFAULT_COOKIE_PATH).trim();

  if (!value.startsWith("/")) {
    throw createConfigurationError("AUTH_COOKIE_PATH must start with /");
  }

  return value;
}

function normalizeOrigin(value, name) {
  let parsed;

  try {
    parsed = new URL(value);
  } catch {
    throw createConfigurationError(`${name} must contain valid URLs`);
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw createConfigurationError(`${name} must use http or https origins`);
  }

  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw createConfigurationError(
      `${name} must contain origins only, without paths or query strings`
    );
  }

  return parsed.origin;
}

function readFrontendOrigins() {
  const raw =
    process.env.FRONTEND_ORIGINS?.trim() ||
    process.env.CORS_ORIGIN?.trim() ||
    DEFAULT_FRONTEND_ORIGIN;
  const origins = raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => normalizeOrigin(origin, "FRONTEND_ORIGINS"));

  if (origins.length === 0) {
    throw createConfigurationError(
      "FRONTEND_ORIGINS must contain at least one trusted origin"
    );
  }

  return [...new Set(origins)];
}

function readCookieConfig() {
  const secureFallback = isProduction();
  const secure = readBoolean("AUTH_COOKIE_SECURE", secureFallback);
  const sameSite = readSameSite();

  if (isProduction() && !secure) {
    throw createConfigurationError(
      "AUTH_COOKIE_SECURE must be true in production"
    );
  }

  if (sameSite === "none" && !secure) {
    throw createConfigurationError(
      "AUTH_COOKIE_SAME_SITE=none requires AUTH_COOKIE_SECURE=true"
    );
  }

  return {
    name: readCookieName(),
    path: readCookiePath(),
    domain: process.env.AUTH_COOKIE_DOMAIN?.trim() || undefined,
    secure,
    sameSite,
  };
}

function readAccessSecret() {
  const configured = process.env.JWT_ACCESS_SECRET?.trim();

  if (isProduction()) {
    if (!configured || configured.length < 32) {
      throw createConfigurationError(
        "JWT_ACCESS_SECRET must be configured with at least 32 characters in production"
      );
    }

    if (configured === TEST_ACCESS_SECRET) {
      throw createConfigurationError(
        "JWT_ACCESS_SECRET must not use the test secret in production"
      );
    }

    return configured;
  }

  return configured || TEST_ACCESS_SECRET;
}

export function getAuthConfig() {
  const accessTokenTtl = readDuration(
    "JWT_ACCESS_EXPIRES_IN",
    DEFAULT_ACCESS_TTL
  );
  const refreshTokenTtl = readDuration(
    "REFRESH_TOKEN_EXPIRES_IN",
    DEFAULT_REFRESH_TTL
  );
  const refreshFamilyMaxTtl = readDuration(
    "REFRESH_FAMILY_MAX_TTL",
    DEFAULT_FAMILY_MAX_TTL
  );
  const refreshFamilyMaxTtlMs = durationToMs(refreshFamilyMaxTtl);

  if (refreshFamilyMaxTtlMs < durationToMs(refreshTokenTtl)) {
    throw createConfigurationError(
      "REFRESH_FAMILY_MAX_TTL must be at least as long as REFRESH_TOKEN_EXPIRES_IN"
    );
  }

  const passwordResetTokenTtl = readDuration(
    "PASSWORD_RESET_TOKEN_EXPIRES_IN",
    DEFAULT_RESET_TTL
  );
  const verificationTokenTtl = readDuration(
    "VERIFICATION_TOKEN_EXPIRES_IN",
    DEFAULT_VERIFICATION_TTL
  );
  const cookie = readCookieConfig();

  return {
    accessSecret: readAccessSecret(),
    accessTokenTtl,
    accessTokenTtlMs: durationToMs(accessTokenTtl),
    accessIssuer:
      process.env.JWT_ACCESS_ISSUER?.trim() || DEFAULT_ACCESS_ISSUER,
    accessAudience:
      process.env.JWT_ACCESS_AUDIENCE?.trim() || DEFAULT_ACCESS_AUDIENCE,
    refreshTokenTtl,
    refreshTokenTtlMs: durationToMs(refreshTokenTtl),
    refreshFamilyMaxTtl,
    refreshFamilyMaxTtlMs,
    passwordResetTokenTtl,
    passwordResetTokenTtlMs: durationToMs(passwordResetTokenTtl),
    verificationTokenTtl,
    verificationTokenTtlMs: durationToMs(verificationTokenTtl),
    passwordHashCost: readHashCost(),
    changePasswordRateLimit: readPositiveInteger(
      "CHANGE_PASSWORD_RATE_LIMIT",
      DEFAULT_CHANGE_PASSWORD_RATE_LIMIT,
      1,
      MAX_CHANGE_PASSWORD_RATE_LIMIT
    ),
    cookie: {
      ...cookie,
      maxAgeMs: durationToMs(refreshTokenTtl),
    },
    frontendOrigins: readFrontendOrigins(),
    isProduction: isProduction(),
  };
}

// Fail fast at startup when production configuration is invalid.
export function validateAuthConfig() {
  getAuthConfig();
}
