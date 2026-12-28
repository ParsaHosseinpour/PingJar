import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected rendering error occurred.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('PingJar ErrorBoundary caught an error:', error, info.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: null });
    window.location.assign('/');
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="flex min-h-screen w-full items-center justify-center overflow-x-clip bg-canvas px-4 py-12 sm:px-6">
        <section role="alert" className="jar-card w-full max-w-md min-w-0 p-5 sm:p-6">
          <div className="mb-4 inline-flex h-9 w-9 items-center justify-center rounded-[5px] border border-down/30 bg-down-tint text-down-ink">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">
            Something broke in the interface
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            Your monitors and scheduled checks keep running independently of this browser tab.
            Try reloading the page.
          </p>
          {this.state.errorMessage && (
            <pre className="mt-4 overflow-x-auto rounded-[5px] border border-line bg-sunken px-3 py-2 font-mono text-xs text-ink">
              {this.state.errorMessage}
            </pre>
          )}
          <div className="mt-5 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={this.handleReload}
              className="jar-btn jar-btn-primary px-4 py-2 text-sm"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              Reload page
            </button>
            <button
              type="button"
              onClick={this.handleReset}
              className="jar-btn jar-btn-surface px-4 py-2 text-sm"
            >
              Back to home
            </button>
          </div>
        </section>
      </main>
    );
  }
}
