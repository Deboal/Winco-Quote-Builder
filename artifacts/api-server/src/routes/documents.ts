import { Router, type IRouter } from "express";
import { existsSync } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";
import multer from "multer";
import { eq } from "drizzle-orm";
import { db, quoteDocumentsTable } from "@workspace/db";
import { requireAuth, requireEditor } from "../lib/auth";
import { LOGO_DIR } from "../lib/storage";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { writeAudit } from "../lib/audit";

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

router.get("/documents/:id/download", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (Number.isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [doc] = await db
    .select()
    .from(quoteDocumentsTable)
    .where(eq(quoteDocumentsTable.id, id))
    .limit(1);
  if (!doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  const filename = `${path.basename(doc.filePath)}`;

  // Documents are stored in object storage (`/objects/...`). Stream from there.
  if (doc.filePath.startsWith("/objects/")) {
    try {
      const objectFile = await objectStorageService.getObjectEntityFile(doc.filePath);
      const response = await objectStorageService.downloadObject(objectFile);
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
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
