import express from "express";
import { listShopCategories } from "../controllers/shopController.js";

// Public: what the shop pages read. No login needed.
const shopRouter = express.Router();

shopRouter.get("/categories", listShopCategories);

export default shopRouter;
