function withLogging(handler, label) {
  if (process.env.LOG_REQUESTS === "false") return handler;
  return function logged(req, res, next) {
    const started = Date.now();
    res.on("finish", () => {
      console.log(`[${req.id ? req.id.slice(0, 8) : "-"}] ${req.method} ${String(req.originalUrl).split("?")[0]} -> ${res.statusCode} (${Date.now() - started}ms) ${label}`);
    });
    return handler(req, res, next);
  };
}

function decorateController(name, controller) {
  const result = {};
  for (const [key, fn] of Object.entries(controller)) result[key] = withLogging(fn, `${name}.${key}`);
  return result;
}

module.exports = { withLogging, decorateController };
