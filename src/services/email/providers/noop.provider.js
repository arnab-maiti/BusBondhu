// Safe fallback used when no email provider is configured. It never claims
// that a message was delivered and never logs the message or its token.
export const noopProvider = {
  name: "noop",
  async send() {
    return {
      delivered: false,
      reason: "email_provider_not_configured",
    };
  },
};

export default noopProvider;
