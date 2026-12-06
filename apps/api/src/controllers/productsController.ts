import type { Request, Response } from "express";
import { conflict, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { assertClubStaff, authUser } from "../middlewares/auth.js";
import { productCreateSchema, productUpdateSchema } from "../utils/validators.js";

async function loadEvent(eventId: string) {
  const event = await prisma.eventNight.findUnique({ where: { id: eventId }, select: { id: true, clubId: true } });
  if (!event) throw notFound("Evento no encontrado");
  return event;
}

/** Carta del evento: productos generales del boliche + los exclusivos de esta noche. */
export async function listProducts(req: Request, res: Response) {
  const event = await loadEvent(paramId(req));
  const products = await prisma.product.findMany({
    where: { clubId: event.clubId, OR: [{ eventId: null }, { eventId: event.id }] },
    orderBy: [{ category: "asc" }, { price: "asc" }],
  });
  const categories = [...new Set(products.map((p) => p.category))].map((category) => ({
    category,
    products: products.filter((p) => p.category === category).map((p) => ({ ...p, available: p.stock > 0 })),
  }));
  res.json({ products, categories });
}

/** Alta de producto (dueño o STAFF del boliche). */
export async function createProduct(req: Request, res: Response) {
  const event = await loadEvent(paramId(req));
  await assertClubStaff(authUser(req), event.clubId, ["STAFF"]);
  const input = parse(productCreateSchema, req.body);
  const product = await prisma.product.create({
    data: {
      clubId: event.clubId,
      eventId: input.eventOnly ? event.id : null,
      category: input.category,
      name: input.name,
      description: input.description ?? null,
      price: input.price,
      stock: input.stock,
    },
  });
  res.status(201).json({ product });
}

async function loadProductForEvent(req: Request) {
  const event = await loadEvent(paramId(req));
  await assertClubStaff(authUser(req), event.clubId, ["STAFF"]);
  const product = await prisma.product.findFirst({
    where: { id: paramId(req, "productId"), clubId: event.clubId, OR: [{ eventId: null }, { eventId: event.id }] },
  });
  if (!product) throw notFound("Producto no encontrado");
  return product;
}

export async function updateProduct(req: Request, res: Response) {
  const product = await loadProductForEvent(req);
  const input = parse(productUpdateSchema, req.body);
  res.json({ product: await prisma.product.update({ where: { id: product.id }, data: input }) });
}

export async function deleteProduct(req: Request, res: Response) {
  const product = await loadProductForEvent(req);
  const used = await prisma.orderItem.count({ where: { productId: product.id } });
  if (used) throw conflict("El producto tiene pedidos registrados; dejalo con stock 0 para ocultarlo");
  await prisma.product.delete({ where: { id: product.id } });
  res.json({ ok: true });
}
