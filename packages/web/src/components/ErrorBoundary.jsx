// Owner: lot 1 (shell). Props: name (for the log), children. States: fine, broken
// ("This screen stopped working.", Reload): the rest of the page stays.
import { Component } from 'react'

export default class ErrorBoundary extends Component {
  state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', this.props.name || 'unknown', error, info)
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <div className="layer layer-page" role="alert" data-part="ErrorBoundary">
        <p>This screen stopped working.</p>
        <button type="button" className="btn btn-dark" onClick={() => window.location.reload()}>Reload</button>
      </div>
    )
  }
}
