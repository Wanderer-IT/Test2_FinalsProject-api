// Live Swagger UI (T-11). Served at /api-docs; the specification itself is openapi.json / openapi.yaml in the repo root.
// swagger-ui-dist is loaded from a pinned CDN version so the API needs no extra npm dependency.
const express = require("express");
const fs = require("fs");
const path = require("path");

const router = express.Router();
const root = path.join(__dirname, "..");
const SWAGGER_UI = "5.17.14";

const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Brew Go API docs</title>
<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@${SWAGGER_UI}/swagger-ui.css">
</head><body>
<div id="swagger-ui"></div>
<script src="https://unpkg.com/swagger-ui-dist@${SWAGGER_UI}/swagger-ui-bundle.js"></script>
<script>
window.ui = SwaggerUIBundle({ url: "/api-docs/openapi.json", dom_id: "#swagger-ui", deepLinking: true, persistAuthorization: false });
</script>
</body></html>`;

router.get("/", (req, res) => res.type("html").send(page));
router.get("/openapi.json", (req, res) => res.type("application/json").send(fs.readFileSync(path.join(root, "openapi.json"), "utf8")));
router.get("/openapi.yaml", (req, res) => res.type("text/yaml").send(fs.readFileSync(path.join(root, "openapi.yaml"), "utf8")));

module.exports = router;
