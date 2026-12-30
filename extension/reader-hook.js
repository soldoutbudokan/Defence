// Runs in the page's own world, only while a read is under way. Hands copies of the posts X's web
// app loads for itself to reader-page.js. It makes no requests of its own, and changes one thing:
// a background tab is never drawn, so anything the page puts off until the next frame would wait
// for ever. In the reader's own tab, and only while it is hidden, a timer stands in for the frame.
(() => {
  if (window.top !== window || window.__defenceHook) return;
  window.__defenceHook = true;
  const WANT = /\/graphql\/[^/]+\/(?:User|Profile|Home|Tweet)\w*/;
  const send = (url, status, body) => { try { window.postMessage({ defenceReader: 1, url: String(url), status, body }, location.origin); } catch (e) { /* leave the page alone */ } };
  const frame = window.requestAnimationFrame.bind(window), cancel = window.cancelAnimationFrame.bind(window);
  let mine = false; let last = 1e9; const held = new Map();
  const run = (id) => { const h = held.get(id); if (!h) return; held.delete(id); cancel(h.real); h.cb.call(window, performance.now()); };
  const later = (id) => { if (mine && document.hidden) setTimeout(run, 16, id); };
  window.requestAnimationFrame = (cb) => { const id = ++last; held.set(id, { cb, real: frame(() => run(id)) }); later(id); return id; };
  window.cancelAnimationFrame = (id) => { const h = held.get(id); if (h) { held.delete(id); cancel(h.real); } else cancel(id); };
  window.addEventListener('message', (e) => { if (e.source === window && e.data && e.data.defenceReader === 'mine' && !mine) { mine = true; for (const id of held.keys()) later(id); } });
  const realFetch = window.fetch;
  window.fetch = function (...args) {
    const p = realFetch.apply(this, args);
    p.then((res) => { if (WANT.test(res.url)) res.clone().text().then((t) => send(res.url, res.status, t), () => {}); }, () => {});
    return p;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (...args) {
    this.addEventListener('load', () => {
      try { if (WANT.test(this.responseURL)) send(this.responseURL, this.status, this.responseType === '' || this.responseType === 'text' ? this.responseText : JSON.stringify(this.response)); } catch (e) { /* leave the page alone */ }
    });
    return open.apply(this, args);
  };
})();
