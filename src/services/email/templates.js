function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatExpiry(expiresAt) {
  if (!(expiresAt instanceof Date)) {
    return "shortly";
  }

  return expiresAt.toISOString();
}

export function renderPasswordResetEmail({
  fullName,
  token,
  expiresAt,
  resetUrl,
}) {
  const name = escapeHtml(fullName || "Passenger");
  const link = `${resetUrl}?token=${encodeURIComponent(token)}`;
  const expiry = escapeHtml(formatExpiry(expiresAt));

  return {
    subject: "Reset your BusBondhu password",
    text: [
      `Hello ${fullName || "Passenger"},`,
      "",
      "Use the link below to reset your BusBondhu password:",
      link,
      "",
      `This link expires at ${formatExpiry(expiresAt)}.`,
      "If you did not request a password reset, you can ignore this email.",
    ].join("\n"),
    html: [
      `<p>Hello ${name},</p>`,
      "<p>Use the link below to reset your BusBondhu password:</p>",
      `<p><a href="${escapeHtml(link)}">Reset password</a></p>`,
      `<p>This link expires at ${expiry}.</p>`,
      "<p>If you did not request a password reset, you can ignore this email.</p>",
    ].join(""),
  };
}

export function renderVerificationEmail({
  fullName,
  channel,
  token,
  expiresAt,
  verificationUrl,
}) {
  const name = escapeHtml(fullName || "Passenger");
  const label = channel === "PHONE" ? "phone number" : "email address";
  const link = `${verificationUrl}?channel=${encodeURIComponent(
    channel
  )}&token=${encodeURIComponent(token)}`;
  const expiry = escapeHtml(formatExpiry(expiresAt));

  return {
    subject: `Verify your BusBondhu ${label}`,
    text: [
      `Hello ${fullName || "Passenger"},`,
      "",
      `Use the link below to verify your BusBondhu ${label}:`,
      link,
      "",
      `This link expires at ${formatExpiry(expiresAt)}.`,
      "If you did not request verification, you can ignore this message.",
    ].join("\n"),
    html: [
      `<p>Hello ${name},</p>`,
      `<p>Use the link below to verify your BusBondhu ${label}:</p>`,
      `<p><a href="${escapeHtml(link)}">Verify ${escapeHtml(label)}</a></p>`,
      `<p>This link expires at ${expiry}.</p>`,
      "<p>If you did not request verification, you can ignore this message.</p>",
    ].join(""),
  };
}
