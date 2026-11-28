/// <reference path="../pb_data/types.d.ts" />

// Creates the two collections the dashboard uses.
// Every record belongs to a user, and users can only see/change their own records.

const OWNER = "user = @request.auth.id";

migrate((app) => {
  const transactions = new Collection({
    type: "base",
    name: "transactions",
    listRule: OWNER,
    viewRule: OWNER,
    createRule: "@request.auth.id != '' && user = @request.auth.id",
    updateRule: OWNER + " && (@request.body.user:isset = false || @request.body.user = @request.auth.id)",
    deleteRule: OWNER,
    fields: [
      { name: "user", type: "relation", required: true, collectionId: "_pb_users_auth_", cascadeDelete: true, maxSelect: 1 },
      { name: "type", type: "select", required: true, values: ["expense", "income"], maxSelect: 1 },
      { name: "amount", type: "number", required: true, min: 0.01 },
      { name: "category", type: "text", required: true, max: 40 },
      { name: "date", type: "text", required: true, pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      { name: "method", type: "text", max: 40 },
      { name: "note", type: "text", max: 120 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE INDEX idx_transactions_user_date ON transactions (user, date)",
    ],
  });
  app.save(transactions);

  const settings = new Collection({
    type: "base",
    name: "settings",
    listRule: OWNER,
    viewRule: OWNER,
    createRule: "@request.auth.id != '' && user = @request.auth.id",
    updateRule: OWNER + " && (@request.body.user:isset = false || @request.body.user = @request.auth.id)",
    deleteRule: OWNER,
    fields: [
      { name: "user", type: "relation", required: true, collectionId: "_pb_users_auth_", cascadeDelete: true, maxSelect: 1 },
      { name: "currency", type: "text", max: 3 },
      { name: "budgets", type: "json", maxSize: 20000 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE UNIQUE INDEX idx_settings_user ON settings (user)",
    ],
  });
  app.save(settings);
}, (app) => {
  for (const name of ["settings", "transactions"]) {
    try { app.delete(app.findCollectionByNameOrId(name)); } catch (_) {}
  }
});
