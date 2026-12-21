import jwt from "jsonwebtoken";
import mongoose from "mongoose";

import User from "../models/User.js";
import { sendVerificationEmail } from "../utils/email.js";
import { ok, fail } from "../utils/respond.js";

// Every reply is { status, error, data } (see utils/respond.js).

const signToken = (user) => jwt.sign({ user: user.toPublic() }, process.env.JWT_SECRET, { expiresIn: "30d" });
const validId = (id) => typeof id === "string" && mongoose.isValidObjectId(id);
const isProduction = process.env.NODE_ENV === "production";

// Emails a verification code. Returns { sent, notConfigured }.
// When email isn't set up and this isn't production, the code is printed in the server
// terminal so signup can still be tested locally.
async function deliverCode(user, code) {
  const result = await sendVerificationEmail(user.email, code);
  if (result.success) return { sent: true };
  console.error(`Couldn't email the verification code to ${user.email}: ${result.error}`);
  if (result.notConfigured && !isProduction) {
    console.warn(`\n  [dev only] Verification code for ${user.email}: ${code}  (valid for 5 minutes)\n`);
  }
  return { sent: false, notConfigured: Boolean(result.notConfigured) };
}

const notSentMessage = (delivery) =>
  delivery.notConfigured && !isProduction
    ? "Email isn't set up on this server yet. The code is printed in the server terminal."
    : "We couldn't send the code email right now. Try Resend in a minute.";

// GET /verify-user: checks the token sent in the "token" header → data: { user }
export async function verifyUser(req, res) {
  try {
    const { token } = req.headers;
    if (!token) return fail(res, 401, "No token provided");

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return ok(res, { user: decoded });
  } catch {
    return fail(res, 401, "Invalid or expired token");
  }
}

// POST /login  { email, password }
// 200 data: { token, user } when verified; 300 with data: { user } when the email still needs verifying.
export async function loginController(req, res) {
  try {
    const { email, password } = req.body ?? {};
    if (!email || !password) return fail(res, 400, "All fields are required");

    const user = await User.findByEmail(email).select("+password");
    // An account created with Google has no password. Until Google sign-in is added,
    // email/password attempts on it get the same answer as an unknown email.
    if (!user || !user.usesPassword()) return fail(res, 404, "User not found");

    if (!(await user.comparePassword(password))) {
      return fail(res, 401, "Invalid credentials");
    }

    if (!user.emailVerified) {
      return fail(res, 300, "Verify your email to continue.", { user: user.toPublic() });
    }

    await user.recordLogin();
    return ok(res, { token: signToken(user), user: user.toPublic() });
  } catch (error) {
    console.error("loginController error:", error);
    return fail(res, 500, "Server error");
  }
}

// POST /getTokenAndUserData  { userId } → data: { token, user }
export async function getTokenAndUserData(req, res) {
  try {
    const { userId } = req.body ?? {};
    if (!validId(userId)) return fail(res, 404, "User not found");

    const user = await User.findById(userId);
    if (!user) return fail(res, 404, "User not found");

    return ok(res, { token: signToken(user), user: user.toPublic() });
  } catch (error) {
    console.error("getTokenAndUserData error:", error);
    return fail(res, 500, "Something went wrong");
  }
}

// POST /signup  { name, email, password } → 201, data: { userId, emailSent, message }, and emails a verification code.
export async function signupController(req, res) {
  try {
    const { name, email, password } = req.body ?? {};
    if (!name || !email || !password) return fail(res, 400, "All fields are required");

    if (await User.exists({ email: String(email).trim().toLowerCase() })) {
      return fail(res, 409, "User already exists");
    }

    const user = new User({ name, email, password, authProvider: "email" }); // password is hashed on save
    const otp = user.issueOtp();
    await user.save();

    // The account exists either way; if the email fails, the code page offers Resend.
    const delivery = await deliverCode(user, otp);

    return ok(
      res,
      {
        userId: user._id.toString(),
        emailSent: delivery.sent,
        message: delivery.sent ? "We've sent a 6-digit code to your email." : notSentMessage(delivery),
      },
      201,
    );
  } catch (error) {
    if (error?.code === 11000) return fail(res, 409, "User already exists");
    if (error instanceof mongoose.Error.ValidationError) {
      const first = Object.values(error.errors)[0];
      return fail(res, 400, first?.message ?? "Check your details and try again");
    }
    console.error("signupController error:", error);
    return fail(res, 500, "Server error");
  }
}

// POST /verify-otp  { userId, otp } → data: { token }
export async function verifyOtpController(req, res) {
  try {
    const { userId, otp } = req.body ?? {};
    if (!userId || !otp) return fail(res, 400, "User ID and OTP are required");
    if (!validId(userId)) return fail(res, 400, "Invalid or expired OTP");

    const user = await User.findById(userId).select("+otp");
    if (!user || !user.usesPassword()) return fail(res, 400, "Invalid or expired OTP");

    const result = user.verifyOtp(otp);
    if (result === "invalid") return fail(res, 400, "Invalid or expired OTP");
    if (result === "expired") return fail(res, 400, "OTP has expired");

    await user.save();
    // Verifying the code signs the user in, so it counts as a login.
    await user.recordLogin();
    return ok(res, { token: signToken(user) });
  } catch (error) {
    console.error("verifyOtpController error:", error);
    return fail(res, 500, "Server error");
  }
}

// POST /resend-otp  { userId } → emails a new code.
export async function resendOtp(req, res) {
  try {
    const { userId } = req.body ?? {};
    if (!userId) return fail(res, 400, "User id is required");
    if (!validId(userId)) return fail(res, 404, "User not found");

    const user = await User.findById(userId);
    // Google accounts never get email codes.
    if (!user || !user.usesPassword()) return fail(res, 404, "User not found");

    const otp = user.issueOtp();
    await user.save();
    const delivery = await deliverCode(user, otp);
    if (!delivery.sent) return fail(res, 502, notSentMessage(delivery));

    return ok(res, { message: "We've sent a new code to your email." });
  } catch (error) {
    console.error("resendOtp error:", error);
    return fail(res, 500, "Server error");
  }
}
