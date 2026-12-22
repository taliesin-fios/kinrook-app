/**
 * Regression tests for EggHint's store subscription and for forgetMember.
 *
 * The bug: EggHint selected `s.hasFound` - a function whose identity never
 * changes - so Zustand saw no state change and the component never re-rendered
 * when the found-set updated. The hint kept shimmering at a solved egg until
 * some unrelated parent re-render happened to clear it, which masked the bug
 * during manual testing. Selecting the derived boolean is what makes it react.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { EggHint } from '../src/components/shared/EggHint';
import { useEggStore, __resetEggCooldowns } from '../src/store/eggStore';

const CHILD = 'child-1';

beforeEach(() => {
  __resetEggCooldowns();
  useEggStore.setState({ enabled: true, found: {}, active: null, loaded: true });
});

describe('EggHint', () => {
  it('shows the breadcrumb glyph for an undiscovered egg', () => {
    render(<EggHint eggId="clean-sweep" memberId={CHILD} />);
    expect(screen.getByText('🧹')).toBeInTheDocument();
  });

  it('DISAPPEARS as soon as the egg is found, with no other render triggered', async () => {
    render(<EggHint eggId="clean-sweep" memberId={CHILD} />);
    expect(screen.getByText('🧹')).toBeInTheDocument();

    await act(async () => { useEggStore.getState().fire('clean-sweep', CHILD); });

    expect(screen.queryByText('🧹')).not.toBeInTheDocument();
  });

  it('keeps showing when a DIFFERENT child finds it', async () => {
    render(<EggHint eggId="clean-sweep" memberId={CHILD} />);
    await act(async () => { useEggStore.getState().fire('clean-sweep', 'child-2'); });
    expect(screen.getByText('🧹')).toBeInTheDocument();
  });

  it('reacts to the parent switching surprises off', async () => {
    render(<EggHint eggId="clean-sweep" memberId={CHILD} />);
    expect(screen.getByText('🧹')).toBeInTheDocument();

    await act(async () => { await useEggStore.getState().setEnabled(false); });

    expect(screen.queryByText('🧹')).not.toBeInTheDocument();
  });

  it('renders nothing for a random egg, which has no breadcrumb to follow', () => {
    const { container } = render(<EggHint eggId="stray-cat" memberId={CHILD} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for an unknown id', () => {
    const { container } = render(<EggHint eggId="nope" memberId={CHILD} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is hidden from assistive tech - it is a secret, not a control', () => {
    const { container } = render(<EggHint eggId="clean-sweep" memberId={CHILD} />);
    const span = container.querySelector('span');
    expect(span?.getAttribute('aria-hidden')).toBe('true');
    // Must NOT be a button: index.css forces a 64px minimum on every button
    // and [role="button"], which would plant a huge invisible target.
    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('[role="button"]')).toBeNull();
  });
});

describe('eggStore.forgetMember', () => {
  it('clears the in-memory found-set, not just storage', async () => {
    useEggStore.getState().fire('clean-sweep', CHILD);
    expect(useEggStore.getState().hasFound(CHILD, 'clean-sweep')).toBe(true);

    await useEggStore.getState().forgetMember(CHILD);

    expect(useEggStore.getState().hasFound(CHILD, 'clean-sweep')).toBe(false);
    expect(useEggStore.getState().found[CHILD]).toBeUndefined();
  });

  it('leaves other children alone', async () => {
    useEggStore.setState({ found: { [CHILD]: ['clean-sweep'], 'child-2': ['first-light'] } });
    await useEggStore.getState().forgetMember(CHILD);
    expect(useEggStore.getState().found['child-2']).toEqual(['first-light']);
  });

  it('is a no-op for a member with nothing recorded', async () => {
    useEggStore.setState({ found: { 'child-2': ['first-light'] } });
    await useEggStore.getState().forgetMember('never-seen');
    expect(useEggStore.getState().found).toEqual({ 'child-2': ['first-light'] });
  });
});
