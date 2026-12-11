import { useState } from "react";
import "./Auth.css";

export default function ResetPasswordPage({
  recoveryData,
  onNavigate,
}) {
  const [formData, setFormData] = useState({
    password: "",
    confirmPassword: "",
  });

  const [errors, setErrors] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  const identifier =
    recoveryData?.identifier || "passenger.demo@busbondhu.in";

  const validate = () => {
    const newErrors = {};

    if (!formData.password) {
      newErrors.password = "New password is required.";
    } else if (formData.password.length < 6) {
      newErrors.password = "Password must be at least 6 characters long.";
    }

    if (!formData.confirmPassword) {
      newErrors.confirmPassword = "Please confirm your new password.";
    } else if (formData.confirmPassword !== formData.password) {
      newErrors.confirmPassword = "Passwords do not match.";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleChange = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!validate()) return;

    setIsLoading(true);

    // Simulate password update without altering real backend account
    setTimeout(() => {
      setIsLoading(false);
      setIsSuccess(true);
    }, 600);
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
              <span>🛡️</span>
            </div>
            <h1>Create New Password</h1>
            <p className="auth-subtitle">
              Set a secure new password for <strong>{identifier}</strong>.
            </p>
          </header>

          {/* Success State View (Requirement 3) */}
          {isSuccess ? (
            <div className="reset-success-card" role="status" aria-live="polite">
              <div className="reset-success-badge" aria-hidden="true">
                ✓
              </div>
              <h2 className="reset-success-title">Password Reset Successful</h2>
              <p className="reset-success-body">
                Your password update has been verified in this demonstration environment. 
                You can now proceed to sign in with your new credentials.
              </p>

              <div className="reset-success-meta">
                <span>Account: <strong>{identifier}</strong></span>
                <span>Status: <strong>Simulated Update Verified</strong></span>
              </div>

              <button
                type="button"
                className="auth-submit-btn"
                style={{ width: "100%", marginTop: "12px" }}
                onClick={() => onNavigate("login")}
              >
                Proceed to Sign In →
              </button>
            </div>
          ) : (
            /* Reset Password Form */
            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              {/* New Password */}
              <div className="auth-field">
                <label htmlFor="reset-new-password" className="auth-label">
                  New Password
                </label>
                <div className={`clay-auth-input-box ${errors.password ? "has-error" : ""}`}>
                  <span className="input-affix-icon" aria-hidden="true">🔒</span>
                  <input
                    id="reset-new-password"
                    type={showPassword ? "text" : "password"}
                    placeholder="At least 6 characters"
                    value={formData.password}
                    onChange={(e) => handleChange("password", e.target.value)}
                    autoComplete="new-password"
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={errors.password ? "password-error" : undefined}
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    <span aria-hidden="true">{showPassword ? "👁️" : "👁️‍🗨️"}</span>
                    <span className="toggle-text">{showPassword ? "Hide" : "Show"}</span>
                  </button>
                </div>
                {errors.password && (
                  <span id="password-error" className="auth-error-hint" role="alert">
                    {errors.password}
                  </span>
                )}
              </div>

              {/* Confirm Password */}
              <div className="auth-field">
                <label htmlFor="reset-confirm-password" className="auth-label">
                  Confirm New Password
                </label>
                <div className={`clay-auth-input-box ${errors.confirmPassword ? "has-error" : ""}`}>
                  <span className="input-affix-icon" aria-hidden="true">🔐</span>
                  <input
                    id="reset-confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    placeholder="Re-enter your new password"
                    value={formData.confirmPassword}
                    onChange={(e) => handleChange("confirmPassword", e.target.value)}
                    autoComplete="new-password"
                    aria-invalid={Boolean(errors.confirmPassword)}
                    aria-describedby={errors.confirmPassword ? "confirm-error" : undefined}
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                  >
                    <span aria-hidden="true">{showConfirmPassword ? "👁️" : "👁️‍🗨️"}</span>
                    <span className="toggle-text">{showConfirmPassword ? "Hide" : "Show"}</span>
                  </button>
                </div>
                {errors.confirmPassword && (
                  <span id="confirm-error" className="auth-error-hint" role="alert">
                    {errors.confirmPassword}
                  </span>
                )}
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                className="auth-submit-btn"
                disabled={isLoading}
                aria-busy={isLoading}
              >
                {isLoading ? (
                  <>
                    <span className="auth-spinner" aria-hidden="true" />
                    <span>Updating password...</span>
                  </>
                ) : (
                  <span>Reset Password →</span>
                )}
              </button>
            </form>
          )}

          {/* Footer Back to Login Link */}
          {!isSuccess && (
            <footer className="auth-card-footer">
              <p>
                Remembered your credentials?{" "}
                <button
                  type="button"
                  className="auth-switch-link"
                  onClick={() => onNavigate("login")}
                >
                  Back to Sign In
                </button>
              </p>
            </footer>
          )}
        </div>

        {/* Safety Disclaimer */}
        <div className="auth-footer-disclaimer">
          <span className="disclaimer-shield" aria-hidden="true">🛡️</span>
          <p>
            <strong>Simulation Guard:</strong> No password hashes are stored or transmitted. 
            This flow fulfills the client-side user experience requirements.
          </p>
        </div>
      </div>
    </main>
  );
}
