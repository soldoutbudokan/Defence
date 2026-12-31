// Runs on X pages, only while a read is under way, and does nothing unless this is the tab the
// reader opened. Passes on what the page loaded: the posts written into the HTML and the posts
// fetched afterwards. The one thing it clicks is a home page tab, For you or Following. Types nothing.
(() => {
  const api = globalThis.browser || globalThis.chrome;
  if (window.top !== window || !api?.runtime?.id) return;
  let mine = null; const waiting = [];
  const post = (m) => { try { api.runtime.sendMessage({ type: 'x-page', page: location.href, ...m }).catch(() => {}); } catch (e) { /* extension reloaded */ } };
  const send = (m) => { if (mine === null) waiting.push(m); else if (mine) post(m); };
  const seen = new WeakSet();
  const script = (el) => {
    if (seen.has(el)) return;
    const t = el.textContent || '';
    if (t.includes('"{\\"data\\":')) { seen.add(el); send({ kind: 'embedded', text: t }); }
  };
  // X's own scripts delete themselves once they have run; the observer still sees each one arrive.
  const watch = new MutationObserver((list) => { for (const r of list) for (const n of r.addedNodes) if (n.nodeName === 'SCRIPT') script(n); });
  watch.observe(document, { childList: true, subtree: true });
  const heard = (e) => { const d = e.data; if (e.source === window && d && d.defenceReader === 1) send({ kind: 'fetched', url: String(d.url), status: Number(d.status), text: String(d.body) }); };
  window.addEventListener('message', heard);
  const q = (s) => document.querySelector(s);
  // Asked for older posts: move down the page. In a background tab the browser sends no scroll event, so say it happened.
  api.runtime.onMessage.addListener((m, sender, reply) => {
    if (!mine || m?.type !== 'older') return;
    // How the page looked when asked, so a read that stops early shows why. No post or name is in it.
    reply({ hidden: document.hidden, height: document.documentElement.scrollHeight, y: Math.round(window.scrollY), shown: document.querySelectorAll('article').length });
    window.scrollTo(0, document.documentElement.scrollHeight);
    for (const t of [document, window]) t.dispatchEvent(new Event('scroll'));
  });
  // The home page's own two tabs, by name where X is in English and by place otherwise. A tab that is
  // already open is left alone: clicking Following again opens a menu.
  const NAMES = { foryou: /^for you\b/i, following: /^following\b/i };
  api.runtime.onMessage.addListener((m, sender, reply) => {
    if (!mine || m?.type !== 'home-tab' || !NAMES[m.tab]) return;
    const list = [...document.querySelectorAll('[role="tablist"]')].map((l) => [...l.querySelectorAll('[role="tab"]')]).find((l) => l.length >= 2) || [];
    const at = (tab) => { const k = list.findIndex((t) => NAMES[tab].test(t.textContent.trim())); return k >= 0 ? k : tab === 'foryou' ? 0 : 1; };
    const open = (t) => t && (t.getAttribute('aria-selected') === 'true' || t.dataset.state === 'active');
    const was = Object.keys(NAMES).find((tab) => open(list[at(tab)])) || null;
    const el = list[at(m.tab)];
    if (el && !open(el)) (el.querySelector('a, button') || el).click();
    reply({ found: !!el, was, tabs: list.length });
  });
  const settled = () => setTimeout(() => {
    document.querySelectorAll('script').forEach(script);
    const nav = performance.getEntriesByType('navigation')[0];
    const session = q('[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="AppTabBar_Profile_Link"], [data-testid="SideNav_NewTweet_Button"], a[href="/compose/post"], nav a[aria-label="Profile"]');
    const prompt = q('a[href="/login"], a[href^="/i/flow/login"], a[href^="/i/flow/signup"], a[href^="/i/jf/onboarding"], [data-testid="loginButton"], [data-testid="signupButton"]');
    send({ kind: 'settled', status: nav && nav.responseStatus ? nav.responseStatus : 0, session: !!session, prompt: !!prompt && !session });
  }, 3000);
  if (document.readyState === 'complete') settled(); else window.addEventListener('load', settled);
  api.runtime.sendMessage({ type: 'x-reader-tab?' }).then((yes) => {
    mine = yes === true;
    if (mine) { waiting.splice(0).forEach(post); window.postMessage({ defenceReader: 'mine' }, location.origin); } else { waiting.length = 0; watch.disconnect(); window.removeEventListener('message', heard); }
  }, () => { mine = false; });
})();
