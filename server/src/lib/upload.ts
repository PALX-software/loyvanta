import multer from "multer";
import { NextFunction, Request, Response } from "express";
import { createRateLimiter } from "../assistant/rateLimit";
import { AuthedRequest } from "../middleware/auth";
import { imageStore, MAX_IMAGE_BYTES, UPLOADS_DISABLED_MESSAGE } from "./imageStorage";

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 0, parts: 2 },
});

// Images are never deleted, so one account cannot fill the shared storage: 30 per hour.
const allowUpload = createRateLimiter(Number(process.env.UPLOADS_MAX_PER_HOUR) || 30, 60 * 60 * 1000);

/**
 * Refuses the request before multer reads the body when image storage is disabled,
 * so no bytes are buffered and no URL is ever issued.
 */
export function requireImageUploads(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!imageStore().uploadsEnabled) return res.status(503).json({ error: UPLOADS_DISABLED_MESSAGE });
  if (!allowUpload(`${req.role}:${req.userId}`)) {
    return res.status(429).json({ error: "Subiste muchas imágenes en poco tiempo. Intenta de nuevo en una hora." });
  }
  next();
}

export async function saveUpload(req: Request, res: Response) {
  if (!req.file) return res.status(400).json({ error: "No se recibió ninguna imagen." });
  const url = await imageStore().save(req.file.buffer, req.file.mimetype);
  res.status(200).json({ url });
}

export async function serveUpload(req: Request, res: Response) {
  const { bytes, mime } = await imageStore().read(req.params.filename);
  // Store/plaza logos and covers are public marketing images, not private documents.
  // Only generated filenames in the dedicated bucket can be retrieved through this proxy.
  res.set("Content-Type", mime);
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Cache-Control", "public, max-age=86400");
  res.send(bytes);
}
