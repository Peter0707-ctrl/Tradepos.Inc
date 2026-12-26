export function getServerPort(): number {
  const raw = Number(process.env.PORT || 4000);
  if (!Number.isFinite(raw) || raw <= 0 || raw > 65535) return 4000;
  return Math.floor(raw);
}

export function getInternalServiceSecret(): string {
  return (process.env.INTERNAL_SERVICE_SECRET || "").trim();
}

export function isProductionMode(): boolean {
  return (process.env.NODE_ENV || "production").trim().toLowerCase() === "production";
}

export function getAiServiceUrl(): string {
  return (process.env.AI_SERVICE_URL || "").trim().replace(/\/+$/, "");
}

export function getAiServiceApiKey(): string {
  return (process.env.AI_SERVICE_API_KEY || "").trim();
}
