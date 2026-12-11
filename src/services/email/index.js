import { getEmailConfig } from "../../utils/emailConfig.js";
import { noopProvider } from "./providers/noop.provider.js";
import { createResendProvider } from "./providers/resend.provider.js";
import {
  renderPasswordResetEmail,
  renderVerificationEmail,
} from "./templates.js";

function getProvider(config) {
  if (config.provider === "resend") {
    return createResendProvider(config);
  }

  return noopProvider;
}

async function deliver(config, message) {
  if (!config.configured) {
    return {
      delivered: false,
      reason: "email_provider_not_configured",
    };
  }

  return getProvider(config).send({
    from: config.from,
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
  });
}

export function isEmailDeliveryConfigured() {
  return getEmailConfig().configured;
}

export async function sendPasswordResetEmail({
  to,
  token,
  expiresAt,
  fullName,
}) {
  const config = getEmailConfig();
  const rendered = renderPasswordResetEmail({
    fullName,
    token,
    expiresAt,
    resetUrl: config.resetUrl,
  });

  return deliver(config, { to, ...rendered });
}

export async function sendVerificationEmail({
  to,
  token,
  expiresAt,
  fullName,
  channel,
}) {
  const config = getEmailConfig();
  const rendered = renderVerificationEmail({
    fullName,
    channel,
    token,
    expiresAt,
    verificationUrl: config.verificationUrl,
  });

  return deliver(config, { to, ...rendered });
}
