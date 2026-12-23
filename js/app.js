"use strict";
/*
  DP Silver Stock Manager
  - Local mode (default): saves data in this browser (localStorage).
  - Cloud mode (no login): set SUPABASE_URL & SUPABASE_ANON_KEY in js/config.js
    to share live stock across all phones.
*/

const STORAGE_KEY = "dpSilverStockV3";
const CFG = (typeof window !== "undefined" && window.APP_CONFIG) || {};
const SUPABASE_URL = (CFG.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const SUPABASE_KEY = (CFG.SUPABASE_ANON_KEY || "").trim();
const isCloud = Boolean(SUPABASE_URL && SUPABASE_KEY);
let isServer = false;

let LOCATIONS = [
  { id: "ho", name: "Head Office", cls: "ho" },
  { id: "s1", name: "Showroom 1", cls: "s1" },
  { id: "s2", name: "Showroom 2", cls: "s2" },
  { id: "s3", name: "Showroom 3", cls: "s3" },
  { id: "s4", name: "Showroom 4", cls: "s4" },
];

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const DEFAULT_ITEMS = [
  { id: "sahil-set-box", name: "Sahil Set Box" },
  { id: "payal-box", name: "Payal Box" },
  { id: "necklace-box", name: "Necklace Box" },
  { id: "chokar-box", name: "Chokar Box" },
  { id: "chain-bracelet-box", name: "Chain / Bracelet Box" },
  { id: "chain-purse", name: "Chain Purse" },
  { id: "handle-bag-large", name: "Handle Bag (Large)" },
  { id: "handle-bag-medium", name: "Handle Bag (Medium)" },
  { id: "ring-box-plastic", name: "Ring Box Plastic" },
  { id: "tops-box", name: "Tops Box" },
  { id: "ring-box-velvet", name: "Ring Box Velvet" },
  { id: "red-velvet-box-large", name: "Red Velvet Box (Large)" },
  { id: "red-velvet-box-medium", name: "Red Velvet Box (Medium)" },
  { id: "red-velvet-box-small", name: "Red Velvet Box (Small)" },
  { id: "murti-packing-box-large", name: "Murti Packing Box (Large)" },
  { id: "murti-packing-box-medium", name: "Murti Packing Box (Medium)" },
  { id: "murti-packing-box-small", name: "Murti Packing Box (Small)" },
  { id: "glassware-box", name: "Glassware Box" },
  { id: "carry-bag", name: "Carry Bag" },
  { id: "chunri-box", name: "Chunri Box" },
];

function seedData() {
  const items = DEFAULT_ITEMS.map((it) => ({ ...it, minimum: 0, active: true }));
  const stock = {};
  for (const loc of LOCATIONS) {
    stock[loc.id] = {};
    for (const item of items) stock[loc.id][item.id] = 0;
  }
  return { items, stock, transactions: [], transfers: [] };
}

function loadLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.stock) {
        for (const loc of LOCATIONS) {
          if (!parsed.stock[loc.id]) parsed.stock[loc.id] = {};
        }
      }
      return parsed;
    }
  } catch (e) { /* fall through to seed */ }
  const data = seedData();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  return data;
}

let db = isCloud ? { items: [], stock: {}, transactions: [], transfers: [] } : loadLocal();
let view = "dashboard";
let selectedLocation = "s1";
let selectedItem = "";
let historyFilters = { locationId: "", itemId: "", type: "", fromDate: "", toDate: "" };
let loadingCloud = false;

function saveLocal() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

/* ---------- Supabase REST / RPC client (no-login shared mode) ---------- */

async function sbFetch(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!res.ok) {
    const msg = (data && (data.message || data.error || data.hint)) || `Server error (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

async function sbRpc(fn, params) {
  return sbFetch(`rpc/${fn}`, { method: "POST", body: JSON.stringify(params) });
}

async function apiFetch(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server error (${res.status})`);
  applyServerState(data);
  return data;
}

function applyServerState(data) {
  if (data.locations && data.locations.length) {
    LOCATIONS = data.locations;
    if (!LOCATIONS.some((l) => l.id === selectedLocation)) selectedLocation = LOCATIONS[0].id;
  }
  db = {
    items: data.items || [],
    stock: data.stock || {},
    transactions: data.transactions || [],
    transfers: data.transfers || [],
  };
}

async function initLocalServer() {
  if (isCloud || typeof location === "undefined" || !location.protocol.startsWith("http")) return;
  try {
    const res = await fetch("/api/state");
    if (!res.ok) return;
    const data = await res.json();
    isServer = true;
    applyServerState(data);
    render();
  } catch (e) { /* static host without backend, keep localStorage */ }
}

async function syncFromCloud(showMsg = false) {
  if (isServer) {
    loadingCloud = true;
    render();
    try {
      await apiFetch("/api/state");
      if (showMsg) toast("Synced");
    } catch (err) {
      toast(err.message || "Could not sync");
    } finally {
      loadingCloud = false;
      render();
    }
    return;
  }
  if (!isCloud) return;
  loadingCloud = true;
  render();
  try {
    const [locs, items, stockRows, txRows, trRows] = await Promise.all([
      sbFetch("locations?select=id,name,cls&order=sort_order.asc"),
      sbFetch("items?select=id,name,minimum,active&order=created_at.asc"),
      sbFetch("stock?select=location_id,item_id,quantity"),
      sbFetch("transactions?select=id,at,location_id,item_id,quantity,type,reason,note&order=at.desc&limit=500"),
      sbFetch("transfers?select=id,from_id,to_id,item_id,qty_sent,qty_received,status,note,sent_at,received_at&order=sent_at.desc&limit=200"),
    ]);

    if (locs && locs.length) {
      LOCATIONS = locs;
      if (!LOCATIONS.some((l) => l.id === selectedLocation)) {
        selectedLocation = LOCATIONS[0].id;
      }
    }

    const stock = {};
    for (const loc of LOCATIONS) stock[loc.id] = {};
    for (const row of stockRows || []) {
      if (!stock[row.location_id]) stock[row.location_id] = {};
      stock[row.location_id][row.item_id] = row.quantity;
    }

    db = {
      items: items || [],
      stock,
      transactions: (txRows || []).map((t) => ({
        id: t.id, at: t.at, locationId: t.location_id, itemId: t.item_id,
        quantity: t.quantity, type: t.type, reason: t.reason || "", note: t.note || "",
      })),
      transfers: (trRows || []).map((t) => ({
        id: t.id, fromId: t.from_id, toId: t.to_id, itemId: t.item_id,
        qtySent: t.qty_sent, qtyReceived: t.qty_received, status: t.status,
        note: t.note || "", sentAt: t.sent_at, receivedAt: t.received_at,
      })),
    };
    if (showMsg) toast("Synced");
  } catch (err) {
    toast(err.message || "Could not sync with database");
  } finally {
    loadingCloud = false;
    render();
  }
}

/* ---------- Helpers ---------- */

function locName(id) {
  const loc = LOCATIONS.find((l) => l.id === id);
  return loc ? loc.name : id;
}
function itemName(id) {
  const item = db.items.find((i) => i.id === id);
  return item ? item.name : id;
}
function activeItems() { return db.items.filter((i) => i.active); }
function stockOf(locationId, itemId) {
  return (db.stock[locationId] && db.stock[locationId][itemId]) || 0;
}
function totalOf(locationId) {
  return activeItems().reduce((sum, i) => sum + stockOf(locationId, i.id), 0);
}
function fmtDate(iso) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  }).format(new Date(iso));
}
function istDateKey(iso) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(iso));
}
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

let toastTimer = null;
function toast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

/* ---------- Stock movements (never edit a number without a history row) ---------- */

function recordLocal(locationId, itemId, quantity, type, reason, note) {
  if (!db.stock[locationId]) db.stock[locationId] = {};
  db.stock[locationId][itemId] = stockOf(locationId, itemId) + quantity;
  db.transactions.unshift({
    id: uid(), at: new Date().toISOString(), locationId, itemId,
    quantity, type, reason: reason || "", note: note || "",
  });
}

function validQty(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/* ---------- Views ---------- */

const app = document.getElementById("app");

function locationOptions(selected) {
  return LOCATIONS.map((l) =>
    `<option value="${l.id}" ${l.id === selected ? "selected" : ""}>${esc(l.name)}</option>`).join("");
}
function itemOptions(selected) {
  return activeItems().map((i) =>
    `<option value="${i.id}" ${i.id === selected ? "selected" : ""}>${esc(i.name)}</option>`).join("");
}

function renderDashboard() {
  if (isCloud && loadingCloud && !db.items.length) {
    app.innerHTML = `<h2>Dashboard</h2><section class="panel"><p class="muted">Loading live stock...</p></section>`;
    return;
  }

  const cards = LOCATIONS.map((loc) => {
    const lowCount = activeItems().filter((i) => i.minimum > 0 && stockOf(loc.id, i.id) <= i.minimum).length;
    const pill = lowCount > 0
      ? `<span class="pill pill-low">${lowCount} low</span>`
      : `<span class="pill pill-ok">All OK</span>`;
    return `
    <button class="card ${loc.cls}" data-showroom="${loc.id}">
      <div class="card-top"><span class="name">${esc(loc.name)}</span>${pill}</div>
      <div class="total">${totalOf(loc.id)}</div>
      <div class="sub">total pcs &middot; tap for details</div>
    </button>`;
  }).join("");

  const low = [];
  for (const loc of LOCATIONS) {
    for (const item of activeItems()) {
      const qty = stockOf(loc.id, item.id);
      if (item.minimum > 0 && qty <= item.minimum) low.push({ loc, item, qty });
    }
  }
  const lowHtml = low.length
    ? `<ul class="clean">${low.map((r) => `
        <li class="row">
          <span>${esc(r.item.name)}, ${esc(r.loc.name)}: only ${r.qty} left</span>
          <button class="small-btn" type="button" data-quick-add="${r.loc.id}" data-quick-item="${r.item.id}">Add +</button>
        </li>`).join("")}</ul>`
    : `<p class="muted">No low stock. All items are above minimum.</p>`;

  const pending = db.transfers.filter((t) => t.status === "SENT");
  const pendingHtml = pending.length
    ? `<ul class="clean">${pending.map((t) => `
        <li>
          <div class="row"><strong>${esc(itemName(t.itemId))} &times; ${t.qtySent}</strong>
          <span class="muted">${fmtDate(t.sentAt)}</span></div>
          <div class="muted">${esc(locName(t.fromId))} &rarr; ${esc(locName(t.toId))} &middot; In Transit</div>
          <div class="receive-box">
            <input type="number" min="0" step="1" value="${t.qtySent}" id="recv-qty-${t.id}" aria-label="Received quantity" />
            <input type="text" placeholder="Note (optional)" id="recv-note-${t.id}" aria-label="Receive note" />
            <button class="small-btn" data-receive="${t.id}">Receive</button>
            <button class="small-btn" data-cancel="${t.id}">Cancel</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="muted">No pending transfers.</p>`;

  const grandTotal = LOCATIONS.reduce((sum, l) => sum + totalOf(l.id), 0);
  const totalAlerts = low.length;
  const heroHtml = `
    <div class="hero-summary">
      <div>
        <div class="hero-label">TOTAL PACKING STOCK</div>
        <div class="hero-total">${grandTotal} <span style="font-size:14px;font-weight:600;">pcs</span></div>
      </div>
      <div class="hero-meta">
        <div><strong>${activeItems().length}</strong> active items</div>
        <div><strong>${totalAlerts}</strong> low stock alerts</div>
      </div>
    </div>`;

  app.innerHTML = `
    <h2>Dashboard</h2>
    ${heroHtml}
    <div class="grid">${cards}</div>
    <div class="actions">
      <button class="btn btn-primary" data-nav="add">+ Add</button>
      <button class="btn btn-soft" data-nav="reduce">&minus; Reduce</button>
      <button class="btn btn-soft" data-nav="transfer">&harr; Transfer</button>
    </div>
    <h3>Low Stock Alert</h3>
    <section class="panel alert">${lowHtml}</section>
    <h3>Pending Transfers</h3>
    <section class="panel">${pendingHtml}</section>`;
}

function renderShowroom() {
  const loc = LOCATIONS.find((l) => l.id === selectedLocation) || LOCATIONS[0];
  const renderList = (query = "") => {
    const q = query.trim().toLowerCase();
    const filtered = activeItems().filter((i) => !q || i.name.toLowerCase().includes(q));
    return filtered.length ? filtered.map((item) => {
      const qty = stockOf(loc.id, item.id);
      const low = item.minimum > 0 && qty <= item.minimum;
      return `<li class="row"><span><strong>${esc(item.name)}</strong><br>
        <span class="muted">${item.minimum > 0 ? `Minimum ${item.minimum} pcs` : "No minimum set"}</span></span>
        <strong ${low ? 'style="color:var(--red)"' : ""}>${qty} pcs</strong></li>`;
    }).join("") : `<li class="muted">No items match "${esc(query)}".</li>`;
  };
  app.innerHTML = `
    <button class="small-btn" data-nav="dashboard">&larr; Back</button>
    <h2>${esc(loc.name)} — Item-wise Stock</h2>
    <section class="panel">
      <input type="search" id="showroom-search" class="search-box" placeholder="Search item (e.g. Ring, Box, Bag)..." />
      <ul class="clean" id="showroom-list">${renderList("")}</ul>
    </section>
    <div class="actions">
      <button class="btn btn-primary" data-nav="add">+ Add</button>
      <button class="btn btn-soft" data-nav="reduce">&minus; Reduce</button>
      <button class="btn btn-soft" data-nav="transfer">&harr; Transfer</button>
    </div>`;
  document.getElementById("showroom-search").addEventListener("input", (e) => {
    document.getElementById("showroom-list").innerHTML = renderList(e.target.value);
  });
}

function renderAdd() {
  app.innerHTML = `
    <h2>Stock Add</h2>
    <section class="panel">
      <form id="add-form">
        <label for="add-location">Showroom</label>
        <select id="add-location">${locationOptions(selectedLocation)}</select>
        <label for="add-item">Item</label>
        <select id="add-item">${itemOptions(selectedItem)}</select>
        <p class="muted" id="add-current"></p>
        <label for="add-qty">Quantity (pcs)</label>
        <input id="add-qty" type="number" min="1" step="1" inputmode="numeric" placeholder="Enter quantity" required />
        <div class="quick-chips">
          <button type="button" class="chip-btn" data-qty-target="add-qty" data-qty="10">+10</button>
          <button type="button" class="chip-btn" data-qty-target="add-qty" data-qty="25">+25</button>
          <button type="button" class="chip-btn" data-qty-target="add-qty" data-qty="50">+50</button>
          <button type="button" class="chip-btn" data-qty-target="add-qty" data-qty="100">+100</button>
        </div>
        <label for="add-note">Note (optional, e.g. supplier / bill no.)</label>
        <input id="add-note" type="text" placeholder="e.g. Bill #104" />
        <button class="btn btn-primary" type="submit">Save Stock</button>
      </form>
    </section>`;
  selectedItem = "";
  const updateCurrent = () => {
    const locationId = document.getElementById("add-location").value;
    const itemId = document.getElementById("add-item").value;
    document.getElementById("add-current").textContent =
      `Current stock: ${stockOf(locationId, itemId)} pcs`;
  };
  document.getElementById("add-location").addEventListener("change", updateCurrent);
  document.getElementById("add-item").addEventListener("change", updateCurrent);
  updateCurrent();
  document.getElementById("add-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    const qty = validQty(document.getElementById("add-qty").value);
    if (!qty) { toast("Enter a whole quantity above 0"); btn.disabled = false; return; }
    const locationId = document.getElementById("add-location").value;
    const itemId = document.getElementById("add-item").value;
    const note = document.getElementById("add-note").value.trim();

    try {
      if (isServer) {
        await apiFetch("/api/stock/add", {
          method: "POST", body: JSON.stringify({ locationId, itemId, qty, note }),
        });
      } else if (isCloud) {
        await sbRpc("rpc_add_stock", {
          p_tx_id: uid(), p_location_id: locationId, p_item_id: itemId, p_qty: qty, p_note: note,
        });
        await syncFromCloud();
      } else {
        recordLocal(locationId, itemId, qty, "ADD", "", note);
        saveLocal();
      }
      toast("Stock added");
      go("dashboard");
    } catch (err) {
      toast(err.message || "Could not add stock");
      btn.disabled = false;
    }
  });
}

function renderReduce() {
  app.innerHTML = `
    <h2>Stock Reduce</h2>
    <section class="panel">
      <form id="reduce-form">
        <label for="reduce-location">Showroom</label>
        <select id="reduce-location">${locationOptions(selectedLocation)}</select>
        <label for="reduce-item">Item</label>
        <select id="reduce-item">${itemOptions()}</select>
        <p class="muted" id="reduce-current"></p>
        <label for="reduce-qty">Quantity (pcs)</label>
        <input id="reduce-qty" type="number" min="1" step="1" inputmode="numeric" placeholder="Enter quantity" required />
        <div class="quick-chips">
          <button type="button" class="chip-btn" data-qty-target="reduce-qty" data-qty="5">+5</button>
          <button type="button" class="chip-btn" data-qty-target="reduce-qty" data-qty="10">+10</button>
          <button type="button" class="chip-btn" data-qty-target="reduce-qty" data-qty="25">+25</button>
          <button type="button" class="chip-btn" data-qty-target="reduce-qty" data-qty="50">+50</button>
        </div>
        <label for="reduce-reason">Reason</label>
        <select id="reduce-reason">
          <option>Used</option><option>Damaged</option><option>Lost</option><option>Other</option>
        </select>
        <label for="reduce-note">Note (optional)</label>
        <input id="reduce-note" type="text" />
        <button class="btn btn-primary" type="submit">Save</button>
      </form>
    </section>`;
  const updateCurrent = () => {
    const locationId = document.getElementById("reduce-location").value;
    const itemId = document.getElementById("reduce-item").value;
    document.getElementById("reduce-current").textContent =
      `Current stock: ${stockOf(locationId, itemId)} pcs`;
  };
  document.getElementById("reduce-location").addEventListener("change", updateCurrent);
  document.getElementById("reduce-item").addEventListener("change", updateCurrent);
  updateCurrent();
  document.getElementById("reduce-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    const qty = validQty(document.getElementById("reduce-qty").value);
    const locationId = document.getElementById("reduce-location").value;
    const itemId = document.getElementById("reduce-item").value;
    const reason = document.getElementById("reduce-reason").value;
    const note = document.getElementById("reduce-note").value.trim();
    if (!qty) { toast("Enter a whole quantity above 0"); btn.disabled = false; return; }
    if (qty > stockOf(locationId, itemId)) {
      toast("Not enough stock"); btn.disabled = false; return;
    }

    try {
      if (isServer) {
        await apiFetch("/api/stock/reduce", {
          method: "POST", body: JSON.stringify({ locationId, itemId, qty, reason, note }),
        });
      } else if (isCloud) {
        await sbRpc("rpc_reduce_stock", {
          p_tx_id: uid(), p_location_id: locationId, p_item_id: itemId,
          p_qty: qty, p_reason: reason, p_note: note,
        });
        await syncFromCloud();
      } else {
        recordLocal(locationId, itemId, -qty, "REDUCE", reason, note);
        saveLocal();
      }
      toast("Stock reduced");
      go("dashboard");
    } catch (err) {
      toast(err.message || "Could not reduce stock");
      btn.disabled = false;
    }
  });
}

function renderTransfer() {
  const defaultTo = (LOCATIONS.find((l) => l.id !== selectedLocation) || LOCATIONS[0]).id;
  app.innerHTML = `
    <h2>Transfer Stock</h2>
    <section class="panel">
      <form id="transfer-form">
        <label for="from-location">From showroom</label>
        <select id="from-location">${locationOptions(selectedLocation)}</select>
        <label for="to-location">To showroom</label>
        <select id="to-location">${locationOptions(defaultTo)}</select>
        <label for="transfer-item">Item</label>
        <select id="transfer-item">${itemOptions()}</select>
        <p class="muted" id="transfer-current"></p>
        <label for="transfer-qty">Quantity (pcs)</label>
        <input id="transfer-qty" type="number" min="1" step="1" inputmode="numeric" required />
        <label for="transfer-note">Note (optional)</label>
        <input id="transfer-note" type="text" />
        <button class="btn btn-primary" type="submit">Send Transfer</button>
      </form>
      <p class="muted">Sender stock reduces now. Receiver stock increases only after Receive on the Dashboard.</p>
    </section>`;
  const updateCurrent = () => {
    const fromId = document.getElementById("from-location").value;
    const itemId = document.getElementById("transfer-item").value;
    document.getElementById("transfer-current").textContent =
      `Current stock at ${locName(fromId)}: ${stockOf(fromId, itemId)} pcs`;
  };
  document.getElementById("from-location").addEventListener("change", updateCurrent);
  document.getElementById("transfer-item").addEventListener("change", updateCurrent);
  updateCurrent();
  document.getElementById("transfer-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    const fromId = document.getElementById("from-location").value;
    const toId = document.getElementById("to-location").value;
    const itemId = document.getElementById("transfer-item").value;
    const qty = validQty(document.getElementById("transfer-qty").value);
    const note = document.getElementById("transfer-note").value.trim();
    if (fromId === toId) { toast("From and To showroom must be different"); btn.disabled = false; return; }
    if (!qty) { toast("Enter a whole quantity above 0"); btn.disabled = false; return; }
    if (qty > stockOf(fromId, itemId)) { toast("Not enough stock"); btn.disabled = false; return; }

    try {
      if (isServer) {
        await apiFetch("/api/transfers/send", {
          method: "POST", body: JSON.stringify({ fromId, toId, itemId, qty, note }),
        });
      } else if (isCloud) {
        await sbRpc("rpc_send_transfer", {
          p_transfer_id: uid(), p_tx_id: uid(), p_from_id: fromId, p_to_id: toId,
          p_item_id: itemId, p_qty: qty, p_note: note,
        });
        await syncFromCloud();
      } else {
        const transfer = {
          id: uid(), fromId, toId, itemId, qtySent: qty, qtyReceived: null,
          status: "SENT", note, sentAt: new Date().toISOString(), receivedAt: null,
        };
        db.transfers.unshift(transfer);
        recordLocal(fromId, itemId, -qty, "TRANSFER_OUT", "", `To ${locName(toId)}${note ? " — " + note : ""}`);
        saveLocal();
      }
      toast("Transfer sent");
      go("dashboard");
    } catch (err) {
      toast(err.message || "Could not send transfer");
      btn.disabled = false;
    }
  });
}

async function receiveTransfer(id) {
  const transfer = db.transfers.find((t) => t.id === id);
  if (!transfer || transfer.status !== "SENT") return;
  const qtyInput = document.getElementById("recv-qty-" + id);
  const noteInput = document.getElementById("recv-note-" + id);
  const qty = Number(qtyInput.value);
  if (!Number.isInteger(qty) || qty < 0 || qty > transfer.qtySent) {
    toast("Received quantity must be between 0 and " + transfer.qtySent);
    return;
  }
  const note = noteInput.value.trim();
  const short = transfer.qtySent - qty;

  try {
    if (isServer) {
      await apiFetch("/api/transfers/receive", {
        method: "POST", body: JSON.stringify({ id, qty, note }),
      });
      render();
    } else if (isCloud) {
      await sbRpc("rpc_receive_transfer", {
        p_transfer_id: id, p_tx_id: uid(), p_qty: qty, p_note: note,
      });
      await syncFromCloud();
    } else {
      transfer.qtyReceived = qty;
      transfer.status = "RECEIVED";
      transfer.receivedAt = new Date().toISOString();
      const detail = `From ${locName(transfer.fromId)}` +
        (short > 0 ? ` — short by ${short}` : "") + (note ? " — " + note : "");
      recordLocal(transfer.toId, transfer.itemId, qty, "TRANSFER_IN", "", detail);
      saveLocal();
      render();
    }
    toast(short > 0 ? `Received. Short by ${short} recorded.` : "Transfer received");
  } catch (err) {
    toast(err.message || "Could not receive transfer");
  }
}

async function cancelTransfer(id) {
  const transfer = db.transfers.find((t) => t.id === id);
  if (!transfer || transfer.status !== "SENT") return;
  try {
    if (isServer) {
      await apiFetch("/api/transfers/cancel", { method: "POST", body: JSON.stringify({ id }) });
      render();
    } else if (isCloud) {
      await sbRpc("rpc_cancel_transfer", { p_transfer_id: id, p_tx_id: uid() });
      await syncFromCloud();
    } else {
      transfer.status = "CANCELLED";
      recordLocal(transfer.fromId, transfer.itemId, transfer.qtySent, "ADJUSTMENT",
        "Transfer cancelled", `Returned from transfer to ${locName(transfer.toId)}`);
      saveLocal();
      render();
    }
    toast("Transfer cancelled, stock returned");
  } catch (err) {
    toast(err.message || "Could not cancel transfer");
  }
}

function renderHistory() {
  const types = ["", "OPENING", "ADD", "REDUCE", "TRANSFER_OUT", "TRANSFER_IN", "ADJUSTMENT"];
  const rows = db.transactions.filter((t) => {
    if (historyFilters.locationId && t.locationId !== historyFilters.locationId) return false;
    if (historyFilters.itemId && t.itemId !== historyFilters.itemId) return false;
    if (historyFilters.type && t.type !== historyFilters.type) return false;
    if (historyFilters.fromDate || historyFilters.toDate) {
      const d = istDateKey(t.at);
      if (historyFilters.fromDate && d < historyFilters.fromDate) return false;
      if (historyFilters.toDate && d > historyFilters.toDate) return false;
    }
    return true;
  });
  const list = rows.length ? rows.map((t) => {
    const cls = t.quantity > 0 ? "tx-plus" : (t.type === "REDUCE" ? "tx-minus" : "");
    return `
    <li class="tx-item ${cls}">
      <div class="row">
        <strong>${esc(itemName(t.itemId))}</strong>
        <span class="${t.quantity >= 0 ? "qty-plus" : "qty-minus"}">${t.quantity > 0 ? "+" : ""}${t.quantity}</span>
      </div>
      <div class="muted" style="margin-top:3px;">
        <span class="pill pill-type">${t.type.replace(/_/g, " ")}</span>
        ${esc(locName(t.locationId))}${t.reason ? " &middot; " + esc(t.reason) : ""}
      </div>
      ${t.note ? `<div class="muted">${esc(t.note)}</div>` : ""}
      <div class="muted">${fmtDate(t.at)} IST</div>
    </li>`;
  }).join("") : `<li class="muted">No entries match these filters.</li>`;

  const hasFilter = historyFilters.locationId || historyFilters.itemId ||
    historyFilters.type || historyFilters.fromDate || historyFilters.toDate;

  const todayKey = istDateKey(new Date().toISOString());
  const weekAgoKey = istDateKey(new Date(Date.now() - 6 * 86400000).toISOString());
  const preset = !historyFilters.fromDate && !historyFilters.toDate ? "all"
    : (historyFilters.fromDate === todayKey && historyFilters.toDate === todayKey ? "today"
      : (historyFilters.fromDate === weekAgoKey && historyFilters.toDate === todayKey ? "week" : ""));

  app.innerHTML = `
    <h2>History</h2>
    <section class="panel">
      <div class="quick-chips" style="margin-top:0; margin-bottom:10px;">
        <button type="button" class="chip-btn ${preset === "all" ? "active" : ""}" data-date-preset="all">All</button>
        <button type="button" class="chip-btn ${preset === "today" ? "active" : ""}" data-date-preset="today">Today</button>
        <button type="button" class="chip-btn ${preset === "week" ? "active" : ""}" data-date-preset="week">Last 7 Days</button>
      </div>
      <div class="filters">
        <select id="filter-location" aria-label="Filter by showroom">
          <option value="">All showrooms</option>${locationOptions(historyFilters.locationId)}
        </select>
        <select id="filter-item" aria-label="Filter by item">
          <option value="">All items</option>
          ${db.items.map((i) => `<option value="${i.id}" ${i.id === historyFilters.itemId ? "selected" : ""}>${esc(i.name)}</option>`).join("")}
        </select>
        <select id="filter-type" aria-label="Filter by type">
          ${types.map((t) => `<option value="${t}" ${t === historyFilters.type ? "selected" : ""}>${t ? t.replace(/_/g, " ") : "All types"}</option>`).join("")}
        </select>
      </div>
      <div class="date-filters">
        <div>
          <label class="filter-label" for="filter-from">From date</label>
          <input id="filter-from" type="date" value="${esc(historyFilters.fromDate)}" />
        </div>
        <div>
          <label class="filter-label" for="filter-to">To date</label>
          <input id="filter-to" type="date" value="${esc(historyFilters.toDate)}" />
        </div>
        ${hasFilter ? `<button class="small-btn" id="clear-filters" type="button">Clear</button>` : ""}
      </div>
      <p class="muted" style="margin:10px 0 4px;">Showing ${rows.length} ${rows.length === 1 ? "entry" : "entries"}</p>
      <ul class="clean">${list}</ul>
    </section>`;
  for (const [id, key] of [
    ["filter-location", "locationId"],
    ["filter-item", "itemId"],
    ["filter-type", "type"],
    ["filter-from", "fromDate"],
    ["filter-to", "toDate"],
  ]) {
    document.getElementById(id).addEventListener("change", (e) => {
      historyFilters[key] = e.target.value;
      renderHistory();
    });
  }
  const clearBtn = document.getElementById("clear-filters");
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      historyFilters = { locationId: "", itemId: "", type: "", fromDate: "", toDate: "" };
      renderHistory();
    });
  }
}

function renderItems() {
  const rows = db.items.map((item) => `
    <li>
      <div class="row"><strong>${esc(item.name)}</strong>
      <span class="muted">${item.active ? "Active" : "Inactive"}</span></div>
      <div class="receive-box">
        <input type="number" min="0" step="1" value="${item.minimum}" id="min-${item.id}" aria-label="Minimum stock for ${esc(item.name)}" />
        <button class="small-btn" data-save-min="${item.id}">Save minimum</button>
        <button class="small-btn" data-toggle-item="${item.id}">${item.active ? "Deactivate" : "Activate"}</button>
      </div>
    </li>`).join("");

  const localTools = (isCloud || isServer) ? "" : `
    <h3>Backup &amp; Restore</h3>
    <section class="panel">
      <p class="muted">Local mode saves data on this phone. Export a backup file anytime, or restore on another phone.</p>
      <div class="receive-box">
        <button class="small-btn" id="export-backup" type="button">Export Backup</button>
        <button class="small-btn" id="import-backup-btn" type="button">Restore Backup</button>
        <input type="file" id="import-backup-file" accept=".json,application/json" hidden />
      </div>
    </section>
    <h3>Reset Data</h3>
    <section class="panel">
      <p class="muted">Clear all stock entries and start fresh from 0.</p>
      <button class="small-btn" id="reset-data">Clear all data</button>
    </section>`;

  const cloudTools = (!isCloud && !isServer) ? "" : `
    <h3>Database</h3>
    <section class="panel">
      <p class="muted">${isServer ? "Connected to Localhost SQLite database (data/stock.db)." : "Connected to Supabase (no-login shared mode)."}</p>
      <div class="receive-box">
        <button class="small-btn" id="export-backup" type="button">Download Backup (JSON)</button>
        ${isServer ? `<button class="small-btn" id="reset-data" type="button">Clear all data</button>` : ""}
      </div>
    </section>`;

  app.innerHTML = `
    <h2>Items (${db.items.length})</h2>
    <section class="panel">
      <input type="search" id="items-search" class="search-box" placeholder="Search item name..." />
      <ul class="clean" id="items-list">${rows}</ul>
    </section>
    <h3>Add New Item</h3>
    <section class="panel">
      <form id="item-form">
        <label for="new-item-name">Item name</label>
        <input id="new-item-name" type="text" required />
        <label for="new-item-min">Minimum stock (pcs)</label>
        <input id="new-item-min" type="number" min="0" step="1" value="0" required />
        <button class="btn btn-primary" type="submit">Add Item</button>
      </form>
    </section>
    ${localTools}
    ${cloudTools}`;

  document.getElementById("items-search").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll("#items-list > li").forEach((li) => {
      const text = (li.textContent || "").toLowerCase();
      li.style.display = !q || text.includes(q) ? "" : "none";
    });
  });

  document.getElementById("item-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("new-item-name").value.trim();
    const minimum = Number(document.getElementById("new-item-min").value);
    if (!name || !Number.isInteger(minimum) || minimum < 0) {
      toast("Enter item name and a valid minimum stock"); return;
    }
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + uid().slice(0, 4);
    try {
      if (isServer) {
        await apiFetch("/api/items", { method: "POST", body: JSON.stringify({ name, minimum }) });
        renderItems();
      } else if (isCloud) {
        await sbRpc("rpc_add_item", { p_id: id, p_name: name, p_minimum: minimum });
        await syncFromCloud();
      } else {
        db.items.push({ id, name, minimum, active: true });
        for (const loc of LOCATIONS) {
          if (!db.stock[loc.id]) db.stock[loc.id] = {};
          db.stock[loc.id][id] = 0;
        }
        saveLocal();
        renderItems();
      }
      toast("Item added");
    } catch (err) {
      toast(err.message || "Could not add item");
    }
  });

  const exportBtn = document.getElementById("export-backup");
  if (exportBtn) {
    exportBtn.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(db, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `dp-silver-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast("Backup downloaded");
    });
  }

  const importBtn = document.getElementById("import-backup-btn");
  const importFile = document.getElementById("import-backup-file");
  if (importBtn && importFile) {
    importBtn.addEventListener("click", () => importFile.click());
    importFile.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!Array.isArray(parsed.items) || !parsed.stock || !Array.isArray(parsed.transactions)) {
            throw new Error("Invalid backup file");
          }
          db = {
            items: parsed.items,
            stock: parsed.stock,
            transactions: parsed.transactions,
            transfers: Array.isArray(parsed.transfers) ? parsed.transfers : [],
          };
          saveLocal();
          toast("Backup restored");
          go("dashboard");
        } catch (err) {
          toast("Invalid backup file");
        }
      };
      reader.readAsText(file);
    });
  }

  const resetBtn = document.getElementById("reset-data");
  if (resetBtn) {
    resetBtn.addEventListener("click", async () => {
      if (!confirm("Clear all stock entries and start fresh from 0?")) return;
      try {
        if (isServer) {
          await apiFetch("/api/reset", { method: "POST", body: "{}" });
        } else {
          db = seedData();
          saveLocal();
        }
        toast("All data cleared");
        go("dashboard");
      } catch (err) {
        toast(err.message || "Could not reset");
      }
    });
  }
}

/* ---------- Navigation ---------- */

function updateHeaderBadge() {
  const badge = document.getElementById("mode-badge");
  const refreshBtn = document.getElementById("refresh-btn");
  if (badge) badge.textContent = isServer ? "SQLite DB" : (isCloud ? "Cloud synced" : "Local mode");
  if (refreshBtn) refreshBtn.hidden = !(isCloud || isServer);
}

function render() {
  updateHeaderBadge();
  document.querySelectorAll(".bottom-nav button").forEach((b) => {
    b.classList.toggle("active", b.dataset.nav === view ||
      (view === "showroom" && b.dataset.nav === "dashboard"));
  });
  if (view === "dashboard") renderDashboard();
  else if (view === "showroom") renderShowroom();
  else if (view === "add") renderAdd();
  else if (view === "reduce") renderReduce();
  else if (view === "transfer") renderTransfer();
  else if (view === "history") renderHistory();
  else if (view === "items") renderItems();
  window.scrollTo({ top: 0 });
}
function go(next) { view = next; render(); }

const refreshBtn = document.getElementById("refresh-btn");
if (refreshBtn) {
  refreshBtn.addEventListener("click", () => syncFromCloud(true));
}

document.addEventListener("click", async (e) => {
  const quickAdd = e.target.closest("[data-quick-add]");
  if (quickAdd) {
    selectedLocation = quickAdd.dataset.quickAdd;
    selectedItem = quickAdd.dataset.quickItem || "";
    go("add");
    return;
  }
  const qtyChip = e.target.closest("[data-qty-target]");
  if (qtyChip) {
    const input = document.getElementById(qtyChip.dataset.qtyTarget);
    if (input) {
      const cur = Number(input.value) || 0;
      input.value = String(cur + Number(qtyChip.dataset.qty));
    }
    return;
  }
  const datePreset = e.target.closest("[data-date-preset]");
  if (datePreset) {
    const mode = datePreset.dataset.datePreset;
    const todayKey = istDateKey(new Date().toISOString());
    if (mode === "all") { historyFilters.fromDate = ""; historyFilters.toDate = ""; }
    else if (mode === "today") { historyFilters.fromDate = todayKey; historyFilters.toDate = todayKey; }
    else if (mode === "week") {
      historyFilters.fromDate = istDateKey(new Date(Date.now() - 6 * 86400000).toISOString());
      historyFilters.toDate = todayKey;
    }
    renderHistory();
    return;
  }
  const nav = e.target.closest("[data-nav]");
  if (nav) { go(nav.dataset.nav); return; }
  const card = e.target.closest("[data-showroom]");
  if (card) { selectedLocation = card.dataset.showroom; go("showroom"); return; }
  const receive = e.target.closest("[data-receive]");
  if (receive) { await receiveTransfer(receive.dataset.receive); return; }
  const cancel = e.target.closest("[data-cancel]");
  if (cancel) { await cancelTransfer(cancel.dataset.cancel); return; }
  const saveMin = e.target.closest("[data-save-min]");
  if (saveMin) {
    const item = db.items.find((i) => i.id === saveMin.dataset.saveMin);
    if (!item) return;
    const value = Number(document.getElementById("min-" + item.id).value);
    if (!Number.isInteger(value) || value < 0) { toast("Minimum must be 0 or more"); return; }
    try {
      if (isServer) {
        await apiFetch(`/api/items/${encodeURIComponent(item.id)}`, {
          method: "PATCH", body: JSON.stringify({ minimum: value }),
        });
        renderItems();
      } else if (isCloud) {
        await sbFetch(`items?id=eq.${encodeURIComponent(item.id)}`, {
          method: "PATCH", body: JSON.stringify({ minimum: value }),
        });
        await syncFromCloud();
      } else {
        item.minimum = value; saveLocal(); renderItems();
      }
      toast("Minimum stock saved");
    } catch (err) {
      toast(err.message || "Could not save minimum");
    }
    return;
  }
  const toggle = e.target.closest("[data-toggle-item]");
  if (toggle) {
    const item = db.items.find((i) => i.id === toggle.dataset.toggleItem);
    if (!item) return;
    try {
      if (isServer) {
        await apiFetch(`/api/items/${encodeURIComponent(item.id)}`, {
          method: "PATCH", body: JSON.stringify({ active: !item.active }),
        });
        renderItems();
      } else if (isCloud) {
        await sbFetch(`items?id=eq.${encodeURIComponent(item.id)}`, {
          method: "PATCH", body: JSON.stringify({ active: !item.active }),
        });
        await syncFromCloud();
      } else {
        item.active = !item.active; saveLocal(); renderItems();
      }
    } catch (err) {
      toast(err.message || "Could not update item");
    }
  }
});

render();
if (isCloud) syncFromCloud();
else initLocalServer();
