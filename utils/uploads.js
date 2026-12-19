import fs from "fs";
import path from "path";
import crypto from "crypto";
import multer from "multer";

// Product images are kept on the server's disk for now. When we move to cloud storage,
// replace the storage engine here; the routes and the stored paths' shape stay the same.
export const UPLOAD_DIR = path.resolve("uploads/tmp");
export const PUBLIC_PREFIX = "/uploads/tmp";
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const TYPES = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
export const MAX_FILES = 6;

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${TYPES[file.mimetype]}`),
});

export const imageUpload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: MAX_FILES },
  fileFilter: (_req, file, cb) => {
    if (TYPES[file.mimetype]) cb(null, true);
    else cb(new multer.MulterError("LIMIT_UNEXPECTED_FILE", "images"));
  },
});

// Only accept file names this module could have produced, so a path can't escape UPLOAD_DIR.
export const isUploadName = (name) => /^\d+-[a-f0-9]{12}\.(jpg|png|webp)$/.test(name);
export const isUploadPath = (p) => typeof p === "string" && p.startsWith(`${PUBLIC_PREFIX}/`) && isUploadName(p.slice(PUBLIC_PREFIX.length + 1));
