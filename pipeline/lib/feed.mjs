// Tiny tolerant RSS 2.0 / RSS 1.0 / Atom parser. Regex based, CDATA aware, no dependencies.
// Output strings are raw (still untrusted): callers run them through cleanText.

const MAX_XML = 3_000_000;
const MAX_ITEMS = 150;

function unwrap(s) {
  if (s == null) return '';
  let t = s.trim();
  const m = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(t);
  if (m) return m[1];
  if (t.includes('<![CDATA[')) t = t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return t;
}

function tag(block, names) {
  for (const name of names) {
    const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}\\s*>`, 'i');
    const m = re.exec(block);
    if (m && m[1].trim()) return { text: unwrap(m[1]), cdata: /<!\[CDATA\[/.test(m[1]) };
  }
  return null;
}

function decodeAttr(s) {
  return s.replace(/&amp;/g, '&').replace(/&#38;/g, '&').replace(/&#x26;/gi, '&').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").trim();
}

function atomLink(block) {
  const links = block.match(/<link\b[^>]*>/gi) || [];
  let fallback = null;
  for (const l of links) {
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(l);
    if (!href) continue;
    const rel = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(l);
    const r = rel ? (rel[1] ?? rel[2]).toLowerCase() : 'alternate';
    const url = decodeAttr(href[1] ?? href[2]);
    if (r === 'alternate') return url;
    if (!fallback && r !== 'self' && r !== 'edit' && r !== 'replies' && r !== 'enclosure') fallback = url;
  }
  return fallback;
}

function parseDate(s) {
  if (!s) return null;
  const t = Date.parse(s.trim());
  return Number.isFinite(t) ? t : null;
}

/** @returns {{ kind: 'rss'|'atom'|null, items: {title:string, link:string|null, published:number|null, summary:string}[] }} */
export function parseFeed(xml) {
  if (typeof xml !== 'string' || !xml) return { kind: null, items: [] };
  const src = xml.length > MAX_XML ? xml.slice(0, MAX_XML) : xml;
  const items = [];
  const isAtom = /<entry[\s>]/i.test(src) && !/<item[\s>]/i.test(src);
  const re = isAtom ? /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry\s*>/gi : /<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi;
  let m;
  while ((m = re.exec(src)) && items.length < MAX_ITEMS) {
    const block = m[1];
    const title = tag(block, ['title']);
    let link = null;
    if (isAtom) link = atomLink(block);
    else {
      const l = tag(block, ['link']);
      if (l) link = decodeAttr(l.text);
      if (!link) link = atomLink(block);
      if (!link) {
        const g = /<guid\b([^>]*)>([\s\S]*?)<\/guid\s*>/i.exec(block);
        if (g && !/isPermaLink\s*=\s*["']false["']/i.test(g[1])) link = decodeAttr(unwrap(g[2]));
      }
    }
    if (!link) {
      const id = tag(block, ['id']);
      if (id && /^https:\/\//i.test(id.text)) link = decodeAttr(id.text);
    }
    const date = tag(block, ['pubDate', 'published', 'dc:date', 'updated', 'date']);
    const summary = tag(block, ['description', 'summary', 'content:encoded', 'content']);
    items.push({
      title: title ? title.text : '',
      link: link || null,
      published: date ? parseDate(date.text) : null,
      summary: summary ? summary.text : '',
    });
  }
  return { kind: items.length || /<(rss|feed|rdf:RDF)[\s>]/i.test(src) ? (isAtom || /<feed[\s>]/i.test(src) ? 'atom' : 'rss') : null, items };
}
