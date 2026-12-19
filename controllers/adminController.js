import fs from "fs/promises";
import path from "path";
import jwt from "jsonwebtoken";
import crypto from "crypto";

import mongoose from "mongoose";
import User from "../models/User.js";
import Category from "../models/Category.js";
import Product from "../models/Product.js";
import slugify from "../utils/slugify.js";
import { UPLOAD_DIR, PUBLIC_PREFIX, MAX_FILES, isUploadName, isUploadPath } from "../utils/uploads.js";

const isDuplicateKey = (error) => error?.code === 11000;

const dbDown = (res, where, error) => {
  console.error(`${where}:`, error?.message ?? error);
  return res.status(503).json({ message: "Couldn't reach the database. Try again in a moment." });
};

// POST /admin/login  { email, password }
// Checks the password, then that the account is an admin. Only admins get a token.
export async function adminLogin(req, res) {
  const email = String(req.body?.email ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "");
  if (!email || !password) return res.status(400).json({ message: "Enter your email and password." });

  let user;
  try {
    user = await User.findByEmail(email).select("+password");
  } catch (error) {
    return dbDown(res, "adminLogin", error);
  }

  // Same message for unknown email, wrong password and Google accounts (which have no password),
  // so the form doesn't reveal which accounts exist. comparePassword is false for Google accounts.
  const ok = user && (await user.comparePassword(password));
  if (!ok) return res.status(401).json({ message: "That email and password don't match." });

  if (!user.isAdmin()) {
    return res.status(403).json({ message: "This account doesn't have admin access." });
  }

  await user.recordLogin();
  const admin = user.toPublic();
  const token = jwt.sign({ sub: admin.id, email: admin.email, role: "admin" }, process.env.JWT_SECRET, { expiresIn: "12h" });
  return res.json({ token, admin });
}

// GET /admin/me: used by the dashboard to check the stored token is still valid.
export function adminMe(req, res) {
  return res.json({ admin: req.admin });
}

// GET /admin/categories
export async function listCategories(_req, res) {
  try {
    const categories = await Category.find().sort({ name: 1 }).collation({ locale: "en" });
    return res.json({ categories });
  } catch (error) {
    return dbDown(res, "listCategories", error);
  }
}

// POST /admin/categories  { name, description? }
export async function createCategory(req, res) {
  const name = String(req.body?.name ?? "").trim();
  const description = String(req.body?.description ?? "").trim() || undefined;
  if (!name) return res.status(400).json({ message: "Give the category a name." });
  if (name.length > 60) return res.status(400).json({ message: "Keep the category name under 60 characters." });

  const slug = slugify(name);
  if (!slug) return res.status(400).json({ message: "Use letters or numbers in the category name." });

  const duplicate = () => res.status(409).json({ message: `A category called “${name}” already exists.` });
  try {
    // Checked here and by the unique index on slug ("Rakhis" and "rakhis" share a slug):
    // the check gives the friendly answer, the index catches two saves at the same moment.
    if (await Category.exists({ slug })) return duplicate();
    const category = await Category.create({ name, slug, description });
    return res.status(201).json({ category });
  } catch (error) {
    if (isDuplicateKey(error)) return duplicate();
    return dbDown(res, "createCategory", error);
  }
}

// POST /admin/products  { name, categoryId, price, discountPercent, description?, images? }
export async function createProduct(req, res) {
  const b = req.body ?? {};
  const name = String(b.name ?? "").trim();
  const description = String(b.description ?? "").trim() || undefined;
  const categoryId = String(b.categoryId ?? "");
  const price = Number(b.price);
  const discountPercent = b.discountPercent === "" || b.discountPercent == null ? 0 : Number(b.discountPercent);
  const images = Array.isArray(b.images) ? b.images : [];

  const problems = {};
  if (!name) problems.name = "Give the product a name.";
  else if (name.length > 120) problems.name = "Keep the name under 120 characters.";
  if (!categoryId) problems.categoryId = "Choose a category.";
  else if (!mongoose.isValidObjectId(categoryId)) problems.categoryId = "That category no longer exists.";
  if (!Number.isFinite(price) || price <= 0) problems.price = "Enter a price above ₹0.";
  else if (price > 1_000_000) problems.price = "That price looks too high.";
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 90) {
    problems.discountPercent = "Discount must be between 0% and 90%.";
  }
  if (images.length > MAX_FILES) problems.images = `Add up to ${MAX_FILES} photos.`;
  else if (!images.every(isUploadPath)) problems.images = "Upload photos with the photo picker, then save again.";
  if (Object.keys(problems).length) return res.status(400).json({ message: "Check the highlighted fields.", problems });

  try {
    if (!(await Category.exists({ _id: categoryId }))) {
      return res.status(400).json({ message: "Check the highlighted fields.", problems: { categoryId: "That category no longer exists." } });
    }

    // Unique slug: add a short suffix if the name is already taken.
    let slug = slugify(name) || "product";
    if (await Product.exists({ slug })) slug = `${slug}-${crypto.randomBytes(3).toString("hex")}`;

    const product = await Product.create({
      name,
      slug,
      description,
      category: categoryId,
      price: Math.round(price * 100) / 100,
      discountPercent: Math.round(discountPercent * 100) / 100,
      images,
      createdBy: req.admin.id,
    });
    return res.status(201).json({ product });
  } catch (error) {
    if (isDuplicateKey(error)) return res.status(409).json({ message: "A product with that name was just added. Save again." });
    return dbDown(res, "createProduct", error);
  }
}

// POST /admin/uploads  multipart field "images" (up to 6 files, 5 MB each, JPG/PNG/WebP)
export function uploadImages(req, res) {
  const files = (req.files ?? []).map((f) => ({ path: `${PUBLIC_PREFIX}/${f.filename}`, name: f.originalname, size: f.size }));
  if (!files.length) return res.status(400).json({ message: "Choose at least one photo." });
  return res.status(201).json({ files });
}

// DELETE /admin/uploads/:name: removes a photo that was uploaded but not kept.
export async function deleteUpload(req, res) {
  const { name } = req.params;
  if (!isUploadName(name)) return res.status(400).json({ message: "Unknown file." });
  try {
    await fs.unlink(path.join(UPLOAD_DIR, name));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return res.status(204).end();
}
