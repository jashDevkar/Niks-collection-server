import multer from "multer";
import { v2 as cloudinary } from "cloudinary";

// Product photos and videos, and category tile photos, are stored on Cloudinary. Uploads arrive
// here in memory (multer), are sent to Cloudinary, and products/categories keep the https URLs.

export const MEDIA_FOLDER = "niks/products";
export const CATEGORY_FOLDER = "niks/categories";
export const MAX_FILES = 6;
export const MAX_IMAGE_MB = 5;
export const MAX_VIDEO_MB = 50;
export const MAX_VIDEO_SECONDS = 15;

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
// MOV is what iPhones and Macs record; MP4 and WebM come from most other cameras and editors.
const VIDEO_TYPES = new Set(["video/mp4", "video/quicktime", "video/webm"]);

// Reads the settings each time (they come from .env, loaded after this module is imported).
export function mediaStorageReady() {
  const { CLOUDINARY_CLOUD_NAME: cloud_name, CLOUDINARY_API_KEY: api_key, CLOUDINARY_API_SECRET: api_secret } = process.env;
  if (!cloud_name || !api_key || !api_secret) return false;
  cloudinary.config({ cloud_name, api_key, api_secret, secure: true });
  return true;
}

const onlyTypes = (types) => (_req, file, cb) => {
  if (types.has(file.mimetype)) cb(null, true);
  else cb(new multer.MulterError("LIMIT_UNEXPECTED_FILE", file.fieldname));
};

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_MB * 1024 * 1024, files: MAX_FILES },
  fileFilter: onlyTypes(IMAGE_TYPES),
});

export const videoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024, files: 1 },
  fileFilter: onlyTypes(VIDEO_TYPES),
});

// Uploads a file (a Buffer, or a path on disk) to Cloudinary. kind: "image" | "video".
// Videos get an MP4 copy made straight away, so the shop can play iPhone clips in every browser.
export function uploadMedia(source, kind, options = {}) {
  const settings = {
    folder: MEDIA_FOLDER,
    // Newer Cloudinary accounts ("dynamic folders") only file the asset under the folder;
    // this also puts the folder in its ID and URL, which parseMediaUrl relies on.
    use_asset_folder_as_public_id_prefix: true,
    resource_type: kind,
    ...(kind === "video" && { eager: [{ format: "mp4", quality: "auto" }], eager_async: true }),
    ...options,
  };
  if (!Buffer.isBuffer(source)) return cloudinary.uploader.upload(source, settings);
  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload_stream(settings, (error, result) => (error ? reject(error) : resolve(result))).end(source);
  });
}

export function deleteMedia({ kind, publicId }) {
  return cloudinary.uploader.destroy(publicId, { resource_type: kind, invalidate: true });
}

// Recognises URLs of files this server stored, e.g.
// https://res.cloudinary.com/<cloud>/image/upload/v1712345678/niks/products/abc123.jpg  (or niks/categories/…)
// Anything else (other accounts, other folders, made-up links) is rejected.
export function parseMediaUrl(url) {
  if (typeof url !== "string") return null;
  const m = /^https:\/\/res\.cloudinary\.com\/([^/]+)\/(image|video)\/upload\/(?:v\d+\/)?(niks\/(?:products|categories)\/[\w-]+)\.(\w+)$/.exec(url);
  if (!m || m[1] !== process.env.CLOUDINARY_CLOUD_NAME) return null;
  return { kind: m[2], publicId: m[3], format: m[4] };
}
export const isImageUrl = (url) => parseMediaUrl(url)?.kind === "image";
export const isVideoUrl = (url) => parseMediaUrl(url)?.kind === "video";
