const RESEND_ENDPOINT = "https://api.resend.com/emails";

// Minimal HTTPS adapter so no provider SDK is required. Provider errors are
// reported as delivery failures without leaking the API key, message body or
// verification/reset token.
export function createResendProvider({ apiKey }) {
  return {
    name: "resend",
    async send({ from, to, subject, html, text }) {
      try {
        const response = await fetch(RESEND_ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ from, to, subject, html, text }),
        });

        if (!response.ok) {
          return {
            delivered: false,
            reason: "email_provider_error",
            statusCode: response.status,
          };
        }

        return { delivered: true };
      } catch {
        return {
          delivered: false,
          reason: "email_provider_unavailable",
        };
      }
    },
  };
}

export default createResendProvider;
