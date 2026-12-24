/**
 * Strict finite numeric and media URL sanitizers to prevent NaN/Infinity SQL errors,
 * negative financial tampering, and XSS via image/avatar URLs.
 */

export function safeNonNegativeNumber(
  value: unknown,
  fallback = 0,
  max = 1_000_000_000_000
): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, n);
}

export function safePositiveInt(
  value: unknown,
  fallback = 0,
  max = 1_000_000
): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.floor(n));
}

export function safeNonNegativeInt(
  value: unknown,
  fallback = 0,
  max = 1_000_000
): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, Math.floor(n));
}

export function safeImageUrl(value: unknown, tenantId?: string): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500_000) return null;

  // Strictly forbid scriptable schemes or SVG payloads
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("data:image/svg") ||
    lower.startsWith("data:text/")
  ) {
    return null;
  }

  // Allow tenant-scoped authenticated media paths
  if (trimmed.startsWith("/api/media/tenants/")) {
    if (trimmed.includes("..")) return null;
    if (tenantId) {
      const safeTenant = tenantId.replace(/[^a-zA-Z0-9_-]/g, "");
      if (!trimmed.startsWith(`/api/media/tenants/${safeTenant}/`)) {
        return null;
      }
    }
    return trimmed;
  }

  // Allow approved static icons/assets
  if (trimmed.startsWith("/icons/") && !trimmed.includes("..")) {
    return trimmed;
  }

  // Allow safe raster data URIs (PNG, JPEG, WEBP only)
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }

  // Allow approved external stock image HTTPS origins
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "https:" &&
      (parsed.hostname === "images.unsplash.com" || parsed.hostname.endsWith(".unsplash.com"))
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }

  return null;
}

export function sanitizeText(value: unknown, maxLen = 500): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLen);
}
