/**
 * ChunkBoundary — what a screen shows when its lazy chunk cannot load (offline, a flaky network): the app's own frame stays, with
 * « Connexion nécessaire » and « Réessayer » (§6.4 « States »), never a blank app.
 *
 * Props: `chunk` (a `lazyChunk`), `title` + `back` (the bar of a whole screen), `compact` (no bar: a block inside a screen), `children` — a function receiving the chunk's current component, so a retry
 * draws the fresh one: `{(Screen) => <Suspense fallback={null}><Screen /></Suspense>}`.
 */
import { Component, Fragment } from 'react';
import AppBar from './AppBar';
import EmptyState from './EmptyState';
import ErrorAlert from './ErrorAlert';
import { useT } from '../i18n';

const NETWORK = { code: 'NETWORK' };

function Failed({ title, back, compact, onRetry }) {
  const t = useT();
  const body = (
    <div className="pad">
      {compact ? null : <EmptyState icon="cloudoff" title={t('net.needed')} />}
      <ErrorAlert error={NETWORK} onRetry={onRetry} />
    </div>
  );
  if (compact) return body;
  return <div className="scroll enter"><AppBar title={title} back={back} />{body}</div>;
}

// A module fetch that failed, as each engine words it. Any other error is a bug of the screen, not a missing network.
const isChunkError = (error) => Boolean(error) && (error.name === 'ChunkLoadError'
  || /dynamically imported module|importing a module script|loading chunk|failed to fetch|load failed|unable to preload/i.test(String(error.message)));

export default class ChunkBoundary extends Component {
  state = { error: null, attempt: 0 };

  static getDerivedStateFromError(error) { return { error }; }

  // Some engines (WebKit included) remember a failed module fetch for the life of the document: a second miss reloads the page.
  retry = () => {
    if (this.state.attempt >= 1) { window.location.reload(); return; }
    this.props.chunk.retry();
    this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));
  };

  render() {
    const { title, back, compact, children } = this.props;
    if (this.state.error) {
      if (!isChunkError(this.state.error)) throw this.state.error;
      return <Failed title={title} back={back} compact={compact} onRetry={this.retry} />;
    }
    return <Fragment key={this.state.attempt}>{children(this.props.chunk.Component)}</Fragment>;
  }
}
