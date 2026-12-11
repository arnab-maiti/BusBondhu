// Backwards-compatible facade. Provider-specific code lives in ./email/.
export {
  isEmailDeliveryConfigured,
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "./email/index.js";
