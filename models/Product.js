import mongoose from "mongoose";
import { toJSON } from "./toJSON.js";

export const MAX_IMAGES = 6;
export const MAX_MAKE_DAYS = 60;
export const MAX_DETAILS = 6;
export const MAX_DETAIL_LENGTH = 120;
export const MAX_BADGE_LENGTH = 24;

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, "Give the product a name."], trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 2000 },
    // Short bullet points on the product page, e.g. "Silk thread, ties to any wrist".
    details: {
      type: [{ type: String, trim: true, maxlength: MAX_DETAIL_LENGTH }],
      default: [],
      validate: { validator: (list) => list.length <= MAX_DETAILS, message: `Add up to ${MAX_DETAILS} highlights.` },
    },
    // Small tag on the product photo, e.g. "New" or "Favourite".
    badge: { type: String, trim: true, maxlength: MAX_BADGE_LENGTH, default: null },
    // Shown first in "Featured pieces" on the home page.
    featured: { type: Boolean, default: false },
    category: { type: mongoose.Schema.Types.ObjectId, ref: "Category", required: true, index: true },
    price: { type: Number, required: true, min: 0.01, max: 1_000_000 },
    discountPercent: { type: Number, default: 0, min: 0, max: 90 },
    // How many days it takes to make one piece once ordered (before shipping).
    makeDays: {
      type: Number,
      required: [true, "Enter how many days it takes to make."],
      min: 1,
      max: MAX_MAKE_DAYS,
      validate: { validator: Number.isInteger, message: "Use whole days." },
    },
    // Cloudinary URLs. The first photo is the cover.
    images: {
      type: [String],
      default: [],
      validate: { validator: (list) => list.length <= MAX_IMAGES, message: `Add up to ${MAX_IMAGES} photos.` },
    },
    // Optional short clip (up to 15 seconds), also on Cloudinary.
    video: { type: String, default: null },
    isActive: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, toJSON: { virtuals: true, transform: toJSON } },
);

productSchema.virtual("sellingPrice").get(function () {
  return Math.round(this.price * (1 - (this.discountPercent || 0) / 100));
});

const Product = mongoose.model("Product", productSchema);
export default Product;
