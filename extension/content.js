// Runs on X pages at document_start. On a single-post page it ends the page where
// the conversation ends: X appends an endless "Discover more" feed below it.
// content.css hides the feed links and sidebar while the class below is present.
//
// NOT verified against the live site (it was unreachable when this was written).
// Everything here is best effort: if no selector matches, nothing happens.
(() => {
  const api = globalThis.browser || globalThis.chrome;
  const rules = globalThis.DefenceRules;
  if (!api || !rules || window.top !== window) return;
  const root = document.documentElement;
  const CLASS = 'defence-clean';
  // Headings X has used for the feed under a post, lower case. A heading cell with
  // no post in it, below the first cell, is treated the same way whatever it says.
  const HEADINGS = ['discover more', 'more posts', 'more tweets', 'more from', 'related posts', 'you might like',
    'découvrez plus', 'découvrir plus', 'plus de posts', 'mehr entdecken', 'descubre más', 'descubrir más', 'scopri di più'];
  let on = true, pausedUntil = 0, timer = 0, lastPath = '', resume = 0;

  const active = () => on && Date.now() >= pausedUntil;
  function apply() {
    try {
      root.classList.toggle(CLASS, active());
      clearTimeout(resume);
      if (on && pausedUntil > Date.now()) resume = setTimeout(apply, pausedUntil - Date.now() + 200);
      schedule();
    } catch (e) { /* never break the page */ }
  }
  function clear() {
    for (const el of document.querySelectorAll('[data-defence-hidden]')) el.removeAttribute('data-defence-hidden');
    for (const el of document.querySelectorAll('[data-defence-cut]')) { el.removeAttribute('data-defence-cut'); el.style.removeProperty('--defence-cut'); }
  }
  function top(cell) {
    const m = /translateY\((-?[\d.]+)px\)/.exec(cell.style.transform || '');
    return m ? parseFloat(m[1]) : cell.offsetTop;
  }
  function isFeedHeading(h, cell) {
    const text = (h.textContent || '').trim().toLowerCase();
    if (HEADINGS.some((t) => text.startsWith(t))) return true;
    const level2 = h.tagName === 'H2' || h.getAttribute('aria-level') === '2';
    return level2 && !cell.querySelector('article') && !!cell.previousElementSibling;
  }
  function scan() {
    timer = 0;
    try {
      const path = location.pathname;
      if (path !== lastPath) { lastPath = path; clear(); }
      if (!active() || !rules.isStatusPath(path)) { clear(); return; }
      const heads = document.querySelectorAll('[data-testid="cellInnerDiv"] h2, [data-testid="cellInnerDiv"] [role="heading"]');
      for (const h of heads) {
        const cell = h.closest('[data-testid="cellInnerDiv"]');
        const box = cell && cell.parentElement;
        if (!box || box.closest('[data-testid="sidebarColumn"]') || !isFeedHeading(h, cell)) continue;
        const cut = Math.max(0, Math.round(top(cell)));
        if (box.style.getPropertyValue('--defence-cut') !== cut + 'px') box.style.setProperty('--defence-cut', cut + 'px');
        if (!box.hasAttribute('data-defence-cut')) box.setAttribute('data-defence-cut', '');
        for (let el = cell; el; el = el.nextElementSibling) if (!el.hasAttribute('data-defence-hidden')) el.setAttribute('data-defence-hidden', '');
        break;
      }
    } catch (e) { /* never break the page */ }
  }
  function schedule() { if (!timer) timer = setTimeout(scan, 150); }

  root.classList.add(CLASS); // before first paint; taken off again if the option is off
  try {
    new MutationObserver(schedule).observe(root, { childList: true, subtree: true });
    window.addEventListener('popstate', schedule);
    const read = (s) => { on = s.enabled !== false && s.cleanPosts !== false; pausedUntil = Number(s.pausedUntil) || 0; apply(); };
    const load = () => api.storage.local.get({ enabled: true, cleanPosts: true, pausedUntil: 0 }).then(read, () => {});
    load();
    api.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ('enabled' in ch || 'cleanPosts' in ch || 'pausedUntil' in ch)) load();
    });
  } catch (e) { /* never break the page */ }
})();
