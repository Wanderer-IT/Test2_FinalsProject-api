// Abstract base class for AI providers (T-16, T-17). The advisor only ever talks to this contract, so Gemini, OpenAI
// and the offline test provider are interchangeable. It has two abstract operations and cannot be instantiated.
class AiProviderError extends Error {
  constructor(reason, message) { super(message || reason); this.reason = reason; }
}

class AiProvider {
  constructor() {
    if (new.target === AiProvider) throw new TypeError("AiProvider is abstract and cannot be instantiated directly");
  }

  /** Provider id: "gemini", "openai" or "mock". */
  get name() { throw new Error("AiProvider.name must be implemented by a subclass"); }

  /** Send one prompt and resolve to the model's raw text (expected to be JSON). Rejects with AiProviderError. */
  async generate({ system, user, maxOutputTokens, timeoutMs }) { throw new Error("AiProvider.generate must be implemented by a subclass"); }

  // Shared by the HTTP providers: one fetch with a timeout and no leaking of the provider's raw error body.
  async postJson(url, { headers, body, timeoutMs }) {
    let res;
    try {
      res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw new AiProviderError(error.name === "TimeoutError" || error.name === "AbortError" ? "timeout" : "network", `${this.name} request failed: ${error.name}`);
    }
    if (res.status === 429) throw new AiProviderError("rate_limited", `${this.name} rate limit`);
    if (!res.ok) throw new AiProviderError("http_error", `${this.name} returned HTTP ${res.status}`);
    try { return await res.json(); } catch { throw new AiProviderError("bad_response", `${this.name} returned a non-JSON body`); }
  }
}

module.exports = { AiProvider, AiProviderError };
