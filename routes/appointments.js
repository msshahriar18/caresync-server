import { Router } from "express";
import { appointments, doctors, slots } from "../db.js";
import { verifyOperator, verifyPatient, verifyToken } from "../middlewares/auth.js";
import { ApiError, asyncHandler } from "../middlewares/error.js";
import { HOLD_MINUTES, releaseExpiredHolds, releaseSlot } from "../lib/booking.js";
import { lookupDoctor, lookupPatient } from "../utils/lookups.js";
import {
  cleanString,
  isDateString,
  toObjectId,
  today,
  validatePrescription,
} from "../utils/validate.js";

const router = Router();

// operators move an appointment forward one step at a time, never backwards
const NEXT_STATUS = {
  confirmed: "in-progress",
  "in-progress": "completed",
};

// challenge 2, part two: the same doctor, date and time can only be confirmed once
router.post(
  "/appointments",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const slotId = toObjectId(req.body.slotId, "slot id");
    const symptoms = cleanString(req.body.symptoms);

    if (symptoms.length < 10) {
      throw new ApiError(400, "Please describe your symptoms in at least 10 characters");
    }
    if (symptoms.length > 1000) {
      throw new ApiError(400, "Symptom note is too long");
    }

    const slot = await slots.findOne({ _id: slotId });
    if (!slot) throw new ApiError(404, "This slot is no longer available");
    if (slot.date < today()) throw new ApiError(400, "This slot is already in the past");

    const doctor = await doctors.findOne({ _id: slot.doctorId });
    if (!doctor || doctor.verificationStatus !== "approved" || doctor.isSuspended) {
      throw new ApiError(404, "This doctor is not accepting appointments right now");
    }

    await releaseExpiredHolds({ _id: slotId });

    const alreadyBooked = await appointments.findOne({
      doctorId: slot.doctorId,
      date: slot.date,
      startTime: slot.startTime,
      status: "confirmed",
    });
    if (alreadyBooked) {
      throw new ApiError(409, "This time slot is already booked, please choose another one");
    }

    const duplicate = await appointments.findOne({
      patientId: req.user._id,
      slotId,
      status: { $in: ["pending", "confirmed", "in-progress"] },
    });
    if (duplicate) {
      throw new ApiError(409, "You already have an appointment request for this slot");
    }

    const now = new Date();

    // hold the slot atomically, a second request finds it taken and stops here
    const held = await slots.findOneAndUpdate(
      { _id: slotId, status: "open" },
      {
        $set: {
          status: "held",
          heldUntil: new Date(now.getTime() + HOLD_MINUTES * 60 * 1000),
          heldBy: req.user._id,
        },
      },
      { returnDocument: "after" }
    );
    if (!held) throw new ApiError(409, "Someone just took this slot, please pick another time");

    const appointment = {
      slotId,
      doctorId: slot.doctorId,
      operatorId: slot.operatorId,
      patientId: req.user._id,
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      mode: slot.mode,
      fee: slot.fee,
      symptoms,
      status: "pending",
      paymentStatus: "unpaid",
      attended: false,
      prescription: null,
      consultationNote: "",
      createdAt: now,
      updatedAt: now,
    };

    try {
      const result = await appointments.insertOne(appointment);
      res.status(201).send({ ...appointment, _id: result.insertedId });
    } catch (err) {
      await releaseSlot(slotId);
      throw err;
    }
  })
);

router.get(
  "/appointments/my",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const status = cleanString(req.query.status);
    const match = { patientId: req.user._id };
    if (status) match.status = status;

    const result = await appointments
      .aggregate([
        { $match: match },
        { $sort: { date: -1, startTime: -1 } },
        ...lookupDoctor,
        {
          $lookup: {
            from: "reviews",
            localField: "_id",
            foreignField: "appointmentId",
            as: "reviewDoc",
          },
        },
        { $addFields: { hasReview: { $gt: [{ $size: "$reviewDoc" }, 0] } } },
        { $project: { reviewDoc: 0 } },
      ])
      .toArray();
    res.send(result);
  })
);

router.get(
  "/appointments/queue",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const doctor = await doctors.findOne({ userId: req.user._id });
    if (!doctor) return res.send([]);

    const date = cleanString(req.query.date);
    const status = cleanString(req.query.status);
    const match = { doctorId: doctor._id, status: { $ne: "pending" } };
    if (date && isDateString(date)) match.date = date;
    if (status) match.status = status;

    const result = await appointments
      .aggregate([{ $match: match }, { $sort: { date: 1, startTime: 1 } }, ...lookupPatient])
      .toArray();
    res.send(result);
  })
);

router.get(
  "/appointments/:id",
  verifyToken,
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "appointment id");
    const [appointment] = await appointments
      .aggregate([{ $match: { _id } }, ...lookupDoctor, ...lookupPatient])
      .toArray();

    if (!appointment) throw new ApiError(404, "Appointment not found");

    const isOwner =
      appointment.patientId.equals(req.user._id) || appointment.operatorId.equals(req.user._id);
    if (!isOwner && req.user.role !== "admin") throw new ApiError(403, "Forbidden");

    res.send(appointment);
  })
);

router.patch(
  "/appointments/:id/cancel",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "appointment id");

    // the status sits in the filter so two clicks cannot cancel twice
    const cancelled = await appointments.findOneAndUpdate(
      { _id, patientId: req.user._id, status: { $in: ["pending", "confirmed"] } },
      {
        $set: {
          status: "cancelled",
          cancelReason: "Cancelled by patient",
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );
    if (!cancelled) {
      throw new ApiError(409, "This appointment can no longer be cancelled");
    }

    await releaseSlot(cancelled.slotId);
    res.send(cancelled);
  })
);

router.patch(
  "/appointments/:id/status",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "appointment id");
    const status = cleanString(req.body.status);

    const existing = await appointments.findOne({ _id, operatorId: req.user._id });
    if (!existing) throw new ApiError(404, "Appointment not found");
    if (NEXT_STATUS[existing.status] !== status) {
      throw new ApiError(409, `An appointment cannot move from ${existing.status} to ${status}`);
    }

    const updated = await appointments.findOneAndUpdate(
      { _id, operatorId: req.user._id, status: existing.status },
      { $set: { status, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!updated) throw new ApiError(409, "This appointment was just updated somewhere else");
    res.send(updated);
  })
);

router.patch(
  "/appointments/:id/attendance",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "appointment id");
    if (typeof req.body.attended !== "boolean") {
      throw new ApiError(400, "attended must be true or false");
    }

    const updated = await appointments.findOneAndUpdate(
      { _id, operatorId: req.user._id, status: { $in: ["confirmed", "in-progress", "completed"] } },
      { $set: { attended: req.body.attended, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!updated) throw new ApiError(404, "Appointment not found");
    res.send(updated);
  })
);

router.post(
  "/appointments/:id/prescription",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "appointment id");
    const prescription = validatePrescription(req.body);
    const consultationNote = cleanString(req.body.consultationNote);

    const existing = await appointments.findOne({ _id, operatorId: req.user._id });
    if (!existing) throw new ApiError(404, "Appointment not found");
    if (!["in-progress", "completed"].includes(existing.status)) {
      throw new ApiError(409, "Start the consultation before writing a prescription");
    }

    const updated = await appointments.findOneAndUpdate(
      { _id, operatorId: req.user._id },
      {
        $set: {
          prescription: { ...prescription, issuedAt: new Date() },
          consultationNote,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );
    res.send(updated);
  })
);

// the doctor can look back at what they treated this patient for before
router.get(
  "/appointments/:id/history",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "appointment id");

    const current = await appointments.findOne({ _id, operatorId: req.user._id });
    if (!current) throw new ApiError(404, "Appointment not found");

    const history = await appointments
      .find({
        patientId: current.patientId,
        doctorId: current.doctorId,
        _id: { $ne: _id },
        status: { $in: ["in-progress", "completed"] },
      })
      .project({ date: 1, startTime: 1, mode: 1, symptoms: 1, prescription: 1, consultationNote: 1, status: 1 })
      .sort({ date: -1 })
      .limit(20)
      .toArray();

    res.send(history);
  })
);

export default router;
