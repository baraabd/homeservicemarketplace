// Sprint 6.6 — redact sensitive values from audit metadata before
// the row leaves the API. The audit log is a high-value target
// for an attacker — anything that survives a PATCH attempt
// (server-env-name keys via the legacy keyed settings PUT, raw
// auth tokens via a misconfigured upstream) must not surface in
// the audit response body.
//
// Handle camelCase, snake_case and hyphenated keys in nested metadata.
const SENSITIVE_KEY_RE =
  /password|token|secret|api[_-]?key|jwt|bearer|cookie|database[_-]?url|authorization|private[_-]?key|otp|signed[_-]?url|storage[_-]?key|signature/i;
const REDACTED = '<redacted>' as const;

export function redactSensitive<T>(value: T): T {
  return walk(value) as T;
}

function walk(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    // Strings also occur directly in lists. Never return short bearer credentials or signed links.
    return /(?:^|\s)bearer\s+\S|[?&](?:x-amz-signature|signature|sig)=/i.test(value) ||
      (value.length > 32 && SENSITIVE_KEY_RE.test(value))
      ? REDACTED
      : value;
  }
  if (Array.isArray(value)) return value.map(walk);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(obj).map(([key, item]) => [
        key,
        SENSITIVE_KEY_RE.test(key) ? REDACTED : walk(item),
      ]),
    );
  }
  return value;
}
