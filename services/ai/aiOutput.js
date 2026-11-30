// The model's text is untrusted input. Nothing from it reaches the customer until it has been parsed, checked
// against a schema, and every product id has been matched to a real, purchasable database record (L4-03, L4-04).
class AiOutputError extends Error {}

const clean = (value, max) => String(value).replace(/[<>\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function extractJson(text) {
  const raw = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(raw); } catch { /* try the outermost braces */ }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch { /* fall through */ }
  }
  throw new AiOutputError("model output is not valid JSON");
}

/**
 * Expected: { "picks": [ { "productId": 3, "reason": "text" } ], "summary": "text" }
 * Unknown ids, duplicates, wrong types and missing fields are discarded. A structurally wrong document is rejected.
 */
exports.parse = (text, allowedIds, { maxPicks = 5 } = {}) => {
  const doc = extractJson(text);
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || !Array.isArray(doc.picks)) {
    throw new AiOutputError("model output does not match the schema");
  }
  const allowed = new Set(allowedIds);
  const seen = new Set();
  const picks = [];
  let discarded = 0;
  for (const item of doc.picks) {
    const id = typeof item === "number" ? item : item && typeof item === "object" ? item.productId : undefined;
    if (!Number.isInteger(id) || id < 1 || !allowed.has(id) || seen.has(id)) { discarded += 1; continue; }
    seen.add(id);
    const reason = item && typeof item === "object" && typeof item.reason === "string" ? clean(item.reason, 140) : "";
    picks.push({ productId: id, reason });
    if (picks.length === maxPicks) break;
  }
  const summary = typeof doc.summary === "string" && clean(doc.summary, 200) ? clean(doc.summary, 200) : null;
  return { picks, summary, discarded };
};

exports.clean = clean;
exports.AiOutputError = AiOutputError;
