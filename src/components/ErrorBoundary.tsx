import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected interface error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('FrameForge UI ErrorBoundary:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0B1020] p-6 text-[#F4F7FF]">
          <div className="max-w-md rounded-2xl border border-[#27334D] bg-[#11182B] p-6 text-center">
            <h1 className="font-display text-lg font-semibold text-[#F4F7FF]">
              Studio Workspace Recovery
            </h1>
            <p className="mt-2 text-xs text-[#91A2C0]">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-xl bg-[#78A9FF] px-4 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF]"
            >
              Reload Studio
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
