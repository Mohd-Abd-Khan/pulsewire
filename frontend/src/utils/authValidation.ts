const HTML_TAG_RE = /<[^>]*>/g;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SIX_DIGIT_OTP_RE = /^\d{6}$/;

export function sanitizeProfileName(value: string): string {
  return value.replace(HTML_TAG_RE, "").replace(/\s+/g, " ").trim();
}

export function validateName(value: string): string | null {
  const cleaned = sanitizeProfileName(value);
  if (cleaned.length < 2 || cleaned.length > 80) {
    return "Name must be between 2 and 80 characters.";
  }
  return null;
}

export function normalizeEmailInput(value: string): string {
  return value.trim().toLowerCase();
}

export function validateEmail(value: string): string | null {
  const normalized = normalizeEmailInput(value);
  if (!normalized || normalized.length > 254 || !EMAIL_RE.test(normalized)) {
    return "Please enter a valid email address.";
  }
  return null;
}

export function validatePassword(value: string): string | null {
  if (value.length < 8 || value.length > 128) {
    return "Password must be between 8 and 128 characters.";
  }
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    return "Password must include at least one letter and one number.";
  }
  return null;
}

export function validateOtp(value: string): string | null {
  const trimmed = value.trim();
  if (!SIX_DIGIT_OTP_RE.test(trimmed)) {
    return "Please enter the 6-digit verification code.";
  }
  return null;
}

export function validateAvatarUrlInput(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "") {
    return null;
  }
  if (trimmed.length > 500 || /\s/.test(trimmed)) {
    return "Avatar URL must be a valid HTTP/HTTPS URL under 500 characters.";
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "Avatar URL must start with http:// or https://.";
    }
    return null;
  } catch {
    return "Avatar URL must be a valid HTTP/HTTPS URL.";
  }
}

export function normalizeTopicsList(topics: string[]): {
  topics: string[];
  error: string | null;
} {
  if (topics.length > 15) {
    return {
      topics: [],
      error: "You can save up to 15 preferred topics.",
    };
  }

  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const raw of topics) {
    const trimmed = raw.trim();
    if (trimmed.length < 2 || trimmed.length > 40) {
      return {
        topics: [],
        error: "Each topic must be between 2 and 40 characters.",
      };
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(trimmed);
    }
  }

  return { topics: deduped, error: null };
}
