const { sessions, users } = require("../repositories");
const { acquire } = require("../utils/mutex");
const { UnauthorizedError, ForbiddenError } = require("../utils/errors");

const READ_ONLY = new Set(["GET", "HEAD", "OPTIONS"]);

function readToken(req) {
  const [scheme, token] = (req.headers.authorization || "").split(" ");
  return scheme === "Bearer" && token ? token : null;
}

async function loadUser(token, res, { lock }) {
  const session = await sessions.findByToken(token);
  if (!session) return { error: new UnauthorizedError("Invalid or expired token", "TOKEN_INVALID") };
  if (Date.parse(session.expiresAt) < Date.now()) {
    await sessions.removeByToken(token);
    return { error: new UnauthorizedError("Your session has expired. Please log in again.", "TOKEN_EXPIRED") };
  }
  const release = lock ? await acquire(`user:${session.userId}`) : null;
  if (release) res.once("close", release);
  const user = await users.findById(session.userId);
  if (!user) return { error: new UnauthorizedError("Account no longer exists", "TOKEN_INVALID") };
  return { user };
}

async function authenticate(req, res, next) {
  const token = readToken(req);
  if (!token) throw new UnauthorizedError("Missing bearer token", "TOKEN_MISSING");
  const { user, error } = await loadUser(token, res, { lock: !READ_ONLY.has(req.method) });
  if (error) throw error;
  req.user = user;
  req.token = token;
  next();
}

async function optionalAuthenticate(req, res, next) {
  const token = readToken(req);
  if (token) {
    const { user } = await loadUser(token, res, { lock: false });
    if (user) { req.user = user; req.token = token; }
  }
  next();
}

// requireRole("admin") or requireRole("admin", "barista"). The check always runs on the server (L1-02, S-03).
const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) throw new ForbiddenError("This action is restricted to store staff", "FORBIDDEN");
  next();
};

module.exports = { authenticate, optionalAuthenticate, requireRole };
