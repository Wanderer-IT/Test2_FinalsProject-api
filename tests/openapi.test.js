// The OpenAPI file is the API contract (T-08, T-10, T-24). This test fails when routes and contract disagree.
const fs = require("fs");
const path = require("path");

let passed = 0;
const failures = [];
const check = (name, ok, extra = "") => { if (ok) { passed += 1; console.log(`  PASS  ${name}`); } else { failures.push(name); console.log(`  FAIL  ${name} ${extra}`); } };

const root = path.join(__dirname, "..");
const spec = JSON.parse(fs.readFileSync(path.join(root, "openapi.json"), "utf8"));
const routesSrc = fs.readFileSync(path.join(root, "routes", "index.js"), "utf8");

const routes = [...routesSrc.matchAll(/router\.(get|post|put|patch|delete)\("([^"]+)"/g)]
  .map((m) => `${m[1]} ${m[2].replace(/:(\w+)/g, "{$1}")}`);
const documented = Object.entries(spec.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m} ${p}`));

console.log("\n== OpenAPI contract ==");
check("spec is OpenAPI 3", /^3\./.test(spec.openapi));
check("every route in routes/index.js is documented", routes.every((r) => documented.includes(r)), routes.filter((r) => !documented.includes(r)).join(", "));
check("every documented operation exists as a route", documented.every((d) => routes.includes(d)), documented.filter((d) => !routes.includes(d)).join(", "));
check(`covers ${routes.length} endpoints`, routes.length >= 60);
const ops = Object.values(spec.paths).flatMap((o) => Object.values(o));
check("every operation has at least one example", ops.every((o) => JSON.stringify(o).includes('"example"')));
check("every operation has a success response", ops.every((o) => Object.keys(o.responses).some((c) => /^(2|3)/.test(c))));
check("error responses use the documented error shape", ops.every((o) => Object.entries(o.responses).filter(([c]) => /^(4|5)/.test(c)).every(([, r]) => r.content["application/json"].schema.$ref.endsWith("ErrorEnvelope"))));
check("protected operations declare bearer auth and a 401", ops.filter((o) => o.security && o.security.some((s) => s.bearerAuth) && !o.security.some((s) => Object.keys(s).length === 0)).every((o) => o.responses["401"]));
check("admin operations document a 403", ops.filter((o) => (o.description || "").includes("role")).every((o) => o.responses["403"]));
check("every request body is documented with an example", ops.filter((o) => o.requestBody).every((o) => o.requestBody.content["application/json"].example !== undefined));
check("all $ref targets exist", [...JSON.stringify(spec).matchAll(/#\/components\/schemas\/(\w+)/g)].every((m) => spec.components.schemas[m[1]]));
check("OpenAPI 3.0 compatible (no type arrays)", !/"type": \[/.test(JSON.stringify(spec)));
check("openapi.yaml exists", fs.existsSync(path.join(root, "openapi.yaml")));
check("paging parameters document the maximum limit", spec.paths["/products"].get.parameters.some((p) => p.name === "limit" && p.schema.maximum === 50));
check("checkout documents the Idempotency-Key header", spec.paths["/checkout"].post.parameters.some((p) => p.name === "Idempotency-Key" && p.required));
check("webhook documents the signature header", spec.paths["/webhooks/payments"].post.parameters.some((p) => p.name === "X-Webhook-Signature"));

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log("Failed:\n - " + failures.join("\n - ")); process.exit(1); }
