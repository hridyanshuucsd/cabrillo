// Keeps one broken piece of the screen from blanking the whole page. A card or panel that fails to draw shows a small
// note instead, and tries again on its own when new data arrives (resetKey changes).
import React from 'react';

export default class Guard extends React.Component {
  constructor(props) { super(props); this.state = { error: null, key: props.resetKey }; }
  static getDerivedStateFromError(error) { return { error }; }
  static getDerivedStateFromProps(props, state) { return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null; }
  componentDidCatch(error) { console.error('A part of the page failed to draw:', error); }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.page) return (
      <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <h2>Something went wrong on this screen.</h2>
        <p>Your table and your answers are saved.</p>
        <button onClick={() => window.location.reload()} style={{ padding: '10px 16px', borderRadius: 10 }}>Reload</button>
      </div>
    );
    return <div className="small muted" role="note" style={{ padding: 8 }}>This card could not be shown. It will try again in a moment.</div>;
  }
}
