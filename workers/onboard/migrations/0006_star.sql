-- A client's star on the homepage sky (Dec 5): which slot they hold, and what
-- Gabriel typed for it. The star itself lives in the contact Worker's STARS
-- store (star:slot-N); this is only whose it is.
ALTER TABLE clients ADD COLUMN star_slot TEXT;
ALTER TABLE clients ADD COLUMN star_ask TEXT NOT NULL DEFAULT '';
