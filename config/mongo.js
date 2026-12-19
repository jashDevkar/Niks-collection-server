import mongoose from "mongoose";

export async function connectMongo() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is missing from .env");

  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
  console.log(`🍃 Connected to MongoDB (${mongoose.connection.name})`);
  return mongoose.connection;
}

export function disconnectMongo() {
  return mongoose.disconnect();
}
