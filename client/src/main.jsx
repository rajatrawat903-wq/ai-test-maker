import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error(error); }
  render() {
    if (this.state.error) {
      return (
        <div style={{ maxWidth: 520, margin: '48px auto', padding: 20, fontFamily: 'system-ui' }}>
          <h1 style={{ fontSize: 20, marginBottom: 8 }}>Something went wrong</h1>
          <p style={{ color: '#475569', fontSize: 14 }}>{String(this.state.error?.message || this.state.error)}</p>
          <button onClick={() => window.location.reload()}
            style={{ marginTop: 16, padding: '10px 18px', borderRadius: 12, background: '#4f46e5', color: '#fff', border: 0, cursor: 'pointer' }}>
            Reload the app
          </button>
          <p style={{ color: '#94a3b8', fontSize: 12, marginTop: 12 }}>Your saved tests and attempts are in the local database and are not affected.</p>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode><ErrorBoundary><App /></ErrorBoundary></React.StrictMode>
);
