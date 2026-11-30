// Factory Method for AI providers: callers never name a concrete class.
const config = require("../../config");
const GeminiProvider = require("./GeminiProvider");
const OpenAiProvider = require("./OpenAiProvider");
const MockAiProvider = require("./MockAiProvider");

const creators = {
  gemini: () => new GeminiProvider(config.ai.gemini),
  openai: () => new OpenAiProvider(config.ai.openai),
  mock: () => new MockAiProvider(),
};

exports.create = (name = config.ai.provider) => {
  const make = creators[name];
  if (!make) throw new Error(`Unknown AI provider "${name}" (use gemini, openai or mock)`);
  return make();
};
exports.names = () => Object.keys(creators);
