import { createHash, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { getInternalServiceSecret } from "../config";

export interface ServiceIdentity {
  tenantId: string;
  userId: string;
  userName: string;
  role: string;
  clientIp: string;
}

declare module "express-serve-static-core" {
  interface Request {
    serviceIdentity?: ServiceIdentity;
  }
}

export function verifyServiceSecret(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected || expected.length < 16) return false;
  const a = createHash("sha256").update(provided.trim()).digest();
  const b = createHash("sha256").update(expected.trim()).digest();
  return timingSafeEqual(a, b);
}

export function requireServiceAuth(req: Request, res: Response, next: NextFunction): void {
  const expected = getInternalServiceSecret();
  if (!expected) {
    res.status(503).json({ error: "Service authentication is not configured." });
    return;
  }

  const token = req.header("x-service-token");
  if (!verifyServiceSecret(token, expected)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const tenantId = (req.header("x-tenant-id") || "").trim();
  if (!tenantId || tenantId.length > 64) {
    res.status(403).json({ error: "Missing tenant scope" });
    return;
  }

  req.serviceIdentity = {
    tenantId,
    userId: (req.header("x-user-id") || "system").trim().slice(0, 64),
    userName: (req.header("x-user-name") || "System").trim().slice(0, 120),
    role: (req.header("x-user-role") || "OWNER").trim().toUpperCase().slice(0, 32),
    clientIp: (req.header("x-client-ip") || req.ip || "internal").trim().slice(0, 64),
  };

  next();
}
