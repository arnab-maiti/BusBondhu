import { createHash, timingSafeEqual } from "node:crypto";
import { getAdminConfig } from "../utils/adminConfig.js";

function digest(value) {
  return createHash("sha256").update(String(value)).digest();
}

function unauthorized(res) {
  return res.status(401).json({
    success: false,
    message: "Administrative authentication required",
  });
}

// Phase 3 uses a shared administrative key because the project does not yet
// have an operator/admin identity model. Passenger tokens must not be reused
// for administrative schedule changes.
export function requireAdminApiKey(req, res, next) {
  try {
    const config = getAdminConfig();
    const providedKey = req.get("x-admin-api-key");

    if (!providedKey) {
      return unauthorized(res);
    }

    const matches = timingSafeEqual(
      digest(providedKey),
      digest(config.apiKey)
    );

    if (!matches) {
      return unauthorized(res);
    }

    req.admin = {
      authenticated: true,
      actor: "admin-api-key",
    };

    return next();
  } catch (error) {
    console.error(
      "Administrative authentication configuration error:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message: "Administrative authentication is not configured",
    });
  }
}

export default requireAdminApiKey;
