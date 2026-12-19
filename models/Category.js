import mongoose from "mongoose";
import { toJSON } from "./toJSON.js";

const categorySchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, "Give the category a name."], trim: true, maxlength: 60 },
    // URL-friendly version of the name, e.g. "Kids Rakhis" → "kids-rakhis". Must be unique.
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    description: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true, toJSON: { transform: toJSON } },
);

const Category = mongoose.model("Category", categorySchema);
export default Category;
