import { Router, type Request, type Response } from "express";
import { getAiServiceUrl, getInternalServiceSecret } from "../config";
import { checkDbHealth, isDatabaseConfigured } from "../db";
import { verifyServiceSecret } from "../middleware/auth";

export const healthRouter = Router();

healthRouter.get("/health", async (_req: Request, res: Response) => {
  if (!isDatabaseConfigured()) {
    res.json({ status: "ok" });
    return;
  }

  const db = await checkDbHealth();
  if (!db.connected) {
    res.status(503).json({ status: "degraded" });
    return;
  }

  res.json({ status: "ok" });
});

healthRouter.get("/health/deep", async (req: Request, res: Response) => {
  const expected = getInternalServiceSecret();
  if (!expected || !verifyServiceSecret(req.header("x-service-token"), expected)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const configured = isDatabaseConfigured();
  const db = await checkDbHealth();

  let aiServiceHealthy = false;
  const aiUrl = getAiServiceUrl();
  if (aiUrl) {
    try {
      const r = await fetch(`${aiUrl}/health`, { signal: AbortSignal.timeout(3_000) });
      aiServiceHealthy = r.ok;
    } catch {
      aiServiceHealthy = false;
    }
  }

  const degraded = configured && !db.connected;
  res.status(degraded ? 503 : 200).json({
    status: degraded ? "degraded" : "ok",
    dbConnected: db.connected,
    latencyMs: db.latencyMs,
    aiServiceHealthy,
    timestamp: new Date().toISOString(),
  });
});
