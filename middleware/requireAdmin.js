import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../models/User.js";

// Allows the request through only for a valid admin token whose user is still an admin.
// Token comes from the "Authorization: Bearer <token>" header (issued by POST /admin/login).
export default async function requireAdmin(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: "Log in as an admin to continue." });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ message: "Your admin session has expired. Log in again." });
  }
  if (payload?.role !== "admin" || !payload?.sub) {
    return res.status(403).json({ message: "This account doesn't have admin access." });
  }

  // Re-check the database so removing someone's admin role takes effect immediately.
  if (!mongoose.isValidObjectId(payload.sub)) {
    return res.status(403).json({ message: "This account doesn't have admin access." });
  }
  let user;
  try {
    user = await User.findById(payload.sub).select("email role");
  } catch (error) {
    console.error("requireAdmin db error:", error.message);
    return res.status(503).json({ message: "Couldn't reach the database. Try again in a moment." });
  }
  if (!user?.isAdmin()) {
    return res.status(403).json({ message: "This account doesn't have admin access." });
  }

  req.admin = { id: user._id.toString(), email: user.email };
  next();
}
