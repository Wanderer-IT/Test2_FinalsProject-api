const { AiProvider } = require("./AiProvider");

// Offline provider for automated tests and development without a key (AI_PROVIDER=mock).
// It reads the CANDIDATES block of the prompt and picks by keyword. It is NOT a real AI and is not used for the demo.
const SYNONYMS = {
  sweet: ["sweet", "dessert", "sugary", "treat"], creamy: ["creamy", "cream", "smooth", "milky"],
  strong: ["strong", "bold", "wake", "energy", "tired", "caffeine"], iced: ["cold", "iced", "ice", "refreshing", "summer"],
  hot: ["hot", "warm", "cozy", "rainy"], pastry: ["pastry", "snack", "hungry", "breakfast", "bread"],
  plantbased: ["vegan", "plant", "dairy-free", "lactose", "oat"], caramel: ["caramel"], chocolate: ["chocolate", "cocoa"],
};

class MockAiProvider extends AiProvider {
  get name() { return "mock"; }
  async generate({ user }) {
    const request = (user.match(/<customer_request>\n([\s\S]*?)\n<\/customer_request>/) || [])[1] || "";
    const candidates = JSON.parse(user.split("CANDIDATES:\n")[1] || "[]");
    const text = request.toLowerCase();
    const wanted = Object.entries(SYNONYMS).filter(([, words]) => words.some((w) => text.includes(w))).map(([tag]) => tag);
    const picks = candidates
      .map((c) => ({ c, score: c.tags.filter((t) => wanted.includes(t)).length }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.c.id - b.c.id)
      .slice(0, 4)
      .map((x) => ({ productId: x.c.id, reason: `Matches your ${wanted.join(", ")} craving` }));
    return JSON.stringify({ picks, summary: picks.length ? "Here are some picks for you." : "Nothing on the menu matches that." });
  }
}

module.exports = MockAiProvider;
