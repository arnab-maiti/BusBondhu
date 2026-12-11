import { useState } from "react";
import "./Profile.css";

export function EditProfilePage({ profile, onSave, onNavigate }) {
  const [formData, setFormData] = useState({
    fullName: profile?.fullName || "",
    email: profile?.email || "",
    phone: profile?.phone || "",
    dateOfBirth: profile?.dateOfBirth || "",
    gender: profile?.gender || "Male",
    address: profile?.address || "",
    city: profile?.city || "Kolkata",
    state: profile?.state || "West Bengal",
    pinCode: profile?.pinCode || "700001",
  });

  const [errors, setErrors] = useState({});
  const [saveSuccess, setSaveSuccess] = useState(false);

  const validate = () => {
    const errs = {};

    if (!formData.fullName.trim()) {
      errs.fullName = "Full name is required";
    }

    if (!formData.email.trim()) {
      errs.email = "Email address is required";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      errs.email = "Please enter a valid email address";
    }

    const cleanPhone = formData.phone.replace(/\D/g, "");
    if (!cleanPhone) {
      errs.phone = "Mobile number is required";
    } else if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      errs.phone = "Enter a valid 10-digit Indian mobile number";
    }

    if (!formData.dateOfBirth) {
      errs.dateOfBirth = "Date of birth is required";
    }

    if (!formData.gender) {
      errs.gender = "Please select gender";
    }

    if (!formData.address.trim()) {
      errs.address = "Street address or area is required";
    }

    if (!formData.city.trim()) {
      errs.city = "City is required";
    }

    if (!formData.state.trim()) {
      errs.state = "State is required";
    }

    const cleanPin = formData.pinCode.replace(/\D/g, "");
    if (!cleanPin) {
      errs.pinCode = "PIN Code is required";
    } else if (!/^[1-9]\d{5}$/.test(cleanPin)) {
      errs.pinCode = "Enter a valid 6-digit Indian PIN code";
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: undefined }));
    }
    setSaveSuccess(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!validate()) {
      return;
    }

    const cleanPhone = formData.phone.replace(/\D/g, "");
    const cleanPin = formData.pinCode.replace(/\D/g, "");

    const updatedProfile = {
      ...profile,
      fullName: formData.fullName.trim(),
      email: formData.email.trim(),
      phone: cleanPhone,
      dateOfBirth: formData.dateOfBirth,
      gender: formData.gender,
      address: formData.address.trim(),
      city: formData.city.trim(),
      state: formData.state.trim(),
      pinCode: cleanPin,
    };

    if (onSave) {
      onSave(updatedProfile);
    }

    setSaveSuccess(true);
    setTimeout(() => {
      onNavigate && onNavigate("profile");
    }, 1200);
  };

  return (
    <div className="profile-page-shell">
      {/* Top Strip */}
      <div className="profile-top-strip">
        <button
          type="button"
          className="profile-back-pill-btn"
          onClick={() => onNavigate && onNavigate("profile")}
          aria-label="Back to profile overview"
        >
          <span aria-hidden="true">←</span>
          <span>Back to Profile</span>
        </button>

        <div className="profile-tab-switcher" role="tablist">
          <button
            type="button"
            className="profile-tab-btn"
            role="tab"
            aria-selected="false"
            onClick={() => onNavigate && onNavigate("profile")}
          >
            <span aria-hidden="true">👤</span>
            <span>Profile Overview</span>
          </button>
          <button
            type="button"
            className="profile-tab-btn active"
            role="tab"
            aria-selected="true"
          >
            <span aria-hidden="true">✏️</span>
            <span>Edit Profile</span>
          </button>
          <button
            type="button"
            className="profile-tab-btn"
            role="tab"
            aria-selected="false"
            onClick={() => onNavigate && onNavigate("profile-settings")}
          >
            <span aria-hidden="true">⚙️</span>
            <span>Account Settings</span>
          </button>
        </div>
      </div>

      {/* Edit Form Card */}
      <div className="clay-section-card">
        <div className="section-card-header">
          <div className="section-card-title-block">
            <h2>Edit Passenger Profile</h2>
            <p>Update your personal information and contact details</p>
          </div>
        </div>

        {saveSuccess && (
          <div
            style={{
              padding: "12px 18px",
              background: "#EAF7EE",
              border: "1.5px solid #27AE60",
              borderRadius: "16px",
              color: "#1E8449",
              fontSize: "0.88rem",
              fontWeight: 750,
              display: "flex",
              alignItems: "center",
              gap: 10,
            }}
            role="alert"
          >
            <span aria-hidden="true">✅</span>
            <span>Profile updated successfully! Redirecting to profile overview... (Demo session)</span>
          </div>
        )}

        <form className="edit-profile-form" onSubmit={handleSubmit} noValidate>
          <div className="form-inputs-grid">
            {/* Full Name */}
            <div className="form-field-group">
              <label htmlFor="edit-fullName" className="form-field-label">
                Full Name <span className="required-star">*</span>
              </label>
              <input
                id="edit-fullName"
                name="fullName"
                type="text"
                className={`clay-form-input ${errors.fullName ? "has-error" : ""}`}
                value={formData.fullName}
                onChange={handleChange}
                placeholder="e.g. Arnab Mukherjee"
                required
              />
              {errors.fullName && (
                <span className="field-error-hint">{errors.fullName}</span>
              )}
            </div>

            {/* Email Address */}
            <div className="form-field-group">
              <label htmlFor="edit-email" className="form-field-label">
                Email Address <span className="required-star">*</span>
              </label>
              <input
                id="edit-email"
                name="email"
                type="email"
                className={`clay-form-input ${errors.email ? "has-error" : ""}`}
                value={formData.email}
                onChange={handleChange}
                placeholder="name@example.com"
                required
              />
              {errors.email && (
                <span className="field-error-hint">{errors.email}</span>
              )}
            </div>

            {/* Mobile Number */}
            <div className="form-field-group">
              <label htmlFor="edit-phone" className="form-field-label">
                Mobile Number (10 digits) <span className="required-star">*</span>
              </label>
              <input
                id="edit-phone"
                name="phone"
                type="tel"
                maxLength={10}
                className={`clay-form-input ${errors.phone ? "has-error" : ""}`}
                value={formData.phone}
                onChange={handleChange}
                placeholder="9876543210"
                required
              />
              {errors.phone && (
                <span className="field-error-hint">{errors.phone}</span>
              )}
            </div>

            {/* Date of Birth */}
            <div className="form-field-group">
              <label htmlFor="edit-dob" className="form-field-label">
                Date of Birth <span className="required-star">*</span>
              </label>
              <input
                id="edit-dob"
                name="dateOfBirth"
                type="date"
                className={`clay-form-input ${errors.dateOfBirth ? "has-error" : ""}`}
                value={formData.dateOfBirth}
                onChange={handleChange}
                required
              />
              {errors.dateOfBirth && (
                <span className="field-error-hint">{errors.dateOfBirth}</span>
              )}
            </div>

            {/* Gender */}
            <div className="form-field-group">
              <label htmlFor="edit-gender" className="form-field-label">
                Gender <span className="required-star">*</span>
              </label>
              <select
                id="edit-gender"
                name="gender"
                className={`clay-form-input form-select-input ${errors.gender ? "has-error" : ""}`}
                value={formData.gender}
                onChange={handleChange}
                required
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Transgender">Transgender</option>
                <option value="Other">Other</option>
                <option value="Prefer not to say">Prefer not to say</option>
              </select>
              {errors.gender && (
                <span className="field-error-hint">{errors.gender}</span>
              )}
            </div>

            {/* PIN Code */}
            <div className="form-field-group">
              <label htmlFor="edit-pinCode" className="form-field-label">
                PIN Code (6 digits) <span className="required-star">*</span>
              </label>
              <input
                id="edit-pinCode"
                name="pinCode"
                type="text"
                maxLength={6}
                className={`clay-form-input ${errors.pinCode ? "has-error" : ""}`}
                value={formData.pinCode}
                onChange={handleChange}
                placeholder="700001"
                required
              />
              {errors.pinCode && (
                <span className="field-error-hint">{errors.pinCode}</span>
              )}
            </div>

            {/* City */}
            <div className="form-field-group">
              <label htmlFor="edit-city" className="form-field-label">
                City / District <span className="required-star">*</span>
              </label>
              <input
                id="edit-city"
                name="city"
                type="text"
                className={`clay-form-input ${errors.city ? "has-error" : ""}`}
                value={formData.city}
                onChange={handleChange}
                placeholder="e.g. Kolkata"
                required
              />
              {errors.city && (
                <span className="field-error-hint">{errors.city}</span>
              )}
            </div>

            {/* State */}
            <div className="form-field-group">
              <label htmlFor="edit-state" className="form-field-label">
                State <span className="required-star">*</span>
              </label>
              <input
                id="edit-state"
                name="state"
                type="text"
                className={`clay-form-input ${errors.state ? "has-error" : ""}`}
                value={formData.state}
                onChange={handleChange}
                placeholder="West Bengal"
                required
              />
              {errors.state && (
                <span className="field-error-hint">{errors.state}</span>
              )}
            </div>

            {/* Street Address (Span Full) */}
            <div className="form-field-group span-full">
              <label htmlFor="edit-address" className="form-field-label">
                Street Address / Apartment / Landmark <span className="required-star">*</span>
              </label>
              <textarea
                id="edit-address"
                name="address"
                rows={3}
                className={`clay-form-input ${errors.address ? "has-error" : ""}`}
                value={formData.address}
                onChange={handleChange}
                placeholder="Flat 4B, Greenfield Heights, New Town"
                required
                style={{ resize: "vertical", minHeight: "80px" }}
              />
              {errors.address && (
                <span className="field-error-hint">{errors.address}</span>
              )}
            </div>
          </div>

          <div className="form-action-buttons">
            <button
              type="button"
              className="btn-clay-secondary"
              onClick={() => onNavigate && onNavigate("profile")}
            >
              Cancel
            </button>
            <button type="submit" className="btn-clay-primary">
              <span aria-hidden="true">💾</span>
              <span>Save Changes</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default EditProfilePage;
