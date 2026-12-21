import jwt from "jsonwebtoken";

import mongoose from "mongoose";
import User from "../models/User.js";
import Category from "../models/Category.js";
import Product, { MAX_MAKE_DAYS, MAX_DETAILS, MAX_DETAIL_LENGTH, MAX_BADGE_LENGTH } from "../models/Product.js";
import slugify from "../utils/slugify.js";
import { ok, fail } from "../utils/respond.js";
import { readPage, pageInfo } from "../utils/paginate.js";
import {
  MAX_FILES,
  MAX_VIDEO_SECONDS,
  MEDIA_FOLDER,
  CATEGORY_FOLDER,
  mediaStorageReady,
  uploadMedia,
  deleteMedia,
  parseMediaUrl,
  isImageUrl,
  isVideoUrl,
} from "../utils/uploads.js";

// Every reply is { status, error, data } (see utils/respond.js).

const isDuplicateKey = (error) => error?.code === 11000;

const dbDown = (res, where, error) => {
  console.error(`${where}:`, error?.message ?? error);
  return fail(res, 503, "Couldn't reach the database. Try again in a moment.");
};

// POST /admin/login  { email, password } → data: { token, admin }
// Checks the password, then that the account is an admin. Only admins get a token.
export async function adminLogin(req, res) {
  const email = String(req.body?.email ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "");
  if (!email || !password) return fail(res, 400, "Enter your email and password.");

  let user;
  try {
    user = await User.findByEmail(email).select("+password");
  } catch (error) {
    return dbDown(res, "adminLogin", error);
  }

  // Same message for unknown email, wrong password and Google accounts (which have no password),
  // so the form doesn't reveal which accounts exist. comparePassword is false for Google accounts.
  const matches = user && (await user.comparePassword(password));
  if (!matches) return fail(res, 401, "That email and password don't match.");

  if (!user.isAdmin()) return fail(res, 403, "This account doesn't have admin access.");

  await user.recordLogin();
  const admin = user.toPublic();
  const token = jwt.sign({ sub: admin.id, email: admin.email, role: "admin" }, process.env.JWT_SECRET, { expiresIn: "12h" });
  return ok(res, { token, admin });
}

// GET /admin/me → data: { admin }. Used by the dashboard to check the stored token is still valid.
export function adminMe(req, res) {
  return ok(res, { admin: req.admin });
}

// ---- Categories ----

const withCount = (category, productCount) => ({ ...category.toJSON(), productCount });

// GET /admin/categories?page=1&limit=20 → data: { categories, pagination }
// A to Z. Each has productCount, so pages don't need to load every product to count them.
// The dashboard's category dropdowns ask for the largest page (limit=100).
export async function listCategories(req, res) {
  const page = readPage(req.query);
  try {
    const [categories, total] = await Promise.all([
      Category.find().sort({ name: 1, _id: 1 }).collation({ locale: "en" }).skip(page.skip).limit(page.limit),
      Category.countDocuments(),
    ]);
    // Count products only for the categories on this page.
    const counts = await Product.aggregate([
      { $match: { category: { $in: categories.map((c) => c._id) } } },
      { $group: { _id: "$category", count: { $sum: 1 } } },
    ]);
    const countOf = new Map(counts.map((c) => [String(c._id), c.count]));
    return ok(res, {
      categories: categories.map((c) => withCount(c, countOf.get(c.id) ?? 0)),
      pagination: pageInfo(page, total),
    });
  } catch (error) {
    return dbDown(res, "listCategories", error);
  }
}

// Checks a new or edited category. Returns { fields, error }.
// image / hoverImage: a URL from the photo picker, null to remove it, or left out to keep it as it is.
function readCategory(body) {
  const name = String(body?.name ?? "").trim();
  if (!name) return { error: "Give the category a name." };
  if (name.length > 60) return { error: "Keep the category name under 60 characters." };
  const slug = slugify(name);
  if (!slug) return { error: "Use letters or numbers in the category name." };

  const fields = { name, slug, description: String(body?.description ?? "").trim() || null };
  for (const key of ["image", "hoverImage"]) {
    if (!(key in (body ?? {}))) continue;
    const url = body[key] || null;
    if (url && !isImageUrl(url)) return { error: "Upload the photo with the photo picker, then save again." };
    fields[key] = url;
  }
  if (fields.image && fields.image === fields.hoverImage) return { error: "Use a different photo for the hover photo." };
  return { fields };
}

const photosOf = (category) => [category.image, category.hoverImage].filter(Boolean);

const duplicateCategory = (res, name) => fail(res, 409, `A category called “${name}” already exists.`);

// POST /admin/categories  { name, description?, image?, hoverImage? } → 201, data: { category }
export async function createCategory(req, res) {
  const { fields, error } = readCategory(req.body);
  if (error) return fail(res, 400, error);

  try {
    // Checked here and by the unique index on slug ("Rakhis" and "rakhis" share a slug):
    // the check gives the friendly answer, the index catches two saves at the same moment.
    if (await Category.exists({ slug: fields.slug })) return duplicateCategory(res, fields.name);
    const category = await Category.create(fields);
    return ok(res, { category: withCount(category, 0) }, 201);
  } catch (error) {
    if (isDuplicateKey(error)) return duplicateCategory(res, fields.name);
    return dbDown(res, "createCategory", error);
  }
}

// PUT /admin/categories/:id  { name, description?, image?, hoverImage? } → data: { category }
// Photos replaced or removed are deleted from Cloudinary after the save.
export async function updateCategory(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) return badId(res, "category");
  const { fields, error } = readCategory(req.body);
  if (error) return fail(res, 400, error);

  try {
    if (await Category.exists({ _id: { $ne: req.params.id }, slug: fields.slug })) return duplicateCategory(res, fields.name);
    const category = await Category.findById(req.params.id);
    if (!category) return badId(res, "category");

    const before = photosOf(category);
    category.set(fields);
    await category.save();

    const kept = new Set(photosOf(category));
    await deleteUnusedMedia(before.filter((url) => !kept.has(url)), { categoryId: category._id });
    const productCount = await Product.countDocuments({ category: category._id });
    return ok(res, { category: withCount(category, productCount) });
  } catch (error) {
    if (isDuplicateKey(error)) return duplicateCategory(res, fields.name);
    return dbDown(res, "updateCategory", error);
  }
}

// DELETE /admin/categories/:id → data: { id }. Only when no product is in it.
export async function deleteCategory(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) return badId(res, "category");
  try {
    const count = await Product.countDocuments({ category: req.params.id });
    if (count) {
      const one = count === 1;
      return fail(res, 409, `This category still has ${count} ${one ? "product" : "products"}. Move or delete ${one ? "it" : "them"} first.`);
    }
    const category = await Category.findByIdAndDelete(req.params.id);
    if (!category) return badId(res, "category");
    await deleteUnusedMedia(photosOf(category), { categoryId: category._id });
    return ok(res, { id: category.id });
  } catch (error) {
    return dbDown(res, "deleteCategory", error);
  }
}

// ---- Products ----

const badId = (res, what = "product") => fail(res, 404, `That ${what} no longer exists.`);
// data.problems says what's wrong with each form field, e.g. { price: "Enter a price above ₹0." }
const invalid = (res, problems) => fail(res, 400, "Check the highlighted fields.", { problems });

// Reads and checks the product fields sent by the dashboard form (used by create and update).
// Returns { fields, problems }; problems is empty when everything is fine.
function readProduct(b = {}) {
  const name = String(b.name ?? "").trim();
  const description = String(b.description ?? "").trim() || null;
  const categoryId = String(b.categoryId ?? "");
  const price = Number(b.price);
  const discountPercent = b.discountPercent === "" || b.discountPercent == null ? 0 : Number(b.discountPercent);
  const makeDays = b.makeDays === "" || b.makeDays == null ? NaN : Number(b.makeDays);
  const images = Array.isArray(b.images) ? b.images : [];
  const video = b.video || null;
  const details = (Array.isArray(b.details) ? b.details : []).map((d) => String(d ?? "").trim()).filter(Boolean);
  const badge = String(b.badge ?? "").trim() || null;
  const featured = b.featured === true;
  const isActive = b.isActive !== false; // shown in the shop unless switched off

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
  if (!Number.isInteger(makeDays) || makeDays < 1 || makeDays > MAX_MAKE_DAYS) {
    problems.makeDays = `Enter how many days it takes to make, from 1 to ${MAX_MAKE_DAYS}.`;
  }
  if (details.length > MAX_DETAILS) problems.details = `Add up to ${MAX_DETAILS} highlights.`;
  else if (details.some((d) => d.length > MAX_DETAIL_LENGTH)) problems.details = `Keep each highlight under ${MAX_DETAIL_LENGTH} characters.`;
  if (badge && badge.length > MAX_BADGE_LENGTH) problems.badge = `Keep the tag under ${MAX_BADGE_LENGTH} characters.`;
  if (images.length > MAX_FILES) problems.images = `Add up to ${MAX_FILES} photos.`;
  else if (new Set(images).size !== images.length) problems.images = "The same photo is in the list twice.";
  else if (!images.every(isImageUrl)) problems.images = "Upload photos with the photo picker, then save again.";
  if (video && !isVideoUrl(video)) problems.video = "Upload the video with the video picker, then save again.";

  const fields = {
    name,
    description,
    details,
    badge,
    featured,
    isActive,
    category: categoryId,
    price: Math.round(price * 100) / 100,
    discountPercent: Math.round(discountPercent * 100) / 100,
    makeDays,
    images,
    video,
  };
  return { fields, problems };
}

const categoryGone = (res) => invalid(res, { categoryId: "That category no longer exists." });

// Removes photos/videos from Cloudinary that a product or category no longer uses. Skips any that
// another product or category still points at (the sample catalogue shares some photos).
// Best effort: a leftover file costs a little storage, so failures are only logged.
async function deleteUnusedMedia(urls, { productId, categoryId } = {}) {
  for (const url of urls) {
    const media = parseMediaUrl(url);
    if (!media) continue;
    try {
      const inUse =
        (await Product.exists({ _id: { $ne: productId }, $or: [{ images: url }, { video: url }] })) ||
        (await Category.exists({ _id: { $ne: categoryId }, $or: [{ image: url }, { hoverImage: url }] }));
      if (!inUse && mediaStorageReady()) await deleteMedia(media);
    } catch (error) {
      console.error(`Couldn't remove ${url} from Cloudinary:`, error?.message ?? error);
    }
  }
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const STATUSES = ["all", "live", "hidden"];

// GET /admin/products?page=1&limit=20&q=peacock&category=<id>&status=all|live|hidden
// Most recently changed first.
// data: { products, pagination: { page, limit, total, totalPages, hasNextPage, hasPrevPage }, totals: { all, live } }
// pagination.total counts the products matching the filters; totals counts every product, for the page heading.
export async function listProducts(req, res) {
  const page = readPage(req.query);
  const q = String(req.query.q ?? "").trim().slice(0, 100);
  const category = String(req.query.category ?? "");
  const status = String(req.query.status ?? "all");
  if (category && !mongoose.isValidObjectId(category)) return fail(res, 400, "That category doesn't exist.");
  if (!STATUSES.includes(status)) return fail(res, 400, "Status must be all, live or hidden.");

  const filter = {};
  if (q) filter.name = { $regex: escapeRegex(q), $options: "i" };
  if (category) filter.category = category;
  if (status !== "all") filter.isActive = status === "live";

  try {
    const [products, matching, all, live] = await Promise.all([
      // _id breaks ties, so no product shows up on two pages.
      Product.find(filter).sort({ updatedAt: -1, _id: -1 }).skip(page.skip).limit(page.limit),
      Product.countDocuments(filter),
      Product.countDocuments(),
      Product.countDocuments({ isActive: true }),
    ]);
    return ok(res, { products, pagination: pageInfo(page, matching), totals: { all, live } });
  } catch (error) {
    return dbDown(res, "listProducts", error);
  }
}

// GET /admin/products/:id → data: { product }
export async function getProduct(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) return badId(res);
  try {
    const product = await Product.findById(req.params.id);
    return product ? ok(res, { product }) : badId(res);
  } catch (error) {
    return dbDown(res, "getProduct", error);
  }
}

// POST /admin/products  { name, categoryId, price, discountPercent, makeDays, description?, details?, badge?, featured?, isActive?, images?, video? }
// → 201, data: { product }
export async function createProduct(req, res) {
  const { fields, problems } = readProduct(req.body);
  if (Object.keys(problems).length) return invalid(res, problems);
  try {
    if (!(await Category.exists({ _id: fields.category }))) return categoryGone(res);
    const product = await Product.create({ ...fields, createdBy: req.admin.id });
    return ok(res, { product }, 201);
  } catch (error) {
    return dbDown(res, "createProduct", error);
  }
}

// PUT /admin/products/:id  same body as create → data: { product }. Replaces the product's details.
// Photos and video taken off the product are deleted from Cloudinary after the save.
export async function updateProduct(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) return badId(res);
  const { fields, problems } = readProduct(req.body);
  if (Object.keys(problems).length) return invalid(res, problems);
  try {
    const product = await Product.findById(req.params.id);
    if (!product) return badId(res);
    if (String(product.category) !== fields.category && !(await Category.exists({ _id: fields.category }))) return categoryGone(res);

    const before = [...product.images, product.video].filter(Boolean);
    product.set(fields);
    await product.save();

    const kept = new Set([...fields.images, fields.video].filter(Boolean));
    await deleteUnusedMedia(before.filter((url) => !kept.has(url)), { productId: product._id });
    return ok(res, { product });
  } catch (error) {
    return dbDown(res, "updateProduct", error);
  }
}

// PATCH /admin/products/:id/visibility  { isActive } → data: { product }. Show or hide in the shop.
export async function setProductVisibility(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) return badId(res);
  if (typeof req.body?.isActive !== "boolean") return fail(res, 400, "Say whether to show or hide it.");
  try {
    const product = await Product.findByIdAndUpdate(req.params.id, { isActive: req.body.isActive }, { returnDocument: "after" });
    return product ? ok(res, { product }) : badId(res);
  } catch (error) {
    return dbDown(res, "setProductVisibility", error);
  }
}

// DELETE /admin/products/:id → data: { id }. Removes the product and its photos and video.
export async function deleteProduct(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) return badId(res);
  try {
    const product = await Product.findByIdAndDelete(req.params.id);
    if (!product) return badId(res);
    await deleteUnusedMedia([...product.images, product.video].filter(Boolean), { productId: product._id });
    return ok(res, { id: product.id });
  } catch (error) {
    return dbDown(res, "deleteProduct", error);
  }
}

// ---- Uploads ----

const storageNotReady = (res) =>
  fail(res, 503, "Photo storage isn't set up on the server yet. Add the Cloudinary settings to server/.env.");

const uploadFailed = (res, where, error) => {
  console.error(`${where}:`, error?.message ?? error);
  return fail(res, 502, "The upload didn't go through. Check your connection and try again.");
};

// POST /admin/uploads?for=product|category  multipart field "images" (up to 6 files, 5 MB each, JPG/PNG/WebP)
// → 201, data: { files: [{ url, name, width, height }] }. Category photos go in their own Cloudinary folder.
export async function uploadImages(req, res) {
  const files = req.files ?? [];
  const purpose = String(req.query.for ?? "product");
  if (!["product", "category"].includes(purpose)) return fail(res, 400, "Upload photos for a product or a category.");
  if (!files.length) return fail(res, 400, "Choose at least one photo.");
  if (!mediaStorageReady()) return storageNotReady(res);

  const folder = purpose === "category" ? CATEGORY_FOLDER : MEDIA_FOLDER;
  const results = await Promise.allSettled(files.map((f) => uploadMedia(f.buffer, "image", { folder })));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) {
    // All or nothing: remove the ones that did upload so nothing is left behind.
    await Promise.allSettled(
      results.filter((r) => r.status === "fulfilled").map((r) => deleteMedia({ kind: "image", publicId: r.value.public_id })),
    );
    return uploadFailed(res, "uploadImages", failed.reason);
  }
  const saved = results.map(({ value: r }, i) => ({ url: r.secure_url, name: files[i].originalname, width: r.width, height: r.height }));
  return ok(res, { files: saved }, 201);
}

// POST /admin/uploads/video  multipart field "video" (one MP4/MOV/WebM file, up to 50 MB and 15 seconds)
// → 201, data: { file: { url, name, duration } }
export async function uploadVideo(req, res) {
  if (!req.file) return fail(res, 400, "Choose a video.");
  if (!mediaStorageReady()) return storageNotReady(res);

  let result;
  try {
    result = await uploadMedia(req.file.buffer, "video");
  } catch (error) {
    return uploadFailed(res, "uploadVideo", error);
  }
  // The dashboard checks the length first when the browser can read it; this is the real check.
  if (result.duration > MAX_VIDEO_SECONDS + 0.5) {
    await deleteMedia({ kind: "video", publicId: result.public_id }).catch(() => {});
    return fail(res, 400, `That video is ${Math.round(result.duration)} seconds long. Trim it to ${MAX_VIDEO_SECONDS} seconds or less.`);
  }
  return ok(res, { file: { url: result.secure_url, name: req.file.originalname, duration: result.duration } }, 201);
}

// DELETE /admin/uploads?url=<Cloudinary URL> → data: { url }. Removes a photo or video that was uploaded but not kept.
export async function deleteUpload(req, res) {
  const media = parseMediaUrl(req.query.url);
  if (!media) return fail(res, 400, "Unknown file.");
  if (!mediaStorageReady()) return storageNotReady(res);
  try {
    await deleteMedia(media);
  } catch (error) {
    console.error("deleteUpload:", error?.message ?? error);
    return fail(res, 502, "Couldn't remove that file right now.");
  }
  return ok(res, { url: req.query.url });
}
