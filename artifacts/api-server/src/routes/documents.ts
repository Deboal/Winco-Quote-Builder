import { Router, type IRouter } from "express";
import { existsSync } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";
import multer from "multer";
import { eq } from "drizzle-orm";
import { db, quoteDocumentsTable } from "@workspace/db";
import { requireAuth, requireEditor, requireAdmin } from "../lib/auth";
import { LOGO_DIR } from "../lib/storage";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { writeAudit } from "../lib/audit";
import { RefreshQuoteDocumentsBulkBody } from "@workspace/api-zod";
import { refreshDocuments, DocumentRefreshError } from "../lib/documentRefresh";
import { buildQuoteEnvelope } from "../lib/quoteEnvelope";

function refreshFailure(error: unknown) {
  return error instanceof DocumentRefreshError ? error.message : "Document refresh failed. No outdated documents were sent. Please retry.";
}

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, LOGO_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || ".png";
      cb(null, `logo-${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.post("/quotes/documents/refresh", requireAdmin, async (req, res) => {
  const parsed = RefreshQuoteDocumentsBulkBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.quoteIds.every(Number.isSafeInteger)) {
    res.status(400).json({ error: "Select between 1 and 10 valid quote IDs." }); return;
  }
  const results = [];
  for (const quoteId of new Set(parsed.data.quoteIds)) {
    try {
      const result = await refreshDocuments(quoteId, req.currentUser!.id);
      results.push({ quoteId, outcome: result.outcome, message: result.outcome === "protected"
        ? "Skipped: confirmed/finalized quote is protected." : result.outcome === "current" ? "Documents already current." : "New PDF and Excel versions created." });
      if (result.outcome === "refreshed") await writeAudit(req, { action: "UPDATE", tableName: "quotes", recordId: quoteId, fieldName: "bulk_document_refresh", newValue: { documentIds: result.documents.map(d => d.id) } });
    } catch (error) {
      req.log.error({ err: error, quoteId }, "Bulk document refresh failed");
      results.push({ quoteId, outcome: "failed", message: refreshFailure(error) });
    }
  }
  res.json(results);
});

router.post("/quotes/:id/prepare-email", requireEditor, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Invalid id" }); return; }
  try {
    const result = await refreshDocuments(id, req.currentUser!.id);
    if (result.documents.length < 2) {
      res.status(409).json({ error: "This protected quote has no complete document set. Duplicate it to create documents." }); return;
    }
    await writeAudit(req, { action: "UPDATE", tableName: "quotes", recordId: id, fieldName: "prepare_email_documents", newValue: { outcome: result.outcome, documentIds: result.documents.map(d => d.id), emailSent: false } });
    res.json(await buildQuoteEnvelope(id));
  } catch (error) {
    req.log.error({ err: error }, "Email document preparation failed");
    res.status(error instanceof DocumentRefreshError ? error.status : 500).json({ error: refreshFailure(error) });
  }
});

router.get(["/documents/:id/download", "/documents/:id/original"], requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  let [doc] = await db
    .select()
    .from(quoteDocumentsTable)
    .where(eq(quoteDocumentsTable.id, id))
    .limit(1);
  if (!doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  if (!req.path.endsWith("/original")) {
    try {
      const result = await refreshDocuments(doc.quoteId, req.currentUser!.id);
      const current = result.documents.find(row => row.type === doc.type);
      if (!current) throw new DocumentRefreshError("No document available for this protected quote.");
      doc = current;
      if (result.outcome === "refreshed") await writeAudit(req, { action: "UPDATE", tableName: "quotes", recordId: doc.quoteId, fieldName: "download_document_refresh", newValue: { documentIds: result.documents.map(d => d.id) } });
    } catch (error) {
      req.log.error({ err: error }, "Download document refresh failed");
      res.status(error instanceof DocumentRefreshError ? error.status : 500).json({ error: refreshFailure(error) });
      return;
    }
  }
  res.setHeader("Cache-Control", "private, no-store");
  const filename = `${path.basename(doc.filePath)}`;

  // Documents are stored in object storage (`/objects/...`). Stream from there.
  if (doc.filePath.startsWith("/objects/")) {
    try {
      const objectFile = await objectStorageService.getObjectEntityFile(doc.filePath);
      const response = await objectStorageService.downloadObject(objectFile);
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      // Storage's cache headers must never bypass the freshness check on later downloads.
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      if (response.body) {
        Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
      } else {
        res.end();
      }
    } catch (e) {
      if (e instanceof ObjectNotFoundError) {
        res.status(404).json({ error: "Document not found" });
        return;
      }
      req.log.error({ err: e }, "Failed to download document");
      res.status(500).json({ error: "Failed to download document" });
    }
    return;
  }

  // Legacy local filesystem path.
  if (!existsSync(doc.filePath)) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  res.download(doc.filePath, filename);
});

router.post("/logo", requireEditor, upload.single("file"), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "No file uploaded" });
    return;
  }
  await writeAudit(req, {
    action: "INSERT",
    tableName: "logos",
    fieldName: "upload",
    newValue: { path: req.file.path },
  });
  res.status(201).json({ path: req.file.path, filename: req.file.filename });
});

export default router;
