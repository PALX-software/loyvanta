import multer from "multer";
import { Request, Response } from "express";
import { imageStore, MAX_IMAGE_BYTES } from "./imageStorage";

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 0, parts: 2 },
});

export async function saveUpload(req: Request, res: Response) {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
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
