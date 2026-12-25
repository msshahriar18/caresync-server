import { Router } from "express";
import { departments, doctors, tickets, wishlist } from "../db.js";
import { verifyPatient, verifyToken } from "../middlewares/auth.js";
import { ApiError, asyncHandler } from "../middlewares/error.js";
import { lookupDoctorAccount } from "../utils/lookups.js";
import { cleanString, toObjectId } from "../utils/validate.js";
import { publicMatch } from "./doctors.js";

const router = Router();

router.get(
  "/departments",
  asyncHandler(async (req, res) => {
    const [list, counts] = await Promise.all([
      departments.find({}).sort({ name: 1 }).toArray(),
      doctors
        .aggregate([
          { $match: publicMatch },
          { $group: { _id: "$department", doctorCount: { $sum: 1 } } },
        ])
        .toArray(),
    ]);

    res.send(
      list.map((item) => ({
        ...item,
        doctorCount: counts.find((c) => c._id === item.name)?.doctorCount || 0,
      }))
    );
  })
);

router.post(
  "/tickets",
  asyncHandler(async (req, res) => {
    const name = cleanString(req.body.name);
    const email = cleanString(req.body.email);
    const subject = cleanString(req.body.subject);
    const message = cleanString(req.body.message);

    if (name.length < 3) throw new ApiError(400, "Please tell us your name");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, "Email is not valid");
    if (subject.length < 3) throw new ApiError(400, "Subject is required");
    if (message.length < 15) throw new ApiError(400, "Message should be at least 15 characters");

    const ticket = { name, email, subject, message, status: "open", createdAt: new Date() };
    await tickets.insertOne(ticket);
    res.status(201).send({ received: true });
  })
);

// ---------- saved specialists ----------

router.get(
  "/wishlist",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const result = await wishlist
      .aggregate([
        { $match: { patientId: req.user._id } },
        { $sort: { createdAt: -1 } },
        {
          $lookup: {
            from: "doctors",
            localField: "doctorId",
            foreignField: "_id",
            as: "doctor",
            pipeline: [
              ...lookupDoctorAccount,
              {
                $project: {
                  name: 1,
                  department: 1,
                  specialization: 1,
                  clinicName: 1,
                  city: 1,
                  consultationFee: 1,
                  isVerified: 1,
                  avgRating: 1,
                  ratingCount: 1,
                  verificationStatus: 1,
                  isSuspended: 1,
                  image: "$account.image",
                },
              },
            ],
          },
        },
        { $unwind: "$doctor" },
        { $match: { "doctor.verificationStatus": "approved", "doctor.isSuspended": { $ne: true } } },
      ])
      .toArray();

    res.send(result.map((item) => item.doctor));
  })
);

router.post(
  "/wishlist",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const doctorId = toObjectId(req.body.doctorId, "doctor id");

    const doctor = await doctors.findOne({ _id: doctorId, ...publicMatch });
    if (!doctor) throw new ApiError(404, "Doctor not found");

    await wishlist.updateOne(
      { patientId: req.user._id, doctorId },
      { $setOnInsert: { patientId: req.user._id, doctorId, createdAt: new Date() } },
      { upsert: true }
    );
    res.status(201).send({ saved: true });
  })
);

router.delete(
  "/wishlist/:doctorId",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const doctorId = toObjectId(req.params.doctorId, "doctor id");
    await wishlist.deleteOne({ patientId: req.user._id, doctorId });
    res.send({ removed: true });
  })
);

export default router;
