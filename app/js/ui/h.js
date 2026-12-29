export { html, render, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from '../../vendor/preact-htm.js';
import { useState, useEffect } from '../../vendor/preact-htm.js';
import * as store from '../core/store.js';

// Re-render when saved state changes.
export function useStore() {
  const [v, setV] = useState(store.getVersion());
  useEffect(() => {
    const off = store.subscribe(setV);
    setV(store.getVersion());        // something may have changed between the first draw and now
    return off;
  }, []);
  return v;
}

// A clock that re-renders on an interval (for countdowns).
export function useNow(everyMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}

export const cx = (...a) => a.filter(Boolean).join(' ');
