import { Component, type ReactNode } from 'react';

type BoundaryProps = { children: ReactNode; onFailure: () => void };

// createRoot returns before the first render. A rejected import handler cannot
// catch exceptions thrown during that render.
export class StartupBoundary extends Component<BoundaryProps> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFailure();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
