import { Router } from "express";
import multer from "multer";
import { getAsset, MAX_ASSET_BYTES, uploadAsset } from "../controllers/assetsController.js";
import { badRequest } from "../lib/http.js";
import { requireAuth } from "../middlewares/auth.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ASSET_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(file.mimetype)) cb(null, true);
    else cb(badRequest("Formato no soportado: subí PNG, JPG o WebP"));
  },
});

export const assetsRouter = Router();

// multipart/form-data con campo "file", o JSON { data: "<base64 | data URL>", mime? }.
assetsRouter.post("/", requireAuth, upload.single("file"), uploadAsset);
assetsRouter.get("/:id", getAsset);
