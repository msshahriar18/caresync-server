import { Router } from "express";
import { randomUUID } from "node:crypto";
import { appointments, doctors, slots, transactions } from "../db.js";
import { verifyPatient, verifyToken } from "../middlewares/auth.js";
import { ApiError, asyncHandler } from "../middlewares/error.js";
import { releaseSlot } from "../lib/booking.js";
import { initPayment, isValidStatus, validatePayment } from "../lib/sslcommerz.js";
import { lookupDoctor } from "../utils/lookups.js";
import { cleanString, toObjectId } from "../utils/validate.js";

const router = Router();

const clientUrl = () => (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim();

const serverUrl = () => (process.env.SERVER_URL || "http://localhost:5000").replace(/\/$/, "");

const makeTranId = () => `CS-${Date.now()}-${randomUUID().slice(0, 8)}`;

router.post(
  "/payments/init",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const appointmentId = toObjectId(req.body.appointmentId, "appointment id");

    const appointment = await appointments.findOne({
      _id: appointmentId,
      patientId: req.user._id,
    });
    if (!appointment) throw new ApiError(404, "Appointment not found");
    if (appointment.paymentStatus === "paid") {
      throw new ApiError(400, "This appointment is already paid");
    }
    if (appointment.status !== "pending") {
      throw new ApiError(400, "This appointment can no longer be paid for");
    }

    const doctor = await doctors.findOne({ _id: appointment.doctorId });
    const tranId = makeTranId();

    await transactions.insertOne({
      tranId,
      appointmentId: appointment._id,
      patientId: req.user._id,
      doctorId: appointment.doctorId,
      operatorId: appointment.operatorId,
      amount: appointment.fee,
      currency: "BDT",
      status: "pending",
      gateway: "sslcommerz",
      valId: null,
      cardType: "",
      bankTranId: "",
      paidAt: null,
      createdAt: new Date(),
    });

    const { url } = await initPayment({
      total_amount: appointment.fee.toFixed(2),
      tran_id: tranId,
      success_url: `${serverUrl()}/api/payments/success`,
      fail_url: `${serverUrl()}/api/payments/fail`,
      cancel_url: `${serverUrl()}/api/payments/cancel`,
      ipn_url: `${serverUrl()}/api/payments/ipn`,
      product_name: `Consultation with ${doctor?.name || "a specialist"}`,
      cus_name: req.user.name || "CareSync patient",
      cus_email: req.user.email,
      cus_phone: req.user.phone || "01700000000",
      cus_add1: doctor?.clinicName || "Dhaka",
      cus_city: doctor?.city || "Dhaka",
      cus_country: "Bangladesh",
    });

    await transactions.updateOne({ tranId }, { $set: { gatewayUrl: url } });
    res.send({ url, tranId });
  })
);

// one place for every callback, so a repeated ipn can never pay twice
const finalizePayment = async ({ tranId, valId }) => {
  const transaction = await transactions.findOne({ tranId });
  if (!transaction) return { status: "unknown" };
  if (transaction.status === "paid") return { status: "paid" };

  const markFailed = async (reason) => {
    await transactions.updateOne(
      { tranId, status: "pending" },
      { $set: { status: "failed", failReason: reason } }
    );
    const appointment = await appointments.findOneAndUpdate(
      { _id: transaction.appointmentId, status: "pending", paymentStatus: "unpaid" },
      { $set: { status: "cancelled", cancelReason: reason, updatedAt: new Date() } }
    );
    if (appointment) await releaseSlot(appointment.slotId);
    return { status: "failed" };
  };

  if (!valId) return markFailed("Payment was not completed");

  const appointment = await appointments.findOne({ _id: transaction.appointmentId });
  if (!appointment) return markFailed("The appointment for this payment is gone");

  const result = await validatePayment(valId);
  const amountPaid = Number(result.amount);

  if (!isValidStatus(result.status) || result.tran_id !== tranId) {
    return markFailed("The gateway could not verify this payment");
  }
  if (!Number.isFinite(amountPaid) || amountPaid + 0.5 < transaction.amount) {
    return markFailed("The paid amount did not match the consultation fee");
  }

  // take the slot before anything is confirmed, and only if it is still ours
  const claimed = await slots.findOneAndUpdate(
    {
      _id: appointment.slotId,
      $or: [{ status: "open" }, { status: "held", heldBy: appointment.patientId }],
    },
    { $set: { status: "booked" }, $unset: { heldUntil: "", heldBy: "" } },
    { returnDocument: "after" }
  );

  const paidAt = new Date();
  const paid = await transactions.findOneAndUpdate(
    { tranId, status: "pending" },
    {
      $set: {
        status: "paid",
        valId,
        cardType: result.card_type || "",
        bankTranId: result.bank_tran_id || "",
        paidAt,
        ...(claimed ? {} : { needsRefund: true }),
      },
    },
    { returnDocument: "after" }
  );
  // another callback got here first and already did the work
  if (!paid) return { status: "paid" };

  if (!claimed) {
    // the hold ran out and someone else took the time, so support has to refund
    await appointments.updateOne(
      { _id: appointment._id },
      {
        $set: {
          status: "cancelled",
          paymentStatus: "paid",
          cancelReason:
            "The slot was taken before this payment was confirmed. Support will refund it.",
          paidAt,
          updatedAt: paidAt,
        },
      }
    );
    return { status: "paid", slotLost: true };
  }

  await appointments.updateOne(
    { _id: appointment._id },
    { $set: { status: "confirmed", paymentStatus: "paid", paidAt, updatedAt: paidAt } }
  );
  return { status: "paid" };
};

const callback = (outcome) =>
  asyncHandler(async (req, res) => {
    const payload = { ...req.body, ...req.query };
    const tranId = cleanString(payload.tran_id);
    const valId = cleanString(payload.val_id);

    if (tranId) {
      await finalizePayment({ tranId, valId: outcome === "success" ? valId : "" });
    }
    res.redirect(303, `${clientUrl()}/payment/${outcome}?tran_id=${encodeURIComponent(tranId)}`);
  });

// sslcommerz posts the result back to these three urls
router.post("/payments/success", callback("success"));
router.get("/payments/success", callback("success"));
router.post("/payments/fail", callback("fail"));
router.get("/payments/fail", callback("fail"));
router.post("/payments/cancel", callback("cancel"));
router.get("/payments/cancel", callback("cancel"));

// server to server notification, it can arrive before or after the redirect
router.post(
  "/payments/ipn",
  asyncHandler(async (req, res) => {
    const tranId = cleanString(req.body.tran_id);
    const valId = cleanString(req.body.val_id);
    const status = cleanString(req.body.status);

    if (!tranId) return res.send({ received: true });

    await finalizePayment({ tranId, valId: isValidStatus(status) ? valId : "" });
    res.send({ received: true });
  })
);

// the success page polls this, it reads the database and never activates anything
router.get(
  "/payments/status/:tranId",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const transaction = await transactions.findOne({ tranId: req.params.tranId });
    if (!transaction) throw new ApiError(404, "Payment not found");
    if (!transaction.patientId.equals(req.user._id)) throw new ApiError(403, "Forbidden");

    const [appointment] = await appointments
      .aggregate([{ $match: { _id: transaction.appointmentId } }, ...lookupDoctor])
      .toArray();

    res.send({
      status: transaction.status,
      amount: transaction.amount,
      currency: transaction.currency,
      tranId: transaction.tranId,
      paidAt: transaction.paidAt,
      appointment: appointment || null,
    });
  })
);

router.get(
  "/payments/my",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const result = await transactions
      .aggregate([
        { $match: { patientId: req.user._id, status: { $ne: "pending" } } },
        { $sort: { createdAt: -1 } },
        {
          $lookup: {
            from: "appointments",
            localField: "appointmentId",
            foreignField: "_id",
            as: "appointment",
            pipeline: [
              ...lookupDoctor,
              { $project: { date: 1, startTime: 1, endTime: 1, mode: 1, status: 1, doctor: 1 } },
            ],
          },
        },
        { $unwind: { path: "$appointment", preserveNullAndEmptyArrays: true } },
        { $project: { gatewayUrl: 0, valId: 0 } },
      ])
      .toArray();
    res.send(result);
  })
);

export default router;
