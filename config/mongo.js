import mongoose from "mongoose";

export async function connectMongo() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is missing from .env");

  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
  console.log(`🍃 Connected to MongoDB (${mongoose.connection.name})`);
  await syncIndexes();
  return mongoose.connection;
}

// Make the database's indexes match the models: create new ones, drop ones for fields that were
// removed. Without this, removing a unique field (e.g. Product.slug) leaves its index behind and
// every save after the first fails as a "duplicate". A failure here is logged, not fatal.
async function syncIndexes() {
  for (const model of Object.values(mongoose.models)) {
    try {
      const dropped = await model.syncIndexes();
      if (dropped.length) console.log(`🍃 ${model.modelName}: removed old indexes ${dropped.join(", ")}`);
    } catch (error) {
      console.warn(`🍃 ${model.modelName}: couldn't update indexes: ${error.message}`);
    }
  }
}

export function disconnectMongo() {
  return mongoose.disconnect();
}
