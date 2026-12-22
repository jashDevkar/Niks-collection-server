import express from "express";
import authRouter from "./routes/auth.route.js";
import adminRouter from "./routes/admin.route.js";
import shopRouter from "./routes/shop.route.js";
import dotenv from 'dotenv';
import cors from "cors";
import { connectMongo } from "./config/mongo.js";
import { ok, fail } from "./utils/respond.js";


dotenv.config();

const app = express();

const port = process.env.PORT ?? 8000;
// On the AWS server HOST=127.0.0.1, so only nginx (on the same machine) can reach it.
// Left unset (locally) it listens on every address, as before.
const host = process.env.HOST || "0.0.0.0";


app.use(cors({
  origin: "*",
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  credentials: true, 
}));







app.use(express.json());
app.use(authRouter)
app.use("/admin", adminRouter);
app.use("/shop", shopRouter);

// Product photos and videos are stored on Cloudinary (utils/uploads.js), so nothing is served from disk.





app.get("/", (_req, res) => ok(res, { message: "Niks-Collection server is spinning up" }));

// Unknown address: answer in the same { status, error, data } shape as everything else.
app.use((_req, res) => fail(res, 404, "There's nothing at this address."));

// Anything that slipped through: broken JSON in a request, or a bug. Never Express's HTML page.
app.use((err, _req, res, _next) => {
  if (err?.type === "entity.parse.failed") return fail(res, 400, "The request body isn't valid JSON.");
  if (err?.type === "entity.too.large") return fail(res, 413, "The request is too large.");
  console.error("Unhandled error:", err);
  return fail(res, 500, "Something went wrong on the server. Try again.");
});





// Connect to MongoDB first so no request is served without a database.
try {
  await connectMongo();
} catch (error) {
  console.error("Couldn't connect to MongoDB:", error.message);
  process.exit(1);
}

app.listen(port, host, () => {
  console.log(`🚀 Server is listening on ${host}:${port}`);
});
