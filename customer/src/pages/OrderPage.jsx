import { useEffect, useRef } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import Alert from '../components/Alert';
import BillSummary from '../components/BillSummary';
import { Button, LinkButton } from '../components/Button';
import CancelOrder from '../components/CancelOrder';
import EmptyState from '../components/EmptyState';
import { AlertIcon, CheckIcon, ClockIcon, CloseIcon, MenuBookIcon, PlusIcon, QrIcon } from '../components/Icons';
import OrderItems from '../components/OrderItems';
import PaymentCard from '../components/PaymentCard';
import ServiceButtons from '../components/ServiceButtons';
import { OrderSkeleton } from '../components/Skeleton';
import StatusStepper from '../components/StatusStepper';
import VendorMark from '../components/VendorMark';
import { errorMessage } from '../lib/api';
import { alertOrderReady } from '../lib/readyAlert';
import { TABLE_TOKEN_RE } from '../lib/ids';
import { dropRecentOrder, forgetLastOrder, isFinished, recordOrder, tableForOrder } from '../lib/orderMemory';
import { applyTheme } from '../lib/theme';
import { formatTime } from '../lib/time';
import { useOrder } from '../lib/useOrder';
import { businessWord, isOffice, isTheatre, placeWord } from '../../../shared/venue.js';
import { usePageTitle } from '../lib/usePageTitle';

const HEADLINE = {
  pending: ['Order received', 'Your order is with the kitchen. We will let you know here as soon as it is accepted.'],
  accepted: ['Your order is being prepared', 'The kitchen has accepted your order and is working on it.'],
  ready: ['Your order is ready!', 'The kitchen has finished it. It is on its way to your table.'],
  completed: ['Order completed', 'Enjoy your meal!'],
};
// Where a theatre says something else.
const THEATRE_HEADLINE = {
  awaiting: ['Pay to send your order', 'The kitchen starts as soon as your payment is received.'],
  ready: ['Your order is ready!', 'The kitchen has finished it. It is on its way to your seat.'],
  completed: ['Order delivered', 'Enjoy the show!'],
};

// Where an office building says something else: the order is brought to the office.
const OFFICE_HEADLINE = {
  ready: ['Your order is ready!', 'The kitchen has finished it. It is on its way to your office.'],
  completed: ['Order delivered', 'Enjoy!'],
};

/** What a cancelled order says about the money: a payment can still arrive for it, and then "not charged" would be untrue. */
function cancelledText(order) {
  const business = businessWord(order.vendor?.venue_type);
  if (order.payment_status === 'paid') return `This order was cancelled, but your payment reached the ${business}. Please ask a member of staff to return it.`;
  if (order.payment_status === 'refunded') {
    return order.refund_pending
      ? `This order was cancelled and the ${business} has started your refund.`
      : 'This order was cancelled and your payment was returned.';
  }
  return 'This order was cancelled, so there is nothing to pay. If you think this is a mistake, or money left your account for it, please speak to a member of staff.';
}

export default function OrderPage() {
  const { orderToken } = useParams();
  // Re-mount per order so polling state never leaks between orders.
  return <OrderView key={orderToken} orderToken={orderToken} />;
}

function OrderView({ orderToken }) {
  const location = useLocation();
  const { state, reload, refresh, applyOrder } = useOrder(orderToken);
  const order = state.order;

  // Which table to send "Order more" to: navigation state (set when the order was placed) or this device's memory.
  const fromState = location.state?.tableToken;
  const tableToken = (TABLE_TOKEN_RE.test(fromState ?? '') && fromState) || tableForOrder(orderToken);

  usePageTitle(order ? `Your order - ${order.vendor.name}` : 'Your order - MezMitra');

  useEffect(() => {
    if (order?.vendor?.theme) applyTheme(order.vendor.theme);
  }, [order?.vendor?.theme?.primary, order?.vendor?.theme?.accent]); // eslint-disable-line react-hooks/exhaustive-deps

  // The kitchen marks the order ready while this page is open: a short vibration and chime (not on the first load).
  const readyAt = order?.ready_at ?? null;
  const seenReady = useRef(undefined);
  useEffect(() => {
    if (!order) return;
    if (seenReady.current === undefined) {
      seenReady.current = readyAt; // what was already true when the page opened does not alert
      return;
    }
    if (readyAt && !seenReady.current) alertOrderReady();
    seenReady.current = readyAt;
  }, [order, readyAt]);

  // Once the order is over (cancelled, or completed and paid) stop nagging about it on the menu.
  useEffect(() => {
    if (order && tableToken && isFinished(order)) forgetLastOrder(tableToken, orderToken);
  }, [order, tableToken, orderToken]);

  // Keep this phone's "recent orders" list true as the order moves along (or forget it once the restaurant no longer has it).
  useEffect(() => {
    if (order) recordOrder(order, tableToken);
  }, [order?.token, order?.status, order?.payment_status, order?.ready_at, tableToken]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (state.status === 'notfound') dropRecentOrder(orderToken);
  }, [state.status, orderToken]);

  if (state.status === 'loading') return <OrderSkeleton />;

  if (state.status === 'notfound') {
    return (
      <main className="flex min-h-dvh flex-col justify-center">
        <EmptyState
          icon={<QrIcon className="size-8" />}
          tone="danger"
          title="We can't find this order"
          action={
            <LinkButton to={tableToken ? `/t/${tableToken}` : '/'} block>
              {tableToken ? 'Back to the menu' : 'Go to the start'}
            </LinkButton>
          }
        >
          The link may be incomplete or the order may have been removed. If you have just ordered, please ask a member of staff.
        </EmptyState>
      </main>
    );
  }

  if (state.status === 'error') {
    return (
      <main className="flex min-h-dvh flex-col justify-center">
        <EmptyState
          icon={<AlertIcon className="size-8" />}
          tone="danger"
          title="Your order didn't load"
          action={
            <Button onClick={reload} block>
              Retry
            </Button>
          }
        >
          {errorMessage(state.error)}
        </EmptyState>
      </main>
    );
  }

  const cancelled = order.status === 'cancelled';
  const isReady = order.status === 'accepted' && Boolean(order.ready_at);
  const theatre = isTheatre(order.vendor.venue_type);
  const office = isOffice(order.vendor.venue_type);
  const place = placeWord(order.vendor.venue_type);
  const awaiting = Boolean(order.awaiting_payment);
  const stage = isReady ? 'ready' : order.status;
  const [headline, sub] =
    (theatre && THEATRE_HEADLINE[awaiting ? 'awaiting' : stage]) || (office && OFFICE_HEADLINE[stage]) || HEADLINE[stage] || ['Order update', ''];
  const payment = <PaymentCard order={order} onPaid={applyOrder} onRefresh={refresh} />;

  return (
    <main className="pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <header className="aurora px-5 pb-4 pt-[calc(env(safe-area-inset-top)+1.25rem)]">
        <p className="flex flex-wrap items-center gap-2 text-[13px] font-bold">
          <span className="glass rounded-full px-3.5 py-1.5 text-ink">{`${place} ${order.table_number}`}</span>
          {order.number != null && <span className="text-ink-soft">{`Order #${order.number}`}</span>}
          {order.created_at && (
            <span className="inline-flex items-center gap-1.5 text-ink-soft">
              <ClockIcon className="size-4" />
              {`Placed ${formatTime(order.created_at)}`}
            </span>
          )}
        </p>
        <div className="mt-5 flex items-center gap-3.5">
          <VendorMark vendor={order.vendor} />
          <div className="min-w-0">
            <p className="text-[13px] font-bold uppercase tracking-[0.16em] text-ink-soft">Your order at</p>
            <h1 className="display mt-0.5 break-words text-[30px] font-extrabold leading-[1.05] text-ink">{order.vendor.name}</h1>
          </div>
        </div>
      </header>

      <div className="space-y-4 px-4 pt-1">
        {state.stale && <Alert tone="warning">We&apos;re having trouble refreshing. This page keeps trying automatically.</Alert>}

        {cancelled ? (
          <section aria-label="Order status" className="surface p-4">
            <div className="flex items-start gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-rose-100 text-rose-700">
                <CloseIcon className="size-6" />
              </span>
              <div aria-live="polite">
                <h2 className="text-lg font-extrabold text-rose-800">Order cancelled</h2>
                <p className="text-sm text-ink-soft">{cancelledText(order)}</p>
              </div>
            </div>
          </section>
        ) : (
          <section aria-label="Order status" className="surface p-5">
            <div className="flex items-start gap-3.5">
              <span
                className={`grid size-12 shrink-0 place-items-center rounded-2xl ${
                  order.status === 'completed' || isReady ? 'bg-emerald-100 text-emerald-700' : 'bg-brand-600/10 text-link'
                }`}
              >
                {order.status === 'completed' || isReady ? <CheckIcon className="size-6" /> : order.status === 'accepted' ? <MenuBookIcon className="size-6" /> : <ClockIcon className="size-6 motion-safe:animate-pulse" />}
              </span>
              <div aria-live="polite" className="min-w-0">
                <h2 className="display text-[22px] font-extrabold leading-tight text-ink">{headline}</h2>
                {sub && <p className="mt-1 text-sm text-ink-soft">{sub}</p>}
              </div>
            </div>
            <StatusStepper status={order.status} ready={isReady} theatre={theatre} office={office} awaiting={awaiting} paid={order.payment_status === 'paid'} />
            <p className="mt-4 text-xs text-ink-soft">This page updates automatically - no need to refresh.</p>
          </section>
        )}

        {/* An order that waits for its payment asks for it first. */}
        {awaiting && payment}

        <section aria-labelledby="order-items" className="surface p-4">
          <h2 id="order-items" className="mb-3 font-extrabold text-ink">
            Your order <span className="font-semibold text-ink-soft">({order.total_quantity} {order.total_quantity === 1 ? 'item' : 'items'})</span>
          </h2>
          <OrderItems items={order.items} />
          <div className="mt-4 border-t border-line pt-4">
            <BillSummary subtotal={order.subtotal} discount={order.discount} tax={order.tax} total={order.total} />
          </div>
          {order.note && (
            <div className="mt-4 rounded-2xl bg-page px-3 py-2.5 text-sm">
              <p className="font-bold text-ink">Note for the kitchen</p>
              <p className="mt-0.5 whitespace-pre-line break-words text-ink-soft">{order.note}</p>
            </div>
          )}
        </section>

        {!awaiting && payment}

        {/* What next: the one main action first, then the two "help" buttons side by side, then (only while it is allowed) the quiet cancel. */}
        <section aria-label="What next" className="space-y-3">
          {tableToken ? (
            <LinkButton to={`/t/${tableToken}`} variant="secondary" block className="!rounded-2xl">
              <PlusIcon className="size-5" />
              Order more
            </LinkButton>
          ) : (
            <p className="text-center text-sm text-ink-soft">{`To order more, scan the QR code on your ${place.toLowerCase()} again.`}</p>
          )}
          {tableToken && !cancelled && <ServiceButtons tableToken={tableToken} grid theatre={theatre} office={office} />}
        </section>

        {order.can_cancel && <CancelOrder order={order} onCancelled={applyOrder} onRefresh={refresh} />}
      </div>
    </main>
  );
}
