import { Prisma } from "@prisma/client";
import { hashIp } from "../routes/publicLeads";

export type AuditAction =
  | "LOGIN"
  | "SETUP_COMPLETE"
  | "PLAZA_CREATE"
  | "PLAZA_UPDATE"
  | "PLAZA_SUSPEND"
  | "PLAZA_ACTIVATE"
  | "ADMIN_PASSWORD_RESET"
  | "RETAILER_PASSWORD_RESET"
  | "ADMIN_CREATE"
  | "STORE_CREATE"
  | "STORE_ACTIVATE"
  | "STORE_DEACTIVATE"
  | "INVOICE_RECORD";

/**
 * Writes one SuperAdminAuditLog row inside the caller's transaction, so the action and its
 * trace commit or roll back together. createMany: the API role may only INSERT on this table
 * (no SELECT), and createMany does not read the row back. No personal data: ids and an HMAC of
 * the IP (same key as Lead.ipHash).
 */
export async function writeAudit(
  tx: Prisma.TransactionClient,
  entry: { superAdminId: string; action: AuditAction; ip: string | undefined; plazaId?: string | null; targetType?: string; targetId?: string }
) {
  await tx.superAdminAuditLog.createMany({
    data: [{
      superAdminId: entry.superAdminId,
      action: entry.action,
      plazaId: entry.plazaId ?? null,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      ipHash: hashIp(entry.ip ?? ""),
    }],
  });
}
