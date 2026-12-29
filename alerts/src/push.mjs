// Web Push, by the standards: RFC 8291 (encryption), RFC 8188 (its framing), RFC 8292 (the
// sender's signature). Uses only WebCrypto.
const enc = new TextEncoder();
export const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const EC = { name: 'ECDH', namedCurve: 'P-256' };
const ES = { name: 'ECDSA', namedCurve: 'P-256' };

export async function makeKeys() {
  const k = await crypto.subtle.generateKey(ES, true, ['sign', 'verify']);
  return { pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) };
}

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

export async function encrypt(text, { p256dh, auth }) {
  const theirs = unb64u(p256dh);
  const pair = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, EC, false, []) }, pair.privateKey, 256));
  const ikm = await hkdf(unb64u(auth), shared, cat(enc.encode('WebPush: info\0'), theirs, ours), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, body);
}

export async function signFor(endpoint, keys, contact, now = Date.now()) {
  const part = (o) => b64u(enc.encode(JSON.stringify(o)));
  const text = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact });
  const k = await crypto.subtle.importKey('jwk', keys.jwk, ES, false, ['sign']);
  return `vapid t=${text}.${b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, enc.encode(text)))}, k=${keys.pub}`;
}

// The push services browsers really use. A subscription pointing anywhere else is refused.
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
export function goodSub(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname) && unb64u(s.p256dh).length === 65 && unb64u(s.auth).length === 16;
  } catch { return false; }
}

/** Returns the push service's status: 201 is accepted, 404 and 410 mean the subscription is gone. */
export async function send(sub, message, keys, contact, fetchFn = fetch) {
  const res = await fetchFn(sub.endpoint, {
    method: 'POST', body: await encrypt(JSON.stringify(message), sub), signal: AbortSignal.timeout(10000),
    headers: { authorization: await signFor(sub.endpoint, keys, contact), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '21600', urgency: 'high' },
  });
  const why = res.ok ? '' : (await res.text()).slice(0, 200);
  return { status: res.status, why };
}

/** Shown by iOS by itself (declarative web push); other browsers hand it to the service worker. */
export function message(site, a) {
  const hash = b64u(enc.encode(JSON.stringify({ t: a.title, b: a.summary || '', u: a.url || '', k: a.kind, at: a.at })));
  return { web_push: 8030, notification: { title: a.title, body: a.summary || a.outlet || '', lang: 'en', navigate: `${site}#alert=${hash}`, silent: false } };
}
