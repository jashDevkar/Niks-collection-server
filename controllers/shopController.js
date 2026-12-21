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
