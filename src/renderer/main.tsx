import { render } from 'preact';

import { App } from './components/App';

// Set initial view synchronously before first paint so portrait/chat CSS applies immediately
const initialView = new URLSearchParams(window.location.search).get('view') ?? 'full';
document.body.dataset['view'] = initialView;

const root = document.getElementById('root');
if (root) {
  render(<App />, root);
}
