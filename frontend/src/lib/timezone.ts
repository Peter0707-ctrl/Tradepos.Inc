export const EAT_TIMEZONE = "Africa/Dar_es_Salaam";

/**
 * Returns YYYY-MM-DD in East Africa Time (UTC+3), optionally offset by days.
 */
export function getEatDateStr(offsetDays = 0): string {
  const target = new Date(Date.now() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: EAT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(target);

  const year = parts.find((p) => p.type === "year")?.value || "2026";
  const month = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

/**
 * Returns HH:mm:ss in East Africa Time (UTC+3).
 */
export function getEatTimeStr(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: EAT_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const hour = parts.find((p) => p.type === "hour")?.value || "00";
  const minute = parts.find((p) => p.type === "minute")?.value || "00";
  const second = parts.find((p) => p.type === "second")?.value || "00";
  return `${hour}:${minute}:${second}`;
}

/**
 * Converts a Date or ISO timestamp into an EAT YYYY-MM-DD calendar date key.
 */
export function toEatDateKey(timestamp: string | Date): string {
  const parsed = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) {
    const str = String(timestamp);
    const match = str.match(/\d{4}-\d{2}-\d{2}/);
    return match ? match[0] : getEatDateStr(0);
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: EAT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(parsed);
  const year = parts.find((p) => p.type === "year")?.value || "2026";
  const month = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

/**
 * Formats an EAT ISO-like offset string (+03:00) for accurate chronological sorting & display.
 */
export function buildEatIsoTimestamp(dateStr?: string): string {
  const day = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getEatDateStr(0);
  const time = getEatTimeStr(new Date());
  return `${day}T${time}+03:00`;
}
