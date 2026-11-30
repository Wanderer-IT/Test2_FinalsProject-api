const express = require("express");
const { authenticate, optionalAuthenticate, requireRole } = require("../middleware/auth");
const rateLimit = require("../middleware/rateLimit");
const v = require("../middleware/validators");
const auth = require("../controllers/authController");
const users = require("../controllers/userController");
const catalog = require("../controllers/catalogController");
const cart = require("../controllers/cartController");
const orders = require("../controllers/orderController");
const payments = require("../controllers/paymentController");
const extras = require("../controllers/rewardController");
const admin = require("../controllers/adminController");
const health = require("../controllers/healthController");
const queryGuard = require("../middleware/queryGuard");
const config = require("../config");

const router = express.Router();
router.use(queryGuard);
const authLimiter = rateLimit("login");
const publicLimiter = rateLimit("public", 60);
const aiLimiter = rateLimit("AI", config.ai.rateLimitPerMin);
const staff = [authenticate, requireRole("admin")];
const floor = [authenticate, requireRole("admin", "barista")];

router.get("/health", health.check);

router.post("/auth/register", authLimiter, v.validateRegister, auth.register);
router.post("/auth/login", authLimiter, v.validateLogin, auth.login);
router.post("/auth/logout", authenticate, auth.logout);

router.get("/users/me", authenticate, users.me);
router.patch("/users/me", authenticate, v.validateProfileUpdate, users.updateMe);
router.get("/users/me/payment-methods", authenticate, users.listPaymentMethods);
router.post("/users/me/payment-methods", authenticate, v.validatePaymentMethod, users.addPaymentMethod);
router.delete("/users/me/payment-methods/:id", authenticate, users.removePaymentMethod);

router.get("/home", optionalAuthenticate, catalog.home);
router.get("/branches", catalog.listBranches);
router.get("/branches/:id", catalog.getBranch);
router.get("/branches/:id/pickup-slots", admin.pickupSlots);
router.patch("/branches/:id", ...staff, v.validateBranchPatch, admin.setSlotCapacity);
router.get("/categories", catalog.categories);
router.post("/categories", ...staff, v.validateCategoryCreate, admin.createCategory);
router.patch("/categories/:key", ...staff, v.validateCategoryPatch, admin.updateCategory);
router.delete("/categories/:key", ...staff, admin.deleteCategory);
router.get("/products", optionalAuthenticate, catalog.listProducts);
router.get("/products/:id", optionalAuthenticate, catalog.getProduct);
router.get("/products/:id/image", catalog.getProductImage);
router.put("/products/:id/image", ...staff, catalog.setProductImage);
router.post("/products", ...staff, v.validateProductCreate, catalog.createProduct);
router.put("/products/:id", ...staff, v.validateProductCreate, catalog.replaceProduct);
router.patch("/products/:id", ...staff, v.validateProductPatch, catalog.patchProduct);
router.delete("/products/:id", ...staff, catalog.deleteProduct);
router.get("/products/:id/stock-adjustments", ...staff, admin.stockHistory);
router.post("/products/:id/stock-adjustments", ...staff, v.validateStockAdjustment, admin.adjustStock);

router.get("/coupons", ...staff, admin.listCoupons);
router.post("/coupons", ...staff, v.validateCouponCreate, admin.createCoupon);
router.get("/coupons/:id", ...staff, admin.getCoupon);
router.patch("/coupons/:id", ...staff, v.validateCouponPatch, admin.updateCoupon);
router.delete("/coupons/:id", ...staff, admin.deleteCoupon);

router.get("/admin/dashboard", ...staff, admin.dashboard);

router.get("/favorites", authenticate, catalog.listFavorites);
router.post("/favorites", authenticate, v.validateFavorite, catalog.addFavorite);
router.delete("/favorites/:productId", authenticate, catalog.removeFavorite);

router.get("/cart", authenticate, cart.get);
router.delete("/cart", authenticate, cart.clear);
router.post("/cart/items", authenticate, v.validateCartItem, cart.addItem);
router.patch("/cart/items/:itemId", authenticate, v.validateCartItemUpdate, cart.updateItem);
router.delete("/cart/items/:itemId", authenticate, cart.removeItem);
router.post("/cart/coupon", authenticate, v.validateCoupon, cart.applyCoupon);
router.delete("/cart/coupon", authenticate, cart.removeCoupon);
router.post("/checkout", authenticate, v.validateCheckout, cart.checkout);

router.get("/orders", authenticate, orders.list);
router.get("/orders/:id", authenticate, orders.get);
router.post("/orders/:id/cancel", authenticate, orders.cancel);
router.post("/orders/:id/reorder", authenticate, orders.reorder);
router.post("/orders/:id/reconcile", authenticate, orders.reconcile);
router.post("/orders/:id/retry-payment", authenticate, orders.retryPayment);
router.patch("/orders/:id/status", ...floor, v.validateOrderStatus, orders.updateStatus);

router.get("/payments/sandbox/:sessionId", payments.sandboxPage);
router.post("/payments/sandbox/:sessionId/pay", payments.sandboxPay);
router.post("/payments/sandbox/:sessionId/cancel", payments.sandboxCancel);
router.post("/payments/sandbox/:sessionId/fail", payments.sandboxFail);
router.post("/webhooks/payments", payments.webhook);
router.post("/webhooks/maya", payments.mayaWebhook);

router.get("/rewards", authenticate, extras.summary);
router.get("/rewards/catalog", authenticate, extras.catalog);
router.post("/rewards/redeem", authenticate, v.validateRedeem, extras.redeem);
router.get("/rewards/coupons", authenticate, extras.coupons);
router.get("/rewards/history", authenticate, extras.history);
router.post("/rewards/streak/check-in", authenticate, extras.checkIn);

router.get("/notifications", authenticate, extras.listNotifications);
router.post("/notifications/read-all", authenticate, extras.readAllNotifications);
router.patch("/notifications/:id/read", authenticate, extras.readNotification);

router.post("/ai/recommendations", optionalAuthenticate, aiLimiter, v.validateAiQuery, extras.aiRecommend);
router.get("/contact/channels", extras.contactChannels);
router.post("/contact", publicLimiter, optionalAuthenticate, v.validateContact, extras.contact);

module.exports = router;
