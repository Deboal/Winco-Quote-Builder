import { Router, type IRouter } from "express";
import { ComputeLinemanRateBody } from "@workspace/api-zod";
import { requireAuth } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { computeLineman } from "../lib/pricing";
import { computeUnionPeriods } from "../lib/unionPricing";
import { UnionRateError } from "../lib/unionDates";
import type { OtConfig as DbOtConfig } from "@workspace/db";

const router: IRouter = Router();

export function coerceOt(input: unknown): DbOtConfig | undefined {
  if (!input || typeof input !== "object") return undefined;
  return input as DbOtConfig;
}

router.post("/lineman/compute", requireAuth, async (req, res) => {
  const body = parseBody(ComputeLinemanRateBody, req.body, res);
  if (!body) return;
  try {
  if (!body.workweekStart) { res.status(400).json({ error: "Choose a workweek start date before calculating union wages." }); return; }
  const quote = body.quoteStartYear != null
    ? {
        startYear: body.quoteStartYear,
        numYears: body.quoteNumYears ?? 1,
        startDate: body.quoteStartDate,
        endDate: body.quoteEndDate,
      }
    : undefined;
  const result = await computeUnionPeriods(
    body.localId,
    body.crew,
    body.targetMargin ?? 0.25,
    body.toolingPerHour ?? 0,
    coerceOt(body.otConfigOverride),
    body.workweekStart,
    body.weeks ?? 1,
    body.schedule,
    { escalationPct: body.escalationPct, quote },
  );
  res.json(result);
  } catch (error) {
    if (error instanceof UnionRateError) { res.status(400).json({ error: error.message }); return; }
    throw error;
  }
});

export default router;
