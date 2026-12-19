import crypto from "crypto";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";

const ROLES = ["user", "admin"];
const AUTH_PROVIDERS = ["email", "google"];
const OTP_TTL_MS = 5 * 60 * 1000;

const hashOtp = (code) => crypto.createHash("sha256").update(String(code)).digest("hex");

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address"],
    },
    authProvider: { type: String, enum: AUTH_PROVIDERS, default: "email", required: true },
    // bcrypt hash; email accounts only. Never returned by queries unless asked for with .select("+password").
    password: {
      type: String,
      select: false,
      required: [function () { return this.authProvider === "email"; }, "Password is required"],
    },
    // Google's stable account id (the "sub" claim of its ID token); google accounts only.
    // sparse: the unique rule ignores email accounts, which have no googleId.
    googleId: {
      type: String,
      unique: true,
      sparse: true,
      required: [function () { return this.authProvider === "google"; }, "Google account id is required"],
    },
    // Profile photo URL (Google provides one).
    avatar: { type: String, trim: true },
    role: { type: String, enum: ROLES, default: "user", index: true },
    emailVerified: { type: Boolean, default: false },
    // Set on every successful sign-in. null until the first one.
    lastLoginAt: { type: Date, default: null },
    // The pending email-verification code.
    // Stored hashed; one active code per user.
    otp: {
      type: new mongoose.Schema(
        {
          codeHash: { type: String, required: true },
          expiresAt: { type: Date, required: true },
          used: { type: Boolean, default: false },
        },
        { _id: false }
      ),
      select: false,
    },
  },
  {
    timestamps: true, // createdAt = when the account was created; updatedAt = last profile change
    toJSON: {
      // Shape sent to clients: { id, name, email, authProvider, avatar, role, emailVerified, lastLoginAt, createdAt, updatedAt }
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.password;
        delete ret.otp;
        delete ret.googleId;
        return ret;
      },
    },
  }
);

userSchema.pre("validate", function () {
  if (this.authProvider === "google") this.emailVerified = true;
});

userSchema.pre("save", async function () {
  if (this.isModified("password") && this.password) this.password = await bcrypt.hash(this.password, 10);
});

userSchema.methods.usesPassword = function () {
  return this.authProvider === "email";
};

userSchema.methods.comparePassword = async function (plain) {
  if (!this.usesPassword() || !this.password) return false;
  return bcrypt.compare(String(plain), this.password);
};


userSchema.methods.recordLogin = async function () {
  this.lastLoginAt = new Date();
  await this.constructor.updateOne({ _id: this._id }, { $set: { lastLoginAt: this.lastLoginAt } }, { timestamps: false });
};

userSchema.methods.issueOtp = function () {
  const code = crypto.randomInt(100000, 1000000).toString();
  this.otp = { codeHash: hashOtp(code), expiresAt: new Date(Date.now() + OTP_TTL_MS), used: false };
  return code;
};


userSchema.methods.verifyOtp = function (code) {
  const otp = this.otp;
  if (!otp || otp.used || otp.codeHash !== hashOtp(code)) return "invalid";
  if (otp.expiresAt < new Date()) return "expired";
  otp.used = true;
  this.emailVerified = true;
  return "ok";
};

userSchema.methods.isAdmin = function () {
  return this.role === "admin";
};

userSchema.statics.findByEmail = function (email) {
  return this.findOne({ email: String(email ?? "").trim().toLowerCase() });
};


userSchema.methods.toPublic = function () {
  return { id: this._id.toString(), name: this.name, email: this.email };
};

const User = mongoose.models.User || mongoose.model("User", userSchema);
export default User;
export { ROLES, AUTH_PROVIDERS };
