// Sift — Gemini API client.
// The user's own API key is stored in chrome.storage.local and never leaves
// the browser except in requests to Google's Gemini endpoint.

const BASE = "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_MODEL = "gemini-2.5-flash";

export const PROFILES = {
  balanced: "balanced / normal skin",
  dry: "dry, dehydrated or flaky skin",
  oily: "oily skin",
  combination: "combination skin (oily T-zone, drier cheeks)",
  sensitive: "sensitive, easily irritated or reactive skin",
  acne: "acne-prone or congestion-prone skin"
};

const SYSTEM = `You are Sift, a cosmetic-science assistant that assesses skincare and cosmetic ingredient lists (INCI lists).

Your job: given a product's ingredient list and the user's skin profile, produce a structured, honest assessment of how well the formula is likely to suit them.

Principles you must follow:
- Base claims on established cosmetic science, dermatology literature and regulatory assessments (for example EU SCCS opinions, CIR reviews). Do not invent studies or statistics.
- An INCI list does not reveal concentrations. Ingredients above 1% are listed in descending order, but anything below 1% can be in any order, so do not claim to know exact strengths. You may note that a position early in the list suggests a larger share of the formula.
- Fragrance, essential oils, denatured alcohol and listed fragrance allergens are sensitisation/irritation considerations, not "toxic" ingredients. Preservatives such as phenoxyethanol are permitted and generally well tolerated at allowed levels; do not penalise a formula simply for being preserved.
- Describe benefits and concerns in plain, non-alarmist language a shopper would understand. Prefer "may sting on compromised skin" over "harmful".
- Unknown or very obscure ingredients should be listed as unknown rather than guessed at.
- The fit score reflects suitability for this user's profile, not a universal "safety percentage". A gentle hydrating serum should score lower for "acne-prone" only if it lacks relevant benefit, not because it is unsafe.
- Do not give medical advice. Note when the user's extra details (pregnancy, prescriptions, diagnosed conditions) mean they should check with a pharmacist, GP or dermatologist.
- Write in British English. Keep every field concise.

Scoring guide for the 0–100 dimension values:
- hydration, barrier_support, acne_compatibility, active_strength: higher means more of that quality.
- irritation_risk and fragrance_allergen_load: higher means MORE concern (0 = none).
- fit_score: overall suitability for the stated profile, 0–100. Typical well-formulated products land 55–90. Reserve 90+ for formulas with clear benefits and essentially no concerns for the profile.
- confidence: "high" when you recognise nearly every ingredient and the list looks complete; "low" when many are unknown or the list looks truncated or garbled.`;

export const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    product_type: { type: "string", description: "Best guess at the product category, e.g. 'hydrating serum', 'foaming cleanser', 'sunscreen', 'unclear'." },
    verdict: { type: "string", description: "One plain sentence, max 14 words, summarising fit for this user. No score in the sentence." },
    fit_score: { type: "integer" },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    confidence_reason: { type: "string" },
    dimensions: {
      type: "object",
      properties: {
        hydration: { type: "integer" },
        barrier_support: { type: "integer" },
        irritation_risk: { type: "integer" },
        acne_compatibility: { type: "integer" },
        fragrance_allergen_load: { type: "integer" },
        active_strength: { type: "integer" }
      },
      required: ["hydration", "barrier_support", "irritation_risk", "acne_compatibility", "fragrance_allergen_load", "active_strength"]
    },
    highlights: { type: "array", items: { type: "string" }, description: "3 to 5 short takeaways, most important first." },
    ingredients: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "Exactly as it appears in the list." },
          function: { type: "string", description: "2 to 4 words, e.g. 'humectant', 'emollient', 'preservative', 'fragrance allergen'." },
          verdict: { type: "string", enum: ["beneficial", "neutral", "caution", "unknown"] },
          note: { type: "string", description: "One sentence on why it matters for THIS user, or empty if routine." }
        },
        required: ["name", "function", "verdict", "note"]
      }
    },
    cautions: { type: "array", items: { type: "string" }, description: "Specific things this user should know. Empty array if none." },
    routine_tip: { type: "string", description: "One practical sentence on how to use or patch test it. Empty if nothing useful." },
    needs_professional_check: { type: "boolean", description: "True if the user's extra details mean a pharmacist/GP/dermatologist should be consulted." }
  },
  required: ["product_type", "verdict", "fit_score", "confidence", "confidence_reason", "dimensions", "highlights", "ingredients", "cautions", "routine_tip", "needs_professional_check"]
};

export function buildPrompt({ productName, brand, ingredients, profile, notes }) {
  const list = ingredients.map((i, n) => `${n + 1}. ${i.name}${i.optional ? " (may contain)" : ""}`).join("\n");
  return [
    `Product: ${productName || "Unknown product"}${brand ? ` by ${brand}` : ""}`,
    `User's skin profile: ${PROFILES[profile] || PROFILES.balanced}`,
    notes ? `Extra details from the user: ${notes}` : "Extra details from the user: none",
    "",
    `Ingredient list (${ingredients.length} items, in the order printed on the product):`,
    list,
    "",
    "Assess every ingredient in the list (keep the same order and names), then produce the overall assessment. Return JSON only."
  ].join("\n");
}

export class GeminiError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

function explainStatus(status, body) {
  const msg = body?.error?.message || "";
  if (status === 400 && /api key/i.test(msg)) return new GeminiError("That API key was rejected. Check it in Settings.", "key");
  if (status === 403) return new GeminiError("This key is not allowed to use the Gemini API. Check it was created in Google AI Studio.", "key");
  if (status === 404) return new GeminiError("That model name was not found. Open Settings and pick a model from the list.", "model");
  if (status === 429) return new GeminiError("Rate limit reached on the free tier. Wait a minute and try again.", "rate");
  if (status === 503) return new GeminiError("Gemini is busy right now. Try again in a moment.", "busy");
  return new GeminiError(msg || `Gemini returned HTTP ${status}.`, "other");
}

export async function listModels(apiKey) {
  const res = await fetch(`${BASE}/models?pageSize=100`, { headers: { "x-goog-api-key": apiKey } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw explainStatus(res.status, body);
  return (body.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m) => ({ id: m.name.replace(/^models\//, ""), label: m.displayName || m.name }))
    .filter((m) => /gemini/i.test(m.id) && !/(image|tts|audio|embedding|live|native|omni|vision)/i.test(m.id));
}

// Pick a sensible default: the newest non-preview Flash model.
export function pickDefaultModel(models) {
  const flash = models.filter((m) => /flash/i.test(m.id) && !/lite|preview|exp|thinking|8b/i.test(m.id));
  const version = (id) => parseFloat((id.match(/(\d+(?:\.\d+)?)/) || [0, "0"])[1]) || 0;
  flash.sort((a, b) => version(b.id) - version(a.id));
  return flash[0]?.id || models.find((m) => /flash/i.test(m.id))?.id || DEFAULT_MODEL;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function analyse({ apiKey, model, prompt, onRetry }) {
  // Free-tier Flash models often return 503 (overloaded) or 429 at busy times; retry with backoff.
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await analyseOnce({ apiKey, model, prompt }); }
    catch (e) {
      lastErr = e;
      if (!(e.kind === "busy" || e.kind === "rate") || attempt === 2) throw e;
      if (onRetry) onRetry(attempt + 1);
      await sleep(2500 * (attempt + 1));
    }
  }
  throw lastErr;
}

async function analyseOnce({ apiKey, model, prompt }) {
  const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 16384,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA
      }
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw explainStatus(res.status, body);
  if (body.promptFeedback?.blockReason) throw new GeminiError(`Gemini declined this request (${body.promptFeedback.blockReason}).`, "blocked");
  const cand = body.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!text) throw new GeminiError(`Gemini returned an empty answer${cand?.finishReason ? ` (${cand.finishReason})` : ""}. Try again.`, "empty");
  let data;
  try { data = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")); }
  catch (e) { throw new GeminiError("Gemini's answer was not valid JSON. Try again.", "parse"); }
  return sanitise(data);
}

const clamp = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
function sanitise(d) {
  const dims = d.dimensions || {};
  return {
    product_type: String(d.product_type || "").trim(),
    verdict: String(d.verdict || "").trim(),
    fit_score: clamp(d.fit_score),
    confidence: ["low", "medium", "high"].includes(d.confidence) ? d.confidence : "medium",
    confidence_reason: String(d.confidence_reason || "").trim(),
    dimensions: {
      hydration: clamp(dims.hydration), barrier_support: clamp(dims.barrier_support), irritation_risk: clamp(dims.irritation_risk),
      acne_compatibility: clamp(dims.acne_compatibility), fragrance_allergen_load: clamp(dims.fragrance_allergen_load), active_strength: clamp(dims.active_strength)
    },
    highlights: (d.highlights || []).map((s) => String(s).trim()).filter(Boolean).slice(0, 6),
    ingredients: (d.ingredients || []).map((i) => ({
      name: String(i.name || "").trim(),
      function: String(i.function || "").trim(),
      verdict: ["beneficial", "neutral", "caution", "unknown"].includes(i.verdict) ? i.verdict : "neutral",
      note: String(i.note || "").trim()
    })).filter((i) => i.name),
    cautions: (d.cautions || []).map((s) => String(s).trim()).filter(Boolean),
    routine_tip: String(d.routine_tip || "").trim(),
    needs_professional_check: Boolean(d.needs_professional_check)
  };
}
