import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { v2 as cloudinary } from "cloudinary";
import { env, useCloudinary } from "../config/env";
import { ApiError } from "../middleware/error";

/**
 * Where uploaded files live. Set UPLOAD_DIR to a folder outside the app's release
 * directory (on Hostinger each deploy is a fresh copy, so files kept next to the
 * code would disappear on the next deploy).
 */
const LEGACY_UPLOAD_DIR = path.resolve(process.cwd(), "uploads");
const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : LEGACY_UPLOAD_DIR;
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/** One-time move of files saved before UPLOAD_DIR was set (never overwrites). */
export function adoptLegacyUploads(): void {
  if (UPLOAD_DIR === LEGACY_UPLOAD_DIR || !fs.existsSync(LEGACY_UPLOAD_DIR)) return;
  try {
    let n = 0;
    for (const name of fs.readdirSync(LEGACY_UPLOAD_DIR)) {
      const from = path.join(LEGACY_UPLOAD_DIR, name);
      const to = path.join(UPLOAD_DIR, name);
      if (fs.statSync(from).isFile() && !fs.existsSync(to)) {
        fs.copyFileSync(from, to);
        n++;
      }
    }
    if (n) console.log(`📁 Copied ${n} earlier upload(s) to ${UPLOAD_DIR}`);
  } catch (err) {
    console.error("Upload folder migration failed:", err);
  }
}

if (useCloudinary) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
  });
}

/** Allowed upload types → the only file extensions they may be stored with. */
const MIME_EXT: Record<string, string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "image/gif": [".gif"],
  "application/pdf": [".pdf"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
  "application/vnd.ms-excel": [".xls"],
  "text/csv": [".csv"],
};
const ALLOWED_MIME = new Set(Object.keys(MIME_EXT));

/** Extensions the /uploads static handler is allowed to serve. */
export const SAFE_UPLOAD_EXT = new Set(Object.values(MIME_EXT).flat());

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      return cb(ApiError.badRequest(`File type ${file.mimetype} is not allowed`));
    }
    const ext = path.extname(file.originalname).toLowerCase();
    if (!MIME_EXT[file.mimetype].includes(ext)) {
      return cb(ApiError.badRequest(`File extension ${ext || "(none)"} does not match its type`));
    }
    cb(null, true);
  },
});

export interface StoredFile {
  url: string;
  publicId: string | null;
  provider: "local" | "cloudinary";
}

/** Persist a file buffer to Cloudinary when configured, otherwise local disk. */
export async function storeFile(file: Express.Multer.File): Promise<StoredFile> {
  if (useCloudinary) {
    const result = await new Promise<{ secure_url: string; public_id: string }>(
      (resolve, reject) => {
        cloudinary.uploader
          .upload_stream({ resource_type: "auto", folder: "real-estate-crm" }, (err, res) =>
            err || !res ? reject(err ?? new Error("Upload failed")) : resolve(res)
          )
          .end(file.buffer);
      }
    );
    return { url: result.secure_url, publicId: result.public_id, provider: "cloudinary" };
  }

  // Never trust the client's extension: store with the canonical one for the checked type.
  const ext = MIME_EXT[file.mimetype]?.[0] ?? ".bin";
  const name = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext}`;
  await fs.promises.writeFile(path.join(UPLOAD_DIR, name), file.buffer);
  return { url: `/uploads/${name}`, publicId: null, provider: "local" };
}

export async function deleteStoredFile(f: { url: string; publicId: string | null; provider: string }) {
  try {
    if (f.provider === "cloudinary" && f.publicId) {
      await cloudinary.uploader.destroy(f.publicId);
    } else if (f.provider === "local") {
      const filename = path.basename(f.url);
      await fs.promises.unlink(path.join(UPLOAD_DIR, filename)).catch(() => undefined);
    }
  } catch (err) {
    console.error("File delete failed:", err);
  }
}

export { UPLOAD_DIR };
