import express from "express";
import multer from "multer";

import requireAdmin from "../middleware/requireAdmin.js";
import { imageUpload, MAX_FILES } from "../utils/uploads.js";
import {
  adminLogin,
  adminMe,
  listCategories,
  createCategory,
  createProduct,
  uploadImages,
  deleteUpload,
} from "../controllers/adminController.js";

const adminRouter = express.Router();

adminRouter.post("/login", adminLogin);

// Everything below needs an admin token.
adminRouter.use(requireAdmin);
adminRouter.get("/me", adminMe);
adminRouter.get("/categories", listCategories);
adminRouter.post("/categories", createCategory);
adminRouter.post("/products", createProduct);
adminRouter.post("/uploads", imageUpload.array("images", MAX_FILES), uploadImages);
adminRouter.delete("/uploads/:name", deleteUpload);

// Turn upload errors into messages the dashboard can show.
adminRouter.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    const messages = {
      LIMIT_FILE_SIZE: "Each photo must be under 5 MB.",
      LIMIT_FILE_COUNT: `Add up to ${MAX_FILES} photos at a time.`,
      LIMIT_UNEXPECTED_FILE: "Use JPG, PNG or WebP photos.",
    };
    return res.status(400).json({ message: messages[err.code] ?? "That upload didn't work. Try again." });
  }
  next(err);
});

export default adminRouter;
