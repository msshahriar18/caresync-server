import express from "express";
import cors from "cors";
import "dotenv/config";
import { connectDB } from "./db.js";
import { errorHandler, notFound } from "./middlewares/error.js";
import doctorsRouter from "./routes/doctors.js";
import slotsRouter from "./routes/slots.js";
import appointmentsRouter from "./routes/appointments.js";
import reviewsRouter from "./routes/reviews.js";
import usersRouter from "./routes/users.js";
import adminRouter from "./routes/admin.js";
import analyticsRouter from "./routes/analytics.js";
import paymentsRouter from "./routes/payments.js";
import aiRouter from "./routes/ai.js";
import miscRouter from "./routes/misc.js";

const app = express();
const port = process.env.PORT || 5001;

const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",")
  .map((url) => url.trim());

app.use(cors({ origin: allowedOrigins, credentials: true }));

// sslcommerz posts its callbacks as a form, the rest of the api speaks json
app.use(express.urlencoded({ extended: true }));
app.use(express.json({ limit: "1mb" }));

// the health check sits above the database middleware so it answers even if mongo is down
app.get("/", (req, res) => {
  res.send("CareSync server is running");
});

// make sure mongo is connected before any route runs
app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    next(err);
  }
});

app.use("/api", doctorsRouter);
app.use("/api", slotsRouter);
app.use("/api", appointmentsRouter);
app.use("/api", reviewsRouter);
app.use("/api", usersRouter);
app.use("/api", adminRouter);
app.use("/api", analyticsRouter);
app.use("/api", paymentsRouter);
app.use("/api", aiRouter);
app.use("/api", miscRouter);

app.use(notFound);
app.use(errorHandler);

if (!process.env.VERCEL) {
  app.listen(port, () => {
    console.log(`CareSync server listening on port ${port}`);
  });
}

export default app;
