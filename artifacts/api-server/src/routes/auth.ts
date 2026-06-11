import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { LoginBody, ChangePasswordBody, validatePassword } from "@workspace/api-zod";
import { verifyPassword, hashPassword, requireAuth } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { writeAudit } from "../lib/audit";
import { mapUser } from "../lib/serializers";

const router: IRouter = Router();

router.post("/auth/login", async (req, res) => {
  const body = parseBody(LoginBody, req.body, res);
  if (!body) return;

  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, body.email.toLowerCase().trim()))
    .limit(1);

  if (!user || !user.active || !verifyPassword(body.password, user.passwordHash)) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  req.session.userId = user.id;
  req.currentUser = user;
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "users",
    recordId: user.id,
    fieldName: "login",
  });
  res.json(mapUser(user));
});

router.post("/auth/logout", (req, res) => {
  req.session.destroy(() => {
    res.json({ ok: true });
  });
});

router.get("/auth/me", requireAuth, (req, res) => {
  res.json(mapUser(req.currentUser!));
});

router.post("/auth/change-password", requireAuth, async (req, res) => {
  const body = parseBody(ChangePasswordBody, req.body, res);
  if (!body) return;

  const user = req.currentUser!;

  const policyError = validatePassword(body.newPassword);
  if (policyError) {
    res.status(400).json({ error: policyError });
    return;
  }

  // First-login users (mustChangePassword) just authenticated with their
  // temporary password, so they aren't required to re-enter it. Everyone else
  // (self-service change from settings) must confirm their current password.
  if (!user.mustChangePassword) {
    if (
      !body.currentPassword ||
      !verifyPassword(body.currentPassword, user.passwordHash)
    ) {
      res.status(400).json({ error: "Current password is incorrect" });
      return;
    }
  }

  if (verifyPassword(body.newPassword, user.passwordHash)) {
    res.status(400).json({
      error: "New password must be different from your current password",
    });
    return;
  }

  const userId = user.id;
  const [updated] = await db
    .update(usersTable)
    .set({
      passwordHash: hashPassword(body.newPassword),
      mustChangePassword: false,
      updatedAt: new Date(),
    })
    .where(eq(usersTable.id, userId))
    .returning();

  req.currentUser = updated;
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "users",
    recordId: userId,
    fieldName: "password",
  });
  res.json(mapUser(updated));
});

export default router;
