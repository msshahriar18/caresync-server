import { Router } from "express";
import { appointments, doctors, users } from "../db.js";
import { verifyToken } from "../middlewares/auth.js";
import { ApiError, asyncHandler } from "../middlewares/error.js";
import { cleanString, isUrl } from "../utils/validate.js";

const router = Router();

const profileProjection = {
  name: 1,
  email: 1,
  image: 1,
  role: 1,
  phone: 1,
  bio: 1,
  isBlocked: 1,
  createdAt: 1,
};

router.get(
  "/users/me",
  verifyToken,
  asyncHandler(async (req, res) => {
    const user = await users.findOne({ _id: req.user._id }, { projection: profileProjection });
    res.send(user);
  })
);

// only these four fields can ever be changed here, role comes from the database
router.patch(
  "/users/me",
  verifyToken,
  asyncHandler(async (req, res) => {
    const name = cleanString(req.body.name);
    const phone = cleanString(req.body.phone);
    const bio = cleanString(req.body.bio);
    const image = cleanString(req.body.image);

    if (name.length < 3 || name.length > 60) {
      throw new ApiError(400, "Name must be between 3 and 60 characters");
    }
    if (phone && !/^01[3-9]\d{8}$/.test(phone)) {
      throw new ApiError(400, "Phone must be a valid Bangladeshi number, for example 01712345678");
    }
    if (bio.length > 400) throw new ApiError(400, "Bio can be up to 400 characters");
    if (image && !isUrl(image)) throw new ApiError(400, "Profile image url is not valid");

    const result = await users.findOneAndUpdate(
      { _id: req.user._id },
      { $set: { name, phone, bio, image: image || null, updatedAt: new Date() } },
      { returnDocument: "after", projection: profileProjection }
    );

    // keep the public doctor card in step with the account photo
    if (req.user.role === "operator") {
      await doctors.updateOne({ userId: req.user._id }, { $set: { updatedAt: new Date() } });
    }
    res.send(result);
  })
);

// google users land here once, they pick patient or doctor after the first login
router.patch(
  "/users/role",
  verifyToken,
  asyncHandler(async (req, res) => {
    const role = cleanString(req.body.role);

    if (!["patient", "operator"].includes(role)) {
      throw new ApiError(400, "Please choose patient or doctor");
    }
    if (req.user.roleSelected) {
      throw new ApiError(409, "Your role has already been set");
    }

    const booked = await appointments.countDocuments({
      $or: [{ patientId: req.user._id }, { operatorId: req.user._id }],
    });
    if (booked > 0) {
      throw new ApiError(409, "Your account is already in use, please contact support");
    }

    const result = await users.findOneAndUpdate(
      { _id: req.user._id },
      { $set: { role, roleSelected: true, updatedAt: new Date() } },
      { returnDocument: "after", projection: profileProjection }
    );
    res.send(result);
  })
);

export default router;
