// The kitchen's view of the menu: which dishes can be ordered right now. A cook switches one to "sold out" (and back) from the
// kitchen screen. Nothing else about a dish can be changed here.
import { Router } from 'express';
import { z } from 'zod';
import { notFound, parse } from '../lib/errors.js';

const soldOutSchema = z.object({ sold_out: z.boolean() }).strict();

export function kitchenMenuRouter(db) {
  const router = Router();

  // The dishes diners see (switched-off dishes and categories are left out), in the menu's order.
  router.get('/', async (req, res) => {
    const { rows } = await db.query(
      `SELECT i.id, i.name, i.is_sold_out, c.name AS category
         FROM items i JOIN categories c ON c.id = i.category_id
        WHERE i.vendor_id = $1 AND i.is_active AND c.is_active
        ORDER BY c.sort_order, c.id, i.id`,
      [req.vendorId],
    );
    res.json({ data: rows.map((r) => ({ id: Number(r.id), name: r.name, category: r.category, is_sold_out: r.is_sold_out })) });
  });

  router.patch('/:id', async (req, res) => {
    const { sold_out: soldOut } = parse(soldOutSchema, req.body ?? {});
    const id = /^\d{1,15}$/.test(req.params.id) ? Number(req.params.id) : 0;
    const { rows } = await db.query(
      `UPDATE items SET is_sold_out = $3, updated_at = now() WHERE id = $1 AND vendor_id = $2 RETURNING id, name, is_sold_out`,
      [id, req.vendorId, soldOut],
    );
    if (!rows[0]) throw notFound('Dish');
    res.json({ data: { id: Number(rows[0].id), name: rows[0].name, is_sold_out: rows[0].is_sold_out } });
  });

  return router;
}
