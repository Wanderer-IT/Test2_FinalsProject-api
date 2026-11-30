const express = require("express");
const requestId = require("./middleware/requestId");
const securityHeaders = require("./middleware/securityHeaders");
const httpsOnly = require("./middleware/httpsOnly");
const cors = require("./middleware/cors");
const { notFound, errorHandler } = require("./middleware/errorHandler");
const routes = require("./routes");
const docs = require("./routes/docs");
const app = express();
app.disable("x-powered-by");
app.set("query parser", "extended"); // Express 5 defaults to "simple"; extended parses ?a[$ne]=x into an object so queryGuard (S-05) can reject it
app.set("trust proxy", 1); // behind the hosting provider's HTTPS proxy, so req.ip and X-Forwarded-Proto are right
app.use(requestId);
app.use(securityHeaders);
app.use(httpsOnly);
app.use(cors);

// The raw body is kept on req.rawBody: webhook signatures are computed over the exact bytes received (S-07).
const keepRaw = (req, res, buf) => { req.rawBody = buf; };
const jsonSmall = express.json({ limit: "100kb", verify: keepRaw });
const jsonLarge = express.json({ limit: "2mb", verify: keepRaw });
const isImageUpload = (req) => req.method === "PUT" && /^\/api\/v1\/products\/\d+\/image$/.test(req.path);
app.use((req, res, next) => (isImageUpload(req) ? jsonLarge : jsonSmall)(req, res, next));

app.get("/", (req, res) => res.json({ name: "Brew Go API", version: "v1", docs: "/api-docs", base: "/api/v1", health: "/api/v1/health" }));
app.use("/api-docs", docs);
app.use("/api/v1", routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
