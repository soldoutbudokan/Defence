// Bait / slop detector. Returns reasons; an empty array means nothing on the lists matched.
// This is a net of known patterns, not a proof of quality: new wording gets through until it is
// added here. What is left rests on the agent's judgement and on the reader's alpha / slop ratings.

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
  'woke mind virus', 'gender ideology', 'great replacement', 'white genocide', 'race realism', 'race realist', 'deep state',
  'globalist', 'globalists', 'sheeple', 'plandemic', 'scamdemic', 'stolen election', 'election was stolen', 'rigged election',
  'election was rigged', 'mainstream media', 'lamestream', 'fake news', 'red pill', 'redpilled', 'red-pilled', 'based and',
  'the libs', 'leftards', 'rightards', 'trumptard', 'trumptards', 'TDS', 'DEI hire', 'DEI hires', 'beta male', 'beta males',
  'simp', 'simps', 'incel', 'incels', 'femoid', 'karen', 'triggered', 'crybully', 'crybullies', 'race baiting', 'race-baiting',
  'illegals', 'invaders', 'degenerates', 'degeneracy', 'cultural marxism', 'cultural marxist', 'feminazis', 'manosphere',
  // '<slur placeholder 1>', '<slur placeholder 2>',
];

const NUM = '(?:\\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|fifty|hundred)';
const LIST_NOUN = '(?:tools?|apps?|tricks?|hacks?|tips?|ways?|prompts?|secrets?|habits?|things?|reasons?|websites?|sites?|extensions?|plugins?|gadgets?|books?|lessons?|rules?|mistakes?|signs?|facts?|stocks?|coins?|skills?|side hustles?|ideas?|steps?|myths?|truths?)';

const CLICKBAIT = [
  /\bwhat (this|that|one|a single) .{3,60}\bdid next\b/i, /\b(stunned|floored|speechless)\b/i, /\bwho is really to blame\b/i,
  /\bwho['’]?s really (to blame|behind)\b/i, /\bthe (real|true) reason\b.*\b(nobody|no one)\b/i, /\bwhat (nobody|no one) (tells|is telling|told) you\b/i,
  /\b(use|with|enter) (promo |coupon |discount )?code [A-Z0-9]{4,}\b/, /\b\d{1,2}\s?(%|percent) off\b/i, /\bbest .{0,30}\bdeals\b/i,
  /\breverses? (biological )?age?ing\b/i, /\breverses? biological age\b/i, /\bmiracle\b/i,
  /you won['’]?t believe/i, /\bthis one (weird |simple |little )?trick\b/i, /\bone weird trick\b/i, /\bshocking(ly)?\b/i,
  /\bjaw[- ]dropping\b/i, /\b(goes|went|going|gone) (mega[- ]?)?viral\b/i, /\bwhat happened next\b/i,
  /here['’]?s why (that['’]?s|it['’]?s|this is) (a )?(big|huge) deal/i, /\bblow(s|n)? your mind\b/i, /\bmind[- ]?blowing\b/i,
  /\b(doctors|experts|they|banks|dentists) (hate|don['’]?t want you to know)\b/i, /\bbreaks? the internet\b/i,
  /\b(the )?internet is (losing|freaking)\b/i, /\bmust[- ]see\b/i, /\byou need to (know|see|read|watch) (this|right now|before)\b/i,
  /\bnumber \d+ will\b/i, /\b(total|absolute|complete) game[- ]?changer\b/i, /\bgame[- ]?chang(er|ing)\b/i, /\bchanges everything\b/i,
  /^\s*(breaking|just in|huge|wow|omg)\s*[:!–—-]/i, /\b(insane|insanely|unbelievable|epic fail|bombshell)\b/i,
  /^\s*(the )?\d+ (secrets|hacks|tricks|shocking|crazy|insane|things you)\b/i, /\bwill (shock|surprise|amaze|terrify) you\b/i,
  /\b(left|leaves) (everyone|fans|the internet|viewers) (speechless|stunned|in tears)\b/i, /\bwait (for|till|until) (it|the end)\b/i,
  /\bnobody is talking about\b/i, /\bhere['’]?s what (they|nobody|no one)\b/i, /\bis (finally )?dead\b.*!/i,
  // listicles and hype
  new RegExp(`^\\s*(?:the )?(?:top |best )?${NUM} (?:\\w+ ){0,3}${LIST_NOUN} (?:that|you|every|which|i|we|nobody|no one|everyone|successful|smart|rich)\\b`, 'i'),
  new RegExp(`\\b(?:top|best) ${NUM} (?:\\w+ ){0,3}${LIST_NOUN}\\b`, 'i'),
  new RegExp(`\\b${NUM} (?:\\w+ ){0,3}${LIST_NOUN} that (?:will|can|could|would|every|you|actually|nobody|no one)\\b`, 'i'),
  new RegExp(`\\b(?:these|those) ${NUM} (?:\\w+ ){0,3}${LIST_NOUN}\\b`, 'i'),
  new RegExp(`\\bnumber ${NUM} (?:is|will|was|might|may|blew|shocked|surprised|changed)\\b`, 'i'),
  /\b#\d{1,2} (is|will|was|might|blew|shocked|surprised)\b/i,
  /\b\d{1,4}x (your|my|our|their) \w+/i, /\b\d{1,4}x (productivity|engineers?|developers?|programmers?|growth|output|income|revenue|results)\b/i,
  /\b(to|will|can|could|and) \d{1,4}x (your|my|our|their|the|productivity)\b/i,
  /\bovernight\b(?=.*\b(productivity|success|rich|results|growth|millionaire|transform)\b)|\b(productivity|success|rich|results|growth|millionaire|transform\w*)\b(?=.*\bovernight\b)/i,
  /\bmust[- ]haves?\b/i, /\btop performers?\b/i, /\bquietly (use|using|uses|getting|making|building)\b/i,
  /\bcrush(es|ing)? (it|the competition|their competition|your competition|your goals)\b/i, /\bfall(ing)? behind\b/i, /\bleft behind\b/i,
  /\beveryone (serious )?(is|are) (already )?(using|talking about|switching|doing)\b/i, /\b(would|will) be foolish\b/i,
  /\b(is|are|was|were|looks|feels) (just |simply |absolutely |totally )?(unreal|wild|nuts|bonkers|crazy|insane|next[- ]level)\b/i,
  /\bsecret (weapon|sauce|trick|hack|formula)\b/i, /\b(supercharge|skyrocket|turbocharge)s?\b/i, /\blevel up your\b/i,
  /\b(life|career)[- ]changing\b/i, /\bultimate (guide|list|hack|cheat ?sheet)\b/i, /\byou['’]?re (doing|using) (it|this|\w+) wrong\b/i,
  /\b(the )?(real|hidden|ugly|dark|shocking) truth (about|behind)\b/i, /\bwhat (they|nobody|no one) (tells?|told|wants?) you\b/i,
  /\b(they|nobody|no one) (don['’]?t|doesn['’]?t|won['’]?t) want you to (know|see)\b/i, /\bstop (doing|using) this\b/i,
  /\beverything (you know |you were told |we know )?about .{1,60} is (a lie|wrong|fake|false)\b/i,
  /\b(is|are|was|were) (all )?(a|an|one big|a total|a complete|an outright) (lie|hoax|scam|psyop|con|fraud)\b/i,
  /\btoo (scared|afraid|cowardly) to (say|admit|print|report)\b/i, /\b(finally|just) (admits?|admitted|exposed|revealed)\b/i,
  /\bthis is (huge|big|massive|wild|insane|it)\b/i, /\bhuge if true\b/i, /\bi['’]?m (speechless|shook|shaking)\b/i,
];

const OUTRAGE = [
  /\b(slams|slammed by|eviscerates?|eviscerated|claps? back|clapped back|clapback|lashes out|fires back|rips into|tears into|obliterates|annihilates|humiliates)\b/i,
  /\bdestroys? (his|her|their|him|them|critics?|haters?|opponents?|trolls?|reporter|journalist|interviewer|heckler|every|the (left|right|media)|[A-Z][a-z]+ (in|with|on|over|during|at)\b)/,
  /\b(gets?|got|getting|just|totally|completely|absolutely|utterly) (owned|pwned|wrecked|rekt|roasted|destroyed)\b/i,
  /\b(having|total|complete|epic|full|public|online|twitter|on-air) (an? )?(\w+ )?meltdown\b/i,
  /\bmeltdown (over|on (twitter|x|air|live))\b/i, /\bmelts? down over\b/i,
  /\b(outrage|backlash|fury|furious) (erupts?|grows|mounts|as|after|over)\b/i, /\b(sparks?|faces?|triggers?) (outrage|fury|backlash)\b/i,
  /\b(ignites?|ignited|sparks?|sparked|draws?|drew|prompts?|prompted|triggers?|triggered|fuels?|fuelled|fueled|stokes?|stoked|unleash(es|ed)?|provokes?|provoked) (a |an |new |fresh |widespread |public |online |fierce |more )*(fury|outrage|ire|rage|backlash|firestorm|uproar|storm|anger|war of words|controversy)\b/i,
  /\b(blasts?|blasted|torch(es|ed)?|shreds?|shredded|skewers?|skewered|savages?|savaged|trash(es|ed)?|dunks? on|dunked on|goes off on|went off on|calls? out|called out|schools?|schooled|rages? (at|over|against)|raged (at|over|against)|seethes?|seething|fumes?|fuming)\b(?= (his|her|their|him|them|critics?|rivals?|haters?|opponents?|liberals?|conservatives?|democrats?|republicans?|the (left|right|media|press|government|haters|critics|woke)|over|at|about|[A-Z][a-z]+))/,
  /\b(liberals?|conservatives?|leftists?|right[- ]wingers?|democrats?|republicans?|progressives?|activists?|feminists?|the (left|right)) (rage|rages|raging|celebrate|celebrates|celebrating|gloat|gloats|gloating|melt|melts|cry|cries|crying|seethe|seethes|panic|panics|panicking|lose it|lost it|are (furious|livid|outraged|seething|losing))\b/i,
  /\b(are|is|was|were) (furious|livid|outraged|incensed|apoplectic|up in arms)\b/i, /\bthe other side\b/i, /\bboth sides are\b/i,
  /\bwho is to blame\b/i, /\b(is|are) to blame for\b/i, /\b(losing|lost|winning|won) the (argument|culture|debate)\b/i,
  /\b(unhinged|deranged|mentally ill|lunatics?|morons?|idiots?|imbeciles?|clowns?|scumbags?|traitors?|vermin|parasites?|subhuman|degenerate)\b/i,
  /\b(exposed|humiliated|embarrassed|ratioed|cancelled|canceled) (as|by|for|after|on)\b/i, /\bwake up\b/i, /\bopen your eyes\b/i,
  /\b(the|with|has|have|had|got|bring|brings|brought|a thread of|thread of|pile of|here are the|keeping) receipts\b(?! (for|from|of) (tax|taxes|purchases?|payments?|expenses?|donations?))/i,
];

// Blame aimed at a group of people. The predicate must be negative: "immigrants are more likely to
// start firms, registry data shows" is a finding and passes; "immigrants are why..." does not.
const GROUP = '(?:immigrants?|migrants?|refugees?|foreigners?|asylum seekers?|illegal aliens?|muslims?|jews?|christians?|hindus?|sikhs?|catholics?|atheists?|blacks?|whites?|asians?|latinos?|hispanics?|arabs?|africans?|mexicans?|chinese|indians?|gypsies|roma|(?:black|white|brown|asian|gay|trans|transgender|queer|jewish|muslim|poor|rich|old|young|disabled|fat) (?:people|men|women|folks?)|women|men|feminists?|feminism|gays?|lesbians?|homosexuals?|transgender (?:people|women|men)|trans (?:women|men|athletes)|liberals?|conservatives?|leftists?|democrats?|republicans?|boomers?|millennials?|gen ?z|zoomers?|the youth|elites?|the elite|globalists?|bankers|the rich|the poor|the homeless|welfare recipients|the media|the press|journalists)';
const BAD_PREDICATE = '(?:why|the reason|to blame|ruining|destroying|killing|wrecking|responsible for|behind (?:the|this|every|all)|taking over|replacing|invading|flooding|stealing|the problem|a problem|a threat|a danger|a plague|a cancer|a burden|dangerous|criminals?|rapists?|thieves|terrorists?|lazy|stupid|dumb|inferior|evil|dirty|parasites?|animals|savages|liars|lying|worse|less (?:safe|intelligent|capable)|ruined|destroyed|happier before)';
const GROUP_BLAME = [
  new RegExp(`\\b${GROUP} (?:are|is|were|was|have been|has been|keep|keeps) (?:all |just |simply |really |actually |still |now |the ones )?${BAD_PREDICATE}\\b`, 'i'),
  new RegExp(`\\b(?:blame|blaming|blames|blamed|because of|thanks to|caused by|the fault of|fault of|overrun by|flooded with|swamped by|invaded by|replaced by) (?:the |all |all the |these |those |so many |too many )?${GROUP}\\b`, 'i'),
  new RegExp(`\\b(?:too many|all|most|these|those|typical|bloody|damn) ${GROUP} (?:are|is|always|never|just|can['’]?t|cannot|don['’]?t|won['’]?t)\\b`, 'i'),
  new RegExp(`\\bwhere (?:the )?${GROUP} (?:were|are|was|is) (?:settled|housed|placed|moved|allowed|let in)\\b`, 'i'),
  /\b(these|those) people\b/i, /\b(because of|depending on) who (commits|does|did|is behind) (it|them|this)\b/i, /\bwho (really )?commits (it|them|the crimes?)\b/i,
  /\b(pushed|peddled|promoted|imposed|engineered|orchestrated|funded) by (the )?(elites?|globalists?|media|establishment|left|right|deep state)\b/i,
  /\b(elites?|the media|the press|mainstream (press|media)|the establishment|the government|they|big (tech|pharma)) (are |is |keep |keeps )?(hiding|hide|hides|hid|burying|bury|buries|buried|covering up|cover up|covers up|covered up|suppressing|suppress|suppresses|suppressed|censoring|refus(es|ing|ed) to (print|report|cover|publish|say)|won['’]?t (tell|print|report|cover|say)|lying to you|doesn['’]?t want you|don['’]?t want you)\b/i,
  /\b(hides?|hidden|hiding|kept|keeps?|keeping) (it |this |that |the truth |the numbers )?from (you|us|ordinary (people|citizens)|the public)\b/i,
  /\bthe truth about (these|those|them|the)\b/i, /\bordinary (citizens|people|folks) (are|deserve|need)\b/i,
  /\b(ruining|destroying|killing|wrecking) (the|this|our|your) (country|nation|city|culture|west|society|civili[sz]ation|way of life)\b/i,
  /\b(women|men|people) were happier (before|when)\b/i, /\bgo back to where\b/i, /\b(our|your) (own )?(country|streets|jobs|women|children) (back|are not safe|aren['’]?t safe)\b/i,
];

const ENGAGEMENT = [
  /\blike (and|&|\+) (retweet|rt|share|subscribe|repost)\b/i, /\bfollow (me |us )?for more\b/i, /\bthread\s*🧵|🧵/u,
  /\bRT if\b/, /\bretweet if\b/i, /\brepost if\b/i, /\bhot take\b/i, /\bunpopular opinion\b/i, /\bsmash (that|the) like\b/i,
  /\blink in (my )?bio\b/i, /\ba thread\s*[:👇]/iu, /\blet that sink in\b/i, /\bread that again\b/i,
  /\bbookmark this\b/i, /\b(drop|leave) a comment\b/i, /\btag (a|someone|your) (friend|who)\b/i, /\bwho else\b.*\?/i,
  /\b(please )?(subscribe|sub) (to my|and hit|for more)\b/i, /\bshare (this )?(if|before)\b/i, /👇{1,}/u, /\bagree\s*\?\s*$/i,
  /\bthoughts\s*\?\s*$/i, /\bcomment (below|['"“]?\w+['"”]? (and|to))\b/i, /\bsave this (post|thread|for later)\b/i, /\b(a|quick) thread\b\s*$/i,
  /\bsound off\b/i, /\bchange my mind\b/i, /\bprove me wrong\b/i, /\bjoin (my|our) (newsletter|discord|telegram|community|waitlist)\b/i,
];

const MONTH = '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)';
const DEADLINE = `(?:by|before|within|in|come|this|next|until) (?:the )?(?:${MONTH}\\b|q[1-4]\\b|20\\d\\d\\b|end of|year[- ]end|eoy\\b|christmas|new year|summer|winter|spring|autumn|fall\\b|next (?:year|month|week|quarter)|this (?:year|month|week|quarter|decade)|(?:the )?(?:year|month|week|decade)['’]?s end|\\d+ (?:days?|weeks?|months?|years?)|a (?:year|month|week|decade)|tomorrow|monday|tuesday|wednesday|thursday|friday)`;
const MOVE = '(?:hit|hits|reach|reaches|top|tops|pass|passes|surpass|surpasses|exceed|exceeds|cross|crosses|break|breaks|touch|touches|crash|crashes|collapse|collapses|fall|falls|drop|drops|plunge|plunges|soar|soars|surge|surges|double|doubles|triple|triples|moon|moons|go|goes|be worth|trade at|climb|climbs|rise|rises|jump|jumps|tank|tanks|\\d+x)';
const ASSET = '(?:bitcoin|btc|ethereum|ether|eth|crypto|cryptocurrency|dogecoin|doge|solana|sol|xrp|ripple|altcoins?|memecoins?|tokens?|coins?|stocks?|shares?|nasdaq|s&p ?500|the dow|dow jones|gold|silver|oil|nvidia|nvda|tesla|tsla|apple stock|house prices|home prices|the market|markets)';
const PREDICTION = new RegExp(`\\b(?:will|to|could|set to|going to|gonna|poised to|about to|expected to|predicted to|forecast to|on track to|headed (?:to|for)|may|might) (?:soon |likely |probably |easily |finally )?${MOVE}\\b.{0,70}\\b${DEADLINE}`, 'i');

/** True for a dated forecast: "will hit ... by March", "to reach X by 2030", "expected to double within a year". */
export function looksLikePrediction(text) {
  return typeof text === 'string' && PREDICTION.test(text.normalize('NFC'));
}

const FINANCE_HYPE = [
  /\bto the moon\b/i, /\bguaranteed (returns?|profits?|gains?|income)\b/i, /\bnot financial advice\b/i, /\bNFA\b/, /\bDYOR\b/,
  /\b\d{2,5}x\b\s+(gains?|returns?|gem|coin|token|profits?|your (money|investment|portfolio)|potential|upside|bagger|in (a|one|\d+) (day|week|month)s?)/i,
  /\b\d{2,5}x\b(?=.*\b(crypto|coin|token|altcoin|memecoin|stock|shares|invest(ing|ment|ors?)?|portfolio|presale)\b)/i,
  /\b(crypto|coin|token|altcoin|memecoin|stock|shares|presale)\b(?=.*\b\d{2,5}x\b)/i,
  /\bget rich (quick|fast)\b/i, /\bpassive income\b/i, /\b(buy|sell) (now )?before it['’]?s too late\b/i, /\bdon['’]?t miss (out|this)\b/i,
  /\bnext (bitcoin|nvidia|tesla|100x)\b/i, /\b(diamond hands|hodl|wagmi|lambo)\b/i, /\bfinancial freedom\b/i,
  // price calls with a deadline, and the sales talk around them
  new RegExp(`\\b${ASSET}\\b.{0,30}\\b(?:will|to|could|set to|going to|poised to|about to|headed (?:to|for)) (?:soon |likely |easily |finally )?${MOVE}\\b.{0,70}\\b${DEADLINE}`, 'i'),
  new RegExp(`\\b${ASSET}\\b.{0,30}\\b(?:will|could|is going to|is set to) (?:soon |likely |easily |finally )?${MOVE} (?:\\$|€|£)?\\s?(?:\\d[\\d,.]*\\s?(?:k|m|million|billion|trillion|dollars|usd)?|a million|one million|six figures|seven figures|zero)\\b`, 'i'),
  /\bprice (prediction|target|forecast)s?\b/i, /\b(buy|buying|sell|selling|invest|investing|get in|load up|ape in|accumulate) (now|today|early|the dip|before)\b/i,
  /\b(best|smartest) (decision|investment|trade|buy) of (the|your) (decade|year|life|lifetime|century)\b/i, /\b(buy|buying) (its|the|this|their) (token|coin|stock|presale)\b/i,
  /\b(says|say|predicts?|according to) (an? |one |top |crypto |wall street )?(analysts?|traders?|influencers?|gurus?|insiders?|whales?)\b/i, /\b(analysts?|traders?|insiders?|whales?) (says?|predicts?|warns?|claims?)\b/i,
  /\b(generational|once[- ]in[- ]a[- ]lifetime) (wealth|opportunity|buy)\b/i, /\b(can['’]?t|cannot) lose\b/i, /\b(early|still early|we['’]?re early)\b(?=.*\b(crypto|coin|token|bitcoin)\b)/i,
  /\b(airdrop|presale|pump and dump|moonshot)\b/i,
];

const SHOUT_WORDS = new Set(`THIS IS THE YOU YOUR NOT HUGE BIG NOW ALL WOW MUST READ SEE WILL NEVER EVER SO BAD GOOD NEWS JUST STOP WHAT WHY HOW
DO DON'T WON'T CAN'T OMG NEW FREE WIN BEST WORST OUT ARE WE THEY IT THAT HAS HAVE WAS GET GOT GO GONE WAKE UP TIME OVER END DEAD
LIE LIES LYING TRUTH REAL FAKE RIGHT WRONG LOOK WATCH NEED WANT BUY SELL MAKE MADE VERY TOO MORE MOST EVERY ONE NO YES AND OR FOR
OF TO IN ON AT BY WITH FROM`.split(/\s+/));

// A run of three or more all-capital words, in any script that has capitals (Latin, Cyrillic,
// Greek, Armenian...). In Latin script the run must contain a long word or a stock shout word, so
// "NASA ESA JAXA" passes; in other scripts any such run counts.
function shouting(text) {
  const tokens = text.split(/\s+/);
  let run = [];
  const hit = () => run.length >= 3 && run.some((w) => w.length >= 6 || SHOUT_WORDS.has(w) || /[^\x00-\x7f]/.test(w));
  for (const tok of tokens) {
    const w = tok.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').replace(/[’]/g, "'");
    const letters = w.replace(/[^\p{L}]/gu, '');
    if (letters.length >= 2 && /^[\p{L}']+$/u.test(w) && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) { run.push(w); continue; }
    if (hit()) return true;
    run = [];
  }
  return hit();
}

const FOREIGN_WORDS = new Set(`le les une est et que qui dans pas avec ce cette ces vous nous sont au aux du tout toutes tous vos votre leur
chaque sans tres mais ou donc car sur pour il elle ils elles je tu on ne
el los las una y en por para con del como pero sus este esta estos todo todos cada muy tambien porque cuando donde hay ser son fue
der das und ist nicht ein eine einer mit auf fur von dem zu sich auch wird sind dass oder aber wir sie ihr alle jeder ohne diese dieser
wie bei nach uber noch nur wenn werden kann
il lo gli della che di non per sono piu anche questo questa
o os um uma nao com dos das mais foi sao ao pelo pela`.split(/\s+/));
const ENGLISH_WORDS = new Set(`the of and to in is that for with on as by this from are was it an be or at which has have its not can a
their they than more one new how what when were been after into over about out up if no but so we will would should could
all any some each most other such only also may might between these those there who why where while during before under`.split(/\s+/));

/**
 * Reasons the text is not plain English prose: mostly non-Latin script, a word mixing Latin with
 * Cyrillic letters (look-alike spelling), or mostly function words of French / Spanish / German /
 * Italian / Portuguese. [] when it reads as English. A heuristic on scripts and stopwords.
 */
export function languageReasons(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const t = text.normalize('NFC');
  const reasons = [];
  const letters = t.match(/\p{L}/gu) || [];
  const foreignScript = letters.filter((c) => !/\p{Script=Latin}|\p{Script=Greek}/u.test(c)).length;
  const greek = letters.filter((c) => /\p{Script=Greek}/u.test(c)).length;
  if (letters.length >= 4 && (foreignScript + greek > letters.length / 3 || foreignScript >= 12)) reasons.push('not English (non-Latin script)');
  if ((t.match(/[\p{L}]+/gu) || []).some((w) => /\p{Script=Latin}/u.test(w) && /\p{Script=Cyrillic}/u.test(w))) reasons.push('a word mixes Latin and Cyrillic letters');
  const toks = t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z]+/g) || [];
  let foreign = 0; let english = 0;
  for (const w of toks) { if (ENGLISH_WORDS.has(w)) english++; else if (FOREIGN_WORDS.has(w)) foreign++; }
  if (foreign >= 4 && foreign > english * 2 && foreign >= toks.length * 0.15) reasons.push('not English');
  return reasons;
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
  if (GROUP_BLAME.some((re) => re.test(t))) reasons.push('blame aimed at a group of people');
  if (ENGAGEMENT.some((re) => re.test(t))) reasons.push('engagement bait');
  if (shouting(t)) reasons.push('shouting in capitals');
  const bangs = (t.match(/!/g) || []).length;
  if (bangs > 1 || /\?\s*!|!\s*\?/.test(t)) reasons.push('excess punctuation');
  const emoji = (t.match(/\p{Extended_Pictographic}/gu) || []).filter((c) => c.codePointAt(0) >= 0x2300).length;
  if (emoji > 1) reasons.push('more than one emoji');
  if (cultureWar(t)) reasons.push('culture-war marker');
  if (FINANCE_HYPE.some((re) => re.test(t))) reasons.push('financial hype');
  for (const r of languageReasons(t)) reasons.push(r);
  return reasons;
}
