import type { Response } from "express";

interface SafeParser<T> {
  safeParse: (data: unknown) =>
    | { success: true; data: T }
    | { success: false; error: { issues: unknown } };
}

export function parseBody<T>(
  schema: SafeParser<T>,
  body: unknown,
  res: Response,
): T | undefined {
  const result = schema.safeParse(body);
  if (!result.success) {
    res
      .status(400)
      .json({ error: "Invalid request", details: result.error.issues });
    return undefined;
  }
  return result.data;
}
