-- A discount staff give on an unpaid bill. `discount_paise` is taken off the dishes; `tax_paise` and `total_paise` are what is then
-- owed, and `discount_tax_paise` is the tax that came off with it (so the full bill can be had back exactly).
ALTER TABLE orders ADD COLUMN discount_paise integer NOT NULL DEFAULT 0 CHECK (discount_paise >= 0);
ALTER TABLE orders ADD COLUMN discount_tax_paise integer NOT NULL DEFAULT 0 CHECK (discount_tax_paise >= 0);
ALTER TABLE orders ADD CONSTRAINT orders_discount_within_bill CHECK (discount_paise <= subtotal_paise);
