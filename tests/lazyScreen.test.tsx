/**
 * Screens split out of the startup bundle (Admin, Calendar, Onboarding) load
 * on demand. After a deploy the old build's files are gone, so a page still
 * running the old build must reload onto the new one instead of crashing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Suspense, Component, type ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { lazyScreen } from '../src/lib/lazyScreen';

class Boundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) { return { error: e.message }; }
  render() { return this.state.error ? <p>crashed: {this.state.error}</p> : this.props.children; }
}

const Hello = () => <p>hello</p>;

function mount(node: ReactNode) {
  return render(<Boundary><Suspense fallback={<p>loading</p>}>{node}</Suspense></Boundary>);
}

describe('lazyScreen', () => {
  beforeEach(() => { sessionStorage.clear(); });

  it('renders the screen once its file has loaded', async () => {
    const Lazy = lazyScreen(async () => Hello, vi.fn());
    mount(<Lazy />);
    expect(await screen.findByText('hello')).toBeInTheDocument();
  });

  it('reloads onto the new build when an old build\'s file is gone', async () => {
    const reload = vi.fn();
    const Lazy = lazyScreen(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')), reload);
    mount(<Lazy />);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/crashed/)).not.toBeInTheDocument();
  });

  it('does not loop: a second failure in the same session is a real error', async () => {
    sessionStorage.setItem('kinrook:stale-chunk-reload', '1');
    const reload = vi.fn();
    const Lazy = lazyScreen(() => Promise.reject(new Error('still missing')), reload);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mount(<Lazy />);
    expect(await screen.findByText('crashed: still missing')).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it('clears the marker after a successful load, so a later deploy can reload again', async () => {
    sessionStorage.setItem('kinrook:stale-chunk-reload', '1');
    const Lazy = lazyScreen(async () => Hello, vi.fn());
    mount(<Lazy />);
    await screen.findByText('hello');
    expect(sessionStorage.getItem('kinrook:stale-chunk-reload')).toBeNull();
  });
});
