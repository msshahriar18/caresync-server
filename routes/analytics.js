import { Router } from "express";
import { appointments, doctors, reviews, transactions, users } from "../db.js";
import { verifyAdmin, verifyOperator, verifyPatient, verifyToken } from "../middlewares/auth.js";
import { asyncHandler } from "../middlewares/error.js";
import { today } from "../utils/validate.js";

const router = Router();

const emptyOperatorStats = {
  totals: {
    totalAppointments: 0,
    completed: 0,
    upcoming: 0,
    cancelled: 0,
    totalRevenue: 0,
    patients: 0,
  },
  monthly: [],
  avgRating: 0,
  ratingCount: 0,
};

// challenge 1: revenue, monthly volume and average rating with $match, $group and $project
router.get(
  "/analytics/operator",
  verifyToken,
  verifyOperator,
  asyncHandler(async (req, res) => {
    const doctor = await doctors.findOne({ userId: req.user._id });
    if (!doctor) return res.send(emptyOperatorStats);

    const [totals] = await appointments
      .aggregate([
        { $match: { doctorId: doctor._id } },
        {
          $group: {
            _id: null,
            totalAppointments: { $sum: 1 },
            completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
            upcoming: {
              $sum: { $cond: [{ $in: ["$status", ["confirmed", "in-progress"]] }, 1, 0] },
            },
            cancelled: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] } },
            totalRevenue: {
              $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$fee", 0] },
            },
            patients: { $addToSet: "$patientId" },
          },
        },
        {
          $project: {
            _id: 0,
            totalAppointments: 1,
            completed: 1,
            upcoming: 1,
            cancelled: 1,
            totalRevenue: 1,
            patients: { $size: "$patients" },
          },
        },
      ])
      .toArray();

    const monthly = await appointments
      .aggregate([
        { $match: { doctorId: doctor._id, status: { $ne: "cancelled" } } },
        {
          $group: {
            _id: { $substrBytes: ["$date", 0, 7] },
            appointments: { $sum: 1 },
            revenue: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$fee", 0] } },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 12 },
        { $project: { _id: 0, month: "$_id", appointments: 1, revenue: 1 } },
      ])
      .toArray();

    const [rating] = await reviews
      .aggregate([
        { $match: { doctorId: doctor._id } },
        { $group: { _id: "$doctorId", avgRating: { $avg: "$rating" }, ratingCount: { $sum: 1 } } },
        {
          $project: {
            _id: 0,
            avgRating: { $round: ["$avgRating", 1] },
            ratingCount: 1,
          },
        },
      ])
      .toArray();

    res.send({
      totals: totals || emptyOperatorStats.totals,
      monthly,
      avgRating: rating?.avgRating || 0,
      ratingCount: rating?.ratingCount || 0,
    });
  })
);

router.get(
  "/analytics/admin",
  verifyToken,
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const [[revenue], [userCounts], [appointmentCounts], topDepartments, pendingDoctors] =
      await Promise.all([
        transactions
          .aggregate([
            { $match: { status: "paid" } },
            { $group: { _id: null, totalRevenue: { $sum: "$amount" }, payments: { $sum: 1 } } },
            { $project: { _id: 0, totalRevenue: 1, payments: 1 } },
          ])
          .toArray(),
        users
          .aggregate([
            { $group: { _id: "$role", count: { $sum: 1 } } },
            { $group: { _id: null, roles: { $push: { role: "$_id", count: "$count" } } } },
            { $project: { _id: 0, roles: 1 } },
          ])
          .toArray(),
        appointments
          .aggregate([
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                active: {
                  $sum: { $cond: [{ $in: ["$status", ["confirmed", "in-progress"]] }, 1, 0] },
                },
                completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
              },
            },
            { $project: { _id: 0, total: 1, active: 1, completed: 1 } },
          ])
          .toArray(),
        appointments
          .aggregate([
            { $match: { status: { $ne: "cancelled" } } },
            {
              $lookup: {
                from: "doctors",
                localField: "doctorId",
                foreignField: "_id",
                as: "doctor",
                pipeline: [{ $project: { department: 1 } }],
              },
            },
            { $unwind: "$doctor" },
            {
              $group: {
                _id: "$doctor.department",
                appointments: { $sum: 1 },
                revenue: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$fee", 0] } },
              },
            },
            { $sort: { appointments: -1 } },
            { $limit: 5 },
            { $project: { _id: 0, department: "$_id", appointments: 1, revenue: 1 } },
          ])
          .toArray(),
        doctors.countDocuments({ verificationStatus: "pending" }),
      ]);

    const roles = userCounts?.roles || [];
    const roleCount = (role) => roles.find((item) => item.role === role)?.count || 0;

    res.send({
      totalRevenue: revenue?.totalRevenue || 0,
      payments: revenue?.payments || 0,
      totalUsers: roles.reduce((sum, item) => sum + item.count, 0),
      patients: roleCount("patient"),
      operators: roleCount("operator"),
      pendingDoctors,
      totalAppointments: appointmentCounts?.total || 0,
      activeAppointments: appointmentCounts?.active || 0,
      completedAppointments: appointmentCounts?.completed || 0,
      topDepartments,
    });
  })
);

router.get(
  "/analytics/patient",
  verifyToken,
  verifyPatient,
  asyncHandler(async (req, res) => {
    const [stats] = await appointments
      .aggregate([
        { $match: { patientId: req.user._id } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            upcoming: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $in: ["$status", ["confirmed", "in-progress"]] },
                      { $gte: ["$date", today()] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
            totalSpent: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$fee", 0] } },
          },
        },
        { $project: { _id: 0, total: 1, upcoming: 1, completed: 1, totalSpent: 1 } },
      ])
      .toArray();

    res.send(stats || { total: 0, upcoming: 0, completed: 0, totalSpent: 0 });
  })
);

export default router;
