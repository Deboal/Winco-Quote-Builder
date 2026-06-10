import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { LoginBody } from "@workspace/api-zod";
import { verifyPassword, requireAuth } from "../lib/auth";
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

export default router;
