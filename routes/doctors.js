import { Router } from "express";
import { doctors, reviews, slots } from "../db.js";
import { verifyOperator, verifyToken } from "../middlewares/auth.js";
import { ApiError, asyncHandler } from "../middlewares/error.js";
import { releaseExpiredHolds } from "../lib/booking.js";
import { lookupDoctorAccount, lookupPatient } from "../utils/lookups.js";
import {
  cleanString,
  escapeRegex,
  departmentNames,
  toObjectId,
  today,
  validateDoctorProfile,
} from "../utils/validate.js";

const router = Router();

// a doctor is only public after the admin approves the licence documents
export const publicMatch = { verificationStatus: "approved", isSuspended: { $ne: true } };

const publicProjection = {
  $project: {
    name: 1,
    department: 1,
    specialization: 1,
    degrees: 1,
    bmdcNumber: 1,
    experienceYears: 1,
    consultationFee: 1,
    clinicName: 1,
    city: 1,
    address: 1,
    about: 1,
    isVerified: 1,
    avgRating: 1,
    ratingCount: 1,
    createdAt: 1,
    image: "$account.image",
  },
};

const SORTS = {
  fee_asc: { consultationFee: 1, _id: 1 },
  fee_desc: { consultationFee: -1, _id: 1 },
  rating_desc: { avgRating: -1, ratingCount: -1, _id: 1 },
  experience_desc: { experienceYears: -1, _id: 1 },
};

// public catalog with compound filtering, sorting and server side pagination
router.get(
  "/doctors",
  asyncHandler(async (req, res) => {
    const search = cleanString(req.query.search);
    const department = cleanString(req.query.department);
    const city = cleanString(req.query.city);
    const minFee = Number(req.query.minFee);
    const maxFee = Number(req.query.maxFee);
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 9, 1), 30);
    const sort = SORTS[req.query.sort] || { isVerified: -1, avgRating: -1, _id: 1 };

    const match = { ...publicMatch };
    if (department && (await departmentNames()).includes(department)) {
      match.department = department;
    }
    if (city) match.city = { $regex: escapeRegex(city), $options: "i" };
    if (Number.isFinite(minFee) || Number.isFinite(maxFee)) {
      match.consultationFee = {};
      if (Number.isFinite(minFee)) match.consultationFee.$gte = minFee;
      if (Number.isFinite(maxFee) && maxFee > 0) match.consultationFee.$lte = maxFee;
    }
    if (search) {
      // every word has to match somewhere, so "skin dhaka" narrows instead of widening
      const words = search.split(/\s+/).filter(Boolean).slice(0, 6);
      match.$and = words.map((word) => {
        const regex = { $regex: escapeRegex(word), $options: "i" };
        return {
          $or: [
            { name: regex },
            { department: regex },
            { specialization: regex },
            { clinicName: regex },
            { city: regex },
          ],
        };
      });
    }

    const [result] = await doctors
      .aggregate([
        { $match: match },
        ...lookupDoctorAccount,
        { $match: { "account.isBlocked": { $ne: true } } },
        {
          $facet: {
            items: [
              { $sort: sort },
              { $skip: (page - 1) * limit },
              { $limit: limit },
              publicProjection,
            ],
            total: [{ $count: "count" }],
          },
        },
      ])
      .toArray();

    const total = result.total[0]?.count || 0;
    res.send({ doctors: result.items, total, page, limit, totalPages: Math.ceil(total / limit) });
  })
);

router.get(
  "/doctors/featured",
  asyncHandler(async (req, res) => {
    const result = await doctors
      .aggregate([
        { $match: publicMatch },
        ...lookupDoctorAccount,
        { $match: { "account.isBlocked": { $ne: true } } },
        { $sort: { isVerified: -1, avgRating: -1, ratingCount: -1 } },
        { $limit: 6 },
        publicProjection,
      ])
      .toArray();
    res.send(result);
  })
);

router.get(
  "/doctors/:id",
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "doctor id");
    const [doctor] = await doctors
      .aggregate([
        { $match: { _id, ...publicMatch } },
        ...lookupDoctorAccount,
        { $match: { "account.isBlocked": { $ne: true } } },
        publicProjection,
      ])
      .toArray();

    if (!doctor) throw new ApiError(404, "Doctor not found or not available right now");
    res.send(doctor);
  })
);

// only open slots from today onwards, that is all a patient can book
router.get(
  "/doctors/:id/slots",
  asyncHandler(async (req, res) => {
    const doctorId = toObjectId(req.params.id, "doctor id");

    // a hold that ran out should show up as free again
    await releaseExpiredHolds({ doctorId });

    const result = await slots
      .find({ doctorId, status: "open", date: { $gte: today() } })
      .sort({ date: 1, startTime: 1 })
      .limit(120)
      .toArray();
    res.send(result);
  })
);

router.get(
  "/doctors/:id/reviews",
  asyncHandler(async (req, res) => {
    const doctorId = toObjectId(req.params.id, "doctor id");
    const result = await reviews
      .aggregate([
        { $match: { doctorId } },
        { $sort: { createdAt: -1 } },
        { $limit: 20 },
        ...lookupPatient,
        { $project: { rating: 1, comment: 1, createdAt: 1, "patient.name": 1, "patient.image": 1 } },
      ])
      .toArray();
    res.send(result);
  })
);

// ---------- operator profile ----------

router.get(
  "/operator/profile",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const profile = await doctors.findOne({ userId: req.user._id });
    res.send(profile || null);
  })
);

// one profile per operator, editing it sends the doctor back for review
router.post(
  "/operator/profile",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const data = await validateDoctorProfile(req.body);
    const existing = await doctors.findOne({ userId: req.user._id });

    const duplicate = await doctors.findOne({
      bmdcNumber: data.bmdcNumber,
      userId: { $ne: req.user._id },
    });
    if (duplicate) throw new ApiError(409, "This BMDC number is already registered");

    const now = new Date();
    if (!existing) {
      const doctor = {
        ...data,
        userId: req.user._id,
        verificationStatus: "pending",
        isVerified: false,
        isSuspended: false,
        avgRating: 0,
        ratingCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      const result = await doctors.insertOne(doctor);
      return res.status(201).send({ ...doctor, _id: result.insertedId });
    }

    // a rejected profile goes back to pending, an approved one keeps its badge
    const status = existing.verificationStatus === "rejected" ? "pending" : existing.verificationStatus;
    const updated = await doctors.findOneAndUpdate(
      { _id: existing._id },
      { $set: { ...data, verificationStatus: status, updatedAt: now } },
      { returnDocument: "after" }
    );
    res.send(updated);
  })
);

export default router;
