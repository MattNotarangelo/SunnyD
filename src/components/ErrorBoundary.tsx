import { Component, type ReactNode } from "react";

interface Props {
  fallback: ReactNode;
  /** Tries the children again when this changes. */
  resetKey?: string;
  onError?: () => void;
  children: ReactNode;
}

/** Contains a crash (or a failed lazy-loaded chunk) to one part of the page. */
export class ErrorBoundary extends Component<Props, { failed: boolean; resetKey?: string }> {
  state = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: { resetKey?: string }) {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  componentDidCatch() {
    this.props.onError?.();
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
