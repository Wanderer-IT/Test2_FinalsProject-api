const { AiProvider, AiProviderError } = require("./AiProvider");

class GeminiProvider extends AiProvider {
  constructor(settings) { super(); this.settings = settings; }
  get name() { return "gemini"; }

  async generate({ system, user, maxOutputTokens, timeoutMs }) {
    const { apiKey, model, baseUrl } = this.settings;
    if (!apiKey) throw new AiProviderError("no_key", "GEMINI_API_KEY is not set");
    const data = await this.postJson(`${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      headers: { "x-goog-api-key": apiKey }, // header, not a query string, so the key never lands in URLs or logs
      timeoutMs,
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { responseMimeType: "application/json", maxOutputTokens, temperature: 0.2 },
      },
    });
    const text = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts
      ? data.candidates[0].content.parts.map((p) => p.text || "").join("") : "";
    if (!text) throw new AiProviderError("bad_response", "gemini returned no text");
    return text;
  }
}

module.exports = GeminiProvider;
