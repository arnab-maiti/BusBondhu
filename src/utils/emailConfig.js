const SUPPORTED_PROVIDERS = new Set(["none", "resend"]);
const DEFAULT_RESET_URL = "http://localhost:5173/reset-password";
const DEFAULT_VERIFICATION_URL = "http://localhost:5173/verify";

function createConfigurationError(message) {
  const error = new Error(message);
  error.statusCode = 500;
  error.isConfigurationError = true;
  return error;
}

function readUrl(name, fallback) {
  const value = (process.env[name] ?? fallback).trim();
  let parsed;

  try {
    parsed = new URL(value);
  } catch {
    throw createConfigurationError(`${name} must be a valid absolute URL`);
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw createConfigurationError(`${name} must use http or https`);
  }

  return value;
}

export function getEmailConfig() {
  const provider = (process.env.EMAIL_PROVIDER ?? "none")
    .trim()
    .toLowerCase();

  if (!SUPPORTED_PROVIDERS.has(provider)) {
    throw createConfigurationError(
      "EMAIL_PROVIDER must be one of: none, resend"
    );
  }

  const resetUrl = readUrl("EMAIL_RESET_URL", DEFAULT_RESET_URL);
  const verificationUrl = readUrl(
    "EMAIL_VERIFICATION_URL",
    DEFAULT_VERIFICATION_URL
  );

  if (provider === "none") {
    return {
      provider: "none",
      configured: false,
      resetUrl,
      verificationUrl,
    };
  }

  const apiKey = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();

  if (!apiKey) {
    throw createConfigurationError(
      "EMAIL_PROVIDER_API_KEY is required when EMAIL_PROVIDER=resend"
    );
  }

  if (!from) {
    throw createConfigurationError(
      "EMAIL_FROM is required when EMAIL_PROVIDER=resend"
    );
  }

  return {
    provider,
    configured: true,
    apiKey,
    from,
    resetUrl,
    verificationUrl,
  };
}

export function validateEmailConfig() {
  getEmailConfig();
}
