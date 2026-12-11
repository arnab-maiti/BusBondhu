const TEST_ADMIN_API_KEY =
  "test-only-admin-api-key-not-for-production-0123456789";

const MIN_PRODUCTION_KEY_LENGTH = 32;

function createConfigurationError(message) {
  const error = new Error(message);
  error.statusCode = 500;
  error.isConfigurationError = true;
  return error;
}

function isProduction() {
  return process.env.NODE_ENV === "production";
}

export function getAdminConfig() {
  const configured = process.env.ADMIN_API_KEY?.trim();

  if (isProduction()) {
    if (!configured || configured.length < MIN_PRODUCTION_KEY_LENGTH) {
      throw createConfigurationError(
        "ADMIN_API_KEY must be configured with at least 32 characters in production"
      );
    }

    if (configured === TEST_ADMIN_API_KEY) {
      throw createConfigurationError(
        "ADMIN_API_KEY must not use the test key in production"
      );
    }

    return { apiKey: configured, isProduction: true };
  }

  return {
    apiKey: configured || TEST_ADMIN_API_KEY,
    isProduction: false,
  };
}

// Fail fast at startup when production administrative configuration is invalid.
export function validateAdminConfig() {
  getAdminConfig();
}
