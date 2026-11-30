const fs = require("fs");
const path = require("path");
const { products, productImages } = require("../repositories");
const { NotFoundError, UnprocessableError } = require("../utils/errors");

const MAX_BYTES = 1024 * 1024;
const TYPES = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/webp": (b) => b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP",
};

const PLACEHOLDER = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#fde8d8"/><path d="M60 80h70v50a20 20 0 0 1-20 20H80a20 20 0 0 1-20-20z" fill="#e07a3f"/><path d="M130 90h12a14 14 0 0 1 0 28h-12" fill="none" stroke="#e07a3f" stroke-width="8"/></svg>'
);

exports.imagePath = (productId) => `/api/v1/products/${productId}/image`;

exports.get = async (id) => {
  if (!(await products.findById(id))) throw new NotFoundError("Product", "PRODUCT_NOT_FOUND");
  const record = await productImages.findById(id);
  if (!record) return { contentType: "image/svg+xml", body: PLACEHOLDER, placeholder: true };
  return { contentType: record.contentType, body: Buffer.from(record.data, "base64"), placeholder: false };
};

exports.store = async (id, contentType, buffer) => {
  const product = await products.findById(id);
  if (!product) throw new NotFoundError("Product", "PRODUCT_NOT_FOUND");
  const looksRight = TYPES[contentType];
  if (!looksRight) throw new UnprocessableError("Image must be JPEG, PNG or WebP", "VALIDATION_ERROR", [{ field: "contentType", message: "Use image/jpeg, image/png or image/webp" }]);
  if (!buffer.length || !looksRight(buffer)) throw new UnprocessableError("The file is not a valid image of that type", "VALIDATION_ERROR", [{ field: "data", message: "Send the image as base64" }]);
  if (buffer.length > MAX_BYTES) throw new UnprocessableError("Image must be 1 MB or smaller", "VALIDATION_ERROR", [{ field: "data", message: "Image is larger than 1 MB" }]);
  await productImages.put(product.id, contentType, buffer.toString("base64"));
  await products.update(product.id, { imageUrl: exports.imagePath(product.id) });
  return { productId: product.id, contentType, sizeBytes: buffer.length, imageUrl: exports.imagePath(product.id) };
};

exports.save = (id, body) => {
  const raw = typeof body.data === "string" ? body.data.replace(/^data:[^,]*,/, "") : "";
  return exports.store(id, body.contentType, Buffer.from(raw, "base64"));
};

const FILE_TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

exports.importFolder = async (dir, { overwrite = false, log = () => {} } = {}) => {
  if (!fs.existsSync(dir)) return { stored: 0, skipped: 0 };
  const bySlug = new Map((await products.findAll()).map((p) => [slug(p.name), p]));
  let stored = 0;
  let skipped = 0;
  for (const file of fs.readdirSync(dir).sort()) {
    const ext = path.extname(file).toLowerCase();
    if (!FILE_TYPES[ext]) continue;
    const product = bySlug.get(slug(path.basename(file, ext)));
    if (!product) { log(`skip   ${file} (no product with that name)`); skipped++; continue; }
    if (!overwrite && (await productImages.findById(product.id))) { skipped++; continue; }
    const result = await exports.store(product.id, FILE_TYPES[ext], fs.readFileSync(path.join(dir, file)));
    log(`stored ${file} -> product ${product.id} (${product.name}), ${result.sizeBytes} bytes`);
    stored++;
  }
  return { stored, skipped };
};
