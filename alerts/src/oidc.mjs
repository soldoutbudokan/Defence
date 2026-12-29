// Proves that a request comes from a workflow in the private data repository, by checking the
// short-lived token GitHub signs for each run. So there is no password to store anywhere.
import { unb64u } from './push.mjs';
const ISSUER = 'https://token.actions.githubusercontent.com';
const json = (s) => JSON.parse(new TextDecoder().decode(unb64u(s)));

export async function fromRepo(token, { repo, audience, now = Date.now(), fetchFn = fetch }) {
  try {
    const [h, p, s] = String(token || '').split('.');
    const head = json(h), claims = json(p);
    if (head.alg !== 'RS256' || claims.iss !== ISSUER || claims.aud !== audience) return false;
    if (String(claims.repository).toLowerCase() !== repo.toLowerCase() || claims.ref !== 'refs/heads/main') return false;
    if (!(claims.exp * 1000 > now) || claims.nbf * 1000 > now + 60000) return false;
    const { keys } = await (await fetchFn(ISSUER + '/.well-known/jwks')).json();
    const jwk = keys.find((k) => k.kid === head.kid);
    if (!jwk) return false;
    const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    return await crypto.subtle.verify(alg, await crypto.subtle.importKey('jwk', jwk, alg, false, ['verify']), unb64u(s), new TextEncoder().encode(`${h}.${p}`));
  } catch { return false; }
}
