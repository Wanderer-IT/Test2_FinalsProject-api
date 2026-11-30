const fs = require("fs");
const path = require("path");

(function loadEnvFile() {
  const file = path.join(__dirname, "..", ".env");
  if (!fs.existsSync(file)) return;
  fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!match || line.trim().startsWith("#")) return;
    const value = match[2].replace(/^(['"])(.*)\1$/, "$2");
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  });
})();

const mayaPublicKey = process.env.MAYA_PUBLIC_KEY || "";
const mayaSecretKey = process.env.MAYA_SECRET_KEY || "";
const port = Number(process.env.PORT) || 3000;
const frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173";
const nodeEnv = process.env.NODE_ENV || "development";
const isProduction = nodeEnv === "production";
// No built-in defaults for credentials: they must come from the environment (S-06).
const supabaseUrl = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
const geminiKey = process.env.GEMINI_API_KEY || "";
const openAiKey = process.env.OPENAI_API_KEY || "";
const aiProvider = (process.env.AI_PROVIDER || "gemini").toLowerCase();

module.exports = {
  nodeEnv,
  isProduction,
  port,
  publicApiUrl: process.env.PUBLIC_API_URL || `http://localhost:${port}`,
  frontendUrl,
  // Wildcard origins are never allowed (S-09).
  corsOrigins: (process.env.CORS_ORIGINS || `${frontendUrl},http://localhost:5173,http://localhost:4173`)
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && s !== "*"),
  // In production there is no fallback secret: an unset secret makes every webhook fail closed.
  webhookSecret: process.env.WEBHOOK_SECRET || (isProduction ? "" : "whsec_dev_only_change_me"),
  aiEnabled: process.env.AI_ENABLED !== "false",
  tokenTtlHours: Number(process.env.TOKEN_TTL_HOURS) || 12,
  requireHttps: isProduction && process.env.REQUIRE_HTTPS !== "false",
  lowStockThreshold: Number(process.env.LOW_STOCK_THRESHOLD) || 5,
  pickupSlotMinutes: 15,
  defaultSlotCapacity: Number(process.env.DEFAULT_SLOT_CAPACITY) || 5,

  ai: {
    provider: aiProvider,
    timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 8000,
    maxOutputTokens: Number(process.env.AI_MAX_OUTPUT_TOKENS) || 400,
    maxInputChars: Number(process.env.AI_MAX_INPUT_CHARS) || 200,
    rateLimitPerMin: Number(process.env.AI_RATE_LIMIT_PER_MIN) || 10,
    cacheSeconds: Number(process.env.AI_CACHE_SECONDS) || 60,
    maxCandidates: 12,
    gemini: {
      apiKey: geminiKey,
      model: process.env.AI_MODEL || "gemini-2.0-flash",
      baseUrl: (process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, ""),
    },
    openai: {
      apiKey: openAiKey,
      model: process.env.AI_MODEL || "gpt-4o-mini",
      baseUrl: (process.env.OPENAI_BASE_URL || "https://api.openai.com").replace(/\/$/, ""),
    },
  },
  rateLimit: { windowMs: 60 * 1000, max: Number(process.env.RATE_LIMIT_MAX) || 30 },

  payment: {
    provider: process.env.PAYMENT_PROVIDER || (mayaPublicKey && mayaSecretKey ? "maya" : "mock"),
    maya: {
      baseUrl: (process.env.MAYA_BASE_URL || "https://pg-sandbox.paymaya.com").replace(/\/$/, ""),
      publicKey: mayaPublicKey,
      secretKey: mayaSecretKey,
      timeoutMs: 10000,
    },
    pendingExpiryMinutes: Number(process.env.PENDING_EXPIRY_MINUTES) || 30,
  },

  supabase: {
    url: supabaseUrl,
    serviceKey: supabaseKey,
    timeoutMs: 15000,
  },

  currency: "PHP",
  deliveryFee: 50,
  pesosPerPoint: 10,
  freeDrinkPoints: 150,
  signupBonusPoints: 50,
  streakTarget: 5,
  streakRewardPoints: 25,
  pickupEtaMinutes: 10,
  deliveryEtaMinutes: 35,
};
