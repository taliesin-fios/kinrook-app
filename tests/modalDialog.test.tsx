/**
 * Full-screen panels (the parent area and every editor) sit on top of the app.
 * They must announce themselves as modal dialogs named by their title, take
 * keyboard focus when they open, and hand it back when they close - otherwise
 * a keyboard or screen-reader user is left on a button that is now hidden
 * underneath the panel.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useModalDialog } from '../src/hooks/useModalDialog';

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
