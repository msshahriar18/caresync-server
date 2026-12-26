// Creates the demo specialists shown in the featured section, plus a demo patient
// and the demo admin account.
// Accounts are created through the client sign up api, so start the client first:
//   cd caresync-client && npm run dev
//   cd caresync-server && npm run seed
import { client, doctors, slots, users } from "../db.js";

const CLIENT_URL = (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim();

const DOCTOR_PASSWORD = "Doctor@1234";
const PATIENT_PASSWORD = "Patient@1234";
const ADMIN_PASSWORD = "Admin@1234";

const DEMO_DOCTORS = [
  {
    email: "tanvir.cardio@caresync.com",
    name: "Dr. Tanvir Ahmed",
    department: "Cardiology",
    specialization: "Interventional Cardiologist",
    degrees: "MBBS, FCPS (Medicine), MD (Cardiology)",
    bmdcNumber: "A-48213",
    experienceYears: 14,
    consultationFee: 1200,
    clinicName: "Labaid Cardiac Hospital",
    city: "Dhaka",
    address: "House 1, Road 4, Dhanmondi, Dhaka 1205",
    about:
      "Dr. Tanvir Ahmed treats high blood pressure, chest pain, heart failure and rhythm problems. He has placed more than 900 stents and runs a weekly follow up clinic for heart patients who need long term medicine adjustment.",
    times: [
      ["10:00", "10:30"],
      ["10:30", "11:00"],
      ["18:00", "18:30"],
    ],
  },
  {
    email: "sumaiya.neuro@caresync.com",
    name: "Dr. Sumaiya Rahman",
    department: "Neurology",
    specialization: "Neurologist, Stroke and Epilepsy",
    degrees: "MBBS, FCPS (Neurology)",
    bmdcNumber: "A-51907",
    experienceYears: 11,
    consultationFee: 1000,
    clinicName: "Popular Diagnostic Centre, Shantinagar",
    city: "Dhaka",
    address: "House 16, Siddheswari Road, Shantinagar, Dhaka 1217",
    about:
      "Dr. Sumaiya Rahman sees patients with migraine, epilepsy, stroke recovery, nerve pain and memory problems. She also runs an online follow up clinic for patients who live outside Dhaka and cannot travel every month.",
    times: [
      ["11:00", "11:30"],
      ["16:00", "16:30"],
      ["16:30", "17:00"],
    ],
  },
  {
    email: "mahbub.child@caresync.com",
    name: "Dr. Mahbub Alam",
    department: "Pediatrics",
    specialization: "Child Specialist and Neonatologist",
    degrees: "MBBS, DCH, FCPS (Paediatrics)",
    bmdcNumber: "A-39482",
    experienceYears: 17,
    consultationFee: 800,
    clinicName: "Ibn Sina Medical College Hospital",
    city: "Dhaka",
    address: "1/1-B Kallyanpur, Mirpur Road, Dhaka 1216",
    about:
      "Dr. Mahbub Alam looks after newborn care, childhood fever, growth and nutrition, asthma and the full vaccination schedule. Parents can bring the child's growth chart and vaccine card to every visit.",
    times: [
      ["09:30", "10:00"],
      ["10:00", "10:30"],
      ["17:30", "18:00"],
    ],
  },
  {
    email: "nusrat.skin@caresync.com",
    name: "Dr. Nusrat Jahan",
    department: "Dermatology",
    specialization: "Dermatologist and Skin Surgeon",
    degrees: "MBBS, DDV, MD (Dermatology)",
    bmdcNumber: "A-55310",
    experienceYears: 9,
    consultationFee: 900,
    clinicName: "Square Hospital, Panthapath",
    city: "Dhaka",
    address: "18/F Bir Uttam Qazi Nuruzzaman Sarak, West Panthapath, Dhaka 1205",
    about:
      "Dr. Nusrat Jahan treats acne, eczema, fungal infection, hair fall and pigmentation. She also handles minor skin surgery such as wart and cyst removal under local anaesthesia.",
    times: [
      ["12:00", "12:30"],
      ["19:00", "19:30"],
      ["19:30", "20:00"],
    ],
  },
  {
    email: "kamrul.ortho@caresync.com",
    name: "Dr. Kamrul Hasan",
    department: "Orthopedics",
    specialization: "Orthopedic and Spine Surgeon",
    degrees: "MBBS, MS (Orthopaedics)",
    bmdcNumber: "A-42776",
    experienceYears: 13,
    consultationFee: 1100,
    clinicName: "Chattogram Metropolitan Hospital",
    city: "Chattogram",
    address: "Panchlaish Residential Area, Chattogram 4203",
    about:
      "Dr. Kamrul Hasan treats back pain, slipped disc, knee and shoulder injury, fractures and sports injury. He prefers physiotherapy and medicine first and keeps surgery as the last option.",
    times: [
      ["10:30", "11:00"],
      ["11:00", "11:30"],
      ["18:30", "19:00"],
    ],
  },
  {
    email: "farzana.medicine@caresync.com",
    name: "Dr. Farzana Akter",
    department: "General Medicine",
    specialization: "Internal Medicine and Diabetes",
    degrees: "MBBS, FCPS (Medicine)",
    bmdcNumber: "A-47155",
    experienceYears: 10,
    consultationFee: 700,
    clinicName: "Rajshahi Health Point",
    city: "Rajshahi",
    address: "Greater Road, Laxmipur, Rajshahi 6000",
    about:
      "Dr. Farzana Akter handles fever, diabetes, thyroid problems, gastritis and routine health checkups. She gives a written diet and medicine plan after every consultation so patients know exactly what to follow.",
    times: [
      ["09:00", "09:30"],
      ["15:00", "15:30"],
      ["15:30", "16:00"],
    ],
  },
];

const DEMO_PATIENT = {
  name: "Rifat Chowdhury",
  email: "patient@caresync.com",
  password: PATIENT_PASSWORD,
  role: "patient",
};

// admins cannot sign up from the site, so the account is created as a patient
// and then moved to the admin role here
const DEMO_ADMIN = {
  name: "CareSync Admin",
  email: "admin@caresync.com",
  password: ADMIN_PASSWORD,
  role: "patient",
};

const signUp = async (payload) => {
  const res = await fetch(`${CLIENT_URL}/api/auth/sign-up/email`, {
    method: "POST",
    // better auth blocks a request with no origin, so the script sends one
    headers: { "content-type": "application/json", origin: CLIENT_URL },
    body: JSON.stringify(payload),
  });

  if (res.ok) return "created";

  const body = await res.json().catch(() => ({}));
  const message = String(body.message || "");
  if (/exist/i.test(message)) return "exists";
  throw new Error(`${payload.email}: ${message || res.status}`);
};

const nextDates = (count) => {
  const list = [];
  for (let day = 1; day <= count; day += 1) {
    const date = new Date();
    date.setDate(date.getDate() + day);
    list.push(date.toISOString().slice(0, 10));
  }
  return list;
};

const run = async () => {
  await client.connect();

  await signUp(DEMO_PATIENT);
  console.log(`patient ready: ${DEMO_PATIENT.email} / ${PATIENT_PASSWORD}`);

  await signUp(DEMO_ADMIN);
  await users.updateOne(
    { email: DEMO_ADMIN.email },
    { $set: { role: "admin", roleSelected: true, isBlocked: false, updatedAt: new Date() } }
  );
  console.log(`admin ready: ${DEMO_ADMIN.email} / ${ADMIN_PASSWORD}`);

  for (const item of DEMO_DOCTORS) {
    const { email, times, ...profile } = item;

    await signUp({
      name: profile.name,
      email,
      password: DOCTOR_PASSWORD,
      role: "operator",
    });

    const user = await users.findOne({ email });
    if (!user) throw new Error(`could not find the account for ${email}`);

    await users.updateOne(
      { _id: user._id },
      { $set: { role: "operator", roleSelected: true, isBlocked: false } }
    );

    const now = new Date();
    await doctors.updateOne(
      { userId: user._id },
      {
        $set: {
          ...profile,
          licenseDocs: [
            "https://images.unsplash.com/photo-1586281380349-632531db7ed4?auto=format&fit=crop&w=900&q=75",
          ],
          verificationStatus: "approved",
          isVerified: true,
          isSuspended: false,
          updatedAt: now,
        },
        $setOnInsert: { userId: user._id, avgRating: 0, ratingCount: 0, createdAt: now },
      },
      { upsert: true }
    );

    const doctor = await doctors.findOne({ userId: user._id });
    const newSlots = [];
    for (const date of nextDates(7)) {
      for (const [startTime, endTime] of times) {
        newSlots.push({
          doctorId: doctor._id,
          operatorId: user._id,
          doctorName: doctor.name,
          clinicName: doctor.clinicName,
          date,
          startTime,
          endTime,
          fee: doctor.consultationFee,
          mode: startTime < "12:00" ? "in-person" : "online",
          status: "open",
          createdAt: now,
        });
      }
    }

    // the unique index skips any slot that was seeded on an earlier run
    await slots.insertMany(newSlots, { ordered: false }).catch((err) => {
      if (err.code !== 11000) throw err;
    });

    console.log(`doctor ready: ${email} / ${DOCTOR_PASSWORD} (${profile.department})`);
  }

  console.log("\nSeed finished. Sign in with any account above.");
};

try {
  await run();
} catch (err) {
  console.error("Seed failed:", err.message);
  console.error("Make sure the client is running on", CLIENT_URL);
  process.exitCode = 1;
} finally {
  await client.close();
}
