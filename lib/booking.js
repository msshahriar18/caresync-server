import { appointments, slots } from "../db.js";

// a slot is held while the patient is on the payment gateway, so two people
// cannot pay for the same time. the hold is released if payment never lands.
export const HOLD_MINUTES = 20;

export const releaseExpiredHolds = async (filter = {}) => {
  const now = new Date();
  const expired = await slots
    .find({ ...filter, status: "held", heldUntil: { $lt: now } })
    .toArray();
  if (expired.length === 0) return;

  const slotIds = expired.map((slot) => slot._id);
  await appointments.updateMany(
    { slotId: { $in: slotIds }, status: "pending", paymentStatus: "unpaid" },
    { $set: { status: "cancelled", cancelReason: "Payment was not completed", updatedAt: now } }
  );
  await slots.updateMany(
    { _id: { $in: slotIds }, status: "held" },
    { $set: { status: "open" }, $unset: { heldUntil: "", heldBy: "" } }
  );
};

export const releaseSlot = async (slotId) => {
  await slots.updateOne(
    { _id: slotId, status: { $in: ["held", "booked"] } },
    { $set: { status: "open" }, $unset: { heldUntil: "", heldBy: "" } }
  );
};
