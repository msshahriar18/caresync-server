import { ObjectId } from "mongodb";
import { departments } from "../db.js";
import { ApiError } from "../middlewares/error.js";

export const CONSULTATION_MODES = ["in-person", "online"];

export const toObjectId = (id, label = "id") => {
  if (!ObjectId.isValid(id)) throw new ApiError(400, `Invalid ${label}`);
  return new ObjectId(id);
};

export const cleanString = (value) => (typeof value === "string" ? value.trim() : "");

export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const isUrl = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

// "2026-03-14", kept as a plain string so a slot never shifts with the timezone
export const isDateString = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

// "09:30" in 24 hour form, so plain string compare is enough to order two times
export const isTimeString = (value) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(value);

export const today = () => new Date().toISOString().slice(0, 10);

export const minutesBetween = (start, end) => {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  return eh * 60 + em - (sh * 60 + sm);
};

export const departmentNames = async () => {
  const list = await departments.find({}, { projection: { name: 1 } }).toArray();
  return list.map((item) => item.name);
};

export const assertDepartment = async (name) => {
  const exists = await departments.findOne({ name });
  if (!exists) throw new ApiError(400, "Please choose a valid department");
};

// returns a clean doctor profile or throws 400 with the first problem found
export const validateDoctorProfile = async (body) => {
  const name = cleanString(body.name);
  const department = cleanString(body.department);
  const specialization = cleanString(body.specialization);
  const degrees = cleanString(body.degrees);
  const bmdcNumber = cleanString(body.bmdcNumber);
  const clinicName = cleanString(body.clinicName);
  const city = cleanString(body.city);
  const address = cleanString(body.address);
  const about = cleanString(body.about);
  const experienceYears = Number(body.experienceYears);
  const consultationFee = Number(body.consultationFee);
  const licenseDocs = Array.isArray(body.licenseDocs) ? body.licenseDocs.filter(isUrl) : [];

  if (name.length < 3 || name.length > 80) {
    throw new ApiError(400, "Doctor name must be between 3 and 80 characters");
  }
  await assertDepartment(department);
  if (specialization.length < 3) throw new ApiError(400, "Specialization is required");
  if (degrees.length < 2) throw new ApiError(400, "Degrees are required, for example MBBS, FCPS");
  if (!/^[A-Za-z0-9-]{4,20}$/.test(bmdcNumber)) {
    throw new ApiError(400, "BMDC registration number looks invalid");
  }
  if (!Number.isInteger(experienceYears) || experienceYears < 0 || experienceYears > 60) {
    throw new ApiError(400, "Experience must be between 0 and 60 years");
  }
  if (!Number.isFinite(consultationFee) || consultationFee < 100 || consultationFee > 50000) {
    throw new ApiError(400, "Consultation fee must be between 100 and 50000 BDT");
  }
  if (clinicName.length < 3) throw new ApiError(400, "Clinic or hospital name is required");
  if (!city) throw new ApiError(400, "City is required");
  if (about.length < 30) throw new ApiError(400, "About section should be at least 30 characters");
  if (licenseDocs.length === 0) {
    throw new ApiError(400, "Upload at least one medical license document");
  }
  if (licenseDocs.length > 4) throw new ApiError(400, "You can upload up to 4 documents");

  return {
    name,
    department,
    specialization,
    degrees,
    bmdcNumber: bmdcNumber.toUpperCase(),
    experienceYears,
    consultationFee,
    clinicName,
    city,
    address,
    about,
    licenseDocs,
  };
};

export const validateSlot = (body) => {
  const date = cleanString(body.date);
  const startTime = cleanString(body.startTime);
  const endTime = cleanString(body.endTime);
  const mode = cleanString(body.mode);
  const fee = Number(body.fee);

  if (!isDateString(date)) throw new ApiError(400, "Please pick a valid date");
  if (date < today()) throw new ApiError(400, "Slot date cannot be in the past");
  if (!isTimeString(startTime) || !isTimeString(endTime)) {
    throw new ApiError(400, "Please pick a valid start and end time");
  }

  if (endTime <= startTime) throw new ApiError(400, "End time must be after the start time");

  const length = minutesBetween(startTime, endTime);
  if (length < 10) throw new ApiError(400, "A consultation slot must be at least 10 minutes long");
  if (length > 240) throw new ApiError(400, "A single slot cannot be longer than 4 hours");

  if (!CONSULTATION_MODES.includes(mode)) {
    throw new ApiError(400, "Mode must be in-person or online");
  }
  if (!Number.isFinite(fee) || fee < 100 || fee > 50000) {
    throw new ApiError(400, "Fee must be between 100 and 50000 BDT");
  }

  return { date, startTime, endTime, mode, fee };
};

export const validatePrescription = (body) => {
  const diagnosis = cleanString(body.diagnosis);
  const advice = cleanString(body.advice);
  const followUpDate = cleanString(body.followUpDate);
  const medicines = Array.isArray(body.medicines) ? body.medicines : [];

  if (diagnosis.length < 3) throw new ApiError(400, "Diagnosis is required");
  if (medicines.length === 0) throw new ApiError(400, "Add at least one medicine");
  if (medicines.length > 10) throw new ApiError(400, "You can add up to 10 medicines");
  if (followUpDate && !isDateString(followUpDate)) {
    throw new ApiError(400, "Follow up date is not valid");
  }

  const cleaned = medicines.map((item) => {
    const medicine = {
      name: cleanString(item.name),
      dose: cleanString(item.dose),
      duration: cleanString(item.duration),
    };
    if (!medicine.name || !medicine.dose) {
      throw new ApiError(400, "Every medicine needs a name and a dose");
    }
    return medicine;
  });

  return { diagnosis, advice, followUpDate: followUpDate || "", medicines: cleaned };
};
