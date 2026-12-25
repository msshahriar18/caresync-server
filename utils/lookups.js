// reusable aggregation stages for joining collections

export const lookupDoctorAccount = [
  {
    $lookup: {
      from: "user",
      localField: "userId",
      foreignField: "_id",
      as: "account",
      pipeline: [{ $project: { image: 1, email: 1, phone: 1, isBlocked: 1 } }],
    },
  },
  { $unwind: { path: "$account", preserveNullAndEmptyArrays: true } },
];

export const lookupDoctor = [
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
            degrees: 1,
            bmdcNumber: 1,
            clinicName: 1,
            city: 1,
            consultationFee: 1,
            isVerified: 1,
            avgRating: 1,
            image: "$account.image",
          },
        },
      ],
    },
  },
  { $unwind: { path: "$doctor", preserveNullAndEmptyArrays: true } },
];

export const lookupPatient = [
  {
    $lookup: {
      from: "user",
      localField: "patientId",
      foreignField: "_id",
      as: "patient",
      pipeline: [{ $project: { name: 1, email: 1, image: 1, phone: 1 } }],
    },
  },
  { $unwind: { path: "$patient", preserveNullAndEmptyArrays: true } },
];
