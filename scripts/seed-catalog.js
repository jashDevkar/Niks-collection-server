// Copies the sample shop (frontend/src/data/catalog.js) into the database, with its photos
// uploaded to Cloudinary.
//   npm run seed:catalog
// Safe to run again: photos already on Cloudinary are reused, and categories and products are
// updated in place (matched by category slug and product name) rather than duplicated.
// Refuses a local database unless you pass --allow-local.
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import dotenv from "dotenv";
import { connectMongo, disconnectMongo } from "../config/mongo.js";
import Category from "../models/Category.js";
import Product from "../models/Product.js";
import User from "../models/User.js";
import { mediaStorageReady, uploadMedia, parseMediaUrl } from "../utils/uploads.js";

dotenv.config();

const here = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND = path.resolve(here, "../../frontend");
const allowLocal = process.argv.includes("--allow-local");

function databaseHost(uri = "") {
  const m = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/.exec(uri);
  return m ? m[1] : "(unknown)";
}

// "/images/products/om-pearl-rakhi.jpg" → its file in frontend/public, and a stable Cloudinary name.
const photoFile = (src) => path.join(FRONTEND, "public", src);
const photoId = (src) => `catalog-${path.basename(src, path.extname(src))}`;

async function main() {
  const host = databaseHost(process.env.MONGODB_URI);
  if (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) && !allowLocal) {
    throw new Error(`MONGODB_URI points at a local database (${host}). Put the cloud URL in server/.env (and save it), or pass --allow-local.`);
  }
  if (!mediaStorageReady()) {
    throw new Error("Cloudinary isn't set up: add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET to server/.env.");
  }

  const { categories, products } = await import(pathToFileURL(path.join(FRONTEND, "src/data/catalog.js")).href);
  console.log(`Copying ${categories.length} categories and ${products.length} products to ${host}`);

  // 1. Photos → Cloudinary (each file once, even if several products or categories use it).
  const sources = [
    ...new Set([...categories.flatMap((c) => [c.image, c.hoverImage]), ...products.flatMap((p) => p.images)].filter(Boolean)),
  ];
  const urlFor = new Map();
  let reused = 0;
  for (const [i, src] of sources.entries()) {
    const result = await uploadMedia(photoFile(src), "image", { public_id: photoId(src), overwrite: false });
    if (!parseMediaUrl(result.secure_url)) throw new Error(`Unexpected Cloudinary URL for ${src}: ${result.secure_url}`);
    if (result.existing) reused++;
    urlFor.set(src, result.secure_url);
    process.stdout.write(`\r  Photos: ${i + 1}/${sources.length}`);
  }
  console.log(` (${sources.length - reused} uploaded, ${reused} already there)`);

  // 2. Database.
  await connectMongo();
  const admin = process.env.ADMIN_EMAIL ? await User.findByEmail(process.env.ADMIN_EMAIL) : null;

  const categoryId = new Map();
  for (const c of categories) {
    const doc = await Category.findOneAndUpdate(
      { slug: c.slug },
      { name: c.name, slug: c.slug, description: c.blurb, image: urlFor.get(c.image) ?? null, hoverImage: urlFor.get(c.hoverImage) ?? null },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true },
    );
    categoryId.set(c.slug, doc._id);
  }
  console.log(`  Categories: ${categories.length} saved`);

  let created = 0;
  for (const p of products) {
    // The catalogue lists the selling price and the price before discount (mrp);
    // the database keeps the full price and the discount, so convert.
    const fullPrice = p.mrp ?? p.price;
    const discountPercent = p.mrp ? Math.round((1 - p.price / p.mrp) * 10000) / 100 : 0;
    const fields = {
      name: p.name,
      description: p.description,
      details: p.details ?? [],
      badge: p.badge ?? null,
      featured: Boolean(p.featured),
      category: categoryId.get(p.category),
      price: fullPrice,
      discountPercent,
      makeDays: p.makeDays,
      images: p.images.map((src) => urlFor.get(src)),
      isActive: true,
      ...(admin && { createdBy: admin._id }),
    };
    if (!fields.category) throw new Error(`${p.name}: unknown category "${p.category}"`);

    // video is left alone, so a clip added later from the dashboard survives a re-run.
    const before = await Product.exists({ name: p.name });
    const doc = await Product.findOneAndUpdate({ name: p.name }, { $set: fields }, { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true });
    if (!before) created++;
    if (doc.sellingPrice !== p.price) console.warn(`  ! ${p.name}: sells for ₹${doc.sellingPrice}, the sample shop shows ₹${p.price}`);
  }
  console.log(`  Products: ${created} added, ${products.length - created} updated`);
}

try {
  await main();
  console.log("Done.");
} catch (error) {
  console.error(`\nCouldn't copy the catalogue: ${error.message}`);
  process.exitCode = 1;
} finally {
  await disconnectMongo().catch(() => {});
}
