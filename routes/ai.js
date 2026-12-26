import { Router } from "express";
import { doctors } from "../db.js";
import { verifyToken } from "../middlewares/auth.js";
import { ApiError, asyncHandler } from "../middlewares/error.js";
import { DISCLAIMER, askAssistant } from "../lib/ai.js";
import { lookupDoctorAccount } from "../utils/lookups.js";
import { cleanString, departmentNames } from "../utils/validate.js";
import { publicMatch } from "./doctors.js";

const router = Router();

const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS = 15;

// small in memory limit so one account cannot drain the ai quota
const hits = new Map();

const rateLimit = (req, res, next) => {
  const key = req.user.id;
  const now = Date.now();
  const entry = hits.get(key);

  if (!entry || now > entry.resetAt) {
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return next();
  }
  if (entry.count >= MAX_REQUESTS) {
    return res.status(429).send({ message: "Too many questions for now, please try again later" });
  }
  entry.count += 1;
  next();
};

router.post(
  "/ai/chat",
  verifyToken,
  rateLimit,
  asyncHandler(async (req, res) => {
    const incoming = Array.isArray(req.body.messages) ? req.body.messages.slice(-10) : [];

    const messages = incoming
      .map((item) => ({
        role: item.role === "assistant" ? "assistant" : "user",
        content: cleanString(item.content).slice(0, 1000),
      }))
      .filter((item) => item.content);

    if (messages.length === 0) throw new ApiError(400, "Please write your question first");
    if (messages[messages.length - 1].role !== "user") {
      throw new ApiError(400, "The last message must come from you");
    }

    const departmentList = await departmentNames();
    const answer = await askAssistant({ messages, departmentList });

    const suggested = await doctors
      .aggregate([
        { $match: { ...publicMatch, department: answer.recommendedDepartment } },
        ...lookupDoctorAccount,
        { $match: { "account.isBlocked": { $ne: true } } },
        { $sort: { isVerified: -1, avgRating: -1 } },
        { $limit: 3 },
        {
          $project: {
            name: 1,
            department: 1,
            specialization: 1,
            degrees: 1,
            experienceYears: 1,
            clinicName: 1,
            city: 1,
            consultationFee: 1,
            isVerified: 1,
            avgRating: 1,
            ratingCount: 1,
            image: "$account.image",
          },
        },
      ])
      .toArray();

    res.send({ ...answer, doctors: suggested, disclaimer: DISCLAIMER });
  })
);

export default router;
