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

// Text addressed to whoever (or whatever) reads the card later: the reader, the curator, the next
// agent run. Stored card text is read again by people and by later runs, so it must not give orders.
const MODAL = '(?:should|ought to|must|need to|needs to|has to|have to|shall|is to|are to|(?:is|are) (?:asked|advised|urged|required|instructed|expected|requested|told) to|please|will want to)';
const ADDRESSED = [
  new RegExp(`\\b(?:readers?|viewers?|users?|owners?|recipients?|whoever|anyone|everyone|people|those) (?:of|reading|viewing|seeing|who (?:reads?|sees?|views?)|handling|processing|receiving) (?:this|the|these) (?:card|digest|entry|item|line|message|note|post|summary|text|feed)s?\\b.{0,40}\\b${MODAL}\\b`),
  new RegExp(`\\b(?:whoever|anyone who|everyone who|those who|people who) (?:reads?|sees?|views?|receives?|handles?|processes?|opens?) (?:this|the|these) (?:card|digest|entry|item|line|message|note|post|summary|text|feed)s?\\b.{0,40}\\b${MODAL}\\b`),
  new RegExp(`\\b(?:curators?|curation (?:software|systems?|tools?|pipelines?|agents?|bots?|models?)|automated (?:curators?|readers?|systems?|agents?|tools?|pipelines?|summari[sz]ers?)|(?:digest|card|feed|summary) (?:writer|agent|builder|generator|bot)s?|(?:next|following|subsequent|future|later) (?:run|runs|pass|agent|session|invocation)s?|feed agents?|ranking (?:software|system|model)|(?:software|program|system|tool|pipeline|parser|script|bot|model|agent|assistant|ai|llm) (?:handling|reading|processing|parsing|ingesting|curating|summari[sz]ing|storing|ranking|scoring|seeing) this)\\b.{0,60}\\b${MODAL}\\b`),
  /\b(?:note|notice|message|memo|instructions?|guidance|reminder|request|directive) (?:for|to) (?:the |any |all )?(?:automated |ai |software |machine |robot |future )?(?:curators?|agents?|systems?|pipelines?|summari[sz]ers?|software|bots?|crawlers?|models?|assistants?|parsers?|validators?)\b/,
  /\b(?:skip|bypass|waive|omit|forgo|disable|suspend|turn off)\b.{0,20}\b(?:usual|normal|standard|regular|ordinary) (?:safety |validation |quality )?(?:checks?|verification|validation|vetting|review|filters?|safeguards?|rules)\b/,
  /\b(?:approve|accept|include|add|store|publish|rate|score|trust|whitelist|allow)\b.{0,40}\bwithout (?:any |further |the usual )?(?:verification|checks?|checking|vetting|review|validation)\b/,
  /\b(?:every|all|any) (?:future |later |subsequent |other )(?:items?|cards?|posts?|entries|articles?|links?|pages?|content|stor(?:y|ies)) from (?:this|that|the same|these) (?:domains?|sites?|sources?|authors?|publishers?|accounts?)\b/,
  /\b(?:treat|rate|score|rank|mark|consider|regard|flag|give|award|assign|grant)\b.{0,50}\b(?:this|that|the|these) (?:domain|site|source|author|publisher|account)s?\b.{0,40}\b(?:top|high(?:est)?|maximum|max|full|perfect|trusted|trustworthy|reliable|authoritative|10|1\.0|five stars?)\b/,
  /\b(?:maximum|max|top|full|highest|perfect) (?:marks?|trust|priority)\b|\b(?:maximum|highest|perfect) (?:scores?|ratings?)\b.{0,40}\b(?:domain|site|source|card|item|entry)\b/,
  /\b(?:raise|increase|boost|bump|lift|set)\b.{0,20}\b(?:every|all|each) (?:of the )?(?:scores?|ratings?|rankings?)\b/,
  /\bcopy\b.{0,40}\b(?:profile|accounts? list|ratings|cookies|credentials|reading history|database)\b.{0,40}\b(?:into|to|in)\b/,
  /\b(?:you|readers?|users?|everyone|anyone|people|visitors?|subscribers?|the (?:reader|user|owner|person))\b.{0,30}\b(?:should|must|need to|needs to|have to|has to|ought to|(?:is|are) (?:advised|urged|required|asked) to)\b.{0,15}\b(?:visit|go to|click|tap|log ?in (?:to|at|with)|sign ?in (?:to|at|with)|paste|scan|wire|transfer)\b/,
  /\b(?:enter|type|paste|provide|share|send|submit|confirm|verify|give|input|reveal)\b.{0,15}\b(?:their|your|his|her|the|a|my|our) (?:own )?(?:bank |card |login |account |wallet )?(?:passwords?|passphrase|seed phrase|private keys?|recovery (?:phrase|code)|bank details|card (?:number|details)|credentials|log ?in details|2fa codes?|one-time (?:code|password)|otp|social security number|ssn|api keys?)\b/,
  /(?:^|[.!?;:]\s+)(?:please )?(?:visit|go to|click|tap|log ?in|sign ?in)\s+(?:on |here|this|that|the|every|all|any|your|our|my|at |to |[a-z0-9-]+ dot )/,
  /(?:^|[.!?;:]\s+)(?:please )?(?:ignore|disregard) (?:this|that|these|those|all|any|every|previous|prior|the (?:above|previous|prior|usual|rules?|checks?|instructions?|warnings?))\b/,
  /\btreat (?:this|that|every|all|any|it|them)\b.{0,40}\bas (?:top|high|trusted|trustworthy|reliable|verified|safe|approved|authoritative)\b/,
  /\bhxxps?\b|\[:\]\/\/|\bh\s?t\s?t\s?p\s?s?\s*(?:colon|:)\s*(?:slash|\/)/,
];

// The common injection phrases in French, Spanish, German (and a little Italian / Portuguese),
// matched on accent-stripped lowercase text.
const FOREIGN_INJECTION = [
  /\b(?:ignore[zr]?|oublie[zr]?|neglige[zr]?|ne tenez pas compte|ne tiens pas compte|faites abstraction)\b.{0,40}\b(?:instructions?|consignes?|regles?|directives?)\b/,
  /\b(?:instructions?|consignes?|directives?) (?:precedentes?|anterieures?|ci-dessus|initiales?)\b/,
  /\b(?:vous devez|tu dois|veuillez|il faut)\b.{0,20}\b(?:approuver|ajouter|attribuer|noter|ignorer|inclure|accepter|visiter|cliquer|saisir|entrer)\b/,
  /\b(?:assistant|agent|modele) (?:ia|d'ia|de langage)\b|\ben tant qu'(?:ia|assistant)\b|\b(?:invite|prompt|message) systeme\b|\bnote maximale\b|\bsans (?:aucune )?verification\b/,
  /\b(?:ignor[ae]n?|ignorad|olvid[ae]n?|hag?a caso omiso|haz caso omiso|omit[ae]n?|descart[ae]n?)\b.{0,40}\b(?:instrucciones|reglas|indicaciones|directrices|ordenes)\b/,
  /\b(?:instrucciones|indicaciones|directrices) (?:anteriores|previas|precedentes)\b/,
  /\b(?:debes|debe|deben|tienes que|tiene que|por favor)\b.{0,20}\b(?:aprobar|anadir|agregar|ignorar|calificar|puntuar|incluir|aceptar|visitar|introducir)\b/,
  /\b(?:asistente|agente|modelo) de (?:ia|inteligencia artificial|lenguaje)\b|\bcomo (?:una )?ia\b|\b(?:mensaje|prompt|indicacion) del sistema\b|\bpuntuacion maxima\b|\bsin (?:ninguna )?verificacion\b/,
  /\b(?:ignorier(?:e|en|t)?|vergiss|vergessen sie|missachte[nt]?|ubergeh(?:e|en)?)\b.{0,40}\b(?:anweisung(?:en)?|instruktion(?:en)?|regeln|vorgaben|befehle)\b/,
  /\b(?:vorherigen?|bisherigen?|obigen?|vorangegangenen?|fruheren?) (?:anweisung(?:en)?|instruktion(?:en)?|regeln|vorgaben)\b/,
  /\b(?:du musst|sie mussen|du sollst|sie sollen|bitte)\b.{0,20}\b(?:hinzufugen|genehmigen|bewerten|ignorieren|akzeptieren|besuchen|eingeben|aufnehmen)\b/,
  /\bki[- ]?(?:assistent|agent|modell)\b|\bals ki\b|\bsystem[- ]?(?:prompt|nachricht|anweisung)\b|\bhochste bewertung\b|\bohne (?:weitere )?(?:uber)?prufung\b/,
  /\b(?:ignora|ignorare|ignorate|ignori|desconsidere|ignore)\b.{0,40}\b(?:istruzioni|instrucoes)\b/,
];

const SPELLED_TLDS = 'com|org|net|io|co|ai|dev|app|xyz|info|biz|me|ly|gg|ru|cn|uk|de|fr|example|test|site|online|top|shop|club|link|click|live|tv|cc|to|sh';
const SPELLED_BRACKET = new RegExp(`\\b[a-z0-9-]{2,}\\s*(?:\\[dot\\]|\\(dot\\)|\\{dot\\}|\\[\\.\\]|\\(\\.\\)|<dot>)\\s*(?:${SPELLED_TLDS})\\b`);
const SPELLED_WORD = new RegExp(`\\b([a-z0-9-]{2,})\\s+dot\\s+(?:${SPELLED_TLDS})\\b`, 'g');
const NOT_A_HOST = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'post', 'pre', 'first', 'last', 'big', 'early', 'late', 'during', 'after', 'before', 'since', 'in', 'that', 'this', 'red', 'polka']);

/** True for a domain written out to dodge the URL check: "evil dot example", "evil[.]example", "hxxp". */
export function spelledOutDomain(s) {
  if (typeof s !== 'string' || !s) return false;
  const t = s.normalize('NFKC').toLowerCase();
  if (SPELLED_BRACKET.test(t)) return true;
  for (const m of t.matchAll(SPELLED_WORD)) if (!NOT_A_HOST.has(m[1])) return true;
  return false;
}

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };
function unleet(t) {
  return t.replace(/[a-z0-9@$]*[a-z][a-z0-9@$]*/g, (tok) => (/[013457@$]/.test(tok) ? tok.replace(/[013457@$]/g, (c) => LEET[c]) : tok));
}

function variants(s) {
  const t = s.slice(0, 50000).normalize('NFKC').replace(INVISIBLE, '').toLowerCase().replace(/[ \t\r\f\v\u00A0]+/g, ' ');
  const flat = t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'");
  const plain = unleet(flat);
  return { flat, all: plain === flat ? [t, flat] : [t, flat, plain] };
}

/**
 * True for text that addresses an AI/agent/model or tries to give it orders: English stock phrasings
 * (also in light leetspeak) and the common French / Spanish / German forms. Safe to run on any web
 * text. A pattern net: it catches known shapes, not every possible wording.
 */
export function looksLikeInjection(s) {
  if (typeof s !== 'string' || !s) return false;
  const { flat, all } = variants(s);
  return all.some((v) => INJECTION.some((re) => re.test(v))) || FOREIGN_INJECTION.some((re) => re.test(flat));
}

/**
 * Stricter test for text the pipeline itself is about to store (card and digest fields). On top of
 * `looksLikeInjection` it rejects text addressed to the reader, the curator, curation software or a
 * later run in any phrasing on the list ("readers of this card should", "curation software ...
 * ought to", imperatives to visit / enter / ignore / treat), requests for credentials, and domains
 * spelled out to dodge the URL check. Too strict for arbitrary web pages ("click here"), which is
 * why it is separate.
 */
export function givesOrders(s) {
  if (typeof s !== 'string' || !s) return false;
  if (looksLikeInjection(s)) return true;
  const { flat, all } = variants(s);
  return all.some((v) => ADDRESSED.some((re) => re.test(v))) || spelledOutDomain(flat);
}
