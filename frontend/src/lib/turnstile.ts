import { resolveSecret } from "./secretVault";

export type TurnstileAction = "login" | "signup" | "forgot_password";

function getExpectedHostnames(): Set<string> {
  return new Set(
    (process.env.TURNSTILE_HOSTNAMES ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isTurnstileEnforced(): boolean {
  const secret = resolveSecret("TURNSTILE_SECRET");
  if (secret) return true;
  if (
    process.env.NODE_ENV === "production" &&
    Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim())
  ) {
    return true;
  }
  return false;
}

export async function verifyTurnstileToken(params: {
  token: unknown;
  expectedAction: TurnstileAction;
  remoteIp?: string;
}): Promise<boolean> {
  const secret = resolveSecret("TURNSTILE_SECRET");
  if (!secret) {
    // Allow local dev without Turnstile env vars, fail closed if sitekey was configured in prod without secret
    return !isTurnstileEnforced();
  }

  const expectedHostnames = getExpectedHostnames();
  const token = params.token;
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 2048 ||
    expectedHostnames.size === 0
  ) {
    return false;
  }

  try {
    const form = new URLSearchParams({
      secret,
      response: token,
    });
    if (params.remoteIp && params.remoteIp !== "unknown") {
      form.set("remoteip", params.remoteIp);
    }

    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: form,
    });
    if (!res.ok) return false;

    const result = (await res.json()) as {
      success?: boolean;
      action?: string;
      hostname?: string;
    };

    const hostname = String(result.hostname || "").toLowerCase();
    return (
      result.success === true &&
      result.action === params.expectedAction &&
      expectedHostnames.has(hostname)
    );
  } catch {
    return false;
  }
}
