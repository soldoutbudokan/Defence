// Breaking-news alerts on this device. The browser hands out a push address; it is saved in the
// private repository (app/push.json), and a workflow there passes it to the checker in alerts/.
import * as store from './store.js';
import { PUSH_KEY } from '../data/push.js';
import { outletOf } from '../data/outlets.js';

const key = () => (typeof window !== 'undefined' && window.__DEFENCE_PUSH_KEY__) || PUSH_KEY;
const path = () => 'push/' + store.deviceId();
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const text = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** What a tapped alert carries in the address, or null. Links to unknown sites are dropped. */
export function readAlert(hash) {
  const m = /^#alert=([\w-]{1,6000})$/.exec(hash || '');
  if (!m) return null;
  let o;
  try { o = JSON.parse(new TextDecoder().decode(bytes(m[1]))); } catch { return null; }
  if (!o || typeof o.t !== 'string' || !o.t) return null;
  const outlet = outletOf(o.u);
  return { title: o.t.slice(0, 200), summary: typeof o.b === 'string' ? o.b.slice(0, 300) : '', url: outlet ? o.u : null, outlet, kind: ['sports', 'world'].includes(o.k) ? o.k : 'hello', at: Number.isFinite(o.at) ? o.at : null };
}

export const offered = () => !!key() && store.status.mode === 'github';
export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const mine = () => { const d = store.get(path()); return d?.on ? d : null; };
export const refused = () => typeof Notification !== 'undefined' && Notification.permission === 'denied';

async function address() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const theirs = sub?.options?.applicationServerKey;
  if (sub && theirs && text(theirs) !== key()) { await sub.unsubscribe(); sub = null; }
  sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key()) });
  return { endpoint: sub.endpoint, p256dh: text(sub.getKey('p256dh')), auth: text(sub.getKey('auth')) };
}
const save = (d) => { store.set(path(), d); store.flushSoon(); };

/** Must be called straight from a tap: iPhones only ask then. */
export async function turnOn(name) {
  if (await Notification.requestPermission() !== 'granted') return false;
  save({ sports: true, world: true, ...store.get(path()), ...await address(), on: true, name });
  return true;
}
export async function turnOff() {
  const { sports, world, name } = store.get(path()) || {};
  save({ on: false, sports, world, name });
  try { await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe(); } catch { /* the checker drops it anyway */ }
}
export const choose = (kinds) => save({ ...store.get(path()), ...kinds });

/** On opening the app: browsers change the address now and then, so keep the saved one right. */
export async function keepFresh() {
  const d = mine();
  if (!d || !offered() || !supported() || Notification.permission !== 'granted') return;
  try { const a = await address(); if (a.endpoint !== d.endpoint || a.p256dh !== d.p256dh) save({ ...d, ...a }); } catch { /* next time */ }
}
