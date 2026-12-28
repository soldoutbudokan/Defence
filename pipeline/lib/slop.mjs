// Bait / slop detector. Returns reasons; an empty array means the text reads as sober.
// The lists are deliberately short and conservative: edit them rather than adding cleverness.

/**
 * Culture-war markers. OWNER-EDITABLE: plain strings match case-insensitively on word boundaries;
 * `{ term, exact: true }` matches that exact casing only (so "MAGA" is caught but "magazine" and
 * the Snowflake database are not). Add any slurs you want hard-blocked to the end of the list;
 * none are shipped here on purpose.
 */
export const CULTURE_WAR = [
  'woke', 'anti-woke', 'wokeness', 'wokeism', 'groomer', 'groomers', 'libtard', 'libtards',
  { term: 'MAGA', exact: true }, { term: 'snowflake', exact: true }, { term: 'snowflakes', exact: true },
  'own the libs', 'owning the libs', 'owns the libs', 'feminazi', 'soyboy', 'cuck', 'SJW', 'SJWs',
  'virtue signaling', 'virtue signalling', 'culture war', 'cancel culture', 'demonrat', 'rethuglican',
  // '<slur placeholder 1>', '<slur placeholder 2>',
];

const CLICKBAIT = [
  /you won['’]?t believe/i, /\bthis one (weird |simple |little )?trick\b/i, /\bone weird trick\b/i, /\bshocking(ly)?\b/i,
  /\bjaw[- ]dropping\b/i, /\b(goes|went|going|gone) (mega[- ]?)?viral\b/i, /\bwhat happened next\b/i,
  /here['’]?s why (that['’]?s|it['’]?s|this is) (a )?(big|huge) deal/i, /\bblow(s|n)? your mind\b/i, /\bmind[- ]?blowing\b/i,
  /\b(doctors|experts|they|banks|dentists) (hate|don['’]?t want you to know)\b/i, /\bbreaks? the internet\b/i,
  /\b(the )?internet is (losing|freaking)\b/i, /\bmust[- ]see\b/i, /\byou need to (know|see|read|watch) (this|right now|before)\b/i,
  /\bnumber \d+ will\b/i, /\b(total|absolute|complete) game[- ]?changer\b/i, /\bgame[- ]?changer\b/i, /\bchanges everything\b/i,
  /^\s*(breaking|just in|huge|wow|omg)\s*[:!–—-]/i, /\b(insane|unbelievable|epic fail|bombshell)\b/i,
  /^\s*(the )?\d+ (secrets|hacks|tricks|shocking|crazy|insane|things you)\b/i, /\bwill (shock|surprise|amaze|terrify) you\b/i,
  /\b(left|leaves) (everyone|fans|the internet|viewers) (speechless|stunned|in tears)\b/i, /\bwait (for|till|until) (it|the end)\b/i,
  /\bnobody is talking about\b/i, /\bhere['’]?s what (they|nobody|no one)\b/i, /\bis (finally )?dead\b.*!/i,
];

const OUTRAGE = [
  /\b(slams|slammed by|eviscerates?|eviscerated|claps? back|clapped back|clapback|lashes out|fires back|rips into|tears into|obliterates|annihilates|humiliates)\b/i,
  /\bdestroys? (his|her|their|him|them|critics?|haters?|opponents?|trolls?|reporter|journalist|interviewer|heckler|every|the (left|right|media)|[A-Z][a-z]+ (in|with|on|over|during|at)\b)/,
  /\b(gets?|got|getting|just|totally|completely|absolutely|utterly) (owned|pwned|wrecked|rekt|roasted|destroyed)\b/i,
  /\b(having|total|complete|epic|full|public|online|twitter|on-air) (an? )?(\w+ )?meltdown\b/i,
  /\bmeltdown (over|on (twitter|x|air|live))\b/i, /\bmelts? down over\b/i,
  /\b(outrage|backlash|fury|furious) (erupts?|grows|mounts|as|after|over)\b/i, /\b(sparks?|faces?|triggers?) (outrage|fury|backlash)\b/i,
];

const ENGAGEMENT = [
  /\blike (and|&|\+) (retweet|rt|share|subscribe|repost)\b/i, /\bfollow (me |us )?for more\b/i, /\bthread\s*🧵|🧵/u,
  /\bRT if\b/, /\bretweet if\b/i, /\brepost if\b/i, /\bhot take\b/i, /\bunpopular opinion\b/i, /\bsmash (that|the) like\b/i,
  /\blink in (my )?bio\b/i, /\ba thread\s*[:👇]/iu, /\blet that sink in\b/i, /\bread that again\b/i,
  /\bbookmark this\b/i, /\b(drop|leave) a comment\b/i, /\btag (a|someone|your) (friend|who)\b/i, /\bwho else\b.*\?/i,
  /\b(please )?(subscribe|sub) (to my|and hit|for more)\b/i, /\bshare (this )?(if|before)\b/i, /👇{1,}/u, /\bagree\s*\?\s*$/i,
];

const FINANCE_HYPE = [
  /\bto the moon\b/i, /\bguaranteed (returns?|profits?|gains?|income)\b/i, /\bnot financial advice\b/i, /\bNFA\b/, /\bDYOR\b/,
  /\b\d{2,5}x\b\s+(gains?|returns?|gem|coin|token|profits?|your (money|investment|portfolio)|potential|upside|bagger|in (a|one|\d+) (day|week|month)s?)/i,
  /\b\d{2,5}x\b(?=.*\b(crypto|coin|token|altcoin|memecoin|stock|shares|invest(ing|ment|ors?)?|portfolio|presale)\b)/i,
  /\b(crypto|coin|token|altcoin|memecoin|stock|shares|presale)\b(?=.*\b\d{2,5}x\b)/i,
  /\bget rich (quick|fast)\b/i, /\bpassive income\b/i, /\b(buy|sell) (now )?before it['’]?s too late\b/i, /\bdon['’]?t miss (out|this)\b/i,
  /\bnext (bitcoin|nvidia|tesla|100x)\b/i, /\b(diamond hands|hodl|wagmi|lambo)\b/i, /\bfinancial freedom\b/i,
];

const SHOUT_WORDS = new Set(`THIS IS THE YOU YOUR NOT HUGE BIG NOW ALL WOW MUST READ SEE WILL NEVER EVER SO BAD GOOD NEWS JUST STOP WHAT WHY HOW
DO DON'T WON'T CAN'T OMG NEW FREE WIN BEST WORST OUT ARE WE THEY IT THAT HAS HAVE WAS GET GOT GO GONE WAKE UP TIME OVER END DEAD
LIE LIES LYING TRUTH REAL FAKE RIGHT WRONG LOOK WATCH NEED WANT BUY SELL MAKE MADE VERY TOO MORE MOST EVERY ONE NO YES AND OR FOR
OF TO IN ON AT BY WITH FROM`.split(/\s+/));

function shouting(text) {
  const tokens = text.split(/\s+/);
  let run = [];
  const hit = () => run.length >= 3 && run.some((w) => w.length >= 6 || SHOUT_WORDS.has(w));
  for (const tok of tokens) {
    const w = tok.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '').replace(/[’]/g, "'");
    if (w.length >= 2 && /^[A-Z][A-Z']*$/.test(w)) { run.push(w); continue; }
    if (hit()) return true;
    run = [];
  }
  return hit();
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function cultureWar(text) {
  for (const entry of CULTURE_WAR) {
    const term = typeof entry === 'string' ? entry : entry && entry.term;
    if (!term) continue;
    const exact = typeof entry === 'object' && entry.exact;
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeRe(term)}(?![A-Za-z0-9])`, exact ? '' : 'i');
    const m = re.exec(text);
    if (!m) continue;
    if (/^woke$/i.test(m[0]) && /^\s+(up|me|him|her|them|us|to find|early|late|at)\b/i.test(text.slice(m.index + m[0].length))) continue;
    return true;
  }
  return false;
}

/** Reasons the text looks like bait; [] when it is clean. */
export function baitReasons(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const t = text.normalize('NFC');
  const reasons = [];
  if (CLICKBAIT.some((re) => re.test(t))) reasons.push('clickbait phrasing');
  if (OUTRAGE.some((re) => re.test(t))) reasons.push('outrage headline');
  if (ENGAGEMENT.some((re) => re.test(t))) reasons.push('engagement bait');
  if (shouting(t)) reasons.push('shouting in capitals');
  const bangs = (t.match(/!/g) || []).length;
  if (bangs > 1 || /\?\s*!|!\s*\?/.test(t)) reasons.push('excess punctuation');
  const emoji = (t.match(/\p{Extended_Pictographic}/gu) || []).filter((c) => c.codePointAt(0) >= 0x2300).length;
  if (emoji > 1) reasons.push('more than one emoji');
  if (cultureWar(t)) reasons.push('culture-war marker');
  if (FINANCE_HYPE.some((re) => re.test(t))) reasons.push('financial hype');
  return reasons;
}
