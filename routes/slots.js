import { Router } from "express";
import { appointments, doctors, slots } from "../db.js";
import { verifyOperator, verifyToken } from "../middlewares/auth.js";
import { ApiError, asyncHandler } from "../middlewares/error.js";
import { releaseExpiredHolds } from "../lib/booking.js";
import { cleanString, isDateString, toObjectId, today, validateSlot } from "../utils/validate.js";

const router = Router();

// slots belong to the doctor profile, so the profile has to be approved first
export const requireApprovedDoctor = async (user) => {
  const doctor = await doctors.findOne({ userId: user._id });
  if (!doctor) {
    throw new ApiError(403, "Please complete your doctor profile first");
  }
  if (doctor.verificationStatus !== "approved") {
    throw new ApiError(403, "Your profile is still under review by the admin");
  }
  if (doctor.isSuspended) {
    throw new ApiError(403, "Your doctor account has been suspended by the admin");
  }
  return doctor;
};

router.get(
  "/slots/my",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const doctor = await doctors.findOne({ userId: req.user._id });
    if (!doctor) return res.send([]);

    await releaseExpiredHolds({ doctorId: doctor._id });

    const date = cleanString(req.query.date);
    const filter = { doctorId: doctor._id };
    if (date && isDateString(date)) filter.date = date;
    else filter.date = { $gte: today() };

    const result = await slots.find(filter).sort({ date: 1, startTime: 1 }).toArray();
    res.send(result);
  })
);

// challenge 2, part one: a doctor can never hold two slots at the same time
router.post(
  "/slots",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const doctor = await requireApprovedDoctor(req.user);
    const data = validateSlot(req.body);

    // two ranges overlap when each one starts before the other one ends
    const clash = await slots.findOne({
      doctorId: doctor._id,
      date: data.date,
      status: { $ne: "cancelled" },
      startTime: { $lt: data.endTime },
      endTime: { $gt: data.startTime },
    });
    if (clash) {
      throw new ApiError(
        409,
        `You already have a slot from ${clash.startTime} to ${clash.endTime} on this date`
      );
    }

    const slot = {
      ...data,
      doctorId: doctor._id,
      operatorId: req.user._id,
      doctorName: doctor.name,
      clinicName: doctor.clinicName,
      status: "open",
      createdAt: new Date(),
    };

    try {
      const result = await slots.insertOne(slot);
      res.status(201).send({ ...slot, _id: result.insertedId });
    } catch (err) {
      // the unique index catches two requests that raced past the check above
      if (err.code === 11000) throw new ApiError(409, "This time slot already exists");
      throw err;
    }
  })
);

router.patch(
  "/slots/:id",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "slot id");
    const doctor = await requireApprovedDoctor(req.user);
    const data = validateSlot(req.body);

    const existing = await slots.findOne({ _id, doctorId: doctor._id });
    if (!existing) throw new ApiError(404, "Slot not found");
    if (existing.status !== "open") {
      throw new ApiError(409, "A booked slot cannot be edited");
    }

    const clash = await slots.findOne({
      _id: { $ne: _id },
      doctorId: doctor._id,
      date: data.date,
      status: { $ne: "cancelled" },
      startTime: { $lt: data.endTime },
      endTime: { $gt: data.startTime },
    });
    if (clash) throw new ApiError(409, "This time overlaps with another slot");

    const updated = await slots.findOneAndUpdate(
      { _id, doctorId: doctor._id, status: "open" },
      { $set: data },
      { returnDocument: "after" }
    );
    if (!updated) throw new ApiError(409, "This slot was just booked");
    res.send(updated);
  })
);

router.delete(
  "/slots/:id",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "slot id");
    const doctor = await requireApprovedDoctor(req.user);

    const booked = await appointments.findOne({
      slotId: _id,
      status: { $in: ["pending", "confirmed", "in-progress"] },
    });
    if (booked) throw new ApiError(409, "This slot has an active appointment and cannot be removed");

    const result = await slots.deleteOne({ _id, doctorId: doctor._id });
    if (!result.deletedCount) throw new ApiError(404, "Slot not found");
    res.send({ deleted: true });
  })
);

export default router;
