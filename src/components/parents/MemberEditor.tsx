/**
 * MemberEditor - full-screen modal for adding or editing a family member.
 * Handles name, color, icon, and role. Callable from AdminScreen.
 */
import { useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { FormErrorNotice, SaveErrorNotice } from './SaveErrorNotice';
import type { FamilyMember, MemberRole, AgeGroup, CaregiverLabel } from '../../types';
import { CAREGIVER_LABELS } from '../../types';
import { ColorPicker } from './ColorPicker';
import { IconPicker } from './IconPicker';
import { generateId } from '../../lib/utils';
import { useModalDialog } from '../../hooks/useModalDialog';

interface MemberEditorProps {
  member: FamilyMember | null;
  onSave: (member: FamilyMember) => void | Promise<void>;
  onCancel: () => void;
}

const DEFAULT_COLOR = '#f97316';
const DEFAULT_ICON = '🧑';

type Tab = 'name' | 'color' | 'icon';

export function MemberEditor({ member, onSave, onCancel }: MemberEditorProps) {
  const isNew = member === null;

  const [name, setName] = useState(member?.name ?? '');
  const [color, setColor] = useState(member?.color ?? DEFAULT_COLOR);
  const [icon, setIcon] = useState(member?.icon ?? DEFAULT_ICON);
  const [role, setRole]         = useState<MemberRole>(member?.role ?? 'child');
  const [caregiverLabel, setCaregiverLabel] = useState<CaregiverLabel>(member?.caregiverLabel ?? 'Parent');
  const [ageGroup, setAgeGroup] = useState<AgeGroup>(member?.ageGroup ?? 'big');
  const [tab, setTab]           = useState<Tab>('name');
  const [nameError, setNameError] = useState('');

  const { saving, saveError, runSave } = useSaveAction();

  function handleSave() {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError('Name is required.');
      setTab('name');
      return;
    }
    const saved: FamilyMember = {
      id: member?.id ?? generateId('member'),
      name: trimmed,
      color,
      icon,
      role,
      caregiverLabel: role === 'parent' ? caregiverLabel : undefined,
      ageGroup: role === 'child' ? ageGroup : undefined,
      pinHash: member?.pinHash,
      createdAt: member?.createdAt ?? new Date().toISOString(),
    };
    void runSave(() => onSave(saved));
  }

  const tabs: { key: Tab; label: string; emoji: string }[] = [
    { key: 'name', label: 'Name & Role', emoji: '✏️' },
    { key: 'color', label: 'Color', emoji: '🎨' },
    { key: 'icon', label: 'Icon', emoji: '😀' },
  ];

  const { titleId, dialogProps } = useModalDialog();
  return (
    <div {...dialogProps} className="fixed inset-0 z-50 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0" style={{ borderColor: 'var(--th-border)' }}>
        <button
          onClick={onCancel}
          className="text-xl active:opacity-70 transition-opacity rounded-xl px-3"
          style={{ minHeight: 64, minWidth: 64, color: 'var(--th-text-secondary)' }}
          aria-label="Close"
        >
          ✕
        </button>
        <div className="flex items-center gap-3">
          <span className="text-3xl">{icon}</span>
          <h2 id={titleId} className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
            {isNew ? 'Add Member' : `Edit ${member!.name}`}
          </h2>
        </div>
        <button
          onClick={handleSave}
          disabled={saving}
          className="font-bold text-lg rounded-2xl px-5 active:opacity-75 transition-opacity"
          style={{ minHeight: 64, backgroundColor: color, color: '#fff' }}
        >
          Save
        </button>
      </header>
      <FormErrorNotice message={nameError} />
      <SaveErrorNotice message={saveError} />

      {/* Preview strip */}
      <div
        className="flex items-center gap-4 px-6 py-4 border-b"
        style={{ backgroundColor: `${color}18`, borderColor: 'var(--th-border)' }}
      >
        <div
          className="flex items-center justify-center rounded-2xl text-4xl"
          style={{ width: 72, height: 72, backgroundColor: `${color}33` }}
        >
          {icon}
        </div>
        <div>
          <p className="text-2xl font-bold" style={{ color }}>
            {name.trim() || <span className="italic font-normal text-base" style={{ color: 'var(--th-text-muted)' }}>No name yet</span>}
          </p>
          <p className="text-base capitalize" style={{ color: 'var(--th-text-secondary)' }}>{role}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b flex-shrink-0" style={{ borderColor: 'var(--th-border)' }}>
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className="flex-1 flex flex-col items-center gap-1 py-3 text-sm font-semibold transition-colors focus:outline-none"
            style={{
              color: tab === t.key ? color : 'var(--th-text-muted)',
              borderBottomWidth: 2,
              borderBottomColor: tab === t.key ? color : 'transparent',
              minHeight: 64,
            }}
          >
            <span className="text-xl">{t.emoji}</span>
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {tab === 'name' && (
          <div className="flex flex-col gap-6">
            {/* Name input */}
            <div className="flex flex-col gap-2">
              <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => { setName(e.target.value); setNameError(''); }}
                placeholder="Enter name…"
                maxLength={24}
                autoFocus
                className="rounded-2xl px-5 py-4 text-2xl font-semibold focus:outline-none focus:ring-2 placeholder:opacity-30"
                style={{
                  minHeight: 72,
                  backgroundColor: 'var(--th-bg-input)',
                  color: 'var(--th-text-primary)',
                  outlineColor: color,
                }}
              />
            </div>

            {/* Role toggle */}
            <div className="flex flex-col gap-2">
              <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Role</label>
              <div className="flex gap-3">
                {(['child', 'parent'] as MemberRole[]).map((r) => (
                  <button
                    key={r}
                    onClick={() => setRole(r)}
                    className="flex-1 flex items-center justify-center gap-2 rounded-2xl text-xl font-semibold capitalize transition-all active:scale-95"
                    style={{
                      minHeight: 72,
                      backgroundColor: role === r ? `${color}33` : 'var(--th-bg-surface)',
                      color: role === r ? color : 'var(--th-text-muted)',
                      boxShadow: role === r ? `0 0 0 2px ${color}` : undefined,
                    }}
                  >
                    <span>{r === 'parent' ? '🔑' : '⭐'}</span>
                    {r === 'parent' ? 'Grown-up' : 'Child'}
                  </button>
                ))}
              </div>
              {role === 'parent' && (
                <p className="text-sm mt-1" style={{ color: 'var(--th-text-muted)' }}>
                  Grown-ups can open settings with the family PIN.
                </p>
              )}
              {member?.role === 'child' && role === 'parent' && (
                <p role="note" className="text-sm mt-1" style={{ color: 'var(--th-text-muted)' }}>
                  Saving takes {member.name} off their chores and rewards, since grown-ups don't get a chore list. Their points history stays.
                </p>
              )}
            </div>

            {/* What this grown-up goes by */}
            {role === 'parent' && (
              <div className="flex flex-col gap-2">
                <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
                  Goes by
                </label>
                <div className="flex gap-2">
                  {CAREGIVER_LABELS.map((label) => (
                    <button
                      key={label}
                      onClick={() => setCaregiverLabel(label)}
                      className="flex-1 rounded-2xl text-base font-semibold transition-all active:scale-95"
                      style={{
                        minHeight: 64,
                        backgroundColor: caregiverLabel === label ? `${color}33` : 'var(--th-bg-surface)',
                        color: caregiverLabel === label ? color : 'var(--th-text-secondary)',
                        boxShadow: caregiverLabel === label ? `0 0 0 2px ${color}` : undefined,
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Age group - only for children */}
            {role === 'child' && (
              <div className="flex flex-col gap-2">
                <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
                  Age group
                </label>
                <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
                  Younger kids get a simpler screen with bigger buttons.
                </p>
                <div className="flex gap-3">
                  {([
                    { value: 'little', emoji: '🐣', label: 'Little', sub: '3–5 yrs', desc: 'Pictures only, no numbers, read-aloud' },
                    { value: 'kid',    emoji: '🌱', label: 'Kid',    sub: '6–9 yrs', desc: 'Simple words, stars not points'       },
                    { value: 'big',    emoji: '⭐', label: 'Big',    sub: '10+ yrs', desc: 'Full UI (default)'                    },
                  ] as { value: AgeGroup; emoji: string; label: string; sub: string; desc: string }[]).map((opt) => {
                    const sel = ageGroup === opt.value;
                    return (
                      <button
                        key={opt.value}
                        onClick={() => setAgeGroup(opt.value)}
                        className="flex-1 flex flex-col items-center gap-1 rounded-2xl py-3 px-2 transition-all active:scale-95 text-center"
                        style={{
                          minHeight: 96,
                          backgroundColor: sel ? `${color}28` : 'var(--th-bg-surface)',
                          boxShadow: sel ? `0 0 0 2px ${color}` : undefined,
                        }}
                      >
                        <span className="text-3xl">{opt.emoji}</span>
                        <span className="text-base font-bold" style={{ color: sel ? color : 'var(--th-text-primary)' }}>
                          {opt.label}
                        </span>
                        <span className="text-xs" style={{ color: 'var(--th-text-muted)' }}>{opt.sub}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs px-1" style={{ color: 'var(--th-text-muted)' }}>
                  {ageGroup === 'little' && '🐣 Pictures-first, no numbers, two big tabs (Jobs + Prizes), read-aloud on tap.'}
                  {ageGroup === 'kid'    && '🌱 Icons + short words, star counts, three tabs (no Calendar), jargon-free.'}
                  {ageGroup === 'big'    && '⭐ The full screen, with the calendar and points.'}
                </p>
              </div>
            )}
          </div>
        )}

        {tab === 'color' && (
          <ColorPicker value={color} onChange={setColor} />
        )}

        {tab === 'icon' && (
          <IconPicker value={icon} onChange={setIcon} />
        )}
      </div>
    </div>
  );
}
