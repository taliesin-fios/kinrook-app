/**
 * The four parent areas of Family Settings (product Checkpoint 2): Family,
 * Routines, Calendar, Device & Data. An accessible tab list: arrow keys,
 * Home and End move between tabs, and only the selected tab is in the Tab
 * order (the WAI-ARIA tabs pattern with automatic activation).
 */
import { useRef } from 'react';
import { ADMIN_TABS, ADMIN_TAB_LABELS, adminTabId, adminPanelId, type AdminTab } from '../../lib/adminSectionState';

interface Props {
  value: AdminTab;
  onChange: (tab: AdminTab) => void;
  /** Optional small count per tab, e.g. sync problems on Calendar. */
  badges?: Partial<Record<AdminTab, number>>;
}

export function ParentAreaTabs({ value, onChange, badges = {} }: Props) {
  const refs = useRef<Partial<Record<AdminTab, HTMLButtonElement | null>>>({});

  function onKeyDown(e: React.KeyboardEvent) {
    const i = ADMIN_TABS.indexOf(value);
    let next: AdminTab | null = null;
    if (e.key === 'ArrowRight') next = ADMIN_TABS[(i + 1) % ADMIN_TABS.length];
    else if (e.key === 'ArrowLeft') next = ADMIN_TABS[(i - 1 + ADMIN_TABS.length) % ADMIN_TABS.length];
    else if (e.key === 'Home') next = ADMIN_TABS[0];
    else if (e.key === 'End') next = ADMIN_TABS[ADMIN_TABS.length - 1];
    if (!next) return;
    e.preventDefault();
    onChange(next);
    refs.current[next]?.focus();
  }

  return (
    <div role="tablist" aria-label="Settings areas" className="grid grid-cols-4 gap-2" onKeyDown={onKeyDown}>
      {ADMIN_TABS.map((tab) => {
        const selected = tab === value;
        const { icon, label } = ADMIN_TAB_LABELS[tab];
        const badge = badges[tab] ?? 0;
        return (
          <button
            key={tab}
            ref={(el) => { refs.current[tab] = el; }}
            type="button"
            role="tab"
            id={adminTabId(tab)}
            aria-selected={selected}
            aria-controls={adminPanelId(tab)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab)}
            className="flex flex-col items-center justify-center gap-0.5 rounded-2xl px-2 font-semibold active:opacity-70 focus-visible:outline focus-visible:outline-2"
            style={{
              minHeight: 72,
              backgroundColor: selected ? 'var(--th-accent)' : 'var(--th-bg-surface)',
              color: selected ? '#fff' : 'var(--th-text-secondary)',
            }}
          >
            <span className="text-2xl" aria-hidden="true">{icon}</span>
            <span className="text-sm leading-tight text-center">
              {label}
              {badge > 0 && (
                <span className="ml-1 rounded-full px-1.5 text-xs font-bold" style={{ backgroundColor: '#b45309', color: '#fff' }}>
                  {badge}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
