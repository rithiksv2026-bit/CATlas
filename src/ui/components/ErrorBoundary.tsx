import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message?: string;
}

export class ErrorBoundary extends React.Component<{children: React.ReactNode}, ErrorBoundaryState> {
  state: ErrorBoundaryState = {hasError: false};

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : 'An unexpected display error occurred.';
    return {hasError: true, message};
  }

  componentDidCatch(error: unknown) {
    console.error('CATlas UI boundary caught error:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="main" role="alert">
        <div className="page" style={{maxWidth: 520, marginInline: 'auto'}}>
          <div className="panel">
            <h1>Something went wrong</h1>
            <p className="muted">
              CATlas hit an unexpected display error. Your saved schedule and connections are safe.
            </p>
            {this.state.message && (
              <details className="small muted">
                <summary>Technical details</summary>
                <p className="mt-2 break-words">{this.state.message}</p>
              </details>
            )}
            <div className="actions">
              <button type="button" className="btn" data-variant="primary" onClick={() => window.location.reload()}>
                Reload CATlas
              </button>
              <a className="btn" data-variant="outline" href="/">
                Go to home
              </a>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
