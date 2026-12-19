// Creates (or updates) the admin account in MongoDB.
//   npm run seed:admin
// Uses ADMIN_EMAIL / ADMIN_PASSWORD from .env if set; otherwise a temporary email
// and a generated password, which is printed once.
import crypto from "crypto";
import dotenv from "dotenv";
import { connectMongo, disconnectMongo } from "../config/mongo.js";
import User from "../models/User.js";

dotenv.config();

const email = (process.env.ADMIN_EMAIL || "admin@nikscollection.test").trim().toLowerCase();
const generated = !process.env.ADMIN_PASSWORD;
const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString("base64url");

try {
  await connectMongo();

  let user = await User.findByEmail(email);
  const existed = Boolean(user);
  if (user && !user.usesPassword()) {
    throw new Error(`${email} is a ${user.authProvider} account, which can't have a password. Use a different ADMIN_EMAIL.`);
  }
  if (!user) user = new User({ name: "Admin", email });
  user.password = password; // hashed on save
  user.role = "admin";
  user.emailVerified = true;
  await user.save();

  console.log(`${existed ? "Updated" : "Created"} admin account`);
  console.log(`  email:    ${email}`);
  console.log(`  password: ${generated ? password + "   (generated; save it now, it is not stored in plain text)" : "(from ADMIN_PASSWORD)"}`);
} catch (error) {
  console.error("Couldn't create the admin account:", error.message);
  process.exitCode = 1;
} finally {
  await disconnectMongo();
}
