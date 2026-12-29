import { html, render } from './ui/h.js';
import { App } from './ui/app.js';
import * as store from './core/store.js';

// Loads the last visit's copy before the first draw, so there is no splash.
store.start();
render(html`<${App} />`, document.getElementById('app'));

// On the website a service worker keeps a copy of the app, so it opens at once
// and without a signal. (Built by tools/build-site.mjs; absent in development
// and in the Claude artifact.)
if (document.documentElement.dataset.site && 'serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  let updated = false, hiddenAt = 0;
  navigator.serviceWorker.addEventListener('controllerchange', () => { updated = had; });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    // A new version is taken up between visits, never in the middle of one.
    else if (updated && Date.now() - hiddenAt > 5 * 60000) location.reload();
    else navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
  });
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // The French clips are saved for offline use once the app has settled.
  navigator.serviceWorker.ready.then((r) => setTimeout(() => { if (!navigator.connection?.saveData) r.active?.postMessage('voice'); }, 8000)).catch(() => {});
}
