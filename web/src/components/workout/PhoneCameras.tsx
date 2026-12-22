import { useState } from 'react';
import { MAX_PHONES, type PhoneSlot, type PhoneState } from '@shared/camera-link';
import type { HostLinkStatus } from '@/camera-link/useHostLink';
import { Alert, Button, Dialog, QrCode, Spinner, StatusDot } from '@/components/ui';
import type { ViewState } from './multiView';

interface Props {
  status: HostLinkStatus;
  url: string | null;
  phones: PhoneState[];
  error: string | null;
  /** What each camera sees right now (the main one too). */
  views: ViewState[];
  /** What a camera in front of the user checks in this exercise, in words; null when nothing. */
  frontChecks: string | null;
  onOpen: () => void;
  onRemove: (slot: PhoneSlot) => void;
}

const VIEW_TEXT = {
  side: 'Side view',
  front: 'Front view',
  back: 'Sees your back',
  angled: 'Between side and front',
} as const;

/** What a phone contributes, in words: the view it has, and what it is used for in this set. */
export function phoneStatusText(phone: PhoneState, view: ViewState | undefined): string {
  if (!phone.online) return 'Connecting…';
  if (!view) return 'Connected, no picture right now';
  if (!view.view) return 'Can’t see you yet';
  const use = view.lead ? ', counting' : view.front ? ', checking your form' : '';
  return VIEW_TEXT[view.view] + use;
}

const isLocal = (url: string) => /^(localhost|127\.|\[::1\])/.test(new URL(url).host);

/** What the front-view rules of an exercise look at, for a sentence. */
export function frontChecksText(rules: readonly { id: string }[] | undefined): string | null {
  if (!rules?.length) return null;
  return rules.some((r) => r.id === 'knees_caving')
    ? 'your knees and whether you lean to one side'
    : 'whether you lean to one side';
}

/** CR-4: "Add phone camera" in the side panel, the QR code dialog, and the phones that joined. */
export function PhoneCameras(p: Props) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const full = p.phones.length >= MAX_PHONES;
  const list = (
    <PhoneList
      phones={p.phones}
      views={p.views}
      onRemove={p.onRemove}
      canRemove={p.status === 'on'}
      label="Connected phones"
    />
  );
  const show = () => {
    setOpen(true);
    setCopied(null);
    p.onOpen();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(p.url!);
      setCopied('Link copied.');
    } catch {
      setCopied('The link could not be copied.');
    }
  };
  return (
    <section aria-label="Phone cameras" className="space-y-3">
      <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">Phone cameras</p>
      {!open && list}
      {p.status === 'reconnecting' && (
        <p role="status" className="text-sm text-ds-muted">
          Reconnecting to your phones…
        </p>
      )}
      {!open && p.error && <Alert>{p.error}</Alert>}
      <Button variant="secondary" className="w-full" onClick={show}>
        {p.phones.length ? 'Manage phone cameras' : 'Add phone camera'}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Use a phone as another camera"
        footer={<Button onClick={() => setOpen(false)}>Done</Button>}
      >
        {open && (
          <div className="space-y-4">
            <p className="text-[15px] text-ds-text">
              {p.frontChecks
                ? `One camera at your side counts reps. One in front of you also checks ${p.frontChecks}. This computer can be either.`
                : 'Put a phone at your side. It takes over when this computer can’t see you clearly.'}
            </p>
            {p.error && (
              <Alert
                action={
                  <Button variant="secondary" size="sm" onClick={p.onOpen}>
                    Show a new code
                  </Button>
                }
              >
                {p.error}
              </Alert>
            )}
            {p.status === 'opening' && (
              <p role="status" className="flex items-center gap-3 text-sm text-ds-muted">
                <Spinner label="Making a code" />
                Making a code…
              </p>
            )}
            {p.url && isLocal(p.url) && (
              <Alert tone="info" title="Phones can’t open this address">
                This app is running at localhost, which only this computer can reach. Open it at its HTTPS
                address, then add the phone.
              </Alert>
            )}
            {p.url && full && (
              <p className="text-sm text-ds-muted">
                {MAX_PHONES} phones are connected, the most a workout can use. Remove one to add another.
              </p>
            )}
            {p.url && !full && (
              <div className="flex flex-wrap items-center gap-5">
                <QrCode value={p.url} label="QR code that opens the phone camera page" />
                <div className="min-w-0 flex-1 space-y-3">
                  <ol className="list-decimal space-y-1 pl-5 text-sm text-ds-text">
                    <li>Scan the code with the phone’s camera.</li>
                    <li>Tap Start camera on the phone.</li>
                    <li>Stand it up so your whole body is in view.</li>
                  </ol>
                  <Button variant="secondary" size="sm" onClick={() => void copy()}>
                    Copy link
                  </Button>
                  <p role="status" className="text-[13px] text-ds-muted">
                    {copied}
                  </p>
                </div>
              </div>
            )}
            {list}
            <p className="text-[13px] text-ds-muted">
              Up to {MAX_PHONES} phones. The video stays on each phone: only the positions of body points are
              sent here, and they are not stored.
            </p>
          </div>
        )}
      </Dialog>
    </section>
  );
}

function PhoneList({
  phones,
  views,
  onRemove,
  canRemove,
  label,
}: {
  phones: PhoneState[];
  views: ViewState[];
  onRemove: (slot: PhoneSlot) => void;
  /** Off while reconnecting: the server would not hear it. */
  canRemove: boolean;
  label: string;
}) {
  if (!phones.length) return null;
  return (
    <ul aria-label={label} className="divide-y divide-ds-border rounded-ds-md border border-ds-border">
      {phones.map((phone) => {
        const view = views.find((v) => v.id === phone.slot);
        return (
          <li key={phone.slot} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <div className="min-w-0">
              <StatusDot
                tone={phone.online && view?.view ? 'success' : 'muted'}
                label={`Phone ${phone.slot}`}
              />
              <p className="text-[13px] text-ds-muted">{phoneStatusText(phone, view)}</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={!canRemove}
              aria-label={`Remove phone ${phone.slot}`}
              onClick={() => onRemove(phone.slot)}
            >
              Remove
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
