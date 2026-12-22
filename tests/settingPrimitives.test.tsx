/**
 * The shared Family Settings primitives. These exist to replace six
 * copy-pasted switches and two copy-pasted segmented controls, so the point of
 * these tests is that the extracted component still behaves exactly like the
 * inline markup it replaces - same roles, same aria state, same click handling.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  SettingToggle, SegmentedControl, SettingRow, SettingsSection,
} from '../src/components/settings';

describe('SettingToggle', () => {
  it('exposes switch semantics and reports its checked state', () => {
    render(<SettingToggle label="Weekly points ranking" checked onToggle={vi.fn()} />);
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('calls onToggle when tapped', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(<SettingToggle label="Secret animations" checked={false} onToggle={onToggle} />);
    await user.click(screen.getByRole('switch'));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('renders the optional description', () => {
    render(
      <SettingToggle
        label="Require approval"
        description="Chores wait for a grown-up"
        checked={false}
        onToggle={vi.fn()}
      />
    );
    expect(screen.getByText('Chores wait for a grown-up')).toBeInTheDocument();
  });

  it('THE BUG: a disabled toggle must not fire onToggle. It is used for a setting locked on by a family-wide default, where a tap that silently did nothing - or worse, changed it - would misrepresent who controls the setting.', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(<SettingToggle label="Requires approval" checked onToggle={onToggle} disabled />);
    await user.click(screen.getByRole('switch'));
    expect(onToggle).not.toHaveBeenCalled();
  });
});

describe('SegmentedControl', () => {
  const OPTIONS = [
    { value: 'above', label: 'Above profiles' },
    { value: 'below', label: 'Below profiles' },
  ] as const;

  it('marks exactly one option as selected', () => {
    render(<SegmentedControl options={OPTIONS} value="below" onChange={vi.fn()} />);
    const checked = screen.getAllByRole('radio').filter(
      (el) => el.getAttribute('aria-checked') === 'true'
    );
    expect(checked).toHaveLength(1);
    expect(checked[0]).toHaveTextContent('Below profiles');
  });

  it('reports the chosen value, not its index or label', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<SegmentedControl options={OPTIONS} value="above" onChange={onChange} />);
    await user.click(screen.getByText('Below profiles'));
    expect(onChange).toHaveBeenCalledWith('below');
  });

  it('handles numeric values, which the zoom and idle-timeout controls use', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <SegmentedControl
        options={[{ value: 70, label: '70%' }, { value: 100, label: '100%' }]}
        value={70}
        onChange={onChange}
      />
    );
    await user.click(screen.getByText('100%'));
    expect(onChange).toHaveBeenCalledWith(100);
  });
});

describe('SettingRow', () => {
  it('fires onClick when tapped', async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();
    render(<SettingRow label="Change Family PIN" onClick={onClick} />);
    await user.click(screen.getByRole('button', { name: /change family pin/i }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders as a label so a hidden file input can live inside it', () => {
    render(
      <SettingRow label="Import from backup" as="label">
        <input type="file" data-testid="file-input" className="hidden" />
      </SettingRow>
    );
    expect(screen.getByTestId('file-input')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('SettingsSection', () => {
  it('hides its children when closed and shows them when open', () => {
    const { rerender } = render(
      <SettingsSection title="Appearance" icon="🎨" open={false} onToggleOpen={vi.fn()}>
        <p>Zoom level</p>
      </SettingsSection>
    );
    expect(screen.queryByText('Zoom level')).not.toBeInTheDocument();

    rerender(
      <SettingsSection title="Appearance" icon="🎨" open onToggleOpen={vi.fn()}>
        <p>Zoom level</p>
      </SettingsSection>
    );
    expect(screen.getByText('Zoom level')).toBeInTheDocument();
  });

  it('reports expansion state on the header control', async () => {
    const onToggleOpen = vi.fn();
    const user = userEvent.setup();
    render(
      <SettingsSection title="Appearance" icon="🎨" open={false} onToggleOpen={onToggleOpen}>
        <p>Zoom level</p>
      </SettingsSection>
    );
    const header = screen.getByRole('button', { expanded: false });
    await user.click(header);
    expect(onToggleOpen).toHaveBeenCalledTimes(1);
  });

  it('THE BUG: a pinned section is always open and has no collapse control. Pending Approvals is pinned because a collapsed approvals queue looks exactly like an empty one, so a parent could leave chores unapproved indefinitely without ever seeing a reason to look.', () => {
    render(
      <SettingsSection title="Pending Approvals" icon="⏳" pinned open={false} onToggleOpen={vi.fn()}>
        <p>Ella - Dishes</p>
      </SettingsSection>
    );
    expect(screen.getByText('Ella - Dishes')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
