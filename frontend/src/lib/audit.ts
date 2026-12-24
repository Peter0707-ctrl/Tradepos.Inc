import { randomUUID } from "crypto";
import type { PoolClient } from "pg";

export async function recordAuditLog(
  client: PoolClient,
  params: {
    tenantId: string | null;
    userName: string;
    action: string;
    details: string;
    ipAddress: string;
  }
): Promise<void> {
  const id = `aud-${randomUUID()}`;
  await client.query(
    `INSERT INTO audit_logs (id, tenant_id, user_name, action, details, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      params.tenantId,
      params.userName.slice(0, 255),
      params.action.slice(0, 100),
      params.details.slice(0, 2000),
      params.ipAddress.slice(0, 64),
    ]
  );
}
