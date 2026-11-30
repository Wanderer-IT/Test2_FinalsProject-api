const dashboardService = require("../services/dashboardService");
const couponService = require("../services/couponService");
const inventoryService = require("../services/inventoryService");
const productService = require("../services/productService");
const slotService = require("../services/slotService");
const { UnprocessableError, NotFoundError } = require("../utils/errors");
const { ok, created, noContent } = require("../utils/respond");
const { decorateController } = require("../utils/decorators");

module.exports = decorateController("admin", {
  dashboard: async (req, res) => ok(res, await dashboardService.summary()),

  listCoupons: async (req, res) => ok(res, await couponService.list()),
  getCoupon: async (req, res) => ok(res, await couponService.get(req.params.id)),
  createCoupon: async (req, res) => created(res, await couponService.create(req.body)),
  updateCoupon: async (req, res) => ok(res, await couponService.update(req.params.id, req.body)),
  deleteCoupon: async (req, res) => { await couponService.remove(req.params.id); noContent(res); },

  adjustStock: async (req, res) => {
    const { delta, setTo, reason } = req.body;
    if ((delta === undefined) === (setTo === undefined)) {
      throw new UnprocessableError("Please fix the highlighted fields", "VALIDATION_ERROR", [{ field: "delta", message: "send exactly one of delta or setTo" }]);
    }
    await productService.getRecord(req.params.id);
    const record = await inventoryService.adjust(req.params.id, { delta, setTo, reason }, { type: req.user.role, id: req.user.id });
    if (!record) throw new NotFoundError("Product", "PRODUCT_NOT_FOUND");
    created(res, record);
  },
  stockHistory: async (req, res) => {
    await productService.getRecord(req.params.id);
    const history = await inventoryService.history(Number(req.params.id));
    ok(res, history.sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id));
  },

  createCategory: async (req, res) => created(res, await productService.createCategory(req.body)),
  updateCategory: async (req, res) => ok(res, await productService.updateCategory(req.params.key, req.body)),
  deleteCategory: async (req, res) => { await productService.deleteCategory(req.params.key); noContent(res); },

  pickupSlots: async (req, res) => ok(res, await slotService.list(req.params.id)),
  setSlotCapacity: async (req, res) => ok(res, await slotService.setCapacity(req.params.id, req.body.slotCapacity)),
});
