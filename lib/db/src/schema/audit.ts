import { pgTable, serial, text, integer, timestamp } from "drizzle-orm/pg-core";

export const auditLogsTable = pgTable("audit_logs", {
  id: serial("id").primaryKey(),
  timestamp: timestamp("timestamp").notNull().defaultNow(),
  userId: integer("user_id"),
  userName: text("user_name"),
  action: text("action").notNull(),
  tableName: text("table_name").notNull(),
  recordId: text("record_id"),
  fieldName: text("field_name"),
  previousValue: text("previous_value"),
  newValue: text("new_value"),
});

export type AuditLogRow = typeof auditLogsTable.$inferSelect;
