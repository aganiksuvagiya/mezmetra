-- A business is a restaurant (a QR code on each table) or a theatre (a QR code on each seat; diners pay online before the order
-- reaches the kitchen). Seats are kept where tables are: `area` is the screen, `number` the seat.
ALTER TABLE vendors
  ADD COLUMN venue_type text NOT NULL DEFAULT 'restaurant' CHECK (venue_type IN ('restaurant', 'theatre'));

-- True for an order that waits for its payment before the kitchen sees it (every order placed at a theatre).
ALTER TABLE orders ADD COLUMN pay_first boolean NOT NULL DEFAULT false;

-- The open orders of each table or seat (the figures on the Tables and Seats screens; a theatre has hundreds of seats).
CREATE INDEX orders_open_by_table_idx ON orders (vendor_id, table_id)
  WHERE (status IN ('pending', 'accepted') OR (payment_status = 'unpaid' AND status <> 'cancelled'))
    AND NOT (pay_first AND payment_status = 'unpaid');
