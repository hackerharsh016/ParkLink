import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Card } from './ui';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = { hasError: false, message: '' };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected rendering error' };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ParkLink ErrorBoundary]', error.message, info.componentStack);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[#F5F8F7]">
          <Card className="max-w-md w-full text-center space-y-4">
            <h1 className="text-lg font-bold text-[#142B2A]">Something went wrong</h1>
            <p className="text-sm text-[#526662]">{this.state.message}</p>
            <Button onClick={() => window.location.reload()}>Reload ParkLink</Button>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}
