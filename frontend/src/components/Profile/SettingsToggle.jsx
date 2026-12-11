export function SettingsToggle({
  id,
  label,
  description,
  checked = false,
  onChange,
  disabled = false,
}) {
  const handleToggle = () => {
    if (disabled) return;
    if (onChange) {
      onChange(!checked);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      handleToggle();
    }
  };

  return (
    <div className="settings-toggle-row">
      <div className="toggle-info-text">
        <label id={`${id}-label`} className="toggle-main-label" htmlFor={id}>
          {label}
        </label>
        {description && <span className="toggle-sub-hint">{description}</span>}
      </div>

      <button
        type="button"
        id={id}
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        className={`clay-switch-btn ${checked ? "checked" : ""}`}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        disabled={disabled}
      >
        <span className="switch-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}

export default SettingsToggle;
