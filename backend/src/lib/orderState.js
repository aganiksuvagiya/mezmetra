/**
 * SQL for "the kitchen can see this order": every order, except one that must be paid first (a theatre's) and still is not.
 * Such an order stays out of the kitchen screen, the alerts and the figures of open orders until its payment is recorded.
 * `alias` is the orders table's alias in the query, if it has one.
 */
export const inKitchen = (alias = '') => {
  const of = alias ? `${alias}.` : '';
  return `NOT (${of}pay_first AND ${of}payment_status = 'unpaid')`;
};
