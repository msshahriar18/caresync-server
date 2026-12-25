import { Router } from "express";
import {
  appointments,
  departments,
  doctors,
  sessions,
  tickets,
  transactions,
  users,
} from "../db.js";
import { verifyAdmin, verifyToken } from "../middlewares/auth.js";
import { ApiError, asyncHandler } from "../middlewares/error.js";
import { lookupDoctor, lookupDoctorAccount, lookupPatient } from "../utils/lookups.js";
import { cleanString, escapeRegex, toObjectId } from "../utils/validate.js";

const router = Router();

router.use("/admin", verifyToken, verifyAdmin);

const ROLES = ["patient", "operator", "admin"];

const userProjection = {
  name: 1,
  email: 1,
  image: 1,
  role: 1,
  isBlocked: 1,
  phone: 1,
  createdAt: 1,
};

// ---------- users ----------

router.get(
  "/admin/users",
  asyncHandler(async (req, res) => {
    const search = cleanString(req.query.search);
    const query = {};
    if (ROLES.includes(req.query.role)) query.role = req.query.role;
    if (req.query.status === "blocked") query.isBlocked = true;
    if (req.query.status === "active") query.isBlocked = { $ne: true };
    if (search) {
      const regex = { $regex: escapeRegex(search), $options: "i" };
      query.$or = [{ name: regex }, { email: regex }];
    }

    const result = await users
      .find(query, { projection: userProjection })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(result);
  })
);

router.patch(
  "/admin/users/:id/block",
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "user id");
    if (typeof req.body.isBlocked !== "boolean") {
      throw new ApiError(400, "isBlocked must be true or false");
    }
    if (_id.equals(req.user._id)) throw new ApiError(400, "You cannot block your own account");

    const target = await users.findOne({ _id }, { projection: { role: 1 } });
    if (!target) throw new ApiError(404, "User not found");
    if (target.role === "admin") throw new ApiError(403, "Admin accounts cannot be blocked");

    const result = await users.findOneAndUpdate(
      { _id },
      { $set: { isBlocked: req.body.isBlocked, updatedAt: new Date() } },
      { returnDocument: "after", projection: userProjection }
    );

    // kick the user out everywhere right away
    if (req.body.isBlocked) {
      await sessions.deleteMany({ userId: { $in: [_id, _id.toString()] } });
    }
    res.send(result);
  })
);

router.patch(
  "/admin/users/:id/role",
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "user id");
    const role = cleanString(req.body.role);

    if (!ROLES.includes(role)) throw new ApiError(400, "Please choose a valid role");
    if (_id.equals(req.user._id)) throw new ApiError(400, "You cannot change your own role");

    const target = await users.findOne({ _id }, { projection: { role: 1 } });
    if (!target) throw new ApiError(404, "User not found");

    // an operator with a live profile should not silently become a patient
    if (target.role === "operator" && role !== "operator") {
      const active = await appointments.countDocuments({
        operatorId: _id,
        status: { $in: ["confirmed", "in-progress"] },
      });
      if (active > 0) {
        throw new ApiError(409, "This doctor still has active appointments");
      }
    }

    const result = await users.findOneAndUpdate(
      { _id },
      { $set: { role, updatedAt: new Date() } },
      { returnDocument: "after", projection: userProjection }
    );
    await sessions.deleteMany({ userId: { $in: [_id, _id.toString()] } });
    res.send(result);
  })
);

// ---------- doctor verification ----------

router.get(
  "/admin/doctors",
  asyncHandler(async (req, res) => {
    const search = cleanString(req.query.search);
    const match = {};
    if (["pending", "approved", "rejected"].includes(req.query.status)) {
      match.verificationStatus = req.query.status;
    }
    if (search) {
      const regex = { $regex: escapeRegex(search), $options: "i" };
      match.$or = [
        { name: regex },
        { department: regex },
        { clinicName: regex },
        { bmdcNumber: regex },
        { city: regex },
      ];
    }

    const result = await doctors
      .aggregate([
        { $match: match },
        { $sort: { createdAt: -1 } },
        ...lookupDoctorAccount,
        { $addFields: { email: "$account.email", image: "$account.image" } },
        { $project: { account: 0 } },
      ])
      .toArray();
    res.send(result);
  })
);

router.patch(
  "/admin/doctors/:id/verify",
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "doctor id");
    const status = cleanString(req.body.verificationStatus);

    if (!["pending", "approved", "rejected"].includes(status)) {
      throw new ApiError(400, "Status must be pending, approved or rejected");
    }

    const result = await doctors.findOneAndUpdate(
      { _id },
      {
        $set: {
          verificationStatus: status,
          isVerified: status === "approved",
          reviewedAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );
    if (!result) throw new ApiError(404, "Doctor not found");
    res.send(result);
  })
);

// the badge can be taken away without rejecting the whole profile
router.patch(
  "/admin/doctors/:id/badge",
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "doctor id");
    if (typeof req.body.isVerified !== "boolean") {
      throw new ApiError(400, "isVerified must be true or false");
    }

    const doctor = await doctors.findOne({ _id }, { projection: { verificationStatus: 1 } });
    if (!doctor) throw new ApiError(404, "Doctor not found");
    if (req.body.isVerified && doctor.verificationStatus !== "approved") {
      throw new ApiError(409, "Approve the profile before giving the verified badge");
    }

    const result = await doctors.findOneAndUpdate(
      { _id },
      { $set: { isVerified: req.body.isVerified, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    res.send(result);
  })
);

router.patch(
  "/admin/doctors/:id/suspend",
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "doctor id");
    if (typeof req.body.isSuspended !== "boolean") {
      throw new ApiError(400, "isSuspended must be true or false");
    }

    const result = await doctors.findOneAndUpdate(
      { _id },
      { $set: { isSuspended: req.body.isSuspended, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!result) throw new ApiError(404, "Doctor not found");
    res.send(result);
  })
);

// ---------- departments ----------

router.post(
  "/admin/departments",
  asyncHandler(async (req, res) => {
    const name = cleanString(req.body.name);
    const description = cleanString(req.body.description);
    const icon = cleanString(req.body.icon) || "Stethoscope";

    if (name.length < 3) throw new ApiError(400, "Department name is required");
    if (description.length < 10) throw new ApiError(400, "Write a short description");

    const exists = await departments.findOne({ name });
    if (exists) throw new ApiError(409, "This department already exists");

    const department = { name, description, icon, createdAt: new Date() };
    const result = await departments.insertOne(department);
    res.status(201).send({ ...department, _id: result.insertedId });
  })
);

router.patch(
  "/admin/departments/:id",
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "department id");
    const description = cleanString(req.body.description);
    const icon = cleanString(req.body.icon);

    if (description.length < 10) throw new ApiError(400, "Write a short description");

    const result = await departments.findOneAndUpdate(
      { _id },
      { $set: { description, ...(icon && { icon }) } },
      { returnDocument: "after" }
    );
    if (!result) throw new ApiError(404, "Department not found");
    res.send(result);
  })
);

router.delete(
  "/admin/departments/:id",
  asyncHandler(async (req, res) => {
    const _id = toObjectId(req.params.id, "department id");
    const department = await departments.findOne({ _id });
    if (!department) throw new ApiError(404, "Department not found");

    const inUse = await doctors.countDocuments({ department: department.name });
    if (inUse > 0) throw new ApiError(409, `${inUse} doctors are still listed under this department`);

    await departments.deleteOne({ _id });
    res.send({ deleted: true });
  })
);

// ---------- appointments and money ----------

router.get(
  "/admin/appointments",
  asyncHandler(async (req, res) => {
    const status = cleanString(req.query.status);
    const match = {};
    if (status) match.status = status;

    const result = await appointments
      .aggregate([
        { $match: match },
        { $sort: { createdAt: -1 } },
        { $limit: 200 },
        ...lookupDoctor,
        ...lookupPatient,
      ])
      .toArray();
    res.send(result);
  })
);

// read only on purpose, there is no endpoint that edits a transaction
router.get(
  "/admin/transactions",
  asyncHandler(async (req, res) => {
    const status = cleanString(req.query.status);
    const match = {};
    if (["paid", "failed", "cancelled", "pending"].includes(status)) match.status = status;

    const result = await transactions
      .aggregate([
        { $match: match },
        { $sort: { createdAt: -1 } },
        { $limit: 200 },
        ...lookupDoctor,
        ...lookupPatient,
        { $project: { gatewayUrl: 0 } },
      ])
      .toArray();
    res.send(result);
  })
);

router.get(
  "/admin/tickets",
  asyncHandler(async (req, res) => {
    const result = await tickets.find({}).sort({ createdAt: -1 }).limit(100).toArray();
    res.send(result);
  })
);

export default router;
