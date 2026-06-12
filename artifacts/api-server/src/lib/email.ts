import { readFileSync } from "node:fs";
import path from "node:path";

interface Attachment {
  filename: string;
  path?: string;
  content?: string;
}

interface SendArgs {
  to: string;
  subject: string;
  html: string;
  attachments?: Attachment[];
}

export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

export async function sendEmail(args: SendArgs): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY is not configured");
  }
  const from = process.env.RESEND_FROM ?? "quotes@QASGInternal.com";

  const attachments = (args.attachments ?? []).map((a) => ({
    filename: a.filename,
    content: a.content ?? readFileSync(a.path!).toString("base64"),
  }));

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: args.to,
      subject: args.subject,
      html: args.html,
      attachments: attachments.length ? attachments : undefined,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Resend API error (${res.status}): ${text}`);
  }
}

export function attachmentName(filePath: string): string {
  return path.basename(filePath);
}
