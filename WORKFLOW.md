# Workflow — DP Silver Stock Manager

Simple language me: pehle basic version test karo, phir usi ko real live
system banao. Har step ke baad check karo, phir aage badho.

## Step 1 — Basic version test karo (abhi wala zip)
1. Zip unzip karo, `index.html` kholo.
2. Dashboard pe 4 showroom cards aur Low Stock Alert check karo
   (Pouch Showroom 3 me aur Silver Box Showroom 4 me red alert aana chahiye).
3. Ek Stock Add entry karo — dashboard total turant badhna chahiye.
4. Ek Stock Reduce karo — stock se zyada quantity dalo, "Not enough stock"
   aana chahiye.
5. Ek Transfer bhejo — sender ka stock kam, Dashboard pe Pending Transfer.
   Phir Receive karo — receiver ka stock badhna chahiye.
6. History me har entry date/time (IST) ke saath dikhni chahiye.
7. Items me minimum stock badal ke dekho — alert badalna chahiye.

## Step 2 — Real data decide karo
- 4 showrooms ke asli naam
- Items ki final list + har item ka minimum stock
- Har showroom ka opening stock (physical count karke)
- Staff ke naam + email/phone, kaun kis showroom me hai
- DP Silver logo PNG (transparent) + brand colour hex, agar hai

## Step 3 — Live system ke accounts (owner ke naam pe)
1. GitHub account — code yahan rahega.
2. Supabase account — database + login (free tier se shuru).
3. Vercel account — website hosting (free tier, HTTPS).
Teeno accounts owner ke apne email se banao, taaki control hamesha owner ke paas rahe.

## Step 4 — Database + security (Supabase)
Tables: `locations`, `items`, `profiles`, `transactions`, `transfers`,
`transfer_items`, `audit_log`.
Golden rule: stock number kabhi direct edit nahi hota — har movement
`transactions` me ek row hai, current stock uska total hai.
Row Level Security: staff sirf apne showroom ka data dekh/badhal sakta hai,
admin sab dekh sakta hai. Ye database level pe hoga, sirf screen pe nahi.

## Step 5 — Screens ko live data se jodo
Wahi screens jo basic version me hain — Login, Dashboard, Stock Add,
Stock Reduce, Transfer, History, Items, Users — bas data browser ki jagah
Supabase se aayega. Admin aur staff ke alag views.

## Step 6 — Test karo (acceptance checklist)
- Staff login pe sirf apna showroom dikhe
- Dusre showroom ka data staff na dekh sake, na badal sake (test karke confirm)
- Stock kabhi negative na ho
- Transfer Send/Receive/Cancel sahi kaam kare, short receipt record ho
- Low stock red alert, pending transfers dashboard pe
- Double tap Save se duplicate entry na bane

## Step 7 — Live karo + phone pe install
1. Pehle test (staging) copy pe check, phir live copy.
2. Staff ko link bhejo: Android Chrome me "Install / Add to Home Screen",
   iPhone Safari me Share > Add to Home Screen.
3. Har hafte transactions ka CSV export backup lo (Supabase free plan me
   automatic daily backup nahi hota).

## Step 8 — Baad me (Phase 2/3, abhi nahi)
CSV/Excel export, monthly usage summary, Hindi/English toggle,
barcode/QR scanning, WhatsApp notifications, offline mode.
