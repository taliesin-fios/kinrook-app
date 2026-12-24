/**
 * CalendarSourceEditor - add or edit a calendar source in the Admin panel.
 * Types: calendar link (iCal URL, the default) · Google (sign in via KinRook's
 * auth broker, marked limited until Google verifies the app) · Outlook
 * (stub) · CalDAV (stub)
 *
 * Google has no credential fields on purpose: parents used to paste their own
 * Google Cloud client ID and secret here, which stored the secret on the
 * device. Connecting now goes through connectGoogle (see google.ts), and the
 * only secret lives on the broker.
 */
import { useState } from 'react';
import { useFamilyStore } from '../../store/familyStore';
import { connectGoogle, googleUnavailableReason, isGoogleConnected as hasGoogleConnection } from '../../lib/calendarProviders/google';
import type { CalendarSource, CalendarSourceType } from '../../types';
import { generateId } from '../../lib/utils';
import { validateFeedUrl, normalizeFeedUrl, calendarRelayHost } from '../../lib/calendarProviders/ical';
import { useModalDialog } from '../../hooks/useModalDialog';

interface Props {
  source: CalendarSource | null;
  onSave: (source: CalendarSource) => Promise<void>;
  onCancel: () => void;
}

/**
 * A calendar link (iCal) comes first and is the default: it works for school,
 * club and sports calendars and for any Google, Apple or Outlook calendar,
 * with no sign-in. Google sign-in is marked limited until Google has verified
 * KinRook's app: until then Google shows an "unverified app" warning and caps
 * how many accounts can connect (see KINROOK_GOOGLE_SIGNIN_SCOPE.md).
 */
const TYPE_OPTIONS: { value: CalendarSourceType; icon: string; label: string; desc: string }[] = [
  { value: 'ical',    icon: '📡',  label: 'Calendar link (iCal)', desc: 'School, clubs, any calendar' },
  { value: 'google',  icon: '🗓️',  label: 'Google Calendar', desc: 'Limited for now' },
  { value: 'outlook', icon: '💼',  label: 'Outlook',         desc: 'Coming soon' },
  { value: 'caldav',  icon: '🌐',  label: 'CalDAV',          desc: 'Coming soon' },
];

export function CalendarSourceEditor({ source, onSave, onCancel }: Props) {
  const members  = useFamilyStore((s) => s.members);
  const defaultOwner = members[0]?.id ?? '';

  const [type, setType]       = useState<CalendarSourceType>(source?.type ?? 'ical');
  const [ownerId, setOwnerId] = useState(source?.ownerId ?? defaultOwner);
  const [label, setLabel]     = useState(source?.label   ?? '');
  const [url, setUrl]         = useState(source?.url     ?? '');
  const [directOnly, setDirectOnly] = useState(source?.directOnly === true);
  // Set only in a web build that was given a relay. The desktop app reads
  // every feed itself, so there is nothing to disclose there.
  const relayHost = calendarRelayHost();
  const isDesktop = typeof window !== 'undefined' && !!window.kinrookICal;

  const [error, setError]     = useState('');
  const [saving, setSaving]   = useState(false);

  const isStub = type === 'outlook' || type === 'caldav';
  const isGoogleConnected = !!source && hasGoogleConnection(source);
  const googleUnavailable = googleUnavailableReason();

  function validate(): string {
    if (!label.trim())   return 'Name is required.';
    if (!ownerId)        return 'Please select a family member.';
    if (type === 'ical') {
      if (!url.trim()) return 'URL is required.';
      // Validate at save time, not just at sync time - otherwise a typo is
      // only reported much later, as a mysterious sync failure.
      try {
        validateFeedUrl(normalizeFeedUrl(url.trim()));
      } catch (e) {
        return e instanceof Error ? e.message : 'That calendar URL is not valid.';
      }
    }
    return '';
  }

  async function handleSave() {
    const err = validate();
    if (err) { setError(err); return; }
    setSaving(true);
    try {
      const saved: CalendarSource = {
        id:      source?.id ?? generateId('src'),
        type,
        ownerId,
        label:   label.trim(),
        url:     type === 'ical' ? url.trim() : undefined,
        tokenJson: source?.tokenJson,
        directOnly: type === 'ical' && directOnly ? true : undefined,
      };
      await onSave(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.');
      setSaving(false);
    }
  }

  async function handleGoogleConnect() {
    const err = validate();
    if (err) { setError(err); return; }
    setSaving(true);
    try {
      const sourceId = source?.id ?? generateId('src');
      const tokenJson = await connectGoogle({ sourceId, label: label.trim(), ownerId });
      // null = the web build is on its way to Google's sign-in page; App.tsx
      // saves the source when the page comes back.
      if (tokenJson === null) return;
      // A fresh object, so a stale needsReconnect flag does not survive.
      await onSave({ id: sourceId, type: 'google', ownerId, label: label.trim(), tokenJson });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect to Google.');
      setSaving(false);
    }
  }

  const { titleId, dialogProps } = useModalDialog();
  return (
    <div {...dialogProps} className="fixed inset-0 z-50 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      <header className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0" style={{ borderColor: 'var(--th-border)' }}>
        <button
          onClick={onCancel}
          className="text-xl rounded-xl px-3 active:opacity-70"
          style={{ minHeight: 64, minWidth: 64, color: 'var(--th-text-secondary)' }}
          aria-label="Close"
        >✕</button>
        <h2 id={titleId} className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
          {source ? 'Edit Calendar' : 'Add Calendar'}
        </h2>
        {!isGoogleConnected && !isStub && type !== 'google' && (
          <button
            onClick={handleSave}
            disabled={saving}
            className="font-bold text-lg rounded-2xl px-5 text-white active:opacity-70 disabled:opacity-50"
            style={{ minHeight: 64, backgroundColor: 'var(--th-accent)' }}
          >Save</button>
        )}
        {(isStub || (type === 'google' && isGoogleConnected)) && (
          <button
            onClick={handleSave}
            disabled={saving}
            className="font-bold text-lg rounded-2xl px-5 text-white active:opacity-70 disabled:opacity-50"
            style={{ minHeight: 64, backgroundColor: 'var(--th-accent)' }}
          >Save</button>
        )}
        {type === 'google' && !isGoogleConnected && (
          <div style={{ minWidth: 64 }} />
        )}
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">

        {/* Type selector */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Calendar type</label>
          <div className="grid grid-cols-2 gap-2">
            {TYPE_OPTIONS.map((opt) => {
              const selected = type === opt.value;
              return (
                <button
                  key={opt.value}
                  onClick={() => { setType(opt.value); setError(''); }}
                  disabled={!!source}
                  className="flex flex-col items-start gap-1 rounded-2xl px-4 py-3 text-left transition-all active:scale-95 disabled:opacity-40"
                  style={{
                    minHeight: 72,
                    backgroundColor: selected ? 'var(--th-accent)' : 'var(--th-bg-surface)',
                    color: selected ? '#fff' : 'var(--th-text-secondary)',
                    boxShadow: selected ? '0 0 0 2px var(--th-accent)' : undefined,
                  }}
                >
                  <span className="text-2xl">{opt.icon}</span>
                  <span className="text-base font-semibold leading-tight">{opt.label}</span>
                  <span className="text-xs opacity-70">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Stub notice */}
        {isStub && (
          <div className="rounded-2xl px-5 py-4 text-base text-center" style={{ backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}>
            {type === 'outlook' ? '💼' : '🌐'} {TYPE_OPTIONS.find((o) => o.value === type)?.label} integration is coming in a future update.
          </div>
        )}

        {/* Name */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Display name</label>
          <input
            type="text"
            value={label}
            onChange={(e) => { setLabel(e.target.value); setError(''); }}
            placeholder={type === 'google' ? "e.g. Mom's Google Calendar" : type === 'ical' ? "e.g. School Calendar" : "Calendar name"}
            className="rounded-2xl px-5 py-4 text-xl focus:outline-none placeholder:opacity-30"
            style={{
              minHeight: 72,
              backgroundColor: 'var(--th-bg-input)',
              color: 'var(--th-text-primary)',
            }}
          />
        </div>

        {/* Owner */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Belongs to</label>
          <div className="flex flex-wrap gap-2">
            {members.map((m) => {
              const selected = ownerId === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => { setOwnerId(m.id); setError(''); }}
                  className="flex items-center gap-2 rounded-2xl px-4 font-semibold text-lg transition-all active:scale-95"
                  style={{
                    minHeight: 64,
                    backgroundColor: selected ? `${m.color}33` : 'var(--th-bg-surface)',
                    color: selected ? m.color : 'var(--th-text-muted)',
                    boxShadow: selected ? `0 0 0 2px ${m.color}` : undefined,
                  }}
                >
                  <span>{m.icon}</span>
                  {m.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* iCal URL */}
        {type === 'ical' && (
          <div className="flex flex-col gap-2">
            <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Calendar link (iCal or webcal)</label>
            <input
              type="url"
              value={url}
              onChange={(e) => { setUrl(e.target.value); setError(''); }}
              placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
              className="rounded-2xl px-5 py-4 text-base focus:outline-none placeholder:opacity-30"
              style={{
                minHeight: 72,
                backgroundColor: 'var(--th-bg-input)',
                color: 'var(--th-text-primary)',
              }}
            />
            <p className="text-sm px-1" style={{ color: 'var(--th-text-muted)' }}>
              Schools, clubs and sports teams often publish one: look for "Subscribe",
              "iCal" or "Add to calendar" on their calendar page. For a Google calendar,
              use Google Calendar → Settings → your calendar → "Secret address in iCal format".
              webcal:// URLs are also supported.
              {!isDesktop && !relayHost && (
                <>
                  {' '}Most calendar subscriptions - Apple iCloud and Google Calendar included -
                  only sync in the KinRook desktop app, because those providers block web
                  browsers from reading the feed.
                </>
              )}
            </p>
            {relayHost && (
              // QA M04: the README explained the relay; the screen where a
              // parent pastes a secret calendar link did not.
              <div
                className="flex flex-col gap-2 rounded-2xl px-4 py-3"
                style={{ backgroundColor: 'var(--th-bg-surface)' }}
                role="note"
                aria-label="About the calendar relay"
              >
                <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
                  <strong>About the calendar relay.</strong> Some providers, Apple iCloud and Google
                  Calendar included, block web browsers from reading their calendars. When that
                  happens, this copy of KinRook sends the link to its calendar relay
                  at <strong>{relayHost}</strong>, run by whoever hosts this copy of KinRook. The relay
                  downloads the calendar and passes it straight back; it does not keep the link or the
                  calendar. A calendar link works like a password to that calendar.
                </p>
                <label className="flex items-center gap-3 text-sm" style={{ minHeight: 48, color: 'var(--th-text-primary)' }}>
                  <input
                    type="checkbox"
                    checked={directOnly}
                    onChange={(e) => setDirectOnly(e.target.checked)}
                    className="h-6 w-6 flex-shrink-0"
                  />
                  <span>
                    Never send this link through the relay
                    <span className="block" style={{ color: 'var(--th-text-muted)' }}>
                      Calendars that block browsers will then only sync in the KinRook desktop app.
                    </span>
                  </span>
                </label>
              </div>
            )}
          </div>
        )}

        {/* Google credentials */}
        {type === 'google' && (
          <>
            {isGoogleConnected && (
              <div className="rounded-2xl bg-green-900/40 border border-green-700 px-5 py-4 flex items-center gap-3">
                <span className="text-2xl">✅</span>
                <div>
                  <p className="text-green-300 font-semibold">Connected to Google Calendar</p>
                  <p className="text-green-400/70 text-sm">Tap "Connect" below to re-authenticate.</p>
                </div>
              </div>
            )}

            <div
              className="rounded-2xl px-5 py-4"
              style={{ backgroundColor: 'rgba(120,53,15,0.35)', border: '1px solid #b45309' }}
              data-testid="google-limited-note"
            >
              <p className="text-sm text-amber-200">
                <strong>Limited for now.</strong> Google has not reviewed KinRook yet, so
                sign-in shows a warning that the app is unverified, and only a small number
                of accounts can connect. A calendar link works for any Google calendar
                with no sign-in: choose "Calendar link (iCal)" above.
              </p>
            </div>

            <div className="rounded-2xl px-5 py-4 space-y-2" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
              {googleUnavailable ? (
                <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
                  {googleUnavailable} Until then, you can add a Google calendar with its
                  secret iCal address instead: choose "Calendar link (iCal)" above.
                </p>
              ) : (
                <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
                  You will sign in with Google in a browser window. KinRook asks only to
                  read your calendar, never to change it, and you can remove its access
                  any time by deleting this calendar here.
                </p>
              )}
            </div>

            <button
              onClick={handleGoogleConnect}
              disabled={saving || !!googleUnavailable}
              className="w-full flex items-center justify-center gap-3 rounded-2xl bg-blue-600 text-white text-xl font-bold active:bg-blue-700 disabled:opacity-50"
              style={{ minHeight: 72 }}
            >
              🔑 {isGoogleConnected ? 'Re-connect to Google' : 'Connect to Google Calendar'}
            </button>
          </>
        )}

        {error && (
          <p className="text-red-400 text-base font-medium text-center">{error}</p>
        )}
      </div>
    </div>
  );
}
