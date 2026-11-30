const config = require("../config");
const { branches, orders } = require("../repositories");
const { manilaShift, manilaDateKey } = require("../utils/helpers");
const { ConflictError, NotFoundError } = require("../utils/errors");

// Level 3 feature 1: pickup-slot capacity. A branch can prepare only so many pickup orders per 15-minute slot.
// The rule changes the data model (branch.slotCapacity, order.pickupSlot), the API (GET /branches/:id/pickup-slots,
// SLOT_FULL on checkout) and the staff workflow (PATCH /branches/:id).
const COUNTED = ["pending_payment", "paid", "preparing"];
const toMinutes = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const toLabel = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

exports.slotFor = (pickupTime) => toLabel(Math.floor(toMinutes(pickupTime) / config.pickupSlotMinutes) * config.pickupSlotMinutes);
exports.capacityFor = (branch) => (Number.isInteger(branch.slotCapacity) ? branch.slotCapacity : config.defaultSlotCapacity);

async function bookedBySlot(branchId, dateKey) {
  const counts = new Map();
  (await orders.findAll({ branchId })).forEach((o) => {
    if (!o.pickupSlot || !COUNTED.includes(o.status) || manilaDateKey(new Date(o.createdAt)) !== dateKey) return;
    counts.set(o.pickupSlot, (counts.get(o.pickupSlot) || 0) + 1);
  });
  return counts;
}

exports.booked = async (branchId, slot, dateKey = manilaDateKey()) => (await bookedBySlot(branchId, dateKey)).get(slot) || 0;

exports.list = async (branchId) => {
  const branch = await branches.findById(branchId);
  if (!branch) throw new NotFoundError("Branch", "BRANCH_NOT_FOUND");
  const today = manilaDateKey();
  const booked = await bookedBySlot(branch.id, today);
  const capacity = exports.capacityFor(branch);
  const now = manilaShift();
  const nowMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const slots = [];
  for (let start = toMinutes(branch.openTime); start < toMinutes(branch.closeTime); start += config.pickupSlotMinutes) {
    const label = toLabel(start);
    const used = booked.get(label) || 0;
    const open = start + config.pickupSlotMinutes > nowMinutes + 10;
    slots.push({ slot: label, capacity, booked: used, remaining: Math.max(0, capacity - used), available: open && used < capacity });
  }
  return { branchId: branch.id, date: today, slotMinutes: config.pickupSlotMinutes, capacity, slots };
};

exports.assertAvailable = async (branch, pickupTime) => {
  const slot = exports.slotFor(pickupTime);
  const capacity = exports.capacityFor(branch);
  const used = await exports.booked(branch.id, slot);
  if (used >= capacity) {
    const { slots } = await exports.list(branch.id);
    const next = slots.find((s) => s.available && s.slot > slot);
    throw new ConflictError(`The ${slot} pickup slot is full`, "SLOT_FULL", { slot, capacity, booked: used, nextAvailable: next ? next.slot : null });
  }
  return slot;
};

exports.setCapacity = async (branchId, slotCapacity) => {
  const branch = await branches.findById(branchId);
  if (!branch) throw new NotFoundError("Branch", "BRANCH_NOT_FOUND");
  return branches.update(branch.id, { slotCapacity });
};
