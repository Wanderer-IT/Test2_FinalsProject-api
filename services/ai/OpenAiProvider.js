const { AiProvider, AiProviderError } = require("./AiProvider");

class OpenAiProvider extends AiProvider {
  constructor(settings) { super(); this.settings = settings; }
  get name() { return "openai"; }

  async generate({ system, user, maxOutputTokens, timeoutMs }) {
    const { apiKey, model, baseUrl } = this.settings;
    if (!apiKey) throw new AiProviderError("no_key", "OPENAI_API_KEY is not set");
    const data = await this.postJson(`${baseUrl}/v1/chat/completions`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeoutMs,
      body: {
        model, temperature: 0.2, max_tokens: maxOutputTokens, response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
      },
    });
    const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!text) throw new AiProviderError("bad_response", "openai returned no text");
    return text;
  }
}

module.exports = OpenAiProvider;
