import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { CreateUserBody, UpdateUserBody, UpdateUserParams, validatePassword } from "@workspace/api-zod";
import { requireAdmin } from "../lib/auth";
import { hashPassword } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { writeAudit } from "../lib/audit";
import { mapUser } from "../lib/serializers";

const router: IRouter = Router();

router.get("/users", requireAdmin, async (_req, res) => {
  const rows = await db.select().from(usersTable).orderBy(usersTable.id);
  res.json(rows.map(mapUser));
});

router.post("/users", requireAdmin, async (req, res) => {
  const body = parseBody(CreateUserBody, req.body, res);
  if (!body) return;
  const passwordError = validatePassword(body.password);
  if (passwordError) {
    res.status(400).json({ error: passwordError });
    return;
  }
  const email = body.email.toLowerCase().trim();
  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, email))
    .limit(1);
  if (existing) {
    res.status(409).json({ error: "A user with that email already exists" });
    return;
  }
  const [user] = await db
    .insert(usersTable)
    .values({
      name: body.name,
      email,
      passwordHash: hashPassword(body.password),
      role: body.role,
      active: true,
      mustChangePassword: true,
    })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "users",
    recordId: user.id,
    newValue: mapUser(user),
  });
  res.status(201).json(mapUser(user));
});

router.patch("/users/:id", requireAdmin, async (req, res) => {
  const params = UpdateUserParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateUserBody, req.body, res);
  if (!body) return;

  if (body.password !== undefined) {
    const passwordError = validatePassword(body.password);
    if (passwordError) {
      res.status(400).json({ error: passwordError });
      return;
    }
  }

  const [prev] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, params.data.id))
    .limit(1);
  if (!prev) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  if (req.currentUser?.id === params.data.id) {
    if (body.active === false) {
      res.status(400).json({ error: "You cannot deactivate your own account" });
      return;
    }
    if (body.role !== undefined && body.role !== "Administrator") {
      res.status(400).json({ error: "You cannot change your own role" });
      return;
    }
  }

  const update: Record<string, unknown> = { updatedAt: new Date() };
  if (body.name !== undefined) update.name = body.name;
  if (body.email !== undefined) update.email = body.email.toLowerCase().trim();
  if (body.role !== undefined) update.role = body.role;
  if (body.active !== undefined) update.active = body.active;
  if (body.password !== undefined) update.passwordHash = hashPassword(body.password);

  const [user] = await db
    .update(usersTable)
    .set(update)
    .where(eq(usersTable.id, params.data.id))
    .returning();

  await writeAudit(req, {
    action: "UPDATE",
    tableName: "users",
    recordId: user.id,
    previousValue: mapUser(prev),
    newValue: mapUser(user),
  });
  res.json(mapUser(user));
});

export default router;
