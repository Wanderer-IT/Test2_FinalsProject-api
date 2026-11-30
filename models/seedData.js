const { products, branches, promoCoupons, rewards, categories } = require("../repositories");
const { addDays, nowIso } = require("../utils/helpers");
const { buildOptionGroups } = require("../services/optionTemplates");
const { imagePath } = require("../services/imageService");

// Idempotent: every record is matched by its natural key (category key, product name, branch name, coupon code),
// so running the seed again adds only what is missing and never creates duplicates (L1-13).
async function seedCatalog() {
  for (const [key, label] of [["hot", "Hot"], ["iced", "Iced"], ["pastries", "Pastries"], ["beans", "Coffee Beans"], ["merch", "Merchandise"]]) {
    if (!(await categories.findAll({ key })).length) await categories.create({ key, label, createdAt: nowIso() });
  }
  const menu = [
    ["hot", "Spanish Latte", 150, 100, true, false, ["sweet", "creamy", "milk", "coffee", "hot"], "Espresso with steamed milk and sweetened condensed milk."],
    ["hot", "Caramel Macchiato", 150, 100, true, false, ["sweet", "caramel", "coffee", "hot", "creamy"], "Vanilla milk, espresso and a golden caramel drizzle."],
    ["hot", "Ube Cloud Brew", 150, 80, false, false, ["sweet", "ube", "creamy", "coffee", "hot"], "Purple yam cream floating over a smooth espresso."],
    ["hot", "Oat Flat White", 150, 100, false, true, ["oat", "plantbased", "strong", "coffee", "hot", "smooth"], "Velvety oat milk and a double ristretto shot."],
    ["iced", "Sea Salt Cream Cold Brew", 150, 80, true, false, ["strong", "salty", "coldbrew", "coffee", "iced", "refreshing"], "Slow-steeped cold brew topped with sea salt cream."],
    ["iced", "Iced Spanish Latte", 150, 100, true, false, ["sweet", "creamy", "coffee", "iced"], "Our best-selling Spanish latte, served over ice."],
    ["iced", "Coconut Water Cold Brew", 150, 60, false, true, ["plantbased", "coconut", "refreshing", "light", "coffee", "iced"], "Cold brew over fresh coconut water. Light and tropical."],
    ["iced", "Iced Caramel Macchiato", 150, 100, false, false, ["sweet", "caramel", "coffee", "iced", "creamy"], "Layered iced macchiato with caramel."],
    ["pastries", "Cinnamon Brioche Roll", 150, 25, false, false, ["sweet", "cinnamon", "pastry", "breakfast"], "Soft brioche swirled with cinnamon sugar."],
    ["pastries", "Matcha Cookie", 150, 0, false, false, ["matcha", "sweet", "pastry", "snack"], "Chewy cookie with white chocolate and matcha."],
    ["pastries", "Pain au Chocolat", 150, 20, false, false, ["chocolate", "sweet", "pastry", "breakfast"], "Flaky laminated pastry with dark chocolate."],
    ["pastries", "Almond Croissant", 150, 3, false, false, ["almond", "buttery", "pastry", "breakfast"], "Butter croissant filled with almond cream."],
    ["pastries", "Butter Croissant", 150, 30, true, false, ["buttery", "pastry", "breakfast", "light"], "Classic all-butter croissant, baked every morning."],
    ["hot", "Mocha Latte", 160, 90, false, false, ["sweet", "chocolate", "creamy", "coffee", "hot"], "Espresso, steamed milk and dark chocolate sauce."],
    ["beans", "House Blend Beans 250g", 380, 40, false, true, ["beans", "coffee", "balanced", "chocolate"], "Medium roast blend with notes of cocoa and toasted nuts."],
    ["beans", "Benguet Single Origin 250g", 480, 25, false, true, ["beans", "coffee", "single-origin", "fruity"], "Light-medium roast from Benguet highlands with a bright finish."],
    ["beans", "Decaf Swiss Water Beans 250g", 420, 20, false, true, ["beans", "coffee", "decaf", "smooth"], "Naturally decaffeinated beans that still taste like coffee."],
    ["merch", "Brew Go Ceramic Mug", 350, 30, false, true, ["merch", "mug", "gift"], "Handmade 12oz ceramic mug with the Brew Go mark."],
    ["merch", "Brew Go Tumbler", 650, 15, false, true, ["merch", "tumbler", "gift"], "Insulated 16oz tumbler keeps drinks hot for 6 hours."],
    ["merch", "Canvas Tote Bag", 250, 50, false, true, ["merch", "bag", "gift"], "Heavy canvas tote for beans, books and pastries."],
  ];
  for (const [category, name, price, stock, isBestSeller, plantBased, tags, description] of menu) {
    if (await products.findOne({ name })) continue;
    const created = await products.create({
      name, description, category, price, stock, isBestSeller, plantBased, tags,
      available: true,
      imageUrl: "",
      optionGroups: buildOptionGroups(category, { plantBased, name }),
      createdAt: nowIso(),
    });
    await products.update(created.id, { imageUrl: imagePath(created.id) });
  }

  for (const [name, address, city, openTime, closeTime, phone] of [
    ["BGC High Street", "9th Ave cor. 28th St, Bonifacio Global City", "Taguig City", "07:00", "21:00", "02 8123 4567"],
    ["Greenbelt Makati", "Greenbelt 3, Ayala Center", "Makati City", "08:00", "22:00", "02 8123 4568"],
    ["Iligan City Center", "Quezon Avenue, Poblacion", "Iligan City", "07:00", "20:00", "063 221 0000"],
  ]) {
    if (!(await branches.findOne({ name }))) await branches.create({ name, address, city, openTime, closeTime, phone, acceptsDelivery: true, slotCapacity: 5 });
  }

  const inAYear = addDays(new Date(), 365).toISOString();
  for (const coupon of [
    { code: "BREWGO10", title: "10% off your order", type: "percent", value: 10, minSpend: 100, expiresAt: inAYear, usageLimit: 500, perCustomerLimit: 1, active: true },
    { code: "WELCOME50", title: "PHP 50 off a PHP 200+ order", type: "fixed", value: 50, minSpend: 200, expiresAt: inAYear, usageLimit: 100, perCustomerLimit: 1, active: true },
    { code: "SUMMER20", title: "Summer 20% off (expired)", type: "percent", value: 20, minSpend: 0, expiresAt: "2025-08-31T00:00:00.000Z", usageLimit: null, perCustomerLimit: 1, active: true },
  ]) {
    if (!(await promoCoupons.findByCode(coupon.code))) await promoCoupons.create({ ...coupon, usedBy: [], createdAt: nowIso() });
  }

  for (const [title, value, pointsCost, minSpend, perk] of [
    ["PHP 10 coupon", 10, 10, 0, null],
    ["PHP 20 coupon", 20, 25, 0, null],
    ["PHP 20 coupon + Bag", 20, 50, 0, "Free tote bag"],
    ["PHP 100 coupon", 100, 100, 150, null],
    ["Free Handcrafted Drink", 150, 150, 0, null],
    ["PHP 75 coupon + Tumbler", 75, 150, 0, "Free Brew Go tumbler"],
    ["PHP 250 coupon", 250, 250, 150, null],
  ]) if (!(await rewards.findOne({ title: title.replace("PHP ", "\u20B1") }))) await rewards.create({ title: title.replace("PHP ", "\u20B1"), type: "fixed", value, pointsCost, minSpend, perk, category: perk ? "Merch" : "Bakery & Drinks" });
}

module.exports = { seedCatalog };
