import { StrictMode, Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { SaveFailureToast } from './components/shared/SaveFailureToast'
import { installSaveFailureListener } from './lib/saveStatus'
import { KinRookLogo } from './components/shared/KinRookLogo'

// Last-resort guard: a render-time crash anywhere in the tree would otherwise
// unmount everything onto the near-black page background with no explanation.
// Admin sections and child tabs have their own SectionErrorBoundary (C25),
// so this one only catches what those cannot.
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{
          position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', gap: '1rem',
          background: 'var(--th-bg-page, #21252f)', color: '#e2dbd0', textAlign: 'center', padding: '1rem',
        }}>
          <KinRookLogo size={64} />
          <p style={{ fontSize: '1.25rem' }}>KinRook hit an unexpected error</p>
          <p style={{ color: '#9a917f', maxWidth: '28rem' }}>{this.state.error.message}</p>
          <button
            type="button"
            style={{
              marginTop: '0.5rem', padding: '0.75rem 1.5rem', fontSize: '1.1rem',
              borderRadius: '1rem', border: 'none', cursor: 'pointer',
              background: '#8c1f1f', color: '#e2dbd0',
            }}
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

// A storage write that failed and that nobody caught still reaches the
// family as "That didn't save" (CODE_HEALTH_AUDIT.md C24).
installSaveFailureListener()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
    {/* Outside the boundary, so it still shows if the app behind it crashed. */}
    <SaveFailureToast />
  </StrictMode>,
)
