// Runs in the page's own world, only while a read is under way. Hands copies of the posts X's web
// app loads for itself to reader-page.js. It changes nothing and makes no requests of its own.
(() => {
  if (window.top !== window || window.__defenceHook) return;
  window.__defenceHook = true;
  const WANT = /\/graphql\/[^/]+\/(?:User|Profile|Home|Tweet)\w*/;
  const send = (url, status, body) => { try { window.postMessage({ defenceReader: 1, url: String(url), status, body }, location.origin); } catch (e) { /* leave the page alone */ } };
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
