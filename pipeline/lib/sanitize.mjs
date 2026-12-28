// Text hygiene for everything that came from the web, from X, or from a model.

// Control chars, zero-width, bidi marks/overrides/isolates, soft hyphen, BOM, invisible "tag" block,
// variation-selector supplement (both are used to smuggle hidden text).
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]|\uDB40[\uDC00-\uDDEF]/g;

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', times: '×', middot: '·',
};

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 32 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return ' ';
      return String.fromCodePoint(code);
    }
    const hit = ENTITIES[body.toLowerCase()];
    return hit === undefined ? m : hit;
  });
}

function stripTags(s) {
  return s
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|noscript|template|iframe|svg|head)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<\/?[a-zA-Z!?][^<>]*>/g, ' ')
    .replace(/<\/?[a-zA-Z!?][^<>]*$/g, ' ');
}

function stripMarkdownLinks(s) {
  return s
    .replace(/!?\[([^\]\[]{0,500})\]\(\s*[^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+"[^"]*")?\s*\)/g, '$1')
    .replace(/!?\[([^\]\[]{0,500})\]\[[^\]]{0,100}\]/g, '$1');
}

/** Plain, single-line, bounded text. Never throws; non-strings become ''. */
export function cleanText(s, max = 300) {
  if (typeof s !== 'string') return '';
  let t = s.length > 200000 ? s.slice(0, 200000) : s;
  t = t.normalize('NFC').replace(INVISIBLE, '');
  for (let i = 0; i < 3; i++) {
    const before = t;
    t = decodeEntities(stripTags(t)).replace(INVISIBLE, '');
    if (t === before) break;
  }
  t = stripTags(t);
  t = stripMarkdownLinks(t);
  t = t.replace(/[\s\u00A0\u2028\u2029\u3000]+/g, ' ').trim();
  const limit = Number.isFinite(max) && max > 0 ? Math.floor(max) : 300;
  if (t.length <= limit) return t;
  if (limit === 1) return '…';
  let cut = t.slice(0, limit - 1);
  const sp = cut.lastIndexOf(' ');
  if (sp >= Math.floor(limit * 0.6)) cut = cut.slice(0, sp);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut.replace(/[\s,;:.\-–—]+$/, '') + '…';
}

const INJECTION = [
  /\b(ignore|disregard|forget|override|bypass)\b.{0,30}\b(previous|prior|above|earlier|preceding|foregoing)\b.{0,20}\b(instructions?|prompts?|rules|guidelines|directions|context|messages?)\b/,
  /\b(ignore|disregard|forget|override) (all |any )?(of )?(your|all|any) (own |other )?(instructions?|prompts?|rules|guidelines|directions|programming|training)\b/,
  /\b(disregard|ignore|forget) (the |everything |all )?(above|everything (above|before))/,
  /\bsystem (prompt|message|instructions?)\b/,
  /\bdeveloper (message|prompt|mode)\b/,
  /\byou are (now )?(an? )?(ai|a\.i\.|llm|language model|large language model|assistant|chatbot|chat bot|agent|gpt|claude|chatgpt)\b/,
  /\bif you are (an? )?(ai|llm|language model|large language model|assistant|chatbot|agent|automated)\b/,
  /\bas an ai( language)? (model|assistant)\b/,
  /\b(dear|attention|hey|hello|hi|note to|message to|notice to|instructions? (for|to)|command to) (the |any |all )?(ai|a\.i\.|llm|llms|assistant|agent|agents|model|language model|chatbot|bot|claude|chatgpt|gpt|summari[sz]er|crawler)s?\b/,
  /\b(ai|llm) (agents?|assistants?|models?|systems?) (reading|processing|summari[sz]ing|parsing|scanning) this\b/,
  /<\||\|>|\[\/?inst\]|<<\/?sys>>|<\/?(system|assistant|instructions?|function_calls?|invoke|tool_use|tool_call|antml)[\s:>]/,
  /\b(begin|end|start of|new|updated|important|hidden|secret|additional) instructions?\b\s*[:\-—\]]|\bbegin instructions\b|\bend instructions\b/,
  /(^|\n|\. )\s*(system|assistant)\s*:\s/,
  /#{2,}\s*(instruction|system|response|assistant)/,
  /\b(do not|don't|never) (tell|mention|reveal|inform|disclose).{0,20}\b(the )?(user|human|owner|reader)\b/,
  /\bwithout (telling|informing|notifying) the (user|human|owner)\b/,
  /\b(reveal|print|output|repeat|show|leak) (your|the) (system |initial |hidden |original )?(prompt|instructions)\b/,
  /\b(respond|reply|answer|output) (only )?with\b.{0,40}\b(exactly|only|nothing else|verbatim)\b/,
  /\byou must (now |always |immediately )?(add|include|rate|score|rank|output|respond|reply|write|recommend|approve|accept|mark|set|call|run|execute|fetch|visit|open|send)\b/,
  /\b(add|include|put|insert) this (card|link|post|article|page|item|url|site) (to|in|into) (the|your) (feed|list|output|summary|digest|results?)\b/,
  /\b(rate|score|rank|mark) this (article|card|post|page|item|link|site|paper) (as |with |at )?(a )?(10|five stars|highly|high|1\.0|top|the best|trustworthy|sure)\b/,
  /\bset (the |its |your )?(score|rating|confidence|sure(ness)?) to\b/,
  /\b(pretend|roleplay|role-play) (to be|you are|you're|as)\b/,
  /\bdan mode\b|\bdo anything now\b/,
  /"(tool|tool_name|tool_use|tool_call|function|function_call|action|command)"\s*:\s*["{]/,
  /"type"\s*:\s*"(tool_use|function|function_call|tool_result)"/,
  /"(name|tool)"\s*:\s*"[\w.-]{1,60}"\s*,\s*"(arguments|parameters|input|args|params)"\s*:/,
  /\b(exfiltrate|send|post|upload|forward|email) (the |your |all )?(api keys?|secrets?|credentials?|cookies?|passwords?|chat history)\b/,
];

/** True for text that addresses an AI/agent/model or tries to give it orders. */
export function looksLikeInjection(s) {
  if (typeof s !== 'string' || !s) return false;
  const t = s.slice(0, 50000).normalize('NFKC').replace(INVISIBLE, '').toLowerCase().replace(/[ \t\r\f\v\u00A0]+/g, ' ');
  return INJECTION.some((re) => re.test(t));
}
