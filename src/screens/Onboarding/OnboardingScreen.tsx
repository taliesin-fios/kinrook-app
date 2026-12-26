/**
 * OnboardingScreen - 5-step first-run wizard.
 *
 * Shown when the app launches with an empty family database.
 * References: OurHome, Cozi, FamilyWall onboarding patterns.
 *
 * Steps:
 *   1. Welcome
 *   2. Add grown-ups (at least 1 required, no upper limit)
 *   3. Set a family PIN (optional skip)
 *   4. Add children (optional)
 *   5. Starter chores & rewards pick-list (optional)
 */
import { useState, type ReactNode } from 'react';
import { useFamilyStore } from '../../store/familyStore';
import { IconPicker } from '../../components/parents/IconPicker';
import { ColorPicker } from '../../components/parents/ColorPicker';
import { PRESET_COLORS, DEFAULT_AVATARS } from '../../components/parents/pickerConstants';
import { generateRecoveryCode, formatRecoveryCode, setPinWithRecovery } from '../../lib/pinSecurity';
import { STARTER_CHORES, STARTER_REWARDS, insertStarterChores, insertStarterRewards } from '../../db/seeds';
import { generateId, formatPoints } from '../../lib/utils';
import { saveLeaderboardEnabled } from '../../lib/leaderboard';
import { OnboardingGuideCrow } from '../../components/shared/OnboardingGuideCrow';
import type { FamilyMember, AgeGroup, CaregiverLabel } from '../../types';
import { CAREGIVER_LABELS } from '../../types';
import { KinRookLogo } from '../../components/shared/KinRookLogo';
import { textColorFor } from '../../lib/contrast';

interface Props {
  onComplete: () => Promise<void>;
}

// ── Pending member (before it's committed to the store) ──────────────────────

interface PendingMember {
  name: string;
  icon: string;
  color: string;
  role: 'parent' | 'child';
  /** Only meaningful when role === 'parent'. Displayed word for this grown-up. */
  caregiverLabel: CaregiverLabel;
  /** Only meaningful when role === 'child'. Defaults to 'big'. */
  ageGroup: AgeGroup;
}

// Default icons for children added during setup, in order: child faces first,
// then the friendly animals. Indexing into PRESET_ICONS by colour offset gave
// the second and later children adult faces (👨, 🧑, then 👴).
const CHILD_DEFAULT_ICONS = ['🧒', '👧', '👦', ...DEFAULT_AVATARS];

function blankMember(role: 'parent' | 'child', colorOffset = 0, index = 0): PendingMember {
  return {
    name: '',
    icon: role === 'parent' ? '👩' : CHILD_DEFAULT_ICONS[index % CHILD_DEFAULT_ICONS.length],
    color: PRESET_COLORS[colorOffset % PRESET_COLORS.length],
    role,
    caregiverLabel: 'Parent',
    ageGroup: 'big',
  };
}

// ── PIN keypad (re-implements the PinGate keypad inline) ─────────────────────

const KEYPAD = ['1','2','3','4','5','6','7','8','9','','0','⌫'];

function PinKeypad({
  digits,
  onDigit,
  onBack,
}: {
  digits: string[];
  onDigit: (d: string) => void;
  onBack: () => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-3 w-full max-w-xs mx-auto">
      {KEYPAD.map((k, i) => {
        // The blank spacer sits at index 9, between '9' and '0'. Keying it by
        // index collided with the '9' digit button (React keys are coerced to
        // strings, so key={9} and key="9" are the same key), which triggered
        // React's duplicate-key warning and put both buttons' identity at risk
        // across re-renders. Keying it by position label instead can never
        // collide with a real digit.
        if (k === '') return <div key={`spacer-${i}`} />;
        if (k === '⌫') return (
          <button
            key={i}
            onClick={onBack}
            className="rounded-2xl text-2xl font-bold active:opacity-60 flex items-center justify-center"
            style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
          >⌫</button>
        );
        return (
          <button
            key={k}
            onClick={() => onDigit(k)}
            disabled={digits.length >= 4}
            className="rounded-2xl text-2xl font-bold active:scale-95 transition-transform disabled:opacity-30 flex items-center justify-center"
            style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
          >{k}</button>
        );
      })}
    </div>
  );
}

// ── Member form (shared between Step 2 parents and Step 4 children) ──────────

function MemberForm({
  member,
  onChange,
  label,
  guideMessage,
  onDismissGuide,
  beforeAppearance,
}: {
  member: PendingMember;
  onChange: (m: PendingMember) => void;
  label: string;
  /** When set, shows the one-time onboarding tip above the icon picker. */
  guideMessage?: string;
  onDismissGuide?: () => void;
  /**
   * Shown after the name and before icon and color. Children's age mode goes
   * here: it decides what the child's screen looks like, so it is asked
   * before the cosmetic choices (product Checkpoint 2).
   */
  beforeAppearance?: ReactNode;
}) {
  // A short list of avatars first; the full picker, with custom emoji, is one
  // tap away. A chosen icon outside the list is kept visible in it.
  const [allIcons, setAllIcons] = useState(false);
  const shortlist = DEFAULT_AVATARS.includes(member.icon) ? DEFAULT_AVATARS : [member.icon, ...DEFAULT_AVATARS.slice(0, -1)];
  return (
    <div className="flex flex-col gap-5 rounded-3xl p-5" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
      {/* Avatar preview */}
      <div className="flex items-center gap-4">
        <div
          className="rounded-full flex items-center justify-center text-4xl flex-shrink-0"
          style={{ width: 72, height: 72, backgroundColor: `${member.color}30`, border: `3px solid ${member.color}` }}
        >
          {member.icon}
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium" style={{ color: 'var(--th-text-muted)' }}>{label}</span>
          <input
            type="text"
            value={member.name}
            onChange={(e) => onChange({ ...member, name: e.target.value })}
            placeholder="Name…"
            maxLength={24}
            className="text-2xl font-bold bg-transparent focus:outline-none border-b-2"
            style={{ color: 'var(--th-text-primary)', borderColor: member.color, width: 160 }}
          />
        </div>
      </div>

      {guideMessage && onDismissGuide && (
        <OnboardingGuideCrow message={guideMessage} onDismiss={onDismissGuide} />
      )}

      {beforeAppearance}

      {/* Icon: default avatars, full picker behind "More icons" */}
      <div>
        <p className="text-sm font-medium mb-2" style={{ color: 'var(--th-text-secondary)' }}>Icon</p>
        {allIcons ? (
          <IconPicker value={member.icon} onChange={(icon) => onChange({ ...member, icon })} />
        ) : (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-8 gap-2" role="group" aria-label="Avatar">
              {shortlist.map((icon) => (
                <button
                  key={icon}
                  type="button"
                  onClick={() => onChange({ ...member, icon })}
                  className="flex items-center justify-center rounded-xl text-3xl active:scale-90 aspect-square w-full"
                  style={{
                    minHeight: 56,
                    backgroundColor: member.icon === icon ? 'var(--th-accent-subtle)' : 'var(--th-bg-surface-raised)',
                    boxShadow: member.icon === icon ? '0 0 0 2px var(--th-accent)' : undefined,
                  }}
                  aria-label={icon}
                  aria-pressed={member.icon === icon}
                >
                  {icon}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setAllIcons(true)}
              className="self-start rounded-xl px-4 text-base font-medium active:opacity-70"
              style={{ minHeight: 48, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
            >
              More icons…
            </button>
          </div>
        )}
      </div>

      {/* Color picker */}
      <div>
        <p className="text-sm font-medium mb-2" style={{ color: 'var(--th-text-secondary)' }}>Color</p>
        <ColorPicker value={member.color} onChange={(color) => onChange({ ...member, color })} />
      </div>
    </div>
  );
}

// ── Step wrapper ─────────────────────────────────────────────────────────────

function StepLayout({
  step,
  total,
  title,
  subtitle,
  children,
  onNext,
  nextLabel,
  nextDisabled,
  onSkip,
  skipLabel,
  onBack,
}: {
  step: number;
  total: number;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  onNext: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  onSkip?: () => void;
  skipLabel?: string;
  onBack?: () => void;
}) {
  return (
    <div className="fixed inset-0 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      {/* Progress bar */}
      <div className="h-1 w-full flex-shrink-0" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
        <div
          className="h-full transition-all duration-500"
          style={{ width: `${(step / total) * 100}%`, backgroundColor: 'var(--th-accent)' }}
        />
      </div>

      {/* Header */}
      <div className="px-8 pt-6 pb-3 flex-shrink-0">
        <div className="flex items-center gap-3 mb-1">
          {onBack && (
            <button
              onClick={onBack}
              aria-label="Back"
              className="flex items-center justify-center rounded-xl text-2xl active:opacity-60"
              style={{ minWidth: 44, minHeight: 44, color: 'var(--th-text-muted)' }}
            >‹</button>
          )}
          <span className="text-sm font-medium" style={{ color: 'var(--th-text-muted)' }}>
            Step {step} of {total}
          </span>
        </div>
        <h1 className="text-3xl font-bold" style={{ color: 'var(--th-text-primary)' }}>{title}</h1>
        {subtitle && (
          <p className="text-base mt-1" style={{ color: 'var(--th-text-secondary)' }}>{subtitle}</p>
        )}
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto px-8 py-2 space-y-4">
        {children}
      </div>

      {/* Footer actions */}
      <div className="px-8 pb-8 pt-4 flex-shrink-0 flex flex-col gap-3">
        <button
          onClick={onNext}
          disabled={nextDisabled}
          className="w-full rounded-2xl text-xl font-bold text-white active:opacity-80 disabled:opacity-40 transition-opacity"
          style={{ minHeight: 72, backgroundColor: 'var(--th-accent)' }}
        >
          {nextLabel ?? 'Continue'}
        </button>
        {onSkip && (
          <button
            onClick={onSkip}
            className="w-full rounded-2xl text-base font-medium active:opacity-60"
            style={{ minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
          >
            {skipLabel ?? 'Skip'}
          </button>
        )}
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function OnboardingScreen({ onComplete }: Props) {
  const addMember = useFamilyStore((s) => s.addMember);

  const [step, setStep] = useState(1);

  // Step 2 - parents
  const [parents, setParents]   = useState<PendingMember[]>([blankMember('parent', 0)]);
  // One-time onboarding tip pointing out that icons/colors are tappable and
  // changeable. Shown once, on the very first grown-up's form only, so it
  // helps without repeating itself for every person added.
  const [showIconColorTip, setShowIconColorTip] = useState(true);

  // Step 3 - PIN
  const [pinStep,   setPinStep]   = useState<'enter' | 'confirm' | 'code'>('enter');
  // Held, not saved, until the family is created: saving at this step left a
  // PIN behind for a family that was never finished (audit C12).
  const [chosenPin,    setChosenPin]    = useState<string | null>(null);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [pin1,      setPin1]      = useState<string[]>([]);
  const [pin2,      setPin2]      = useState<string[]>([]);
  const [pinError,  setPinError]  = useState('');

  // Step 4 - children
  const [children, setChildren] = useState<PendingMember[]>([blankMember('child', 2, 0)]);

  // Step 5 - starter picks
  const [selectedChores,  setSelectedChores]  = useState<string[]>([]);
  const [selectedRewards, setSelectedRewards] = useState<string[]>([]);
  const [finishing, setFinishing] = useState(false);

  // Step 5 - weekly points ranking. Opt-in, and only offered when there are 2+
  // kids to compare, since a leaderboard of one is meaningless. Saved on finish
  // regardless of whether starter content was taken, because it's a household
  // setting rather than starter content.
  const [leaderboardEnabled, setLeaderboardEnabled] = useState(false);
  const [showLeaderboardTip, setShowLeaderboardTip] = useState(true);

  // ── Helpers ──────────────────────────────────────────────────────────────

  function updateParent(idx: number, m: PendingMember) {
    setParents((prev) => prev.map((p, i) => (i === idx ? m : p)));
  }
  function updateChild(idx: number, m: PendingMember) {
    setChildren((prev) => prev.map((c, i) => (i === idx ? m : c)));
  }

  function toggleChore(id: string) {
    setSelectedChores((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }
  function toggleReward(id: string) {
    setSelectedRewards((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  // ── Commit data and finish ───────────────────────────────────────────────

  async function commitAndFinish(includeStarterContent: boolean) {
    if (finishing) return;
    setFinishing(true);
    try {
      const now = new Date().toISOString();

      // Add parents
      const parentMembers: FamilyMember[] = parents
        .filter((p) => p.name.trim())
        .map((p, i) => ({
          id: generateId(`parent-${i}`),
          name: p.name.trim(),
          icon: p.icon,
          color: p.color,
          role: 'parent' as const,
          caregiverLabel: p.caregiverLabel,
          createdAt: now,
        }));
      for (const m of parentMembers) await addMember(m);

      // Add children
      const childMembers: FamilyMember[] = children
        .filter((c) => c.name.trim())
        .map((c, i) => ({
          id: generateId(`child-${i}`),
          name: c.name.trim(),
          icon: c.icon,
          color: textColorFor(c.color),
          role: 'child' as const,
          ageGroup: c.ageGroup,
          createdAt: now,
        }));
      for (const m of childMembers) await addMember(m);

      // Starter chores & rewards
      if (includeStarterContent) {
        const childIds = childMembers.map((m) => m.id);
        const parentId = parentMembers[0]?.id ?? 'parent';
        if (selectedChores.length > 0 && childIds.length > 0) {
          await insertStarterChores(selectedChores, childIds, parentId);
        }
        if (selectedRewards.length > 0) {
          await insertStarterRewards(selectedRewards);
        }
      }

      // The family PIN, with its recovery code, now that there is a family.
      if (chosenPin) await setPinWithRecovery(chosenPin, recoveryCode);

      // Household setting, saved on both the finish and skip paths. Only
      // meaningful with 2+ kids, so never turn it on for a smaller family even
      // if the toggle was flipped before a child was removed.
      await saveLeaderboardEnabled(leaderboardEnabled && childMembers.length > 1);

      await onComplete();
    } finally {
      setFinishing(false);
    }
  }

  // ── PIN step helpers ─────────────────────────────────────────────────────

  function handlePinDigit(d: string) {
    if (pinStep === 'enter') {
      const next = [...pin1, d].slice(0, 4);
      setPin1(next);
      if (next.length === 4) setPinStep('confirm');
    } else {
      const next = [...pin2, d].slice(0, 4);
      setPin2(next);
      if (next.length === 4) {
        if (pin1.join('') === next.join('')) {
          // PINs match - keep it (saved with the family) and show its code.
          setChosenPin(pin1.join(''));
          setRecoveryCode(generateRecoveryCode());
          setPinStep('code');
        } else {
          setPinError('Those didn\'t match. Start again.');
          setPin2([]);
          setPinStep('enter');
          setPin1([]);
        }
      }
    }
  }

  function handlePinBack() {
    setPinError('');
    if (pinStep === 'confirm') {
      if (pin2.length > 0) setPin2((p) => p.slice(0, -1));
      else { setPinStep('enter'); setPin1((p) => p.slice(0, -1)); }
    } else {
      setPin1((p) => p.slice(0, -1));
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  // Step 1 - Welcome
  if (step === 1) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-8 px-8"
        style={{ backgroundColor: 'var(--th-bg-page)' }}>
        <div className="flex flex-col items-center gap-4 text-center">
          <KinRookLogo size={120} />
          <h1 className="text-4xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
            Welcome to KinRook
          </h1>
          <p className="text-xl max-w-sm" style={{ color: 'var(--th-text-secondary)' }}>
            Your family's shared kiosk for chores, events, and rewards.
            Let's get it set up. It only takes a few minutes.
          </p>
        </div>
        <button
          onClick={() => setStep(2)}
          className="rounded-3xl text-2xl font-bold text-white active:opacity-80 px-12"
          style={{ minHeight: 80, backgroundColor: 'var(--th-accent)' }}
        >
          Get Started →
        </button>
        <p className="text-sm text-center" style={{ color: 'var(--th-text-muted)' }}>
          You can add more family members and change anything later in settings.
        </p>
      </div>
    );
  }

  // Step 2 - Add the grown-ups
  if (step === 2) {
    const canContinue = parents.some((p) => p.name.trim().length > 0);
    return (
      <StepLayout
        step={2} total={5}
        title="Who looks after the family?"
        subtitle="Add as many grown-ups as you need."
        onNext={() => setStep(3)}
        nextDisabled={!canContinue}
        onBack={() => setStep(1)}
      >
        {parents.map((p, i) => (
          <div key={i} className="flex flex-col gap-3">
            <MemberForm
              member={p}
              onChange={(m) => updateParent(i, m)}
              label={`${p.caregiverLabel} ${i + 1}`}
              guideMessage={i === 0 && showIconColorTip ? "Pick any icon and color you like. You can change them anytime." : undefined}
              onDismissGuide={() => setShowIconColorTip(false)}
            />

            {/* Which word this grown-up goes by */}
            <div className="rounded-3xl p-4 flex flex-col gap-3" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
              <p className="text-base font-semibold" style={{ color: 'var(--th-text-primary)' }}>
                {p.name.trim() ? `${p.name.trim()} is a…` : 'They are a…'}
              </p>
              <div className="flex gap-2">
                {CAREGIVER_LABELS.map((label) => {
                  const sel = p.caregiverLabel === label;
                  return (
                    <button
                      key={label}
                      onClick={() => updateParent(i, { ...p, caregiverLabel: label })}
                      className="flex-1 rounded-2xl py-3 px-2 text-base font-semibold transition-all active:scale-95"
                      style={{
                        minHeight: 64,
                        backgroundColor: sel ? `${p.color}28` : 'var(--th-bg-surface-raised)',
                        color: sel ? p.color : 'var(--th-text-secondary)',
                        boxShadow: sel ? `0 0 0 2px ${p.color}` : undefined,
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {parents.length > 1 && (
              <button
                onClick={() => setParents((prev) => prev.filter((_, j) => j !== i))}
                className="text-sm active:opacity-60 text-right"
                style={{ color: 'var(--th-text-muted)' }}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        <button
          onClick={() => setParents((prev) => [...prev, blankMember('parent', prev.length)])}
          className="w-full rounded-2xl text-base font-medium active:opacity-60"
          style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
        >
          + Add another grown-up
        </button>
      </StepLayout>
    );
  }

  // Step 3 - Set PIN
  if (step === 3) {
    const resetPin = () => {
      setPinStep('enter'); setPin1([]); setPin2([]); setPinError('');
      setChosenPin(null); setRecoveryCode('');
    };
    if (pinStep === 'code') {
      return (
        <StepLayout
          step={3} total={5}
          title="Your recovery code"
          subtitle="If the PIN is ever forgotten, this code resets it. Write it down and keep it somewhere safe - it will not be shown again."
          onNext={() => setStep(4)}
          nextLabel="I've written it down"
          onBack={resetPin}
        >
          <p
            className="text-3xl font-bold tracking-widest font-mono select-all text-center rounded-2xl px-4 py-5 my-4"
            style={{ backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
            aria-label={`Recovery code ${recoveryCode.split('').join(' ')}`}
          >
            {formatRecoveryCode(recoveryCode)}
          </p>
        </StepLayout>
      );
    }
    const activeDigits = pinStep === 'enter' ? pin1 : pin2;
    return (
      <StepLayout
        step={3} total={5}
        title={pinStep === 'enter' ? 'Create a family PIN' : 'Confirm your PIN'}
        subtitle={
          pinStep === 'enter'
            ? "Pick 4 digits you'll remember, like a birth year. Grown-ups use it to open family settings, so keep it from the kids."
            : 'Enter the same PIN again to confirm.'
        }
        onNext={() => {}} // handled by keypad
        nextLabel="Continue"
        nextDisabled={true} // keypad auto-advances at 4 digits
        onSkip={() => { resetPin(); setStep(4); }}
        skipLabel="Set one up later"
        onBack={() => {
          resetPin();
          setStep(2);
        }}
      >
        {/* PIN dots */}
        <div className="flex justify-center gap-5 my-4">
          {[0,1,2,3].map((i) => (
            <div
              key={i}
              className="rounded-full transition-all"
              style={{
                width: 20, height: 20,
                backgroundColor: i < activeDigits.length ? 'var(--th-accent)' : 'var(--th-bg-surface)',
                border: '2px solid var(--th-accent)',
              }}
            />
          ))}
        </div>

        {pinError && (
          <p className="text-center text-red-400 text-base font-medium">{pinError}</p>
        )}

        <PinKeypad digits={activeDigits} onDigit={handlePinDigit} onBack={handlePinBack} />
      </StepLayout>
    );
  }

  // Step 4 - Add children
  if (step === 4) {
    return (
      <StepLayout
        step={4} total={5}
        title="Who are the kids?"
        subtitle="Add your children. You can always add more later."
        onNext={() => setStep(5)}
        nextLabel="Continue"
        onSkip={() => setStep(5)}
        skipLabel="No kids to add yet"
        onBack={() => setStep(3)}
      >
        {children.map((c, i) => (
          <div key={i} className="flex flex-col gap-3">
            <MemberForm
              member={c}
              onChange={(m) => updateChild(i, m)}
              label={`Child ${i + 1}`}
              beforeAppearance={
                // Inside the child's card now, so no card of its own.
                <div className="flex flex-col gap-3" data-testid="age-mode">
                  <div>
                    <p className="text-base font-semibold" style={{ color: 'var(--th-text-primary)' }}>How old is {c.name.trim() || 'this child'}?</p>
                    <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>Younger kids get a simpler screen.</p>
                  </div>
                  <div className="flex gap-2">
                    {([
                      { value: 'little', emoji: '🐣', label: 'Little',  sub: '3–5 yrs', desc: 'Pictures, no numbers, read-aloud' },
                      { value: 'kid',    emoji: '🌱', label: 'Kid',     sub: '6–9 yrs', desc: 'Icons + words, star counts' },
                      { value: 'big',    emoji: '⭐', label: 'Big',     sub: '10+ yrs', desc: 'Full dashboard (default)' },
                    ] as { value: AgeGroup; emoji: string; label: string; sub: string; desc: string }[]).map((opt) => {
                      const sel = c.ageGroup === opt.value;
                      return (
                        <button
                          key={opt.value}
                          onClick={() => updateChild(i, { ...c, ageGroup: opt.value })}
                          aria-pressed={sel}
                          className="flex-1 flex flex-col items-center gap-1 rounded-2xl py-3 px-1 transition-all active:scale-95 text-center"
                          style={{
                            minHeight: 88,
                            backgroundColor: sel ? `${c.color}28` : 'var(--th-bg-surface-raised)',
                            boxShadow: sel ? `0 0 0 2px ${c.color}` : undefined,
                          }}
                        >
                          <span className="text-3xl">{opt.emoji}</span>
                          {/* Selection is shown by the ring and tint. The text stays in theme
                              colours: the child's own colour, or muted grey on that tint, can
                              fall below readable contrast. */}
                          <span className="text-sm font-bold" style={{ color: 'var(--th-text-primary)' }}>{opt.label}</span>
                          <span className="text-xs leading-tight" style={{ color: sel ? 'var(--th-text-primary)' : 'var(--th-text-muted)' }}>{opt.sub}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs px-1" style={{ color: 'var(--th-text-muted)' }}>
                    {c.ageGroup === 'little' && '🐣 Big pictures, no numbers, and a cheer when they finish. You can change this anytime.'}
                    {c.ageGroup === 'kid'    && '🌱 Pictures with short words, and stars instead of points. You can change this anytime.'}
                    {c.ageGroup === 'big'    && '⭐ The full screen, with the calendar and points. You can change this anytime.'}
                  </p>
                </div>
              }
            />

            {children.length > 1 && (
              <button
                onClick={() => setChildren((prev) => prev.filter((_, j) => j !== i))}
                className="text-sm active:opacity-60 text-right"
                style={{ color: 'var(--th-text-muted)' }}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        <button
          onClick={() => setChildren((prev) => [...prev, blankMember('child', prev.length + 2, prev.length)])}
          className="w-full rounded-2xl text-base font-medium active:opacity-60"
          style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
        >
          + Add another child
        </button>
      </StepLayout>
    );
  }

  // Step 5 - Starter chores & rewards
  const namedChildCount = children.filter((c) => c.name.trim().length > 0).length;
  const hasChildren = namedChildCount > 0;

  return (
    <StepLayout
      step={5} total={5}
      title="Add starter content"
      subtitle="Pick chores and rewards to add automatically. You can customise everything later."
      onNext={() => commitAndFinish(true)}
      nextLabel={finishing ? 'Setting up…' : '🎉 Finish Setup'}
      nextDisabled={finishing}
      onSkip={() => commitAndFinish(false)}
      skipLabel="I'll add my own"
      onBack={() => setStep(4)}
    >
      {/* Chores */}
      {hasChildren && (
        <div>
          <p className="text-base font-bold mb-3" style={{ color: 'var(--th-text-secondary)' }}>
            ✅ Chores
          </p>
          <div className="flex flex-col gap-2">
            {STARTER_CHORES.map((sc) => {
              const selected = selectedChores.includes(sc.id);
              return (
                <button
                  key={sc.id}
                  onClick={() => toggleChore(sc.id)}
                  className="flex items-center gap-3 rounded-2xl px-4 active:opacity-70 text-left"
                  style={{
                    minHeight: 64,
                    backgroundColor: selected ? 'var(--th-accent)' : 'var(--th-bg-surface)',
                    color: selected ? '#fff' : 'var(--th-text-primary)',
                  }}
                >
                  <span className="text-2xl">{sc.icon}</span>
                  <div className="flex-1">
                    <p className="text-base font-semibold">{sc.title}</p>
                    <p className="text-sm" style={{ color: selected ? 'rgba(255,255,255,0.75)' : 'var(--th-text-muted)' }}>
                      {sc.frequency} · {formatPoints(sc.points)}
                    </p>
                  </div>
                  <span className="text-xl">{selected ? '✓' : '○'}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Rewards */}
      <div>
        <p className="text-base font-bold mb-3 mt-2" style={{ color: 'var(--th-text-secondary)' }}>
          🏆 Rewards
        </p>
        <div className="flex flex-col gap-2">
          {STARTER_REWARDS.map((sr) => {
            const selected = selectedRewards.includes(sr.id);
            return (
              <button
                key={sr.id}
                onClick={() => toggleReward(sr.id)}
                className="flex items-center gap-3 rounded-2xl px-4 active:opacity-70 text-left"
                style={{
                  minHeight: 64,
                  backgroundColor: selected ? 'var(--th-accent)' : 'var(--th-bg-surface)',
                  color: selected ? '#fff' : 'var(--th-text-primary)',
                }}
              >
                <span className="text-2xl">{sr.icon}</span>
                <div className="flex-1">
                  <p className="text-base font-semibold">{sr.title}</p>
                  <p className="text-sm" style={{ color: selected ? 'rgba(255,255,255,0.75)' : 'var(--th-text-muted)' }}>
                    {formatPoints(sr.pointCost)}
                  </p>
                </div>
                <span className="text-xl">{selected ? '✓' : '○'}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Weekly points ranking - only worth asking about with 2+ kids */}
      {namedChildCount > 1 && (
        <div>
          <p className="text-base font-bold mb-3 mt-2" style={{ color: 'var(--th-text-secondary)' }}>
            🏁 Weekly ranking
          </p>

          {showLeaderboardTip && (
            <div className="mb-2">
              <OnboardingGuideCrow
                message="Some kids love a friendly race. Others just feel behind. Totally up to you, and you can change it later."
                onDismiss={() => setShowLeaderboardTip(false)}
              />
            </div>
          )}

          <button
            onClick={() => setLeaderboardEnabled((p) => !p)}
            className="w-full flex items-center justify-between rounded-2xl px-5 text-left active:opacity-70"
            style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface)' }}
            role="switch"
            aria-checked={leaderboardEnabled}
          >
            <div className="flex-1 pr-3">
              <p className="text-base font-semibold" style={{ color: 'var(--th-text-primary)' }}>
                Show who earned the most this week
              </p>
              <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
                Starts fresh every Sunday. {leaderboardEnabled ? 'On' : 'Off'}
              </p>
            </div>
            <span
              className="rounded-full transition-colors flex-shrink-0"
              style={{
                width: 56, height: 32, position: 'relative',
                backgroundColor: leaderboardEnabled ? 'var(--th-accent)' : 'var(--th-bg-surface-raised)',
              }}
            >
              <span
                className="absolute top-1 rounded-full bg-white transition-all duration-200"
                style={{ width: 24, height: 24, left: leaderboardEnabled ? 28 : 4 }}
              />
            </span>
          </button>
        </div>
      )}
    </StepLayout>
  );
}
