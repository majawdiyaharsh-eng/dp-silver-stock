"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const DB_PATH = path.join(DATA_DIR, "stock.db");

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cls TEXT NOT NULL DEFAULT 's1',
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      minimum INTEGER NOT NULL DEFAULT 0 CHECK (minimum >= 0),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stock (
      location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
      PRIMARY KEY (location_id, item_id)
    );
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      at TEXT NOT NULL,
      location_id TEXT NOT NULL REFERENCES locations(id),
      item_id TEXT NOT NULL REFERENCES items(id),
      quantity INTEGER NOT NULL,
      type TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS transfers (
      id TEXT PRIMARY KEY,
      from_id TEXT NOT NULL REFERENCES locations(id),
      to_id TEXT NOT NULL REFERENCES locations(id),
      item_id TEXT NOT NULL REFERENCES items(id),
      qty_sent INTEGER NOT NULL CHECK (qty_sent > 0),
      qty_received INTEGER,
      status TEXT NOT NULL DEFAULT 'SENT',
      note TEXT NOT NULL DEFAULT '',
      sent_at TEXT NOT NULL,
      received_at TEXT
    );
  `);
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function seedIfEmpty(forceReset = false) {
  const countRow = db.prepare("SELECT COUNT(*) AS c FROM locations").get();
  if (!forceReset && countRow.c > 0) {
    db.prepare("INSERT OR IGNORE INTO locations (id, name, cls, sort_order) VALUES ('ho', 'Head Office', 'ho', 0)").run();
    return;
  }

  const now = new Date().toISOString();
  const locations = [
    ["ho", "Head Office", "ho", 0],
    ["s1", "Showroom 1", "s1", 1],
    ["s2", "Showroom 2", "s2", 2],
    ["s3", "Showroom 3", "s3", 3],
    ["s4", "Showroom 4", "s4", 4],
  ];
  const items = [
    ["sahil-set-box", "Sahil Set Box", 0, 1],
    ["payal-box", "Payal Box", 0, 1],
    ["necklace-box", "Necklace Box", 0, 1],
    ["chokar-box", "Chokar Box", 0, 1],
    ["chain-bracelet-box", "Chain / Bracelet Box", 0, 1],
    ["chain-purse", "Chain Purse", 0, 1],
    ["handle-bag-large", "Handle Bag (Large)", 0, 1],
    ["handle-bag-medium", "Handle Bag (Medium)", 0, 1],
    ["ring-box-plastic", "Ring Box Plastic", 0, 1],
    ["tops-box", "Tops Box", 0, 1],
    ["ring-box-velvet", "Ring Box Velvet", 0, 1],
    ["red-velvet-box-large", "Red Velvet Box (Large)", 0, 1],
    ["red-velvet-box-medium", "Red Velvet Box (Medium)", 0, 1],
    ["red-velvet-box-small", "Red Velvet Box (Small)", 0, 1],
    ["murti-packing-box-large", "Murti Packing Box (Large)", 0, 1],
    ["murti-packing-box-medium", "Murti Packing Box (Medium)", 0, 1],
    ["murti-packing-box-small", "Murti Packing Box (Small)", 0, 1],
    ["glassware-box", "Glassware Box", 0, 1],
    ["carry-bag", "Carry Bag", 0, 1],
    ["chunri-box", "Chunri Box", 0, 1],
  ];

  db.exec("BEGIN IMMEDIATE");
  try {
    if (forceReset) {
      db.exec("DELETE FROM transfers; DELETE FROM transactions; DELETE FROM stock; DELETE FROM items; DELETE FROM locations;");
    }
    const insLoc = db.prepare("INSERT INTO locations (id, name, cls, sort_order) VALUES (?, ?, ?, ?)");
    for (const l of locations) insLoc.run(...l);

    const insItem = db.prepare("INSERT INTO items (id, name, minimum, active, created_at) VALUES (?, ?, ?, ?, ?)");
    for (const it of items) insItem.run(...it, now);

    const insStock = db.prepare("INSERT INTO stock (location_id, item_id, quantity) VALUES (?, ?, 0)");
    for (const [locId] of locations) {
      for (const [itemId] of items) {
        insStock.run(locId, itemId);
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

initSchema();
seedIfEmpty(false);

function withTx(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const res = fn();
    db.exec("COMMIT");
    return res;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function getState() {
  const locations = db.prepare("SELECT id, name, cls FROM locations ORDER BY sort_order ASC").all();
  const items = db.prepare("SELECT id, name, minimum, active FROM items ORDER BY created_at ASC").all()
    .map((r) => ({ ...r, active: Boolean(r.active) }));
  const stockRows = db.prepare("SELECT location_id, item_id, quantity FROM stock").all();
  const stock = {};
  for (const loc of locations) stock[loc.id] = {};
  for (const r of stockRows) {
    if (!stock[r.location_id]) stock[r.location_id] = {};
    stock[r.location_id][r.item_id] = r.quantity;
  }
  const transactions = db.prepare(
    "SELECT id, at, location_id AS locationId, item_id AS itemId, quantity, type, reason, note FROM transactions ORDER BY at DESC LIMIT 1000"
  ).all();
  const transfers = db.prepare(
    "SELECT id, from_id AS fromId, to_id AS toId, item_id AS itemId, qty_sent AS qtySent, qty_received AS qtyReceived, status, note, sent_at AS sentAt, received_at AS receivedAt FROM transfers ORDER BY sent_at DESC LIMIT 300"
  ).all();
  return { locations, items, stock, transactions, transfers };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1e6) { req.destroy(); reject(new Error("Payload too large")); }
    });
    req.on("end", () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { reject(new Error("Invalid JSON")); }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function serveStatic(reqPath, res) {
  const cleanPath = reqPath === "/" ? "/index.html" : reqPath.split("?")[0];
  const fullPath = path.normalize(path.join(ROOT, cleanPath));
  if (!fullPath.startsWith(ROOT) || fullPath.includes(`${path.sep}data${path.sep}`)) {
    res.writeHead(403); res.end("Forbidden"); return;
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404); res.end("Not found"); return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (!urlPath.startsWith("/api/")) {
    serveStatic(urlPath, res);
    return;
  }

  try {
    if (req.method === "GET" && urlPath === "/api/state") {
      sendJson(res, 200, getState());
      return;
    }

    const body = await readJson(req);

    if (req.method === "POST" && urlPath === "/api/stock/add") {
      const { locationId, itemId, qty, note } = body;
      if (!Number.isInteger(qty) || qty <= 0) return sendJson(res, 400, { error: "Enter a whole quantity above 0" });
      withTx(() => {
        db.prepare(
          "INSERT INTO stock (location_id, item_id, quantity) VALUES (?, ?, ?) ON CONFLICT(location_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity"
        ).run(locationId, itemId, qty);
        db.prepare(
          "INSERT INTO transactions (id, at, location_id, item_id, quantity, type, reason, note) VALUES (?, ?, ?, ?, ?, 'ADD', '', ?)"
        ).run(uid(), new Date().toISOString(), locationId, itemId, qty, String(note || "").trim());
      });
      return sendJson(res, 200, getState());
    }

    if (req.method === "POST" && urlPath === "/api/stock/reduce") {
      const { locationId, itemId, qty, reason, note } = body;
      if (!Number.isInteger(qty) || qty <= 0) return sendJson(res, 400, { error: "Enter a whole quantity above 0" });
      withTx(() => {
        const row = db.prepare("SELECT quantity FROM stock WHERE location_id = ? AND item_id = ?").get(locationId, itemId);
        if (!row || row.quantity < qty) throw new Error("Not enough stock");
        db.prepare("UPDATE stock SET quantity = quantity - ? WHERE location_id = ? AND item_id = ?").run(qty, locationId, itemId);
        db.prepare(
          "INSERT INTO transactions (id, at, location_id, item_id, quantity, type, reason, note) VALUES (?, ?, ?, ?, ?, 'REDUCE', ?, ?)"
        ).run(uid(), new Date().toISOString(), locationId, itemId, -qty, String(reason || "Used"), String(note || "").trim());
      });
      return sendJson(res, 200, getState());
    }

    if (req.method === "POST" && urlPath === "/api/transfers/send") {
      const { fromId, toId, itemId, qty, note } = body;
      if (fromId === toId) return sendJson(res, 400, { error: "From and To showroom must be different" });
      if (!Number.isInteger(qty) || qty <= 0) return sendJson(res, 400, { error: "Enter a whole quantity above 0" });
      withTx(() => {
        const row = db.prepare("SELECT quantity FROM stock WHERE location_id = ? AND item_id = ?").get(fromId, itemId);
        if (!row || row.quantity < qty) throw new Error("Not enough stock");
        const toLoc = db.prepare("SELECT name FROM locations WHERE id = ?").get(toId);
        const now = new Date().toISOString();
        const cleanNote = String(note || "").trim();
        db.prepare("UPDATE stock SET quantity = quantity - ? WHERE location_id = ? AND item_id = ?").run(qty, fromId, itemId);
        db.prepare(
          "INSERT INTO transfers (id, from_id, to_id, item_id, qty_sent, status, note, sent_at) VALUES (?, ?, ?, ?, ?, 'SENT', ?, ?)"
        ).run(uid(), fromId, toId, itemId, qty, cleanNote, now);
        db.prepare(
          "INSERT INTO transactions (id, at, location_id, item_id, quantity, type, reason, note) VALUES (?, ?, ?, ?, ?, 'TRANSFER_OUT', '', ?)"
        ).run(uid(), now, fromId, itemId, -qty, `To ${(toLoc && toLoc.name) || toId}${cleanNote ? " — " + cleanNote : ""}`);
      });
      return sendJson(res, 200, getState());
    }

    if (req.method === "POST" && urlPath === "/api/transfers/receive") {
      const { id, qty, note } = body;
      withTx(() => {
        const tr = db.prepare("SELECT * FROM transfers WHERE id = ?").get(id);
        if (!tr || tr.status !== "SENT") throw new Error("Transfer is not pending");
        if (!Number.isInteger(qty) || qty < 0 || qty > tr.qty_sent) {
          throw new Error(`Received quantity must be between 0 and ${tr.qty_sent}`);
        }
        const now = new Date().toISOString();
        const fromLoc = db.prepare("SELECT name FROM locations WHERE id = ?").get(tr.from_id);
        const short = tr.qty_sent - qty;
        const cleanNote = String(note || "").trim();
        const detail = `From ${(fromLoc && fromLoc.name) || tr.from_id}` +
          (short > 0 ? ` — short by ${short}` : "") + (cleanNote ? " — " + cleanNote : "");

        db.prepare("UPDATE transfers SET qty_received = ?, status = 'RECEIVED', received_at = ? WHERE id = ?").run(qty, now, id);
        db.prepare(
          "INSERT INTO stock (location_id, item_id, quantity) VALUES (?, ?, ?) ON CONFLICT(location_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity"
        ).run(tr.to_id, tr.item_id, qty);
        db.prepare(
          "INSERT INTO transactions (id, at, location_id, item_id, quantity, type, reason, note) VALUES (?, ?, ?, ?, ?, 'TRANSFER_IN', '', ?)"
        ).run(uid(), now, tr.to_id, tr.item_id, qty, detail);
      });
      return sendJson(res, 200, getState());
    }

    if (req.method === "POST" && urlPath === "/api/transfers/cancel") {
      const { id } = body;
      withTx(() => {
        const tr = db.prepare("SELECT * FROM transfers WHERE id = ?").get(id);
        if (!tr || tr.status !== "SENT") throw new Error("Transfer is not pending");
        const toLoc = db.prepare("SELECT name FROM locations WHERE id = ?").get(tr.to_id);
        db.prepare("UPDATE transfers SET status = 'CANCELLED' WHERE id = ?").run(id);
        db.prepare(
          "INSERT INTO stock (location_id, item_id, quantity) VALUES (?, ?, ?) ON CONFLICT(location_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity"
        ).run(tr.from_id, tr.item_id, tr.qty_sent);
        db.prepare(
          "INSERT INTO transactions (id, at, location_id, item_id, quantity, type, reason, note) VALUES (?, ?, ?, ?, ?, 'ADJUSTMENT', 'Transfer cancelled', ?)"
        ).run(uid(), new Date().toISOString(), tr.from_id, tr.item_id, tr.qty_sent, `Returned from transfer to ${(toLoc && toLoc.name) || tr.to_id}`);
      });
      return sendJson(res, 200, getState());
    }

    if (req.method === "POST" && urlPath === "/api/items") {
      const { name, minimum } = body;
      const cleanName = String(name || "").trim();
      if (!cleanName || !Number.isInteger(minimum) || minimum < 0) {
        return sendJson(res, 400, { error: "Enter item name and a valid minimum stock" });
      }
      const id = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + uid().slice(0, 4);
      withTx(() => {
        db.prepare("INSERT INTO items (id, name, minimum, active, created_at) VALUES (?, ?, ?, 1, ?)").run(
          id, cleanName, minimum, new Date().toISOString()
        );
        const locs = db.prepare("SELECT id FROM locations").all();
        const insStock = db.prepare("INSERT OR IGNORE INTO stock (location_id, item_id, quantity) VALUES (?, ?, 0)");
        for (const l of locs) insStock.run(l.id, id);
      });
      return sendJson(res, 200, getState());
    }

    if (req.method === "PATCH" && urlPath.startsWith("/api/items/")) {
      const id = decodeURIComponent(urlPath.slice("/api/items/".length));
      if (typeof body.minimum === "number") {
        if (!Number.isInteger(body.minimum) || body.minimum < 0) return sendJson(res, 400, { error: "Minimum must be 0 or more" });
        db.prepare("UPDATE items SET minimum = ? WHERE id = ?").run(body.minimum, id);
      }
      if (typeof body.active === "boolean") {
        db.prepare("UPDATE items SET active = ? WHERE id = ?").run(body.active ? 1 : 0, id);
      }
      return sendJson(res, 200, getState());
    }

    if (req.method === "POST" && urlPath === "/api/reset") {
      seedIfEmpty(true);
      return sendJson(res, 200, getState());
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 400, { error: err.message || "Request failed" });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`DP Silver Stock Manager running at http://localhost:${PORT}`);
  console.log(`SQLite database saved at: ${DB_PATH}`);
});
