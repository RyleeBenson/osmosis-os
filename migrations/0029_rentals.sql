-- Rentals and a booking page per company (STRATEGY.md 9a, NEXT.md 4a; 2026-12-03).
-- A company lists what it rents or sells (its trucks, trailers, tanks, tools and stock items), sets prices per day,
-- week, month or a one-time fee, and its customers ask for it on its booking page (<slug>.book.serviceroad.ca, or
-- /book/<slug> on the app). Every booking arrives as a request; a person at the company confirms it before anything
-- is promised or charged. No payment yet (the provider is Rylee's decision).

-- Control plane: the company's address on the booking page. URL-safe, unique, set at sign-up approval.
-- companies exists in every company database and schema too (the schema is built from all migrations), so this runs
-- everywhere; only the main database's rows matter.
ALTER TABLE companies ADD COLUMN slug TEXT;
UPDATE companies SET slug='northbound' WHERE id='demo' AND slug IS NULL;
UPDATE companies SET slug=id WHERE slug IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS companies_slug ON companies(slug);

-- What the company rents or sells. Each line points at the thing it is: a fleet unit (truck, trailer, tank), a
-- labelled piece of equipment (assets) or a stock item (items), or nothing for a line typed by hand.
CREATE TABLE IF NOT EXISTS rental_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'equipment',   -- unit | equipment | item
  unit_id TEXT,
  asset_id TEXT,
  item_id TEXT,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',        -- Trucks, Trailers, Tanks, Tools, Supplies (free text)
  description TEXT NOT NULL DEFAULT '',     -- shown to customers on the booking page
  qty INTEGER NOT NULL DEFAULT 1,           -- how many can be out at once (a unit or a labelled tool is 1)
  rent INTEGER NOT NULL DEFAULT 1,          -- offered for rent
  price_day REAL,
  price_week REAL,
  price_month REAL,
  price_once REAL,                          -- one-time fee per rental (flat rate, or added to the time price)
  sell INTEGER NOT NULL DEFAULT 0,          -- offered for sale
  sale_price REAL,                          -- each
  listed INTEGER NOT NULL DEFAULT 1,        -- shown on the public booking page
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',           -- internal only
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS rental_items_unit ON rental_items(unit_id);

-- A rental or purchase, from the first request to the return. Nothing is promised until status=confirmed, which only
-- a person sets. A confirmed rental of a fleet unit also holds the unit on the board (bookings.kind='rental').
CREATE TABLE IF NOT EXISTS rentals (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,                     -- R-1001
  rental_item_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'rent',        -- rent | buy
  qty INTEGER NOT NULL DEFAULT 1,
  customer_id TEXT,                         -- matched or picked when a person confirms it
  contact_name TEXT NOT NULL DEFAULT '',
  contact_company TEXT NOT NULL DEFAULT '',
  contact_phone TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL,                 -- out (rent) or pick-up / delivery day (buy)
  end_date TEXT NOT NULL,                   -- due back (rent); same as start_date for a purchase
  handoff TEXT NOT NULL DEFAULT 'pickup',   -- pickup | delivery
  place TEXT NOT NULL DEFAULT '',           -- delivery site, LSD or address
  message TEXT NOT NULL DEFAULT '',         -- the customer's note
  estimate REAL,                            -- price worked out from the item's prices when asked; not a charge
  price_note TEXT NOT NULL DEFAULT '',      -- how the estimate was worked out, e.g. "1 week at $900 + 2 days at $160"
  status TEXT NOT NULL DEFAULT 'requested', -- requested | confirmed | out | returned | sold | declined | cancelled
  source TEXT NOT NULL DEFAULT 'office',    -- booking_page | office
  booking_id TEXT,                          -- the board block holding a fleet unit
  confirmed_by TEXT NOT NULL DEFAULT '',
  confirmed_at TEXT,
  out_at TEXT,
  out_by TEXT NOT NULL DEFAULT '',
  returned_at TEXT,
  returned_by TEXT NOT NULL DEFAULT '',
  return_note TEXT NOT NULL DEFAULT '',
  decline_reason TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS rentals_item ON rentals(rental_item_id, start_date);
CREATE INDEX IF NOT EXISTS rentals_status ON rentals(status, end_date);
