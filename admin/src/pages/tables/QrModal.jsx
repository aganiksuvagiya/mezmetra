import { useEffect, useState } from 'react';
import { Button } from '../../components/Button.jsx';
import ConfirmDialog from '../../components/ConfirmDialog.jsx';
import { ErrorState } from '../../components/EmptyState.jsx';
import { DownloadIcon } from '../../components/icons.jsx';
import Modal from '../../components/Modal.jsx';
import { Spinner } from '../../components/Spinner.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../components/Toast.jsx';
import { api, apiUrl } from '../../lib/api.js';
import { slug } from '../../lib/format.js';
import { downloadUrl, useAction, useBlobUrl } from '../../lib/hooks.js';
import { buildQrCard } from '../../lib/qrCard.js';
import { usePlace } from '../../lib/usePlace.js';

/**
 * One table's printable card: restaurant, "scan to order", QR code, table number and the Raavora credit. The preview is the very
 * image that gets downloaded. "QR only" gives the bare code for owners who lay out their own table stands.
 */
export default function QrModal({ table, onClose, onChanged }) {
  const { vendor } = useAuth();
  const { theatre, office, word, lower } = usePlace();
  // The table code is printed on the card unless the restaurant has switched it off; a seat or an office has none.
  const codeOn = !theatre && !office && (vendor?.table_code_mode ?? 'off') !== 'off';
  const on = office ? 'in' : 'on'; // a card goes on a table or a seat, and in an office
  // The table's link, and a counter that fetches the picture again once the link is replaced.
  const [link, setLink] = useState({ url: table.qr_url, version: 0 });
  const [replacing, setReplacing] = useState(false);
  const qr = useBlobUrl(`/api/admin/tables/${table.id}/qr.png?size=860&v=${link.version}`);
  const [card, setCard] = useState({ url: null, error: null });
  const [code, setCode] = useState(table.code); // the table code printed on the card (when the restaurant asks diners for it)
  const [newCode, renewing] = useAction();
  const toast = useToast();

  useEffect(() => {
    if (!qr.url) return undefined;
    let cancelled = false;
    let made = null;
    setCard({ url: null, error: null });
    buildQrCard({
      qrSrc: qr.url,
      restaurantName: vendor?.name ?? 'Your restaurant',
      tableNumber: table.number,
      tableCode: codeOn ? code : null,
      color: vendor?.theme?.primary,
      logoSrc: vendor?.logo_url ? apiUrl(vendor.logo_url) : null,
      place: word,
    })
      .then((blob) => {
        if (cancelled) return;
        made = URL.createObjectURL(blob);
        setCard({ url: made, error: null });
      })
      .catch((error) => !cancelled && setCard({ url: null, error }));
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [qr.url, vendor?.name, vendor?.theme?.primary, vendor?.logo_url, codeOn, code, table.number, word]);

  const loading = qr.loading || (qr.url && !card.url && !card.error);
  const error = qr.error || card.error;

  return (
    <Modal
      title={`QR code · ${word} ${table.number}`}
      description={`Print this card and place it ${on} the ${lower}. People scan the code to open your menu.`}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button variant="secondary" disabled={!qr.url} onClick={() => downloadUrl(qr.url, `${lower}-${slug(table.number)}-qr-only.png`)}>
            QR only
          </Button>
          <Button icon={DownloadIcon} disabled={!card.url} onClick={() => downloadUrl(card.url, `${lower}-${slug(table.number)}-card.png`)}>
            Download card
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-4">
        <div className="flex w-64 max-w-full items-center justify-center rounded-xl border border-slate-200 bg-white p-1.5">
          {loading && (
            <span role="status" className="flex aspect-[5/7] items-center gap-2 text-sm text-slate-500">
              <Spinner size={18} /> Loading…
            </span>
          )}
          {card.url && <img src={card.url} alt={`Printable card for ${lower} ${table.number}`} className="w-full" />}
          {error && !loading && <ErrorState error={error} onRetry={qr.retry} title="Couldn't prepare the card" className="py-4" />}
        </div>
        {codeOn && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
            <p className="text-sm text-slate-700">
              Table code: <strong className="font-mono text-base tracking-widest">{code}</strong>
            </p>
            <Button
              variant="secondary"
              size="sm"
              busy={renewing}
              onClick={() =>
                newCode(async () => {
                  try {
                    const updated = await api(`/api/admin/tables/${table.id}/code`, { method: 'POST' });
                    setCode(updated.code);
                    toast.success('New table code made. Print the card again: the old code no longer works.');
                    onChanged?.();
                  } catch (error) {
                    toast.error(error.message);
                  }
                })
              }
            >
              New code
            </Button>
          </div>
        )}
        <p className="w-full break-all rounded-lg bg-slate-50 px-3 py-2 text-center text-xs text-slate-500">{link.url}</p>
        <button type="button" onClick={() => setReplacing(true)} className="text-xs font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900">
          Did a photo of this QR code get shared? Make a new link
        </button>
        <ConfirmDialog
          open={replacing}
          title={`New QR code for ${lower} ${table.number}?`}
          message={`The printed card ${on} the ${lower} stops working at once, and so does every photo of it. Print the new card right away.`}
          confirmLabel="Make new QR code"
          cancelLabel="Keep this one"
          onCancel={() => setReplacing(false)}
          onConfirm={async () => {
            const updated = await api(`/api/admin/tables/${table.id}/link`, { method: 'POST' });
            setLink((l) => ({ url: updated.qr_url, version: l.version + 1 }));
            setCode(updated.code);
            setReplacing(false);
            toast.success('New QR code made. Print the card now.');
            onChanged?.();
          }}
        />
        {!table.is_active && <p className="text-center text-xs font-medium text-amber-800">This {lower} is switched off, so the code won&rsquo;t take orders until you turn it back on.</p>}
      </div>
    </Modal>
  );
}
