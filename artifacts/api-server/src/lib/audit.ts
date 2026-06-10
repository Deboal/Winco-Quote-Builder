import type { Request } from "express";
import { db, auditLogsTable } from "@workspace/db";

interface AuditEntry {
  action: "INSERT" | "UPDATE" | "DELETE";
  tableName: string;
  recordId?: string | number | null;
  fieldName?: string | null;
  previousValue?: unknown;
  newValue?: unknown;
}

function serialize(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export async function writeAudit(req: Request, entry: AuditEntry): Promise<void> {
  try {
    await db.insert(auditLogsTable).values({
      userId: req.currentUser?.id ?? null,
      userName: req.currentUser?.name ?? null,
      action: entry.action,
      tableName: entry.tableName,
      recordId: entry.recordId != null ? String(entry.recordId) : null,
      fieldName: entry.fieldName ?? null,
      previousValue: serialize(entry.previousValue),
      newValue: serialize(entry.newValue),
    });
  } catch (err) {
    req.log.error({ err }, "failed to write audit log");
  }
}
