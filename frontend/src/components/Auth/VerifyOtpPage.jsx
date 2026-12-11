import { useState, useRef, useEffect } from "react";
import "./Auth.css";

export default function VerifyOtpPage({
  recoveryData,
  onSaveRecoveryData,
  onNavigate,
}) {
  const [digits, setDigits] = useState(["", "", "", "", "", ""]);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [cooldown, setCooldown] = useState(30);
  const [resendNotice, setResendNotice] = useState(null);

  const inputRefs = useRef([]);

  // Default fallback identifier if navigated directly
  const identifier =
    recoveryData?.identifier || "passenger.demo@busbondhu.in";

  // Resend cooldown countdown timer
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  // Focus the first empty digit box on mount
  useEffect(() => {
    if (inputRefs.current[0]) {
      inputRefs.current[0].focus();
    }
  }, []);

  const handleDigitChange = (index, value) => {
    // Only accept numeric digits
    const cleaned = value.replace(/\D/g, "");

    if (!cleaned) {
      // Cleared input
      setDigits((prev) => {
        const next = [...prev];
        next[index] = "";
        return next;
      });
      return;
    }

    const digit = cleaned.slice(-1); // Take last entered digit

    setDigits((prev) => {
      const next = [...prev];
      next[index] = digit;
      return next;
    });

    if (error) setError("");

    // Auto-advance focus to next input box
    if (index < 5 && inputRefs.current[index + 1]) {
      inputRefs.current[index + 1].focus();
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.key === "Backspace") {
      if (!digits[index] && index > 0 && inputRefs.current[index - 1]) {
        // Current is already empty, focus and clear previous box
        inputRefs.current[index - 1].focus();
        setDigits((prev) => {
          const next = [...prev];
          next[index - 1] = "";
          return next;
        });
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    const pastedText = e.clipboardData.getData("text");
    const numericChars = pastedText.replace(/\D/g, "").slice(0, 6).split("");

    if (numericChars.length === 0) return;

    setDigits((prev) => {
      const next = [...prev];
      numericChars.forEach((char, i) => {
        if (i < 6) next[i] = char;
      });
      return next;
    });

    if (error) setError("");

    // Focus the box following the last pasted digit
    const nextIndex = Math.min(5, numericChars.length);
    inputRefs.current[nextIndex]?.focus();
  };

  const handleVerify = (e) => {
    e.preventDefault();
    const fullOtp = digits.join("");

    if (fullOtp.length < 6) {
      setError("Please enter the complete 6-digit verification code.");
      return;
    }

    setIsLoading(true);
    setError("");

    // Simulate OTP verification without network backend
    setTimeout(() => {
      setIsLoading(false);

      if (onSaveRecoveryData) {
        onSaveRecoveryData({
          ...recoveryData,
          identifier,
          isOtpVerified: true,
          verifiedAt: Date.now(),
        });
      }

      if (onNavigate) {
        onNavigate("reset-password");
      }
    }, 600);
  };

  const handleResend = () => {
    if (cooldown > 0) return;

    setCooldown(30);
    const newDemoCode = Math.floor(100000 + Math.random() * 900000).toString();

    if (onSaveRecoveryData) {
      onSaveRecoveryData({
        ...recoveryData,
        identifier,
        demoCode: newDemoCode,
        timestamp: Date.now(),
      });
    }

    setResendNotice({
      code: newDemoCode,
      time: new Date().toLocaleTimeString(),
    });
  };

  return (
    <main className="auth-page-container">
      {/* Top back navigation */}
      <div className="auth-top-nav">
        <button
          type="button"
          className="auth-back-btn"
          onClick={() => onNavigate("forgot-password")}
          aria-label="Back to Forgot Password"
        >
          <span aria-hidden="true">←</span>
          <span>Back</span>
        </button>

        <span className="auth-pill-badge">PHASE 11 PROTOTYPE</span>
      </div>

      <div className="auth-card-wrapper">
        <div className="auth-card">
          {/* Card Header & Brand */}
          <header className="auth-header">
            <div className="auth-brand-badge" aria-hidden="true">
              <span>💬</span>
            </div>
            <h1>Verify OTP Code</h1>
            <p className="auth-subtitle">
              We simulated sending a 6-digit verification code to:
            </p>
            <div className="otp-target-pill">
              <span className="target-text">{identifier}</span>
              <button
                type="button"
                className="otp-change-id-btn"
                onClick={() => onNavigate("forgot-password")}
                title="Change registered email or mobile number"
              >
                Change
              </button>
            </div>
          </header>

          {/* Resent Code Notification */}
          {resendNotice && (
            <div className="auth-demo-alert" role="status">
              <div className="demo-alert-header">
                <span className="demo-alert-icon" aria-hidden="true">🔄</span>
                <strong>NEW DEMO OTP GENERATED</strong>
              </div>
              <p className="demo-alert-body">
                A new simulated verification code was created at {resendNotice.time}:
                {" "}<strong style={{ color: "var(--clay-orange)", fontSize: "1.05rem" }}>{resendNotice.code}</strong>.
              </p>
            </div>
          )}

          {/* Verification Form */}
          <form className="auth-form" onSubmit={handleVerify} noValidate>
            <div className="auth-field">
              <label className="auth-label" style={{ textAlign: "center" }}>
                Enter 6-Digit Verification Code
              </label>

              {/* 6 Individual Digit Input Boxes */}
              <div
                className={`otp-boxes-row ${error ? "has-error" : ""}`}
                onPaste={handlePaste}
                role="group"
                aria-label="6-digit verification code input"
              >
                {digits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => (inputRefs.current[idx] = el)}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={1}
                    className="otp-digit-box"
                    value={digit}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(idx, e)}
                    aria-label={`Digit ${idx + 1}`}
                    autoComplete="one-time-code"
                  />
                ))}
              </div>

              {error && (
                <span className="auth-error-hint" style={{ textAlign: "center" }} role="alert">
                  {error}
                </span>
              )}
            </div>

            {/* Quick Demo Fill Helper */}
            <div className="otp-demo-hint-strip">
              <span>💡 Tip: Paste or type any 6 digits (e.g. <strong>123456</strong>)</span>
            </div>

            {/* Verify Button */}
            <button
              type="submit"
              className="auth-submit-btn"
              disabled={isLoading}
              aria-busy={isLoading}
            >
              {isLoading ? (
                <>
                  <span className="auth-spinner" aria-hidden="true" />
                  <span>Verifying code...</span>
                </>
              ) : (
                <span>Verify &amp; Continue →</span>
              )}
            </button>
          </form>

          {/* Resend OTP Section with Cooldown */}
          <footer className="otp-resend-footer">
            <p className="otp-resend-prompt">
              Didn't receive the code?{" "}
              {cooldown > 0 ? (
                <span className="otp-cooldown-text" aria-live="polite">
                  Resend in <strong>{cooldown}s</strong>
                </span>
              ) : (
                <button
                  type="button"
                  className="otp-resend-active-btn"
                  onClick={handleResend}
                >
                  Resend OTP Code
                </button>
              )}
            </p>
          </footer>
        </div>

        {/* Safety Disclaimer */}
        <div className="auth-footer-disclaimer">
          <span className="disclaimer-shield" aria-hidden="true">🛡️</span>
          <p>
            <strong>Simulated Verification:</strong> This step validates client-side UI behavior. 
            No live SMS gateways or telecom providers are invoked.
          </p>
        </div>
      </div>
    </main>
  );
}
