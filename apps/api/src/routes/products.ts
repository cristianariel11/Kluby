import { Router } from "express";
import { createProduct, deleteProduct, listProducts, updateProduct } from "../controllers/productsController.js";
import { requireAuth } from "../middlewares/auth.js";

/** Carta por evento. Se monta en /api. */
export const productsRouter = Router();

productsRouter.get("/events/:id/products", listProducts);
productsRouter.post("/events/:id/products", requireAuth, createProduct);
productsRouter.patch("/events/:id/products/:productId", requireAuth, updateProduct);
productsRouter.delete("/events/:id/products/:productId", requireAuth, deleteProduct);
