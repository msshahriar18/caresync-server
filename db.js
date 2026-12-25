import { MongoClient } from "mongodb";
import "dotenv/config";

if (!process.env.MONGODB_URI) {
  throw new Error("MONGODB_URI is missing in environment variables");
}

export const client = new MongoClient(process.env.MONGODB_URI);

// reuse the same connection between serverless invocations
let connectPromise;

export const connectDB = async () => {
  if (!connectPromise) {
    connectPromise = client.connect().then(async () => {
      await createIndexes();
      await seedDepartments();
      console.log("Connected to MongoDB");
      return client;
    });
  }
  return connectPromise;
};

export const db = client.db(process.env.DB_NAME || "caresyncdb");

// better auth collections
export const users = db.collection("user");
export const sessions = db.collection("session");
export const accounts = db.collection("account");

// business collections
export const doctors = db.collection("doctors");
export const slots = db.collection("slots");
export const appointments = db.collection("appointments");
export const transactions = db.collection("transactions");
export const reviews = db.collection("reviews");
export const departments = db.collection("departments");
export const tickets = db.collection("tickets");
export const wishlist = db.collection("wishlist");

export const DEFAULT_DEPARTMENTS = [
  {
    name: "Cardiology",
    description: "Heart, blood pressure and chest pain care",
    icon: "HeartPulse",
  },
  {
    name: "Neurology",
    description: "Brain, nerve, stroke and migraine care",
    icon: "Brain",
  },
  {
    name: "Pediatrics",
    description: "Newborn, child growth and vaccination care",
    icon: "Baby",
  },
  {
    name: "Dermatology",
    description: "Skin, hair, nail and allergy treatment",
    icon: "Sparkles",
  },
  {
    name: "Orthopedics",
    description: "Bone, joint, spine and sports injury care",
    icon: "Bone",
  },
  {
    name: "General Medicine",
    description: "Fever, diabetes and everyday health problems",
    icon: "Stethoscope",
  },
  {
    name: "Gynecology",
    description: "Women's health, pregnancy and fertility care",
    icon: "Flower2",
  },
  {
    name: "ENT",
    description: "Ear, nose, throat, sinus and hearing care",
    icon: "Ear",
  },
];

const createIndexes = async () => {
  await Promise.all([
    doctors.createIndex({ userId: 1 }, { unique: true }),
    doctors.createIndex({ department: 1, consultationFee: 1, city: 1 }),
    doctors.createIndex({ verificationStatus: 1, isSuspended: 1 }),
    slots.createIndex({ doctorId: 1, date: 1, startTime: 1 }, { unique: true }),
    slots.createIndex({ doctorId: 1, date: 1, status: 1 }),
    appointments.createIndex({ doctorId: 1, date: 1, startTime: 1, status: 1 }),
    appointments.createIndex({ patientId: 1, createdAt: -1 }),
    appointments.createIndex({ slotId: 1 }),
    transactions.createIndex({ tranId: 1 }, { unique: true }),
    reviews.createIndex({ appointmentId: 1 }, { unique: true }),
    departments.createIndex({ name: 1 }, { unique: true }),
    wishlist.createIndex({ patientId: 1, doctorId: 1 }, { unique: true }),
  ]);
};

// the department list has to exist before a doctor can pick one
const seedDepartments = async () => {
  const count = await departments.countDocuments();
  if (count > 0) return;
  await departments.insertMany(
    DEFAULT_DEPARTMENTS.map((item) => ({ ...item, createdAt: new Date() }))
  );
};
