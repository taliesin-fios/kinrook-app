/**
 * Full-screen panels (the parent area and every editor) sit on top of the app.
 * They must announce themselves as modal dialogs named by their title, take
 * keyboard focus when they open, and hand it back when they close - otherwise
 * a keyboard or screen-reader user is left on a button that is now hidden
 * underneath the panel.
 */
import { describe, it, expect } from 'vitest';
import { useRef } from 'react';
import type React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useFocusTrap, useModalDialog } from '../src/hooks/useModalDialog';

function Panel({ withAutoFocus = false }: { withAutoFocus?: boolean }) {
  const { titleId, dialogProps } = useModalDialog();
  return (
    <div {...dialogProps}>
      <h2 id={titleId}>Edit Chore</h2>
      <input aria-label="Chore name" autoFocus={withAutoFocus} />
    </div>
  );
}

function Host({ open, withAutoFocus }: { open: boolean; withAutoFocus?: boolean }) {
  return (
    <>
      <button>Open editor</button>
      {open && <Panel withAutoFocus={withAutoFocus} />}
    </>
  );
}

describe('useModalDialog', () => {
  it('marks the panel as a modal dialog named by its title', () => {
    render(<Host open />);
    const dialog = screen.getByRole('dialog', { name: 'Edit Chore' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('moves focus into the panel on open and back to the opener on close', () => {
    const { rerender } = render(<Host open={false} />);
    const opener = screen.getByRole('button', { name: 'Open editor' });
    opener.focus();
    rerender(<Host open />);
    expect(screen.getByRole('dialog')).toHaveFocus();
    rerender(<Host open={false} />);
    expect(opener).toHaveFocus();
  });

  it('leaves focus on an autoFocus input rather than stealing it', () => {
    render(<Host open withAutoFocus />);
    expect(screen.getByRole('textbox', { name: 'Chore name' })).toHaveFocus();
  });
});

describe('ColorPicker', () => {
  it('names every preset swatch in words, and labels the custom hex box', async () => {
    const { ColorPicker } = await import('../src/components/parents/ColorPicker');
    const { PRESET_COLORS, PRESET_COLOR_NAMES } = await import('../src/components/parents/pickerConstants');
    render(<ColorPicker value="#f97316" onChange={() => {}} />);
    for (const c of PRESET_COLORS) {
      expect(PRESET_COLOR_NAMES[c]).toMatch(/^[A-Z][a-z]+$/);
      expect(screen.getByRole('button', { name: PRESET_COLOR_NAMES[c] })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Orange' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('textbox', { name: /custom colour/i })).toBeInTheDocument();
  });
});

describe('useModalDialog keeps keyboard focus inside the open panel', () => {
  function TrapHost({ open, nested = false }: { open: boolean; nested?: boolean }) {
    return (
      <>
        <button>Behind the panel</button>
        {open && <TrapPanel title="Family Settings">
          <button>First</button>
          <input aria-label="Middle" />
          <button>Last</button>
          {nested && <TrapPanel title="Edit Chore"><button>Inner only</button></TrapPanel>}
        </TrapPanel>}
      </>
    );
  }

  function TrapPanel({ title, children }: { title: string; children: React.ReactNode }) {
    const { titleId, dialogProps } = useModalDialog();
    return (
      <div {...dialogProps}>
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    );
  }

  it('wraps Tab from the last control to the first', async () => {
    const user = userEvent.setup();
    render(<TrapHost open />);
    screen.getByRole('button', { name: 'Last' }).focus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
  });

  it('wraps Shift+Tab from the first control, and from the panel itself, to the last', async () => {
    const user = userEvent.setup();
    render(<TrapHost open />);
    expect(screen.getByRole('dialog')).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();
    screen.getByRole('button', { name: 'First' }).focus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();
  });

  it('never lets Tab reach the screen behind the panel', async () => {
    const user = userEvent.setup();
    render(<TrapHost open />);
    const behind = screen.getByRole('button', { name: 'Behind the panel' });
    for (let i = 0; i < 8; i++) {
      await user.tab();
      expect(behind).not.toHaveFocus();
    }
  });

  it('only the newest of two stacked panels holds focus', async () => {
    const user = userEvent.setup();
    render(<TrapHost open nested />);
    const inner = screen.getByRole('button', { name: 'Inner only' });
    inner.focus();
    await user.tab();
    expect(inner).toHaveFocus();
    await user.tab({ shift: true });
    expect(inner).toHaveFocus();
  });

  it('stops trapping and gives focus back once the panel closes', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<TrapHost open={false} />);
    const behind = screen.getByRole('button', { name: 'Behind the panel' });
    behind.focus();
    rerender(<TrapHost open />);
    rerender(<TrapHost open={false} />);
    expect(behind).toHaveFocus();
    await user.tab();
    await user.tab({ shift: true });
    expect(behind).toHaveFocus();
  });
});

describe('useFocusTrap on a hand-built sheet', () => {
  function Sheet({ open }: { open: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    useFocusTrap(ref, open);
    return (
      <>
        <button>Get reward</button>
        {open && (
          <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Get Movie night?">
            <button>Cancel</button>
            <button>Yes, get it</button>
          </div>
        )}
      </>
    );
  }

  it('traps focus only while open, and returns it to the opener', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Sheet open={false} />);
    const opener = screen.getByRole('button', { name: 'Get reward' });
    opener.focus();
    rerender(<Sheet open />);
    expect(screen.getByRole('dialog')).toHaveFocus();
    screen.getByRole('button', { name: 'Yes, get it' }).focus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    rerender(<Sheet open={false} />);
    expect(opener).toHaveFocus();
  });
});
