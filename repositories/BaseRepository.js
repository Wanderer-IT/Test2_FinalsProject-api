const db = require("../db/supabase");

class BaseRepository {
  constructor(collectionName) {
    this.name = collectionName;
  }

  findAll(where = {}) { return db.select(this.name, where); }
  async findOne(where) { return (await db.select(this.name, where, { limit: 1 }))[0]; }
  async findById(id) {
    const n = Number(id);
    if (!Number.isSafeInteger(n)) return undefined;
    return (await db.select(this.name, {}, { ids: [n], limit: 1 }))[0];
  }
  async findByIds(ids) {
    const list = [...new Set(ids.map(Number).filter(Number.isSafeInteger))];
    return list.length ? db.select(this.name, {}, { ids: list }) : [];
  }

  // The database assigns the id (identity column) and returns the saved document.
  create(data) { return db.insert(this.name, data); }

  update(id, changes) { return db.update(this.name, id, changes); }

  adjust(id, field, delta, min = null) { return db.adjust(this.name, id, field, delta, min); }

  async remove(id) { return (await db.remove(this.name, {}, { ids: [Number(id)] })) > 0; }
  removeWhere(where) { return db.remove(this.name, where); }
}

module.exports = BaseRepository;
