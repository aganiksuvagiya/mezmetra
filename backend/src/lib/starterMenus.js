// A sample menu a new customer can start with, so their menu fits what they are from the first minute: a restaurant's dishes, a
// theatre's counter or an office building's canteen. The prices are only examples; the customer changes or deletes everything in Menu like any dish of their own.
// All of it is vegetarian. (Dish names are read out in Hindi through admin/src/lib/hindiWords.js.)

export const STARTER_MENUS = {
  restaurant: [
    { category: 'Starters', items: [['Paneer Tikka', 220], ['Veg Manchurian', 180], ['French Fries', 120]] },
    { category: 'Main Course', items: [['Paneer Butter Masala', 260], ['Dal Tadka', 180], ['Veg Biryani', 220]] },
    { category: 'Breads', items: [['Butter Roti', 30], ['Butter Naan', 60]] },
    { category: 'Drinks', items: [['Masala Chai', 30], ['Cold Drink', 50], ['Water Bottle', 20]] },
  ],
  theatre: [
    { category: 'Popcorn & Snacks', items: [['Salted Popcorn', 150], ['Caramel Popcorn', 180], ['Cheese Nachos', 200], ['French Fries', 120], ['Samosa (2 pcs)', 80]] },
    { category: 'Drinks', items: [['Cold Drink', 100], ['Coffee', 90], ['Water Bottle', 30]] },
  ],
  office: [
    { category: 'Tea & Coffee', items: [['Cutting Chai', 15], ['Masala Chai', 20], ['Coffee', 30]] },
    { category: 'Snacks', items: [['Samosa (2 pcs)', 40], ['Vada Pav', 30], ['Veg Sandwich', 60], ['Poha', 40], ['Masala Maggi', 50]] },
    { category: 'Cold Drinks', items: [['Chaas', 25], ['Cold Drink', 40], ['Water Bottle', 20]] },
  ],
};

/** Puts the sample menu of `venueType` into a new customer's (empty) menu. `q` is the database or a transaction. */
export async function addStarterMenu(q, vendorId, venueType) {
  for (const [at, { category, items }] of STARTER_MENUS[venueType].entries()) {
    const { rows } = await q.query(`INSERT INTO categories (vendor_id, name, sort_order) VALUES ($1, $2, $3) RETURNING id`, [vendorId, category, at]);
    for (const [name, rupees] of items) {
      await q.query(`INSERT INTO items (vendor_id, category_id, name, price_paise, diet) VALUES ($1, $2, $3, $4, 'veg')`, [vendorId, rows[0].id, name, rupees * 100]);
    }
  }
}
