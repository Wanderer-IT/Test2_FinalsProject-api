// Abstract base class for payment providers (T-16, T-17).
// It declares the contract (three abstract operations) and cannot be instantiated directly.
// Concrete subclasses: MayaProvider (services/gateways/mayaGateway.js) and MockProvider (services/gateways/mockGateway.js).
// Callers (paymentService) only ever use the base-class methods, so providers are interchangeable (polymorphism).
class PaymentProvider {
  constructor() {
    if (new.target === PaymentProvider) throw new TypeError("PaymentProvider is abstract and cannot be instantiated directly");
  }

  /** Short provider id such as "maya" or "mock". */
  get name() { throw PaymentProvider.notImplemented("name"); }

  /** Create a hosted checkout session for an order. Resolves to { sessionId, checkoutUrl, status }. */
  async createSession(order, buyer) { throw PaymentProvider.notImplemented("createSession"); }

  /**
   * Ask the gateway for the real state of a session. Resolves to
   * { sessionId, status: "active"|"paid"|"failed"|"cancelled", amount?, currency?, reference? } or null if unknown.
   */
  async getSession(sessionId) { throw PaymentProvider.notImplemented("getSession"); }

  static notImplemented(member) {
    return new Error(`${this.name}.${member} must be implemented by a subclass`);
  }
}

module.exports = PaymentProvider;
