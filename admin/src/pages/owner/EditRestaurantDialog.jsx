import { useState } from 'react';
import { Button } from '../../components/Button.jsx';
import { Alert } from '../../components/EmptyState.jsx';
import { focusFirstInvalid, Input } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { api, splitFieldErrors } from '../../lib/api.js';
import { useAction } from '../../lib/hooks.js';
import VenueChoice, { NAME_LABEL } from './VenueChoice.jsx';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// What changing to each type does to how people order.
const CHANGE_NOTE = {
  restaurant: 'This changes how their people order: seats or offices are called tables again, cash is offered as set in their Payments, and new orders reach the kitchen at once.',
  theatre: 'This changes how their people order: tables become seats, an order paid online reaches the kitchen after it is paid, and a cash order reaches it at once if cash is on in their Payments.',
  office: 'This changes how their people order: tables become offices, new orders reach the kitchen at once, cash is collected on delivery and no table code is asked for.',
};

/** Fix a customer's name, the email it signs in with, or its type of business. The password and data stay as they are. */
export default function EditRestaurantDialog({ restaurant, onClose, onDone }) {
  const [run, busy] = useAction();
  const was = restaurant.venue_type ?? 'restaurant';
  const [values, setValues] = useState({ name: restaurant.name, email: restaurant.email, venue_type: was });
  const kind = values.venue_type;
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(null);

  const set = (field) => (e) => {
    setValues((v) => ({ ...v, [field]: e.target.value }));
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }));
  };
  const unchanged = values.name.trim() === restaurant.name && values.email.trim().toLowerCase() === restaurant.email.toLowerCase() && kind === was;

  const submit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const found = {};
    if (values.name.trim().length < 2) found.name = `Enter the ${NAME_LABEL[kind].toLowerCase()} (at least 2 characters).`;
    if (!EMAIL_RE.test(values.email.trim())) found.email = 'Enter a valid email address.';
    setErrors(found);
    setServerError(null);
    if (Object.keys(found).length) {
      focusFirstInvalid(form);
      return;
    }
    run(async () => {
      try {
        const body = { name: values.name.trim(), email: values.email.trim(), venue_type: values.venue_type };
        const updated = await api(`/api/platform/restaurants/${restaurant.id}/profile`, { method: 'POST', body });
        onDone(updated);
      } catch (error) {
        const split = splitFieldErrors(error, ['name', 'email']);
        // "That email is taken / reserved" belongs under the email field, not in a banner.
        const emailIssue = error?.code === 'EMAIL_TAKEN' || error?.code === 'RESERVED_EMAIL';
        const fields = emailIssue ? { ...split.fields, email: error.message } : split.fields;
        setErrors(fields);
        setServerError(emailIssue ? null : split.formError);
        if (Object.keys(fields).length) focusFirstInvalid(form);
      }
    });
  };

  return (
    <Modal
      size="sm"
      title={`Edit ${restaurant.name}`}
      description="Change the name, the sign-in email or the type of business. Their password and data stay as they are."
      onClose={onClose}
      dismissible={!busy}
      onSubmit={submit}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" busy={busy} disabled={unchanged}>
            Save changes
          </Button>
        </>
      }
    >
      {serverError && <Alert className="mb-3">{serverError}</Alert>}
      <div className="space-y-3">
        <VenueChoice value={values.venue_type} onChange={(venue_type) => setValues((v) => ({ ...v, venue_type }))} />
        {kind !== was && (
          <Alert tone="warning">
            {CHANGE_NOTE[kind]}
          </Alert>
        )}
        <Input label={NAME_LABEL[kind]} name="name" value={values.name} onChange={set('name')} error={errors.name} required maxLength={100} autoComplete="off" data-autofocus />
        <Input
          label="Login email"
          name="email"
          type="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={values.email}
          onChange={set('email')}
          error={errors.email}
          hint="After you save, they sign in with this email (the same password). Tell them."
          required
          autoComplete="off"
        />
      </div>
    </Modal>
  );
}
