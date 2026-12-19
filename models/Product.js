import mongoose from "mongoose";
import { toJSON } from "./toJSON.js";

export const MAX_IMAGES = 6;

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, "Give the product a name."], trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    description: { type: String, trim: true, maxlength: 2000 },
    category: { type: mongoose.Schema.Types.ObjectId, ref: "Category", required: true, index: true },
    // Original price (MRP) in rupees.
    price: { type: Number, required: true, min: 0.01, max: 1_000_000 },
    // 0–90. The selling price is price × (1 − discountPercent / 100).
    discountPercent: { type: Number, default: 0, min: 0, max: 90 },
    // Paths returned by the upload endpoint (temp folder for now, cloud storage later). First is the cover.
    images: {
      type: [String],
      default: [],
      validate: { validator: (list) => list.length <= MAX_IMAGES, message: `Add up to ${MAX_IMAGES} photos.` },
    },
    isActive: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, toJSON: { virtuals: true, transform: toJSON } },
);

// What the customer pays, rounded to the rupee.
productSchema.virtual("sellingPrice").get(function () {
  return Math.round(this.price * (1 - (this.discountPercent || 0) / 100));
});

const Product = mongoose.model("Product", productSchema);
export default Product;
