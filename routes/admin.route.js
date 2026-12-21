import express from "express";
import multer from "multer";

import { fail } from "../utils/respond.js";
import requireAdmin from "../middleware/requireAdmin.js";
import { imageUpload, videoUpload, MAX_FILES, MAX_IMAGE_MB, MAX_VIDEO_MB } from "../utils/uploads.js";
import {
  adminLogin,
  adminMe,
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  listProducts,
  getProduct,
  createProduct,
  updateProduct,
  setProductVisibility,
  deleteProduct,
  uploadImages,
  uploadVideo,
  deleteUpload,
} from "../controllers/adminController.js";

const adminRouter = express.Router();

adminRouter.post("/login", adminLogin);

// Everything below needs an admin token.
adminRouter.use(requireAdmin);
adminRouter.get("/me", adminMe);
adminRouter.get("/categories", listCategories);
adminRouter.post("/categories", createCategory);
adminRouter.put("/categories/:id", updateCategory);
adminRouter.delete("/categories/:id", deleteCategory);
adminRouter.get("/products", listProducts);
adminRouter.get("/products/:id", getProduct);
adminRouter.post("/products", createProduct);
adminRouter.put("/products/:id", updateProduct);
adminRouter.patch("/products/:id/visibility", setProductVisibility);
adminRouter.delete("/products/:id", deleteProduct);
adminRouter.post("/uploads", imageUpload.array("images", MAX_FILES), uploadImages);
adminRouter.post("/uploads/video", videoUpload.single("video"), uploadVideo);
adminRouter.delete("/uploads", deleteUpload);

// Turn upload errors into messages the dashboard can show.
adminRouter.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    const messages =
      err.field === "video"
        ? {
            LIMIT_FILE_SIZE: `The video must be under ${MAX_VIDEO_MB} MB.`,
            LIMIT_FILE_COUNT: "Add one video at a time.",
            LIMIT_UNEXPECTED_FILE: "Use an MP4, MOV or WebM video.",
          }
        : {
            LIMIT_FILE_SIZE: `Each photo must be under ${MAX_IMAGE_MB} MB.`,
            LIMIT_FILE_COUNT: `Add up to ${MAX_FILES} photos at a time.`,
            LIMIT_UNEXPECTED_FILE: "Use JPG, PNG or WebP photos.",
          };
    return fail(res, 400, messages[err.code] ?? "That upload didn't work. Try again.");
  }
  next(err);
});

export default adminRouter;
