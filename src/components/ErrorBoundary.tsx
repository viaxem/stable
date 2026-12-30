import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
  onReset?: () => void;
  compact?: boolean;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error(`[ErrorBoundary:${this.props.scope ?? 'view'}]`, error);
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const label = this.props.scope ? `${this.props.scope} encountered an error` : 'This view encountered an error';

    if (this.props.compact) {
      return (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/35 bg-[var(--danger)]/10 px-4 py-3 text-sm text-[var(--text-primary)]">
          <div className="flex min-w-0 items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--danger)]" />
            <span className="truncate">{label}</span>
          </div>
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      );
    }

    return (
      <div className="flex min-h-[260px] w-full flex-col items-center justify-center px-6 py-12 text-center">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--danger)]/35 bg-[var(--danger)]/10 text-[var(--danger)]">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">{label}</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)] break-words">
            {this.state.message}
          </p>
          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            Your saved chats, characters, and settings remain intact in local storage.
          </p>
          <div className="mt-5 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reload view
            </button>
          </div>
        </div>
      </div>
    );
  }
}
