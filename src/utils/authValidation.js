const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[1-9]\d{7,14}$/;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;

const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "qwerty123",
  "letmein123",
  "welcome123",
  "admin123",
  "iloveyou",
]);

function createValidationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

export function normalizeEmail(value) {
  if (typeof value !== "string") {
    throw createValidationError("email is required");
  }

  const email = value.trim().toLowerCase();

  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw createValidationError("A valid email is required");
  }

  return email;
}

export function normalizePhone(value) {
  if (typeof value !== "string") {
    throw createValidationError("phone is required");
  }

  const phone = value
    .trim()
    .replace(/[\s().-]/g, "");

  if (!phone || !PHONE_PATTERN.test(phone)) {
    throw createValidationError(
      "phone must be 8-15 digits with an optional leading +"
    );
  }

  return phone;
}

export function normalizeFullName(value) {
  if (typeof value !== "string") {
    throw createValidationError("fullName is required");
  }

  if (
    [...value].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  ) {
    throw createValidationError("fullName contains invalid characters");
  }

  const fullName = value.trim().replace(/\s+/g, " ");

  if (fullName.length < 2 || fullName.length > 120) {
    throw createValidationError(
      "fullName must be between 2 and 120 characters"
    );
  }

  return fullName;
}

export function validatePassword(value, fieldName = "password") {
  if (typeof value !== "string") {
    throw createValidationError(`${fieldName} is required`);
  }

  if (
    value.length < PASSWORD_MIN_LENGTH ||
    value.length > PASSWORD_MAX_LENGTH
  ) {
    throw createValidationError(
      `${fieldName} must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters`
    );
  }

  if (/\s/.test(value)) {
    throw createValidationError(`${fieldName} must not contain spaces`);
  }

  const hasLower = /[a-z]/.test(value);
  const hasUpper = /[A-Z]/.test(value);
  const hasDigit = /\d/.test(value);
  const hasSymbol = /[^A-Za-z0-9]/.test(value);

  if (!hasLower || !hasUpper || !hasDigit || !hasSymbol) {
    throw createValidationError(
      `${fieldName} must include uppercase, lowercase, number and symbol characters`
    );
  }

  if (COMMON_PASSWORDS.has(value.toLowerCase())) {
    throw createValidationError(`${fieldName} is too common`);
  }

  return value;
}

export function validateOpaqueToken(value, fieldName) {
  if (typeof value !== "string" || !value.trim()) {
    throw createValidationError(`${fieldName} is required`);
  }

  const token = value.trim();

  if (token.length < 16 || token.length > 512) {
    throw createValidationError(`${fieldName} is invalid`);
  }

  return token;
}

export const PASSWORD_POLICY = {
  minLength: PASSWORD_MIN_LENGTH,
  maxLength: PASSWORD_MAX_LENGTH,
};
