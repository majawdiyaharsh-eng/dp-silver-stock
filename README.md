# DP Silver Stock Manager — Basic Test Version

Mobile-first stock manager for DP Silver packing stock across 4 showrooms.
This is the **basic/test version**: it runs in one browser and saves data in
that browser only (localStorage). It has **no login** and is not yet the real
multi-user system. See `WORKFLOW.md` for how this becomes the live system.

## How to run (2 minutes)

Option A — just open it:
1. Unzip the file.
2. Open the `DP-Silver-Stock-Manager-Basic` folder.
3. Double-click `index.html`. It opens in your browser.

Option B — run a small local server (closer to real hosting):
1. Open a terminal inside the folder.
2. Run: `python3 -m http.server 8000`
3. Open `http://localhost:8000` in your browser.
   On your phone (same Wi-Fi), open `http://<computer-IP>:8000`.

## What works in this basic version

- Dashboard: Showroom 1–4 cards with total stock, tap a card for item-wise stock
- Low Stock Alert (red) when stock is at or below the item minimum
- Pending Transfers with Receive (actual quantity + note) and Cancel
- Stock Add (showroom, item, quantity, note)
- Stock Reduce (reason: Used / Damaged / Lost / Other; blocked if stock is less)
- Transfer between showrooms (sender reduces on Send, receiver increases on Receive)
- History with filters (showroom, item, type), dates in IST
- Items: add item, change minimum stock, activate/deactivate
- Sample opening stock is pre-loaded so you can test immediately
- Reset sample data button on the Items screen

## Files

```
DP-Silver-Stock-Manager-Basic/
  index.html              Page structure + bottom navigation
  css/styles.css          Dark purple + silver theme, mobile-first
  js/app.js               All logic: data, stock movements, screens
  manifest.webmanifest    PWA basics (name, theme colour, icon)
  icon.svg                DP app icon
  README.md               This file
  WORKFLOW.md             Step-by-step workflow + path to the live system
```

## Important limits of the basic version

- Data lives in **one browser on one device**. Clearing browser data deletes it.
- No login: anyone with the file/link can see and change stock.
- Staff of different showrooms cannot share the same live data yet.
- Do not use this for real daily stock until the live version (Supabase login
  + database security) is set up. That is the next step in `WORKFLOW.md`.
