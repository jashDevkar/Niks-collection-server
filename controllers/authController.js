import jwt from "jsonwebtoken";
import mongoose from "mongoose";

import User from "../models/User.js";
import { sendVerificationEmail } from "../utils/email.js";

const signToken = (user) => jwt.sign({ user: user.toPublic() }, process.env.JWT_SECRET, { expiresIn: "30d" });
const validId = (id) => typeof id === "string" && mongoose.isValidObjectId(id);

// GET /verify-user: checks the token sent in the "token" header.
export async function verifyUser(req, res) {
  try {
    const { token } = req.headers;
    if (!token) return res.status(401).json({ message: "No token provided" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return res.status(200).json({ message: "user logged in", user: decoded });
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}

// POST /login  { email, password }
// 200 { token, user } when verified; 300 { user } when the email still needs verifying.
export async function loginController(req, res) {
  try {
    const { email, password } = req.body ?? {};
    if (!email || !password) return res.status(400).json({ message: "All fields are required" });

    const user = await User.findByEmail(email).select("+password");
    // An account created with Google has no password. Until Google sign-in is added,
    // email/password attempts on it get the same answer as an unknown email.
    if (!user || !user.usesPassword()) return res.status(404).json({ message: "User not found" });

    if (!(await user.comparePassword(password))) {
      return res.status(401).json({ message: "Invalid credentials" });
    }

    if (!user.emailVerified) {
      return res.status(300).json({ message: "Verify email", user: user.toPublic() });
    }

    await user.recordLogin();
    return res.status(200).json({ message: "Login successful", token: signToken(user), user: user.toPublic() });
  } catch (error) {
    console.error("loginController error:", error);
    return res.status(500).json({ message: "Server error" });
  }
}

// POST /getTokenAndUserData  { userId }
export async function getTokenAndUserData(req, res) {
  try {
    const { userId } = req.body ?? {};
    if (!validId(userId)) return res.status(404).json({ message: "User not found" });

    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    return res.status(200).json({ message: "Login successful", token: signToken(user), user: user.toPublic() });
  } catch (error) {
    console.error("getTokenAndUserData error:", error);
    return res.status(500).json({ message: "Something went wrong" });
  }
}

// POST /signup  { name, email, password } → 201 { userId }, and emails a verification code.
export async function signupController(req, res) {
  try {
    const { name, email, password } = req.body ?? {};
    if (!name || !email || !password) return res.status(400).json({ message: "All fields are required" });

    if (await User.exists({ email: String(email).trim().toLowerCase() })) {
      return res.status(409).json({ message: "User already exists" });
    }

    const user = new User({ name, email, password, authProvider: "email" }); // password is hashed on save
    const otp = user.issueOtp();
    await user.save();

    await sendVerificationEmail(user.email, otp);

    return res.status(201).json({
      message: "User registered. Please verify OTP sent to your email.",
      userId: user._id.toString(),
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ message: "User already exists" });
    if (error instanceof mongoose.Error.ValidationError) {
      const first = Object.values(error.errors)[0];
      return res.status(400).json({ message: first?.message ?? "Check your details and try again" });
    }
    console.error("signupController error:", error);
    return res.status(500).json({ message: "Server error" });
  }
}

// POST /verify-otp  { userId, otp } → 200 { token }
export async function verifyOtpController(req, res) {
  try {
    const { userId, otp } = req.body ?? {};
    if (!userId || !otp) return res.status(400).json({ message: "User ID and OTP are required" });
    if (!validId(userId)) return res.status(400).json({ message: "Invalid or expired OTP" });

    const user = await User.findById(userId).select("+otp");
    if (!user || !user.usesPassword()) return res.status(400).json({ message: "Invalid or expired OTP" });

    const result = user.verifyOtp(otp);
    if (result === "invalid") return res.status(400).json({ message: "Invalid or expired OTP" });
    if (result === "expired") return res.status(400).json({ message: "OTP has expired" });

    await user.save();
    // Verifying the code signs the user in, so it counts as a login.
    await user.recordLogin();
    return res.status(200).json({ message: "OTP verified successfully", token: signToken(user) });
  } catch (error) {
    console.error("verifyOtpController error:", error);
    return res.status(500).json({ message: "Server error" });
  }
}

// POST /resend-otp  { userId } → emails a new code.
export async function resendOtp(req, res) {
  try {
    const { userId } = req.body ?? {};
    if (!userId) return res.status(400).json({ message: "User id is required" });
    if (!validId(userId)) return res.status(404).json({ message: "User not found" });

    const user = await User.findById(userId);
    // Google accounts never get email codes.
    if (!user || !user.usesPassword()) return res.status(404).json({ message: "User not found" });

    const otp = user.issueOtp();
    await user.save();
    await sendVerificationEmail(user.email, otp);

    return res.status(200).json({ message: "Otp has been sended on the email" });
  } catch (error) {
    console.error("resendOtp error:", error);
    return res.status(500).json({ message: "Server error" });
  }
}
