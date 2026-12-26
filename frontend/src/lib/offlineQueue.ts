export interface OfflineMutation {
  id: string;
  idempotencyKey: string;
  url: string;
  method: "POST" | "PATCH";
  body: Record<string, unknown>;
  createdAt: string;
}

export const OFFLINE_QUEUE_KEY = "tradepos_offline_queue_v2";

export function generateIdempotencyKey(prefix = "idem"): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function readOfflineQueue(): OfflineMutation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as OfflineMutation[]) : [];
  } catch {
    return [];
  }
}

export function writeOfflineQueue(queue: OfflineMutation[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Ignore storage quota failures cleanly
  }
}

export function clearOfflineQueue(): void {
  writeOfflineQueue([]);
}
