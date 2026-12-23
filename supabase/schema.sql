-- DP Silver Stock Manager — Supabase Schema (No-Login Shared Mode)
-- Run this once in Supabase -> SQL Editor -> New Query.

create table if not exists locations (
  id text primary key,
  name text not null,
  cls text not null default 's1',
  sort_order int not null default 0
);

create table if not exists items (
  id text primary key,
  name text not null,
  minimum int not null default 0 check (minimum >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists stock (
  location_id text not null references locations(id) on delete cascade,
  item_id text not null references items(id) on delete cascade,
  quantity int not null default 0 check (quantity >= 0),
  primary key (location_id, item_id)
);

create table if not exists transactions (
  id text primary key,
  at timestamptz not null default now(),
  location_id text not null references locations(id),
  item_id text not null references items(id),
  quantity int not null,
  type text not null,
  reason text not null default '',
  note text not null default ''
);

create table if not exists transfers (
  id text primary key,
  from_id text not null references locations(id),
  to_id text not null references locations(id),
  item_id text not null references items(id),
  qty_sent int not null check (qty_sent > 0),
  qty_received int,
  status text not null default 'SENT',
  note text not null default '',
  sent_at timestamptz not null default now(),
  received_at timestamptz
);

-- Seed Head Office + 4 showrooms
insert into locations (id, name, cls, sort_order) values
  ('ho', 'Head Office', 'ho', 0),
  ('s1', 'Showroom 1', 's1', 1),
  ('s2', 'Showroom 2', 's2', 2),
  ('s3', 'Showroom 3', 's3', 3),
  ('s4', 'Showroom 4', 's4', 4)
on conflict (id) do nothing;

-- Seed sample items
insert into items (id, name, minimum, active) values
  ('jewellery-box', 'Jewellery Box', 200, true),
  ('pouch', 'Pouch', 100, true),
  ('carry-bag', 'Carry Bag', 100, true),
  ('silver-box', 'Silver Box', 100, true)
on conflict (id) do nothing;

-- Seed initial stock & opening transactions only if stock table is empty
do $$
declare
  has_stock boolean;
  now_ts timestamptz := now();
begin
  select exists(select 1 from stock) into has_stock;
  if not has_stock then
    insert into stock (location_id, item_id, quantity) values
      ('s1', 'jewellery-box', 450), ('s1', 'pouch', 320), ('s1', 'carry-bag', 260), ('s1', 'silver-box', 180),
      ('s2', 'jewellery-box', 380), ('s2', 'pouch', 240), ('s2', 'carry-bag', 190), ('s2', 'silver-box', 150),
      ('s3', 'jewellery-box', 260), ('s3', 'pouch', 80),  ('s3', 'carry-bag', 140), ('s3', 'silver-box', 120),
      ('s4', 'jewellery-box', 300), ('s4', 'pouch', 210), ('s4', 'carry-bag', 170), ('s4', 'silver-box', 90);

    insert into transactions (id, at, location_id, item_id, quantity, type, reason, note)
    select
      'open-' || location_id || '-' || item_id,
      now_ts, location_id, item_id, quantity, 'OPENING', '', 'Sample opening stock'
    from stock;
  end if;
end $$;

-- Disable RLS for no-login shared showroom usage
alter table locations disable row level security;
alter table items disable row level security;
alter table stock disable row level security;
alter table transactions disable row level security;
alter table transfers disable row level security;

-- Atomic RPCs so stock never goes negative across simultaneous phones

create or replace function rpc_add_stock(
  p_tx_id text,
  p_location_id text,
  p_item_id text,
  p_qty int,
  p_note text default ''
) returns void language plpgsql as $$
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'Quantity must be above 0';
  end if;

  insert into stock (location_id, item_id, quantity)
  values (p_location_id, p_item_id, p_qty)
  on conflict (location_id, item_id)
  do update set quantity = stock.quantity + p_qty;

  insert into transactions (id, location_id, item_id, quantity, type, reason, note)
  values (p_tx_id, now(), p_location_id, p_item_id, p_qty, 'ADD', '', coalesce(p_note, ''));
end $$;

create or replace function rpc_reduce_stock(
  p_tx_id text,
  p_location_id text,
  p_item_id text,
  p_qty int,
  p_reason text default 'Used',
  p_note text default ''
) returns void language plpgsql as $$
declare
  cur_qty int;
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'Quantity must be above 0';
  end if;

  select quantity into cur_qty from stock
  where location_id = p_location_id and item_id = p_item_id
  for update;

  if coalesce(cur_qty, 0) < p_qty then
    raise exception 'Not enough stock';
  end if;

  update stock set quantity = quantity - p_qty
  where location_id = p_location_id and item_id = p_item_id;

  insert into transactions (id, location_id, item_id, quantity, type, reason, note)
  values (p_tx_id, now(), p_location_id, p_item_id, -p_qty, 'REDUCE', coalesce(p_reason, ''), coalesce(p_note, ''));
end $$;

create or replace function rpc_send_transfer(
  p_transfer_id text,
  p_tx_id text,
  p_from_id text,
  p_to_id text,
  p_item_id text,
  p_qty int,
  p_note text default ''
) returns void language plpgsql as $$
declare
  cur_qty int;
  to_name text;
begin
  if p_from_id = p_to_id then
    raise exception 'From and To showroom must be different';
  end if;
  if p_qty is null or p_qty <= 0 then
    raise exception 'Quantity must be above 0';
  end if;

  select quantity into cur_qty from stock
  where location_id = p_from_id and item_id = p_item_id
  for update;

  if coalesce(cur_qty, 0) < p_qty then
    raise exception 'Not enough stock';
  end if;

  update stock set quantity = quantity - p_qty
  where location_id = p_from_id and item_id = p_item_id;

  insert into transfers (id, from_id, to_id, item_id, qty_sent, status, note, sent_at)
  values (p_transfer_id, p_from_id, p_to_id, p_item_id, p_qty, 'SENT', coalesce(p_note, ''), now());

  select name into to_name from locations where id = p_to_id;
  insert into transactions (id, location_id, item_id, quantity, type, reason, note)
  values (
    p_tx_id, now(), p_from_id, p_item_id, -p_qty, 'TRANSFER_OUT', '',
    'To ' || coalesce(to_name, p_to_id) || case when coalesce(p_note, '') <> '' then ' — ' || p_note else '' end
  );
end $$;

create or replace function rpc_receive_transfer(
  p_transfer_id text,
  p_tx_id text,
  p_qty int,
  p_note text default ''
) returns void language plpgsql as $$
declare
  tr transfers%rowtype;
  from_name text;
  short_qty int;
  detail text;
begin
  select * into tr from transfers where id = p_transfer_id for update;
  if not found or tr.status <> 'SENT' then
    raise exception 'Transfer is not pending';
  end if;
  if p_qty is null or p_qty < 0 or p_qty > tr.qty_sent then
    raise exception 'Invalid received quantity';
  end if;

  update transfers
  set qty_received = p_qty, status = 'RECEIVED', received_at = now()
  where id = p_transfer_id;

  insert into stock (location_id, item_id, quantity)
  values (tr.to_id, tr.item_id, p_qty)
  on conflict (location_id, item_id)
  do update set quantity = stock.quantity + p_qty;

  select name into from_name from locations where id = tr.from_id;
  short_qty := tr.qty_sent - p_qty;
  detail := 'From ' || coalesce(from_name, tr.from_id) ||
    case when short_qty > 0 then ' — short by ' || short_qty else '' end ||
    case when coalesce(p_note, '') <> '' then ' — ' || p_note else '' end;

  insert into transactions (id, location_id, item_id, quantity, type, reason, note)
  values (p_tx_id, now(), tr.to_id, tr.item_id, p_qty, 'TRANSFER_IN', '', detail);
end $$;

create or replace function rpc_cancel_transfer(
  p_transfer_id text,
  p_tx_id text
) returns void language plpgsql as $$
declare
  tr transfers%rowtype;
  to_name text;
begin
  select * into tr from transfers where id = p_transfer_id for update;
  if not found or tr.status <> 'SENT' then
    raise exception 'Transfer is not pending';
  end if;

  update transfers set status = 'CANCELLED' where id = p_transfer_id;

  insert into stock (location_id, item_id, quantity)
  values (tr.from_id, tr.item_id, tr.qty_sent)
  on conflict (location_id, item_id)
  do update set quantity = stock.quantity + tr.qty_sent;

  select name into to_name from locations where id = tr.to_id;
  insert into transactions (id, location_id, item_id, quantity, type, reason, note)
  values (
    p_tx_id, now(), tr.from_id, tr.item_id, tr.qty_sent, 'ADJUSTMENT',
    'Transfer cancelled', 'Returned from transfer to ' || coalesce(to_name, tr.to_id)
  );
end $$;

create or replace function rpc_add_item(
  p_id text,
  p_name text,
  p_minimum int default 0
) returns void language plpgsql as $$
begin
  insert into items (id, name, minimum, active)
  values (p_id, p_name, greatest(0, coalesce(p_minimum, 0)), true);

  insert into stock (location_id, item_id, quantity)
  select id, p_id, 0 from locations
  on conflict do nothing;
end $$;
