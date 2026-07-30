import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

/**
 * Top-level error boundary that catches uncaught React render errors.
 * Without this, any component throw leaves the entire root blank — the user
 * sees a "黑屏" (black screen) with no recovery path. With this in place,
 * the user sees a clear error message and can retry.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;
      return (
        <div style={{
          padding: '40px 20px',
          fontFamily: 'system-ui, sans-serif',
          color: '#fff',
          background: '#0a0a0a',
          minHeight: '100vh',
        }}>
          <h1 style={{ fontSize: '24px', marginBottom: '12px' }}>页面出错了</h1>
          <p style={{ color: '#999', marginBottom: '16px' }}>
            请刷新页面或清缓存重试（Ctrl+Shift+R）
          </p>
          <pre style={{
            background: '#1a1a1a',
            padding: '12px',
            borderRadius: '6px',
            fontSize: '12px',
            overflow: 'auto',
            maxWidth: '800px',
          }}>
            {this.state.error?.message || '未知错误'}
            {'\n\n'}
            {this.state.error?.stack}
          </pre>
          <button
            onClick={() => window.location.reload()}
            style={{
              marginTop: '16px',
              padding: '8px 16px',
              background: '#3b82f6',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer',
            }}
          >
            刷新页面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}