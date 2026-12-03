-- A third kind of business: an office building (a QR code in each office, orders delivered to it). Offices are kept where tables
-- are: `area` is the wing, `number` the office.
ALTER TABLE vendors DROP CONSTRAINT vendors_venue_type_check;
ALTER TABLE vendors ADD CONSTRAINT vendors_venue_type_check CHECK (venue_type IN ('restaurant', 'theatre', 'office'));
