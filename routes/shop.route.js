import express from "express";
import { getShopProduct, listShopCategories, listShopProducts } from "../controllers/shopController.js";

// Public: what the shop pages read. No login needed.
const shopRouter = express.Router();

shopRouter.get("/categories", listShopCategories);
shopRouter.get("/products", listShopProducts);
shopRouter.get("/products/:id", getShopProduct);

export default shopRouter;
