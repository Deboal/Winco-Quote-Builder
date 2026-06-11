import { Router, type IRouter } from "express";
import { ComputeLinemanRateBody } from "@workspace/api-zod";
import { requireAuth } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { computeLineman } from "../lib/pricing";
import type { OtConfig as DbOtConfig } from "@workspace/db";

const router: IRouter = Router();

export function coerceOt(input: unknown): DbOtConfig | undefined {
  if (!input || typeof input !== "object") return undefined;
  return input as DbOtConfig;
}

router.post("/lineman/compute", requireAuth, async (req, res) => {
  const body = parseBody(ComputeLinemanRateBody, req.body, res);
  if (!body) return;
  const result = await computeLineman(
    body.localId,
    body.crew,
    body.targetMargin ?? 0.25,
    body.toolingPerHour ?? 0,
    coerceOt(body.otConfigOverride),
    body.year,
  );
  res.json(result);
});

export default router;
