import type { Request, Response } from "express";
import { badRequest, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { assetUrl } from "../lib/serializers.js";
import { assetUploadSchema } from "../utils/validators.js";

/** Vercel limita el cuerpo de una función a 4,5 MB; 3 MB de imagen entra incluso en base64. */
export const MAX_ASSET_BYTES = 3 * 1024 * 1024;

type AllowedMime = "image/png" | "image/jpeg" | "image/webp";

/** Detecta el tipo real por los primeros bytes (no se confía en la extensión ni en el mime declarado). */
function sniffMime(buffer: Buffer): AllowedMime | null {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function uploadAsset(req: Request, res: Response) {
  let buffer: Buffer;
  let declared: string | undefined;

  if (req.file) {
    buffer = req.file.buffer;
    declared = req.file.mimetype;
  } else {
    const input = parse(assetUploadSchema, req.body);
    const match = /^data:([\w/+.-]+);base64,(.*)$/s.exec(input.data);
    declared = match?.[1] ?? input.mime;
    buffer = Buffer.from(match ? match[2] : input.data, "base64");
  }

  if (!buffer.length) throw badRequest("La imagen está vacía");
  if (buffer.length > MAX_ASSET_BYTES) throw badRequest("La imagen supera los 3 MB");
  const mime = sniffMime(buffer);
  if (!mime) throw badRequest("Formato no soportado: subí PNG, JPG o WebP");
  if (declared && declared !== mime && !(declared === "image/jpg" && mime === "image/jpeg")) {
    throw badRequest(`El archivo dice ser ${declared} pero es ${mime}`);
  }

  const asset = await prisma.storedAsset.create({
    data: { mime, data: new Uint8Array(buffer) },
    select: { id: true, mime: true, createdAt: true },
  });
  res.status(201).json({ asset: { ...asset, size: buffer.length, url: assetUrl(asset.id) } });
}

export async function getAsset(req: Request, res: Response) {
  const id = paramId(req);
  const asset = await prisma.storedAsset.findUnique({ where: { id } });
  if (!asset) throw notFound("Imagen no encontrada");
  // Los assets son inmutables: un cambio de imagen crea un asset nuevo con otro id.
  res.setHeader("Content-Type", asset.mime);
  res.setHeader("Content-Length", String(asset.data.length));
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(Buffer.from(asset.data));
}
