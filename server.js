import express from "express";
import authRouter from "./routes/auth.route.js";
import adminRouter from "./routes/admin.route.js";
import { UPLOAD_DIR, PUBLIC_PREFIX } from "./utils/uploads.js";
import dotenv from 'dotenv';
import cors from "cors";
import { connectMongo } from "./config/mongo.js";


dotenv.config();

const app = express();

const port = process.env.PORT ?? 8000;


app.use(cors({
  origin: "*",
  methods: ["GET", "POST", "PUT", "DELETE"],
  credentials: true, 
}));







app.use(express.json());
app.use(authRouter)
app.use("/admin", adminRouter);

// Uploaded product photos (temporary local storage until we move to cloud storage).
app.use(PUBLIC_PREFIX, express.static(UPLOAD_DIR, { maxAge: "7d" }));





app.get("/",(req,res)=>{


  res.send("Niks-Collection server is spinning up");
})





// Connect to MongoDB first so no request is served without a database.
try {
  await connectMongo();
} catch (error) {
  console.error("Couldn't connect to MongoDB:", error.message);
  process.exit(1);
}

app.listen(port, () => {
  console.log(`🚀 Server is listening on port ${port}`);
});
