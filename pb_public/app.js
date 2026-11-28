/* =========================================================
   Finance Dashboard — vanilla JS + PocketBase
   Data lives in PocketBase (collections: transactions, settings).
   Only the light/dark theme is kept in localStorage.
   ========================================================= */

const pb = new PocketBase(location.origin);
pb.autoCancellation(false); // we fire several requests in parallel (imports, sample data)

const THEME_KEY = "finance-dashboard-theme";

const CATEGORIES = {
  expense: [
    { id: "food",          name: "Food & Dining",  emoji: "🍔", color: "#f97316" },
    { id: "groceries",     name: "Groceries",      emoji: "🛒", color: "#22c55e" },
    { id: "transport",     name: "Transport",      emoji: "🚗", color: "#3b82f6" },
    { id: "housing",       name: "Rent & Housing", emoji: "🏠", color: "#8b5cf6" },
    { id: "bills",         name: "Bills",          emoji: "💡", color: "#eab308" },
    { id: "shopping",      name: "Shopping",       emoji: "🛍️", color: "#ec4899" },
    { id: "entertainment", name: "Entertainment",  emoji: "🎬", color: "#06b6d4" },
    { id: "health",        name: "Health",         emoji: "💊", color: "#ef4444" },
    { id: "travel",        name: "Travel",         emoji: "✈️", color: "#14b8a6" },
    { id: "education",     name: "Education",      emoji: "📚", color: "#6366f1" },
    { id: "subscriptions", name: "Subscriptions",  emoji: "📺", color: "#a855f7" },
    { id: "other",         name: "Other",          emoji: "📦", color: "#94a3b8" },
  ],
  income: [
    { id: "salary",        name: "Salary",         emoji: "💼", color: "#16a34a" },
    { id: "freelance",     name: "Freelance",      emoji: "💻", color: "#0ea5e9" },
    { id: "investments",   name: "Investments",    emoji: "📈", color: "#84cc16" },
    { id: "gifts",         name: "Gifts",          emoji: "🎁", color: "#f43f5e" },
    { id: "other-income",  name: "Other income",   emoji: "💵", color: "#64748b" },
  ],
};
const ALL_CATS = [...CATEGORIES.expense, ...CATEGORIES.income];
const catById = (id) => ALL_CATS.find((c) => c.id === id) || CATEGORIES.expense.at(-1);

/* ---------- State ---------- */
let state = {
  transactions: [],
  budgets: { total: 0, cats: {} },
  currency: "USD",
  theme: localStorage.getItem(THEME_KEY)
    || (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
};
let settingsId = null;          // id of this user's row in the "settings" collection
let viewMonth = monthKey(new Date()); // "YYYY-MM"
let editingId = null;

/* ---------- Helpers ---------- */
const $ = (sel) => document.querySelector(sel);

function monthKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function shiftMonth(key, delta) {
  const [y, m] = key.split("-").map(Number);
  return monthKey(new Date(y, m - 1 + delta, 1));
}
function monthName(key, style = "long") {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: style, year: style === "long" ? "numeric" : undefined });
}
function isoDate(d) {
  return `${monthKey(d)}-${String(d.getDate()).padStart(2, "0")}`;
}
const todayISO = () => isoDate(new Date());
function parseISO(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function money(n, opts = {}) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: state.currency,
    maximumFractionDigits: opts.compact ? 0 : 2,
    minimumFractionDigits: opts.compact ? 0 : undefined,
  }).format(n);
}
function currencySymbol() {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: state.currency })
    .formatToParts(0).find((p) => p.type === "currency")?.value || "$";
}
function escapeHTML(s = "") {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function errMsg(err) {
  // PocketBase errors carry field-level details in err.response.data
  const fields = err?.response?.data;
  if (fields && Object.keys(fields).length) {
    return Object.entries(fields).map(([k, v]) => `${k}: ${v.message}`).join(" · ");
  }
  if (err?.status === 0) return "Can't reach the server. Is PocketBase running?";
  return err?.response?.message || err?.message || "Something went wrong";
}
// Run async jobs with limited parallelism (for imports / sample data)
async function runPool(items, worker, size = 8) {
  const results = [];
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await worker(items[idx]);
    }
  }));
  return results;
}

function txInMonth(key) {
  return state.transactions.filter((t) => t.date.startsWith(key));
}
function totals(list) {
  let income = 0, expense = 0;
  for (const t of list) t.type === "income" ? (income += t.amount) : (expense += t.amount);
  return { income, expense, net: income - expense };
}

/* =========================================================
   PocketBase data layer
   ========================================================= */
const userId = () => pb.authStore.record?.id;

// Convert a PocketBase record to the shape the UI uses
function fromRecord(r) {
  return {
    id: r.id,
    type: r.type,
    amount: Number(r.amount),
    category: r.category,
    date: r.date,
    method: r.method,
    note: r.note,
    created: Date.parse(r.created) || 0,
  };
}
function upsertLocal(tx) {
  const i = state.transactions.findIndex((t) => t.id === tx.id);
  if (i >= 0) state.transactions[i] = tx;
  else state.transactions.push(tx);
}

const db = {
  async loadAll() {
    const [txs, settings] = await Promise.all([
      pb.collection("transactions").getFullList({ sort: "-date,-created", batch: 500 }),
      pb.collection("settings").getList(1, 1, { filter: pb.filter("user = {:u}", { u: userId() }) }),
    ]);
    state.transactions = txs.map(fromRecord);

    let s = settings.items[0];
    if (!s) {
      s = await pb.collection("settings").create({
        user: userId(), currency: "USD", budgets: { total: 0, cats: {} },
      });
    }
    settingsId = s.id;
    state.currency = s.currency || "USD";
    state.budgets = { total: 0, cats: {}, ...(s.budgets || {}) };
  },

  async addTx(data) {
    const r = await pb.collection("transactions").create({ ...data, user: userId() });
    const tx = fromRecord(r);
    upsertLocal(tx);
    return tx;
  },

  async updateTx(id, data) {
    const r = await pb.collection("transactions").update(id, data);
    upsertLocal(fromRecord(r));
  },

  async deleteTx(id) {
    await pb.collection("transactions").delete(id);
    state.transactions = state.transactions.filter((t) => t.id !== id);
  },

  async saveSettings() {
    await pb.collection("settings").update(settingsId, {
      currency: state.currency,
      budgets: state.budgets,
    });
  },

  async addMany(list, onProgress) {
    let done = 0;
    await runPool(list, async (data) => {
      await db.addTx(data);
      onProgress?.(++done, list.length);
    });
  },

  async deleteAll() {
    const ids = state.transactions.map((t) => t.id);
    await runPool(ids, (id) => pb.collection("transactions").delete(id));
    state.transactions = [];
    state.budgets = { total: 0, cats: {} };
    await db.saveSettings();
  },

  // Live updates: changes made in another tab/device show up instantly
  async subscribe() {
    await pb.collection("transactions").subscribe("*", (e) => {
      if (e.action === "delete") state.transactions = state.transactions.filter((t) => t.id !== e.record.id);
      else upsertLocal(fromRecord(e.record));
      render();
    });
    await pb.collection("settings").subscribe(settingsId, (e) => {
      if (e.action !== "update") return;
      state.currency = e.record.currency || "USD";
      state.budgets = { total: 0, cats: {}, ...(e.record.budgets || {}) };
      render();
    });
    const s = $("#syncStatus");
    s.textContent = "Live sync on";
    s.className = "live";
  },

  unsubscribe() {
    pb.collection("transactions").unsubscribe();
    pb.collection("settings").unsubscribe();
  },
};

/* =========================================================
   Auth screen
   ========================================================= */
let authMode = "login"; // or "signup"

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  $("#authTitle").textContent = signup ? "Create your account" : "Welcome back";
  $("#authSubtitle").textContent = signup ? "Start tracking your spending in seconds." : "Sign in to see your finances.";
  $("#authSubmit").textContent = signup ? "Create account" : "Sign in";
  $("#authSwitchText").textContent = signup ? "Already have an account?" : "New here?";
  $("#authSwitch").textContent = signup ? "Sign in" : "Create an account";
  $("#authForm").password.autocomplete = signup ? "new-password" : "current-password";
  $("#authError").textContent = "";
}

function showScreen(which) {
  $("#loader").hidden = which !== "loader";
  $("#authScreen").hidden = which !== "auth";
  $("#app").hidden = which !== "app";
}

$("#authSwitch").onclick = () => setAuthMode(authMode === "login" ? "signup" : "login");

$("#authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const email = f.email.value.trim();
  const password = f.password.value;
  const err = $("#authError");
  err.textContent = "";

  if (!/^\S+@\S+\.\S+$/.test(email)) return (err.textContent = "Please enter a valid email address.");
  if (password.length < 8) return (err.textContent = "Password must be at least 8 characters.");

  const btn = $("#authSubmit");
  btn.disabled = true;
  try {
    if (authMode === "signup") {
      await pb.collection("users").create({ email, password, passwordConfirm: password });
    }
    await pb.collection("users").authWithPassword(email, password);
    f.reset();
    await startApp();
  } catch (ex) {
    err.textContent = ex?.status === 400 && authMode === "login"
      ? "Wrong email or password."
      : errMsg(ex);
  } finally {
    btn.disabled = false;
  }
});

async function startApp() {
  showScreen("loader");
  $("#loaderText").textContent = "Loading your data…";
  try {
    await db.loadAll();
  } catch (ex) {
    if (ex?.status === 401 || ex?.status === 403) {
      pb.authStore.clear();
      setAuthMode("login");
      return showScreen("auth");
    }
    $("#loaderText").textContent = errMsg(ex);
    return;
  }
  $("#accountEmail").textContent = pb.authStore.record?.email || "";
  viewMonth = monthKey(new Date());
  render();
  showScreen("app");
  db.subscribe().catch(() => { $("#syncStatus").textContent = ""; });
}

function logout() {
  db.unsubscribe();
  pb.authStore.clear();
  state.transactions = [];
  $("#settingsDialog").close();
  setAuthMode("login");
  showScreen("auth");
}

/* =========================================================
   Rendering
   ========================================================= */
function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  $("#themeToggle").textContent = state.theme === "dark" ? "☀️" : "🌙";
}

function render() {
  applyTheme();
  $("#monthLabel").textContent = monthName(viewMonth);

  const monthTx = txInMonth(viewMonth);
  renderKPIs(monthTx);
  renderDonut(monthTx);
  renderBars();
  renderTransactions(monthTx);
  renderBudgets(monthTx);
}

function renderKPIs(monthTx) {
  const cur = totals(monthTx);
  const prev = totals(txInMonth(shiftMonth(viewMonth, -1)));

  $("#kpiIncome").textContent = money(cur.income);
  $("#kpiExpense").textContent = money(cur.expense);
  $("#kpiBalance").textContent = money(cur.net);
  $("#kpiBalance").style.color = cur.net < 0 ? "var(--expense)" : "";

  setChange($("#kpiIncomeSub"), cur.income, prev.income, false);
  setChange($("#kpiExpenseSub"), cur.expense, prev.expense, true);

  const rate = cur.income > 0 ? Math.round((cur.net / cur.income) * 100) : null;
  const balSub = $("#kpiBalanceSub");
  balSub.className = "kpi-sub" + (rate !== null && rate > 0 ? " good" : "");
  balSub.textContent = rate === null ? "No income recorded" : `Savings rate ${rate}%`;

  const budget = Number(state.budgets.total) || 0;
  const bar = $("#kpiBudgetBar");
  if (budget > 0) {
    const left = budget - cur.expense;
    const pct = Math.min(100, (cur.expense / budget) * 100);
    $("#kpiBudget").textContent = money(left);
    $("#kpiBudget").style.color = left < 0 ? "var(--expense)" : "";
    bar.style.width = pct + "%";
    bar.className = pct >= 100 ? "over" : pct >= 80 ? "warn" : "";
    $("#kpiBudgetSub").textContent = left < 0
      ? `Over budget by ${money(-left)}`
      : `${Math.round(pct)}% of ${money(budget, { compact: true })} used`;
  } else {
    $("#kpiBudget").textContent = "—";
    $("#kpiBudget").style.color = "";
    bar.style.width = "0";
    $("#kpiBudgetSub").innerHTML = `<button class="link-btn" style="padding:0" onclick="openBudgets()">Set a budget</button>`;
  }
}

function setChange(el, cur, prev, higherIsBad) {
  if (!prev) {
    el.className = "kpi-sub";
    el.textContent = "No data last month";
    return;
  }
  const diff = ((cur - prev) / prev) * 100;
  const arrow = diff >= 0 ? "▲" : "▼";
  el.className = "kpi-sub " + (diff === 0 ? "" : (diff > 0) === higherIsBad ? "up" : "down");
  el.textContent = `${arrow} ${Math.abs(diff).toFixed(0)}% vs last month`;
}

/* Donut chart (SVG circles with dash arrays) */
function renderDonut(monthTx) {
  const svg = $("#donut");
  const legend = $("#legend");
  const byCat = {};
  for (const t of monthTx) if (t.type === "expense") byCat[t.category] = (byCat[t.category] || 0) + t.amount;
  const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  const activeCat = $("#filterCategory").value;

  if (!total) {
    svg.innerHTML = `
      <circle cx="100" cy="100" r="70" fill="none" stroke="var(--surface-2)" stroke-width="26"/>
      <text x="100" y="96" text-anchor="middle" class="center-label">No spending</text>
      <text x="100" y="116" text-anchor="middle" class="center-value">${money(0, { compact: true })}</text>`;
    legend.innerHTML = `<li class="no-data" style="display:block;cursor:default">Spending will appear here once you add expenses.</li>`;
    return;
  }

  const R = 70, C = 2 * Math.PI * R;
  let offset = 0;
  const gap = entries.length > 1 ? 2 : 0;
  const segs = entries.map(([id, v]) => {
    const len = (v / total) * C;
    const cat = catById(id);
    const dim = activeCat !== "all" && activeCat !== id ? 0.25 : 1;
    const s = `<circle class="seg" data-cat="${id}" cx="100" cy="100" r="${R}" fill="none"
      stroke="${cat.color}" stroke-width="26" opacity="${dim}"
      stroke-dasharray="${Math.max(0, len - gap)} ${C}" stroke-dashoffset="${-offset}"
      transform="rotate(-90 100 100)"><title>${cat.name}: ${money(v)}</title></circle>`;
    offset += len;
    return s;
  });

  const shown = activeCat !== "all" && byCat[activeCat] != null
    ? { label: catById(activeCat).name, value: byCat[activeCat] }
    : { label: "Total spent", value: total };

  svg.innerHTML = segs.join("") + `
    <text x="100" y="95" text-anchor="middle" class="center-label">${escapeHTML(shown.label)}</text>
    <text x="100" y="116" text-anchor="middle" class="center-value">${money(shown.value, { compact: true })}</text>`;

  legend.innerHTML = entries.map(([id, v]) => {
    const cat = catById(id);
    return `<li data-cat="${id}" class="${activeCat === id ? "active" : ""}" title="Click to filter">
      <span class="swatch" style="background:${cat.color}"></span>
      <span class="name">${cat.emoji} ${cat.name}</span>
      <span class="pct">${((v / total) * 100).toFixed(0)}%</span>
      <span class="amt">${money(v, { compact: true })}</span>
    </li>`;
  }).join("");
}

/* Bar chart for 6 months ending at viewed month */
function renderBars() {
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(viewMonth, i - 5));
  const data = months.map((m) => ({ m, ...totals(txInMonth(m)) }));
  const max = Math.max(1, ...data.map((d) => Math.max(d.income, d.expense)));

  $("#bars").innerHTML = data.map((d) => `
    <div class="bar-group ${d.m === viewMonth ? "current" : ""}" data-month="${d.m}"
         title="${monthName(d.m)}\nIncome: ${money(d.income)}\nExpenses: ${money(d.expense)}">
      <div class="bar-pair">
        <div class="bar income" style="height:${(d.income / max) * 100}%"></div>
        <div class="bar expense" style="height:${(d.expense / max) * 100}%"></div>
      </div>
      <span class="bar-month">${monthName(d.m, "short")}</span>
    </div>`).join("");
}

function renderTransactions(monthTx) {
  const q = $("#search").value.trim().toLowerCase();
  const type = $("#filterType").value;
  const cat = $("#filterCategory").value;

  const list = monthTx
    .filter((t) => type === "all" || t.type === type)
    .filter((t) => cat === "all" || t.category === cat)
    .filter((t) => !q || [t.note, catById(t.category).name, t.method, String(t.amount)].join(" ").toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);

  const empty = $("#emptyState");
  const box = $("#txList");

  if (!monthTx.length) {
    box.innerHTML = "";
    empty.hidden = false;
    $("#loadSample").hidden = state.transactions.length > 0;
    return;
  }
  empty.hidden = true;

  if (!list.length) {
    box.innerHTML = `<p class="no-data">No transactions match your filters.
      <button class="link-btn" id="clearFilters">Clear filters</button></p>`;
    $("#clearFilters").onclick = clearFilters;
    return;
  }

  const groups = {};
  for (const t of list) (groups[t.date] ||= []).push(t);

  const today = todayISO();
  const y = new Date(); y.setDate(y.getDate() - 1);
  const yesterday = isoDate(y);

  box.innerHTML = Object.entries(groups).map(([date, items]) => {
    const label = date === today ? "Today" : date === yesterday ? "Yesterday"
      : parseISO(date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
    const dayNet = totals(items).net;
    return `<div class="tx-day"><span>${label}</span><span>${dayNet >= 0 ? "+" : "−"}${money(Math.abs(dayNet))}</span></div>` +
      items.map((t) => {
        const c = catById(t.category);
        return `<div class="tx" data-id="${t.id}">
          <div class="tx-icon" style="background:${c.color}22">${c.emoji}</div>
          <div class="tx-main">
            <div class="tx-title">${escapeHTML(t.note || c.name)}</div>
            <div class="tx-meta">${c.name} · ${escapeHTML(t.method || "")}</div>
          </div>
          <div class="tx-amt ${t.type}">${t.type === "income" ? "+" : "−"}${money(t.amount)}</div>
          <div class="tx-actions">
            <button class="icon-btn" data-action="edit" title="Edit" aria-label="Edit">✏️</button>
            <button class="icon-btn" data-action="delete" title="Delete" aria-label="Delete">🗑️</button>
          </div>
        </div>`;
      }).join("");
  }).join("");
}

function renderBudgets(monthTx) {
  const spent = {};
  for (const t of monthTx) if (t.type === "expense") spent[t.category] = (spent[t.category] || 0) + t.amount;

  const withBudget = CATEGORIES.expense.filter((c) => Number(state.budgets.cats?.[c.id]) > 0);
  const box = $("#budgetList");

  if (!withBudget.length) {
    box.innerHTML = `<div class="budget-empty">
      <p>No category budgets yet.</p>
      <p style="margin-top:4px">Set limits to see how close you are to overspending.</p>
      <button class="btn btn-ghost" style="margin-top:12px" onclick="openBudgets()">Set budgets</button>
    </div>`;
    return;
  }

  const [yy, mm] = viewMonth.split("-").map(Number);
  const daysInMonth = new Date(yy, mm, 0).getDate();
  const isCurrent = viewMonth === monthKey(new Date());
  const daysLeft = isCurrent ? daysInMonth - new Date().getDate() + 1 : 0;

  box.innerHTML = withBudget
    .map((c) => ({ c, limit: Number(state.budgets.cats[c.id]), used: spent[c.id] || 0 }))
    .sort((a, b) => b.used / b.limit - a.used / a.limit)
    .map(({ c, limit, used }) => {
      const pct = (used / limit) * 100;
      const left = limit - used;
      const cls = pct >= 100 ? "over" : pct >= 80 ? "warn" : "";
      const hint = left < 0
        ? `<div class="hint over">Over by ${money(-left)}</div>`
        : `<div class="hint">${money(left)} left${isCurrent && daysLeft ? ` · ~${money(left / daysLeft)}/day` : ""}</div>`;
      return `<div class="budget-item">
        <div class="top">
          <span class="label">${c.emoji} ${c.name}</span>
          <span class="nums"><b>${money(used, { compact: true })}</b> / ${money(limit, { compact: true })}</span>
        </div>
        <div class="progress"><span class="${cls}" style="width:${Math.min(100, pct)}%;${cls ? "" : `background:${c.color}`}"></span></div>
        ${hint}
      </div>`;
    }).join("");
}

function populateCategoryFilter() {
  $("#filterCategory").innerHTML = `<option value="all">All categories</option>` +
    `<optgroup label="Expenses">${CATEGORIES.expense.map((c) => `<option value="${c.id}">${c.emoji} ${c.name}</option>`).join("")}</optgroup>` +
    `<optgroup label="Income">${CATEGORIES.income.map((c) => `<option value="${c.id}">${c.emoji} ${c.name}</option>`).join("")}</optgroup>`;
}

function clearFilters() {
  $("#search").value = "";
  $("#filterType").value = "all";
  $("#filterCategory").value = "all";
  render();
}

/* =========================================================
   Transaction dialog
   ========================================================= */
const txDialog = $("#txDialog");
const txForm = $("#txForm");

function renderCatPicker(type, selected) {
  const cats = CATEGORIES[type];
  if (!cats.some((c) => c.id === selected)) selected = cats[0].id;
  $("#catPicker").innerHTML = cats.map((c) => `
    <button type="button" class="cat-chip ${c.id === selected ? "selected" : ""}" data-cat="${c.id}" aria-pressed="${c.id === selected}">
      <span class="emo">${c.emoji}</span>${c.name}
    </button>`).join("");
  txForm.dataset.category = selected;
}

function openTxDialog(tx = null) {
  editingId = tx?.id || null;
  txForm.reset();
  $("#formError").textContent = "";
  $("#txDialogTitle").textContent = tx ? "Edit transaction" : "Add transaction";
  $("#txSubmit").textContent = tx ? "Save changes" : "Add";
  $("#currencySymbol").textContent = currencySymbol();

  const type = tx?.type || "expense";
  txForm.type.value = type;
  txForm.amount.value = tx?.amount ?? "";
  txForm.date.value = tx?.date || (viewMonth === monthKey(new Date()) ? todayISO() : `${viewMonth}-01`);
  txForm.method.value = tx?.method || "Card";
  txForm.note.value = tx?.note || "";
  renderCatPicker(type, tx?.category);

  txDialog.showModal();
  setTimeout(() => txForm.amount.focus(), 50);
}

txForm.addEventListener("change", (e) => {
  if (e.target.name === "type") renderCatPicker(e.target.value, null);
});

$("#catPicker").addEventListener("click", (e) => {
  const chip = e.target.closest(".cat-chip");
  if (!chip) return;
  $("#catPicker").querySelectorAll(".cat-chip").forEach((c) => {
    c.classList.toggle("selected", c === chip);
    c.setAttribute("aria-pressed", c === chip);
  });
  txForm.dataset.category = chip.dataset.cat;
});

txForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const amount = Math.round(parseFloat(txForm.amount.value) * 100) / 100;
  if (!amount || amount <= 0) {
    $("#formError").textContent = "Please enter an amount greater than zero.";
    txForm.amount.focus();
    return;
  }
  if (!txForm.date.value) {
    $("#formError").textContent = "Please choose a date.";
    return;
  }

  const data = {
    type: txForm.type.value,
    amount,
    category: txForm.dataset.category,
    date: txForm.date.value,
    method: txForm.method.value,
    note: txForm.note.value.trim(),
  };

  const btn = $("#txSubmit");
  btn.disabled = true;
  try {
    if (editingId) {
      await db.updateTx(editingId, data);
      toast("Transaction updated");
    } else {
      await db.addTx(data);
      toast(`${data.type === "income" ? "Income" : "Expense"} of ${money(amount)} added`);
    }
    viewMonth = data.date.slice(0, 7); // show the month of the saved transaction
    txDialog.close();
    render();
  } catch (ex) {
    $("#formError").textContent = errMsg(ex);
  } finally {
    btn.disabled = false;
  }
});

/* =========================================================
   Budgets dialog
   ========================================================= */
const budgetDialog = $("#budgetDialog");
const budgetForm = $("#budgetForm");

function openBudgets() {
  budgetForm.total.value = state.budgets.total || "";
  $("#budgetFields").innerHTML = CATEGORIES.expense.map((c) => `
    <label class="field">
      <span>${c.emoji} ${c.name}</span>
      <input type="number" min="0" step="1" name="cat-${c.id}" placeholder="No limit" value="${state.budgets.cats?.[c.id] || ""}" />
    </label>`).join("");
  budgetDialog.showModal();
}
window.openBudgets = openBudgets;

budgetForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const budgets = { total: Number(budgetForm.total.value) || 0, cats: {} };
  for (const c of CATEGORIES.expense) {
    const v = Number(budgetForm[`cat-${c.id}`].value);
    if (v > 0) budgets.cats[c.id] = v;
  }
  if (!budgets.total) {
    const sum = Object.values(budgets.cats).reduce((a, b) => a + b, 0);
    if (sum) budgets.total = sum;
  }
  const prev = state.budgets;
  state.budgets = budgets;
  try {
    await db.saveSettings();
    budgetDialog.close();
    render();
    toast("Budgets saved");
  } catch (ex) {
    state.budgets = prev;
    toast(errMsg(ex));
  }
});

/* =========================================================
   Delete with undo
   ========================================================= */
async function deleteTx(id) {
  const tx = state.transactions.find((t) => t.id === id);
  if (!tx) return;
  try {
    await db.deleteTx(id);
  } catch (ex) {
    return toast(errMsg(ex));
  }
  render();
  toast("Transaction deleted", "Undo", async () => {
    const { id: _old, created: _c, ...data } = tx;
    try {
      await db.addTx(data);
      render();
      toast("Restored");
    } catch (ex) {
      toast(errMsg(ex));
    }
  });
}

/* =========================================================
   Toast
   ========================================================= */
let toastTimer;
function toast(msg, actionLabel, action) {
  const el = $("#toast");
  const btn = $("#toastAction");
  $("#toastMsg").textContent = msg;
  btn.hidden = !actionLabel;
  if (actionLabel) {
    btn.textContent = actionLabel;
    btn.onclick = () => { btn.hidden = true; action(); };
  }
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), actionLabel ? 5000 : 2500);
}

/* =========================================================
   CSV import / export
   ========================================================= */
function exportCSV() {
  if (!state.transactions.length) return toast("Nothing to export yet");
  const rows = [["date", "type", "category", "amount", "method", "note"]];
  [...state.transactions].sort((a, b) => a.date.localeCompare(b.date)).forEach((t) =>
    rows.push([t.date, t.type, catById(t.category).name, t.amount.toFixed(2), t.method, t.note]));
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `transactions-${todayISO()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast("CSV exported");
}

function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQ = false;
      else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

async function importCSV(file) {
  const rows = parseCSV(await file.text());
  const header = rows.shift()?.map((h) => h.trim().toLowerCase()) || [];
  const col = (name) => header.indexOf(name);
  const list = [];
  for (const r of rows) {
    const date = r[col("date")]?.trim();
    const amount = Math.abs(parseFloat(r[col("amount")]));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !amount) continue;
    const type = r[col("type")]?.trim().toLowerCase() === "income" ? "income" : "expense";
    const catName = (r[col("category")] || "").trim().toLowerCase();
    const cat = CATEGORIES[type].find((c) => c.name.toLowerCase() === catName || c.id === catName)
      || CATEGORIES[type].at(-1);
    list.push({
      type, amount, date, category: cat.id,
      method: (r[col("method")] || "Other").slice(0, 40),
      note: (r[col("note")] || "").slice(0, 120),
    });
  }
  if (!list.length) return toast("No valid rows found in that file");
  try {
    await db.addMany(list, (n, total) => toast(`Importing… ${n}/${total}`));
    render();
    toast(`Imported ${list.length} transaction${list.length > 1 ? "s" : ""}`);
  } catch (ex) {
    render();
    toast("Import stopped: " + errMsg(ex));
  }
}

/* =========================================================
   Sample data
   ========================================================= */
async function loadSampleData() {
  const now = new Date();
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const rand = (min, max) => Math.round((min + Math.random() * (max - min)) * 100) / 100;
  const out = [];
  const add = (d, type, category, amount, note, method = "Card") =>
    out.push({ type, category, amount, method, note, date: isoDate(d) });

  for (let m = 5; m >= 0; m--) {
    const base = new Date(now.getFullYear(), now.getMonth() - m, 1);
    const lastDay = m === 0 ? now.getDate() : new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
    const day = (n) => new Date(base.getFullYear(), base.getMonth(), Math.min(n, lastDay));

    add(day(1), "income", "salary", 4200, "Monthly salary", "Bank transfer");
    if (Math.random() > 0.4) add(day(15), "income", "freelance", rand(300, 900), "Freelance project", "Bank transfer");
    add(day(2), "expense", "housing", 1350, "Rent", "Bank transfer");
    add(day(5), "expense", "bills", rand(80, 140), "Electricity & water");
    add(day(6), "expense", "bills", 55, "Internet");
    add(day(3), "expense", "subscriptions", 15.99, "Netflix");
    add(day(3), "expense", "subscriptions", 10.99, "Spotify");
    for (let i = 0; i < 6; i++) add(day(1 + i * 5), "expense", "groceries", rand(40, 110), pick(["Supermarket", "Farmers market", "Grocery run"]));
    for (let i = 0; i < 8; i++) add(day(2 + i * 3), "expense", "food", rand(9, 48), pick(["Lunch", "Coffee", "Dinner out", "Takeaway", "Brunch"]), pick(["Card", "Cash", "UPI / Wallet"]));
    for (let i = 0; i < 5; i++) add(day(3 + i * 5), "expense", "transport", rand(6, 45), pick(["Fuel", "Metro card", "Taxi", "Parking"]));
    if (Math.random() > 0.3) add(day(12), "expense", "shopping", rand(30, 220), pick(["New shoes", "Clothes", "Electronics", "Home decor"]));
    if (Math.random() > 0.4) add(day(18), "expense", "entertainment", rand(20, 80), pick(["Cinema", "Concert", "Bowling", "Video game"]));
    if (Math.random() > 0.6) add(day(20), "expense", "health", rand(20, 120), pick(["Pharmacy", "Gym membership", "Doctor visit"]));
    if (Math.random() > 0.8) add(day(22), "expense", "travel", rand(150, 600), "Weekend trip");
  }

  const list = out.filter((t) => t.date <= todayISO());
  const btn = $("#loadSample");
  btn.disabled = true;
  try {
    await db.addMany(list, (n, total) => toast(`Adding sample data… ${n}/${total}`));
    state.budgets = {
      total: 3200,
      cats: { food: 250, groceries: 450, transport: 180, shopping: 200, entertainment: 100, bills: 220, subscriptions: 40 },
    };
    await db.saveSettings();
    viewMonth = monthKey(now);
    render();
    toast("Sample data loaded — delete it anytime in Settings");
  } catch (ex) {
    render();
    toast(errMsg(ex));
  } finally {
    btn.disabled = false;
  }
}

/* =========================================================
   Event wiring
   ========================================================= */
$("#addBtn").onclick = () => openTxDialog();
$("#emptyAdd").onclick = () => openTxDialog();
$("#loadSample").onclick = loadSampleData;
$("#editBudgets").onclick = openBudgets;
$("#settingsBtn").onclick = () => { $("#currencySelect").value = state.currency; $("#settingsDialog").showModal(); };
$("#logoutBtn").onclick = logout;

$("#prevMonth").onclick = () => { viewMonth = shiftMonth(viewMonth, -1); render(); };
$("#nextMonth").onclick = () => { viewMonth = shiftMonth(viewMonth, 1); render(); };
$("#monthLabel").onclick = () => { viewMonth = monthKey(new Date()); render(); };

$("#themeToggle").onclick = () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  localStorage.setItem(THEME_KEY, state.theme);
  render();
};

$("#search").addEventListener("input", render);
$("#filterType").addEventListener("change", render);
$("#filterCategory").addEventListener("change", render);

$("#txList").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  const row = e.target.closest(".tx");
  if (!row) return;
  const id = row.dataset.id;
  if (btn?.dataset.action === "delete") deleteTx(id);
  else openTxDialog(state.transactions.find((t) => t.id === id));
});

function toggleCatFilter(id) {
  const sel = $("#filterCategory");
  sel.value = sel.value === id ? "all" : id;
  render();
}
$("#legend").addEventListener("click", (e) => { const li = e.target.closest("li[data-cat]"); if (li) toggleCatFilter(li.dataset.cat); });
$("#donut").addEventListener("click", (e) => { const s = e.target.closest("[data-cat]"); if (s) toggleCatFilter(s.dataset.cat); });

$("#bars").addEventListener("click", (e) => {
  const g = e.target.closest(".bar-group");
  if (g) { viewMonth = g.dataset.month; render(); }
});

document.querySelectorAll("dialog").forEach((d) => {
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) d.close();
    if (e.target === d) d.close(); // click on backdrop
  });
});

$("#currencySelect").addEventListener("change", async (e) => {
  const prev = state.currency;
  state.currency = e.target.value;
  render();
  try { await db.saveSettings(); }
  catch (ex) { state.currency = prev; render(); toast(errMsg(ex)); }
});
$("#exportCsv").onclick = exportCSV;
$("#importCsv").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (f) importCSV(f);
  e.target.value = "";
});
$("#clearAll").onclick = async () => {
  if (!confirm("Delete ALL your transactions and budgets from the database? This cannot be undone.")) return;
  $("#settingsDialog").close();
  toast("Deleting…");
  try {
    await db.deleteAll();
    toast("All data deleted");
  } catch (ex) {
    toast(errMsg(ex));
  }
  render();
};

// Keyboard shortcuts: N = new, ← / → = change month
document.addEventListener("keydown", (e) => {
  if ($("#app").hidden || document.querySelector("dialog[open]") || /input|select|textarea/i.test(e.target.tagName)) return;
  if (e.key === "n" || e.key === "N") { e.preventDefault(); openTxDialog(); }
  if (e.key === "ArrowLeft") $("#prevMonth").click();
  if (e.key === "ArrowRight") $("#nextMonth").click();
});

/* =========================================================
   Init
   ========================================================= */
applyTheme();
populateCategoryFilter();

if (location.protocol === "file:") {
  $("#loaderText").innerHTML = "Open this app through PocketBase:<br><b>http://127.0.0.1:8090</b>";
} else if (pb.authStore.isValid) {
  // Refresh the saved session, then load data
  pb.collection("users").authRefresh()
    .then(startApp)
    .catch(() => { pb.authStore.clear(); setAuthMode("login"); showScreen("auth"); });
} else {
  setAuthMode("login");
  showScreen("auth");
}
