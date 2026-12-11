import { useState } from "react";
import "./Auth.css";

export default function ForgotPasswordPage({
  recoveryData,
  onSaveRecoveryData,
  onNavigate,
}) {
  const [identifier, setIdentifier] = useState(
    recoveryData?.identifier || ""
  );
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [demoNotice, setDemoNotice] = useState(null);

  const validate = () => {
    const trimmed = identifier.trim();
    if (!trimmed) {
      setError("Please enter your registered email or 10-digit mobile number.");
      return false;
    }

    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
    const isPhone = /^\d{10}$/.test(trimmed.replace(/[\s-]/g, ""));

    if (!isEmail && !isPhone) {
      setError("Enter a valid email address or 10-digit mobile number.");
      return false;
    }

    setError("");
    return true;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!validate()) return;

    setIsLoading(true);
    setDemoNotice(null);

    // Simulate sending recovery OTP
    setTimeout(() => {
      setIsLoading(false);
      const trimmed = identifier.trim();
      const demoCode = "123456";

      if (onSaveRecoveryData) {
        onSaveRecoveryData({
          identifier: trimmed,
          demoCode,
          timestamp: Date.now(),
        });
      }

      setDemoNotice({
        identifier: trimmed,
        code: demoCode,
      });
    }, 500);
  };

  const handleProceedToOtp = () => {
    if (onNavigate) {
      onNavigate("verify-otp");
    }
  };

  return (
    <main className="auth-page-container">
      {/* Top back navigation */}
      <div className="auth-top-nav">
        <button
          type="button"
          className="auth-back-btn"
          onClick={() => onNavigate("login")}
          aria-label="Back to Sign In"
        >
          <span aria-hidden="true">←</span>
          <span>Back to Sign In</span>
        </button>

        <span className="auth-pill-badge">PHASE 11 PROTOTYPE</span>
      </div>

      <div className="auth-card-wrapper">
        <div className="auth-card">
          {/* Card Header & Brand */}
          <header className="auth-header">
            <div className="auth-brand-badge" aria-hidden="true">
              <span>🔑</span>
            </div>
            <h1>Forgot Password</h1>
            <p className="auth-subtitle">
              Enter your registered email address or mobile number to receive a 6-digit verification code.
            </p>
          </header>

          {/* Demo Simulation Notice */}
          {demoNotice && (
            <div className="auth-demo-alert" role="status">
              <div className="demo-alert-header">
                <span className="demo-alert-icon" aria-hidden="true">📬</span>
                <strong>SIMULATED OTP DISPATCHED</strong>
              </div>
              <p className="demo-alert-body">
                In this demo environment, no real SMS or email is sent. 
                A verification code for <strong>{demoNotice.identifier}</strong> has been generated:
                {" "}<strong style={{ color: "var(--clay-orange)", fontSize: "1.05rem" }}>{demoNotice.code}</strong>.
              </p>
              <div className="demo-alert-actions">
                <button
                  type="button"
                  className="demo-btn-primary"
                  onClick={handleProceedToOtp}
                >
                  Enter Verification Code →
                </button>
              </div>
            </div>
          )}

          {/* Forgot Password Form */}
          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <div className="auth-field">
              <label htmlFor="forgot-identifier" className="auth-label">
                Registered Email or Mobile Number
              </label>
              <div className={`clay-auth-input-box ${error ? "has-error" : ""}`}>
                <span className="input-affix-icon" aria-hidden="true">👤</span>
                <input
                  id="forgot-identifier"
                  type="text"
                  placeholder="e.g. rahul@example.com or 9876543210"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    if (error) setError("");
                  }}
                  autoComplete="username"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? "forgot-error" : undefined}
                />
              </div>
              {error && (
                <span id="forgot-error" className="auth-error-hint" role="alert">
                  {error}
                </span>
              )}
            </div>

            <button
              type="submit"
              className="auth-submit-btn"
              disabled={isLoading}
              aria-busy={isLoading}
            >
              {isLoading ? (
                <>
                  <span className="auth-spinner" aria-hidden="true" />
                  <span>Sending code...</span>
                </>
              ) : (
                <span>Continue to Verification →</span>
              )}
            </button>
          </form>

          {/* Footer Back to Login Link */}
          <footer className="auth-card-footer">
            <p>
              Remember your password?{" "}
              <button
                type="button"
                className="auth-switch-link"
                onClick={() => onNavigate("login")}
              >
                Sign in
              </button>
            </p>
          </footer>
        </div>

        {/* Safety Disclaimer */}
        <div className="auth-footer-disclaimer">
          <span className="disclaimer-shield" aria-hidden="true">🛡️</span>
          <p>
            <strong>Prototype Security:</strong> Password reset requests are simulated in the browser. 
            No live credentials or private user accounts will be altered.
          </p>
        </div>
      </div>
    </main>
  );
}
