const config = require("../config");
const { MayaClient } = require("../services/gateways/mayaGateway");

const SHARED_SANDBOX_SECRET_HASHES = [
  "9f6fcc58e86024d398465b8b4cc05d49be153e055f83b2fb3e01fc44ae14f759",
  "7e4678591a4d50d2f5540990970db69e623b6ec4a2a58b996c8a507d164116c6",
  "d672378b5c4bb4655ac9491407150c679c59bd721b98b7830c617d6608ac928b",
  "a26f5cd88070a7225051423db8167f9f996e97bea56c53bf537a9b3a573ed0f5",
  "e910c87dc8190217acfcc15cd7d7dbcd466055cd8dc64a27357a4917034294c1",
];
// Only SHA-256 hashes of the shared public sandbox keys are kept, so no key text lives in the repository.
const sha256 = (v) => require("crypto").createHash("sha256").update(v).digest("hex");

const EVENTS = ["PAYMENT_SUCCESS", "PAYMENT_FAILED", "PAYMENT_EXPIRED", "PAYMENT_CANCELLED"];

async function main() {
  if (!config.payment.maya.secretKey) throw new Error("Set MAYA_SECRET_KEY first (see .env.example)");
  if (SHARED_SANDBOX_SECRET_HASHES.includes(sha256(config.payment.maya.secretKey))) {
    throw new Error("These are Maya's shared public sandbox keys. Webhooks would collide with other users'. Generate your own sandbox keys in Maya Business Manager first. (You don't need webhooks to test: the payment return page verifies with Maya directly.)");
  }
  if (!config.publicApiUrl.startsWith("https://")) throw new Error("PUBLIC_API_URL must be an https:// URL that Maya can reach");
  const callbackUrl = `${config.publicApiUrl}/api/v1/webhooks/maya?token=${encodeURIComponent(config.webhookSecret)}`;
  const client = new MayaClient(config.payment.maya);

  const existing = await client.listWebhooks();
  const list = Array.isArray(existing.data) ? existing.data : [];
  const ours = new URL(callbackUrl).origin;
  for (const hook of list.filter((h) => EVENTS.includes(h.name) && String(h.callbackUrl).startsWith(ours))) {
    await client.deleteWebhook(hook.id);
    console.log(`removed old ${hook.name} webhook`);
  }
  for (const name of EVENTS) {
    const res = await client.createWebhook(name, callbackUrl);
    console.log(`${name}: ${res.ok ? "registered" : `FAILED (${res.status}) ${JSON.stringify(res.data)}`}`);
  }
}
main().catch((error) => { console.error(error.message); process.exit(1); });
