import { GoogleGenAI } from "@google/genai";

const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

export const DISCLAIMER =
  "This guidance is informational only and does not replace professional medical advice.";

export const EMERGENCY_WORDS = [
  "chest pain",
  "heart attack",
  "stroke",
  "unconscious",
  "not breathing",
  "shortness of breath",
  "severe bleeding",
  "heavy bleeding",
  "suicide",
  "poison",
  "seizure",
  "paralysis",
];

// used when no api key is set, so the assistant still answers during a demo
const KEYWORD_MAP = [
  { department: "Cardiology", words: ["chest", "heart", "palpitation", "blood pressure", "bp"] },
  { department: "Neurology", words: ["headache", "migraine", "numb", "dizzy", "memory", "seizure"] },
  { department: "Pediatrics", words: ["baby", "child", "kid", "infant", "vaccine"] },
  { department: "Dermatology", words: ["skin", "rash", "acne", "hair fall", "itching", "eczema"] },
  { department: "Orthopedics", words: ["bone", "knee", "back pain", "joint", "fracture", "spine"] },
  { department: "Gynecology", words: ["pregnan", "period", "menstrual", "uterus", "fertility"] },
  { department: "ENT", words: ["ear", "nose", "throat", "sinus", "hearing", "tonsil"] },
];

export const detectUrgency = (text) =>
  EMERGENCY_WORDS.some((word) => text.toLowerCase().includes(word)) ? "emergency" : "normal";

export const keywordTriage = (text) => {
  const lower = text.toLowerCase();
  const found = KEYWORD_MAP.find((item) => item.words.some((word) => lower.includes(word)));
  return found?.department || "General Medicine";
};

const systemInstruction = (departmentList) => `
You are the CareSync Health Assistant, a triage helper on a Bangladeshi telehealth platform.

Rules you must follow:
- Give short, general guidance in 2 to 4 sentences, written in simple English.
- Never give a diagnosis, never name a medicine, a dose or a test result.
- Always pick exactly one department from this list: ${departmentList.join(", ")}.
- If the symptoms sound like an emergency, such as chest pain, trouble breathing, heavy bleeding,
  stroke signs or loss of consciousness, set urgency to "emergency" and tell the person to call
  the emergency helpline 999 right now.
- Ask at most one short follow up question when the message is too vague.
- Reply with JSON only, in this shape:
  {"reply": string, "recommendedDepartment": string, "urgency": "normal" | "emergency"}
`;

export const askAssistant = async ({ messages, departmentList }) => {
  const apiKey = process.env.GEMINI_API_KEY;
  const lastMessage = messages[messages.length - 1]?.content || "";

  if (!apiKey) {
    const department = keywordTriage(lastMessage);
    const urgency = detectUrgency(lastMessage);
    const article = /^[aeiou]/i.test(department) ? "an" : "a";
    return {
      reply:
        urgency === "emergency"
          ? "These symptoms can be serious. Please call the emergency helpline 999 or go to the nearest hospital right now."
          : `Thanks for sharing that. Based on what you described, ${article} ${department} specialist is the right place to start. Please note how long you have had these symptoms and anything that makes them worse.`,
      recommendedDepartment: department,
      urgency,
      source: "offline",
    };
  }

  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: messages.map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    })),
    config: {
      systemInstruction: systemInstruction(departmentList),
      responseMimeType: "application/json",
      temperature: 0.4,
      maxOutputTokens: 500,
    },
  });

  const raw = (response.text || "").trim();
  let parsed;
  try {
    parsed = JSON.parse(raw.replace(/^```json/i, "").replace(/```$/, "").trim());
  } catch {
    parsed = {};
  }

  const department = departmentList.includes(parsed.recommendedDepartment)
    ? parsed.recommendedDepartment
    : keywordTriage(lastMessage);

  return {
    reply: parsed.reply || "Could you describe your main symptom and how long you have had it?",
    recommendedDepartment: department,
    urgency: parsed.urgency === "emergency" ? "emergency" : detectUrgency(lastMessage),
    source: "gemini",
  };
};
