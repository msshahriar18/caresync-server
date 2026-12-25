import { Router } from "express";
import { appointments, doctors, reviews } from "../db.js";
import { verifyPatient, verifyToken } from "../middlewares/auth.js";
import { ApiError, asyncHandler } from "../middlewares/error.js";
import { cleanString, toObjectId } from "../utils/validate.js";

const router = Router();

// keeps the doctor card and the operator analytics showing the same numbers
const refreshDoctorRating = async (doctorId) => {
  const [summary] = await reviews
    .aggregate([
      { $match: { doctorId } },
      { $group: { _id: "$doctorId", avgRating: { $avg: "$rating" }, ratingCount: { $sum: 1 } } },
      { $project: { _id: 0, avgRating: { $round: ["$avgRating", 1] }, ratingCount: 1 } },
    ])
    .toArray();

  await doctors.updateOne(
    { _id: doctorId },
    {
      $set: {
        avgRating: summary?.avgRating || 0,
        ratingCount: summary?.ratingCount || 0,
      },
    }
  );
};

router.post(
  "/reviews",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const appointmentId = toObjectId(req.body.appointmentId, "appointment id");
    const rating = Number(req.body.rating);
    const comment = cleanString(req.body.comment);

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new ApiError(400, "Rating must be between 1 and 5");
    }
    if (comment.length < 5 || comment.length > 500) {
      throw new ApiError(400, "Please write a few words about your consultation");
    }

    const appointment = await appointments.findOne({
      _id: appointmentId,
      patientId: req.user._id,
    });
    if (!appointment) throw new ApiError(404, "Appointment not found");
    if (appointment.status !== "completed") {
      throw new ApiError(409, "You can review a doctor after the consultation is completed");
    }

    const review = {
      appointmentId,
      doctorId: appointment.doctorId,
      patientId: req.user._id,
      rating,
      comment,
      createdAt: new Date(),
    };

    try {
      await reviews.insertOne(review);
    } catch (err) {
      if (err.code === 11000) throw new ApiError(409, "You already reviewed this consultation");
      throw err;
    }

    await refreshDoctorRating(appointment.doctorId);
    res.status(201).send(review);
  })
);

export default router;
