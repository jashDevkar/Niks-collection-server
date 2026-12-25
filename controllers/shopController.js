import mongoose from "mongoose";
import Category from "../models/Category.js";
import Product from "../models/Product.js";
import { ok, fail } from "../utils/respond.js";
import { readPage, pageInfo } from "../utils/paginate.js";

// Public endpoints for the shop (no login). Only things a customer may see: live products.

// GET /shop/categories?page=1&limit=20 → data: { categories, pagination }
// Categories with at least one product in the shop, A to Z. Each has:
//   productCount  how many of its products are in the shop
//   image         its tile photo, or, until one is uploaded, the cover photo of its newest product
//   hoverImage    its hover photo, or another product's cover photo, or null
export async function listShopCategories(req, res) {
  const page = readPage(req.query);
  try {
    const live = await Product.aggregate([
      { $match: { isActive: true } },
      { $sort: { updatedAt: -1, _id: -1 } },
      {
        $group: {
          _id: "$category",
          count: { $sum: 1 },
          covers: { $push: { $arrayElemAt: ["$images", 0] } },
        },
      },
      { $project: { count: 1, covers: { $slice: [{ $filter: { input: "$covers", cond: { $ne: ["$$this", null] } } }, 2] } } },
    ]);
    const byCategory = new Map(live.map((c) => [String(c._id), c]));

    const filter = { _id: { $in: live.map((c) => c._id) } };
    const [categories, total] = await Promise.all([
      Category.find(filter).sort({ name: 1, _id: 1 }).collation({ locale: "en" }).skip(page.skip).limit(page.limit),
      Category.countDocuments(filter),
    ]);

    const shown = categories.map((c) => {
      const { count, covers } = byCategory.get(c.id);
      const image = c.image ?? covers[0] ?? null;
      return {
        id: c.id,
        name: c.name,
        slug: c.slug,
        description: c.description ?? null,
        image,
        hoverImage: c.hoverImage ?? covers.find((url) => url !== image) ?? null,
        productCount: count,
      };
    });
    return ok(res, { categories: shown, pagination: pageInfo(page, total) });
  } catch (error) {
    console.error("listShopCategories:", error?.message ?? error);
    return fail(res, 503, "Couldn't load the collections right now. Try again in a moment.");
  }
}

// ---- Products ----

// What a customer sees of a product. price is what they pay; mrp is the price before the
// discount (null when there's no discount), the way the shop pages show prices.
function toShopProduct(p, category) {
  const discount = p.discountPercent ?? 0;
  const selling = Math.round(p.price * (1 - discount / 100));
  return {
    id: String(p._id),
    name: p.name,
    description: p.description ?? "",
    details: p.details ?? [],
    badge: p.badge ?? null,
    featured: Boolean(p.featured),
    category: category ? { id: String(category._id), slug: category.slug, name: category.name } : null,
    price: selling,
    mrp: discount > 0 ? p.price : null,
    discountPercent: discount,
    makeDays: p.makeDays,
    images: p.images ?? [],
    video: p.video ?? null,
  };
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The price a customer pays, worked out inside MongoDB so filters and sorting can use it.
const SELLING_PRICE = { $round: [{ $multiply: ["$price", { $subtract: [1, { $divide: [{ $ifNull: ["$discountPercent", 0] }, 100] }] }] }, 0] };
const PRICE_BANDS = {
  under500: { $lt: 500 },
  "500to1000": { $gte: 500, $lte: 1000 },
  over1000: { $gt: 1000 },
};
const SORTS = {
  featured: { featured: -1, updatedAt: -1, _id: -1 },
  newest: { createdAt: -1, _id: -1 },
  "price-asc": { selling: 1, _id: 1 },
  "price-desc": { selling: -1, _id: -1 },
};
const MAX_IDS = 100;

// GET /shop/products?page=1&limit=20&category=<slug>&q=<text>&price=under500|500to1000|over1000
//                   &sort=featured|newest|price-asc|price-desc&ids=<id>,<id>
// Products in the shop only. data: { products, pagination, category }
//   category  { id, slug, name, description } when ?category= names a collection (null otherwise,
//             or when no collection has that slug)
//   ids       only these products (the cart and the saved list), up to 100
export async function listShopProducts(req, res) {
  const page = readPage(req.query);
  const slug = String(req.query.category ?? "").trim().toLowerCase();
  const q = String(req.query.q ?? "").trim().slice(0, 100);
  const price = String(req.query.price ?? "any");
  const sort = String(req.query.sort ?? "featured");
  const ids = req.query.ids === undefined ? null : String(req.query.ids).split(",").map((s) => s.trim()).filter(Boolean);

  if (price !== "any" && !PRICE_BANDS[price]) return fail(res, 400, "Price must be any, under500, 500to1000 or over1000.");
  if (!SORTS[sort]) return fail(res, 400, "Sort must be featured, newest, price-asc or price-desc.");
  if (ids && ids.length > MAX_IDS) return fail(res, 400, `Ask for up to ${MAX_IDS} products at a time.`);

  try {
    const match = { isActive: true };
    let category = null;
    if (slug) {
      category = await Category.findOne({ slug });
      if (!category) return ok(res, { products: [], pagination: pageInfo(page, 0), category: null });
      match.category = category._id;
    }
    if (ids) match._id = { $in: ids.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)) };
    if (q) {
      const text = { $regex: escapeRegex(q), $options: "i" };
      const namedCategories = await Category.find({ name: text }).select("_id");
      match.$or = [{ name: text }, { description: text }, { category: { $in: namedCategories.map((c) => c._id) } }];
    }

    const [result] = await Product.aggregate([
      { $match: match },
      { $addFields: { selling: SELLING_PRICE } },
      ...(price !== "any" ? [{ $match: { selling: PRICE_BANDS[price] } }] : []),
      {
        $facet: {
          items: [{ $sort: SORTS[sort] }, { $skip: page.skip }, { $limit: page.limit }],
          total: [{ $count: "n" }],
        },
      },
    ]);
    const items = result.items;
    const categories = await Category.find({ _id: { $in: [...new Set(items.map((p) => String(p.category)))] } });
    const categoryOf = new Map(categories.map((c) => [c.id, c]));

    return ok(res, {
      products: items.map((p) => toShopProduct(p, categoryOf.get(String(p.category)))),
      pagination: pageInfo(page, result.total[0]?.n ?? 0),
      category: category && { id: category.id, slug: category.slug, name: category.name, description: category.description ?? null },
    });
  } catch (error) {
    console.error("listShopProducts:", error?.message ?? error);
    return fail(res, 503, "Couldn't load the products right now. Try again in a moment.");
  }
}

// GET /shop/products/:id → data: { product, related }
// related: up to 5 other products from the same collection, featured first.
// A hidden or deleted product answers 404, like one that never existed.
export async function getShopProduct(req, res) {
  const notFound = () => fail(res, 404, "This piece isn't in the shop any more.");
  if (!mongoose.isValidObjectId(req.params.id)) return notFound();
  try {
    const product = await Product.findOne({ _id: req.params.id, isActive: true }).lean();
    if (!product) return notFound();
    const [category, related] = await Promise.all([
      Category.findById(product.category),
      Product.find({ category: product.category, isActive: true, _id: { $ne: product._id } })
        .sort({ featured: -1, updatedAt: -1, _id: -1 })
        .limit(5)
        .lean(),
    ]);
    return ok(res, {
      product: toShopProduct(product, category),
      related: related.map((p) => toShopProduct(p, category)),
    });
  } catch (error) {
    console.error("getShopProduct:", error?.message ?? error);
    return fail(res, 503, "Couldn't load this piece right now. Try again in a moment.");
  }
}
