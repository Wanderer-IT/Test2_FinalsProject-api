// Factory Method: callers ask for a provider by configuration and never name a concrete class (Factory pattern).
const config = require("../../config");
const MayaProvider = require("../gateways/mayaGateway").MayaProvider;
const MockProvider = require("../gateways/mockGateway");

const cache = new Map();

const creators = {
  maya() {
    if (!config.payment.maya.publicKey || !config.payment.maya.secretKey) {
      throw new Error("PAYMENT_PROVIDER=maya needs MAYA_PUBLIC_KEY and MAYA_SECRET_KEY");
    }
    return new MayaProvider();
  },
  mock: () => new MockProvider(),
};

/** Returns the (single) provider instance for a name; defaults to the configured provider. */
exports.create = (name = config.payment.provider) => {
  const make = creators[name];
  if (!make) throw new Error(`Unknown payment provider "${name}"`);
  if (!cache.has(name)) cache.set(name, make());
  return cache.get(name);
};

exports.names = () => Object.keys(creators);
exports.reset = () => cache.clear();
