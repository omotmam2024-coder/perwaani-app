import { Component } from "react";

// If a screen fails to draw, say so and offer a way on, rather than leave the
// whole page blank. Saved records aren't affected.
export class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="crash" role="alert">
        <h1>This page couldn&rsquo;t be shown</h1>
        <p>Something went wrong on this screen. Your saved records are safe. Reload the page, and if it happens again tell your administrator what you were doing.</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload the page</button>
      </div>
    );
  }
}
