// Where the harvester looks, per topic.
//
// OWNER: PRUNE THIS. It is a starting list of long-lived, well-regarded feeds, written from memory
// and not fetched from the build sandbox. harvest.mjs reports every source that fails in its
// `sources` output; delete the ones that stay dead and the ones you never want to read.
//
// arxiv:  categories, fetched from https://rss.arxiv.org/rss/<cat>
// feeds:  RSS/Atom URLs (https only). `type` is the default sourceType guess for their items.
// hn:     lowercase keyword hints; a Hacker News / Lobsters story is only kept when its title matches
//         a hint of one of the reader's topics.
// search: web-search query templates for the agent when feeds are unreachable. {month} = e.g.
//         "December 2026", {year} = "2026".

const f = (name, url, type = 'blog') => ({ name, url, type });

export const SOURCES = {
  // apnews.com closed its own feeds in 2024; AP posts its stories to its verified Flipboard account.
  news: {
    label: 'World and Canadian news',
    arxiv: [],
    feeds: [
      f('AP top stories', 'https://flipboard.com/@associatedpress/top-stories-u7govdf1z.rss', 'news'),
      f('CBC top stories', 'https://www.cbc.ca/webfeed/rss/rss-topstories', 'news'),
      f('CBC world', 'https://www.cbc.ca/webfeed/rss/rss-world', 'news'),
      f('CNBC top news', 'https://www.cnbc.com/id/100003114/device/rss/rss.html', 'news'),
      f('CNBC economy', 'https://www.cnbc.com/id/20910258/device/rss/rss.html', 'news'),
      f('BBC world', 'https://feeds.bbci.co.uk/news/world/rss.xml', 'news'),
      f('NPR news', 'https://feeds.npr.org/1001/rss.xml', 'news'),
      f('The Guardian world', 'https://www.theguardian.com/world/rss', 'news'),
    ],
    hn: ['ceasefire', 'sanctions', 'tariff', 'tariffs', 'supreme court', 'earthquake', 'general election'],
    search: ['AP News top stories today', 'CBC News top stories today', 'CNBC top news today', 'world news {month} site:apnews.com OR site:bbc.com'],
  },
  ai: {
    label: 'AI and machine learning',
    arxiv: ['cs.LG', 'cs.CL', 'cs.AI'],
    feeds: [
      f('Simon Willison', 'https://simonwillison.net/atom/everything/'),
      f('Lil’Log', 'https://lilianweng.github.io/index.xml'),
      f('Import AI', 'https://importai.substack.com/feed'),
      f('Alignment Forum', 'https://www.alignmentforum.org/feed.xml'),
      f('BAIR blog', 'https://bair.berkeley.edu/blog/feed.xml'),
      f('Hugging Face blog', 'https://huggingface.co/blog/feed.xml'),
      f('Interconnects', 'https://www.interconnects.ai/feed'),
      f('The Gradient', 'https://thegradient.pub/rss/'),
    ],
    hn: ['ai', 'llm', 'llms', 'gpt', 'transformer', 'transformers', 'neural', 'machine learning', 'deep learning', 'language model',
      'language models', 'anthropic', 'openai', 'deepmind', 'claude', 'gemini', 'diffusion', 'reinforcement learning', 'inference',
      'fine-tuning', 'embedding', 'embeddings', 'interpretability', 'agents', 'benchmark', 'pytorch', 'tokenizer'],
    search: ['most discussed machine learning papers {month}', 'site:arxiv.org interpretability OR evaluation {month}',
      'site:gwern.net OR site:lilianweng.github.io OR site:simonwillison.net {year}', 'LLM evaluation postmortem OR "lessons learned" {month}'],
  },
  forecasting: {
    label: 'Forecasting and judgement',
    arxiv: ['stat.AP'],
    feeds: [
      f('Astral Codex Ten', 'https://www.astralcodexten.com/feed'),
      f('Forecasting Newsletter', 'https://forecasting.substack.com/feed'),
      f('Statistical Modeling (Gelman)', 'https://statmodeling.stat.columbia.edu/feed/'),
      f('Silver Bulletin', 'https://www.natesilver.net/feed'),
      f('Asterisk', 'https://asteriskmag.com/feed'),
      f('LessWrong (curated)', 'https://www.lesswrong.com/feed.xml?view=curated-rss'),
    ],
    hn: ['forecast', 'forecasting', 'forecasts', 'prediction market', 'prediction markets', 'superforecaster', 'superforecasters',
      'calibration', 'metaculus', 'polymarket', 'kalshi', 'base rate', 'base rates', 'bayesian', 'probability', 'polling'],
    search: ['forecasting tournament results {month}', 'prediction market accuracy study {year}', 'site:metaculus.com notebook {month}',
      'calibration OR "base rates" essay {month}'],
  },
  markets: {
    label: 'Prediction markets and betting',
    arxiv: ['q-fin.TR'],
    feeds: [
      f('Star Spangled Gamblers', 'https://www.starspangledgamblers.com/feed'),
      f('Legal Sports Report', 'https://www.legalsportsreport.com/feed/', 'news'),
      f('Astral Codex Ten', 'https://www.astralcodexten.com/feed'),
    ],
    hn: ['prediction market', 'prediction markets', 'polymarket', 'kalshi', 'manifold', 'metaculus', 'sportsbook', 'sportsbooks',
      'sports betting', 'betting', 'bookmaker', 'kelly criterion', 'event contracts', 'cftc', 'odds', 'gambling', 'poker'],
    search: ['prediction markets paper OR study {month}', 'Kalshi OR Polymarket market structure OR regulation {month}',
      'CFTC event contracts rule {month}', 'sports betting closing line value OR market efficiency study {year}',
      'Ontario iGaming OR sportsbook regulation {month}'],
  },
  sports: {
    label: 'Sports analytics',
    arxiv: [],
    feeds: [
      f('Hockey Graphs', 'https://hockey-graphs.com/feed/'),
      f('FanGraphs', 'https://blogs.fangraphs.com/feed/'),
      f('Baseball Prospectus', 'https://www.baseballprospectus.com/feed/'),
      f('Neil Paine', 'https://neilpaine.substack.com/feed'),
      f('Silver Bulletin', 'https://www.natesilver.net/feed'),
      f('The Analyst', 'https://theanalyst.com/feed'),
    ],
    hn: ['sports analytics', 'sabermetrics', 'expected goals', 'elo', 'nba', 'nfl', 'mlb', 'premier league', 'football', 'soccer',
      'baseball', 'basketball', 'tennis', 'cricket', 'hockey', 'nhl', 'player tracking', 'win probability'],
    search: ['sports analytics study {month}', 'hockey OR cricket analytics model {month}',
      'expected goals OR "win probability" model analysis {month}', 'site:fangraphs.com research {month}'],
  },
  finance: {
    label: 'Markets, macro and money',
    arxiv: ['q-fin.GN', 'q-fin.PM', 'q-fin.ST'],
    feeds: [
      f('Bits about Money', 'https://www.bitsaboutmoney.com/archive/rss/'),
      f('FT Alphaville', 'https://www.ft.com/alphaville?format=rss', 'news'),
      f('Liberty Street Economics', 'https://libertystreeteconomics.newyorkfed.org/feed/'),
      f('Bank Underground', 'https://bankunderground.co.uk/feed/'),
      f('FEDS Notes', 'https://www.federalreserve.gov/feeds/feds_notes.xml', 'paper'),
      f('Of Dollars and Data', 'https://ofdollarsanddata.com/feed/'),
      f('Alpha Architect', 'https://alphaarchitect.com/feed/'),
      f('Klement on Investing', 'https://klementoninvesting.substack.com/feed'),
    ],
    hn: ['bank', 'banks', 'banking', 'payments', 'interest rates', 'interest rate', 'credit card', 'credit cards', 'mortgage', 'mortgages',
      'private equity', 'venture debt', 'accounting', 'fintech', 'stablecoin', 'stablecoins', 'central bank', 'federal reserve',
      'insurance', 'pension', 'pensions', 'fraud'],
    search: ['how payments work explained {year}', 'bank failure postmortem {year}', 'central bank working paper {month}',
      'site:bitsaboutmoney.com OR site:ft.com/alphaville {month}'],
  },
  software: {
    label: 'Software engineering',
    arxiv: ['cs.SE', 'cs.PL', 'cs.DB', 'cs.DC'],
    feeds: [
      f('Dan Luu', 'https://danluu.com/atom.xml'),
      f('Cloudflare blog', 'https://blog.cloudflare.com/rss/'),
      f('Lobsters: practices', 'https://lobste.rs/t/practices.rss', 'thread'),
      f('Julia Evans', 'https://jvns.ca/atom.xml'),
      f('Marc Brooker', 'https://brooker.co.za/blog/rss.xml'),
      f('research!rsc', 'https://research.swtch.com/feed.atom'),
      f('Aphyr', 'https://aphyr.com/posts.atom'),
      f('Martin Fowler', 'https://martinfowler.com/feed.atom'),
    ],
    hn: ['postmortem', 'outage', 'database', 'databases', 'postgres', 'postgresql', 'sqlite', 'compiler', 'compilers', 'rust', 'golang',
      'python', 'javascript', 'typescript', 'kernel', 'linux', 'distributed systems', 'kubernetes', 'performance', 'latency',
      'garbage collector', 'programming language', 'git', 'debugging', 'refactoring', 'api design', 'open source', 'wasm', 'webassembly'],
    search: ['postmortem outage root cause {month}', 'site:lobste.rs distributed systems {month}', 'database internals deep dive {month}',
      'release notes notable {month} postgres OR rust OR python OR linux'],
  },
  science: {
    label: 'Science',
    arxiv: ['physics.pop-ph', 'astro-ph.EP'],
    feeds: [
      f('Quanta Magazine', 'https://www.quantamagazine.org/feed/', 'news'),
      f('Nature', 'https://www.nature.com/nature.rss', 'paper'),
      f('Science news', 'https://www.science.org/rss/news_current.xml', 'news'),
      f('Construction Physics', 'https://www.construction-physics.com/feed'),
      f('Shtetl-Optimized', 'https://scottaaronson.blog/?feed=rss2'),
      f('Terence Tao', 'https://terrytao.wordpress.com/feed/'),
      f('Asimov Press', 'https://www.asimov.press/feed'),
    ],
    hn: ['physics', 'quantum', 'astronomy', 'telescope', 'jwst', 'exoplanet', 'exoplanets', 'biology', 'genome', 'genomics', 'crispr',
      'chemistry', 'fusion', 'superconductor', 'mathematics', 'theorem', 'conjecture', 'climate', 'neuroscience', 'evolution',
      'geology', 'battery', 'batteries', 'nasa', 'cern', 'replication'],
    search: ['notable result {month} physics OR biology OR mathematics', 'site:quantamagazine.org {month}', 'replication failure OR retraction notable {month}'],
  },
  health: {
    label: 'Health and medicine',
    arxiv: ['q-bio.QM'],
    feeds: [
      f('STAT', 'https://www.statnews.com/feed/', 'news'),
      f('In the Pipeline (Derek Lowe)', 'https://www.science.org/blogs/pipeline/feed'),
      f('Science-Based Medicine', 'https://sciencebasedmedicine.org/feed/'),
      f('Ground Truths (Eric Topol)', 'https://erictopol.substack.com/feed'),
      f('Your Local Epidemiologist', 'https://yourlocalepidemiologist.substack.com/feed'),
      f('The Lancet', 'https://www.thelancet.com/rssfeed/lancet_current.xml', 'paper'),
    ],
    hn: ['clinical trial', 'clinical trials', 'randomized', 'randomised', 'vaccine', 'vaccines', 'fda', 'drug', 'drugs', 'cancer',
      'glp-1', 'semaglutide', 'ozempic', 'alzheimer', 'antibiotic', 'antibiotics', 'epidemiology', 'public health', 'mortality',
      'nutrition', 'medicine', 'medical', 'disease', 'pandemic', 'meta-analysis', 'nhs'],
    search: ['randomized controlled trial results {month} NEJM OR Lancet OR JAMA', 'FDA approval decision {month} evidence',
      'meta-analysis {month} surprising OR null result'],
  },
  econ: {
    label: 'Economics',
    arxiv: ['econ.GN', 'econ.EM'],
    feeds: [
      f('Marginal Revolution', 'https://marginalrevolution.com/feed'),
      f('Our World in Data', 'https://ourworldindata.org/atom.xml', 'data'),
      f('NBER new working papers', 'https://www.nber.org/rss/new.xml', 'paper'),
      f('Apricitas Economics', 'https://www.apricitas.io/feed'),
      f('Noahpinion', 'https://www.noahpinion.blog/feed'),
      f('Conversable Economist', 'https://conversableeconomist.com/feed/'),
      f('The Pudding', 'https://pudding.cool/feed/index.xml', 'data'),
    ],
    hn: ['economics', 'economy', 'economist', 'economists', 'inflation', 'gdp', 'productivity', 'labor market', 'labour market',
      'unemployment', 'wages', 'housing', 'tariff', 'tariffs', 'recession', 'monetary policy', 'fiscal', 'inequality',
      'development economics', 'industrial policy', 'us dollar', 'exchange rate'],
    search: ['NBER working paper {month} notable', 'economics natural experiment study {month}', 'site:ourworldindata.org {month}',
      'why is OR "what explains" economy data {month}'],
  },
  games: {
    label: 'Games',
    arxiv: ['cs.GT'],
    feeds: [
      f('The Digital Antiquarian', 'https://www.filfre.net/feed/'),
      f('Game Developer', 'https://www.gamedeveloper.com/rss.xml', 'news'),
      f('Lobsters: games', 'https://lobste.rs/t/games.rss', 'thread'),
      f('Rock Paper Shotgun', 'https://www.rockpapershotgun.com/feed', 'news'),
      f('Chess.com news', 'https://www.chess.com/rss/news', 'news'),
    ],
    hn: ['game', 'games', 'gamedev', 'game design', 'game engine', 'chess', 'poker', 'speedrun', 'speedrunning', 'emulator',
      'emulation', 'nintendo', 'playstation', 'xbox', 'steam', 'roguelike', 'board game', 'board games', 'game theory', 'unity',
      'unreal', 'godot', 'blackjack'],
    search: ['game design postmortem {month}', 'chess OR poker OR go AI analysis {month}', 'site:gamedeveloper.com deep dive {month}'],
  },
  security: {
    label: 'Security',
    arxiv: ['cs.CR'],
    feeds: [
      f('Krebs on Security', 'https://krebsonsecurity.com/feed/', 'news'),
      f('Schneier on Security', 'https://www.schneier.com/feed/atom/'),
      f('Project Zero', 'https://googleprojectzero.blogspot.com/feeds/posts/default'),
      f('Lobsters: security', 'https://lobste.rs/t/security.rss', 'thread'),
      f('Trail of Bits', 'https://blog.trailofbits.com/feed/'),
      f('Troy Hunt', 'https://www.troyhunt.com/rss/'),
      f('Cryptography Engineering', 'https://blog.cryptographyengineering.com/feed/'),
    ],
    hn: ['security', 'vulnerability', 'vulnerabilities', 'cve', 'exploit', 'exploits', 'zero-day', '0-day', 'malware', 'ransomware',
      'breach', 'phishing', 'cryptography', 'encryption', 'tls', 'backdoor', 'supply chain', 'supply-chain', 'authentication',
      'passkey', 'passkeys', 'fuzzing', 'sandbox', 'rce', 'xss', 'botnet'],
    search: ['vulnerability writeup root cause {month}', 'breach postmortem {month}', 'site:googleprojectzero.blogspot.com {year}',
      'supply chain attack analysis {month}'],
  },
  startups: {
    label: 'Startups and business',
    arxiv: [],
    feeds: [
      f('Stratechery', 'https://stratechery.com/feed/'),
      f('Not Boring', 'https://www.notboring.co/feed'),
      f('Lenny’s Newsletter', 'https://www.lennysnewsletter.com/feed'),
      f('Sam Altman', 'https://blog.samaltman.com/posts.atom'),
      f('Commoncog', 'https://commoncog.com/rss/'),
      f('Show HN (100+ points)', 'https://hnrss.org/show?points=100', 'hn'),
    ],
    hn: ['startup', 'startups', 'founder', 'founders', 'yc', 'y combinator', 'venture capital', 'vc', 'fundraising', 'seed round',
      'series a', 'ipo', 'acquisition', 'acquired', 'saas', 'pricing', 'bootstrapped', 'bootstrapping', 'product-market fit',
      'layoffs', 'revenue', 'churn', 'show hn'],
    search: ['startup postmortem "what went wrong" {month}', 'founder essay lessons {month}', 'S-1 breakdown analysis {year}'],
  },
  history: {
    label: 'History',
    arxiv: ['physics.hist-ph'],
    feeds: [
      f('A Collection of Unmitigated Pedantry', 'https://acoup.blog/feed/'),
      f('The Roots of Progress', 'https://rootsofprogress.org/feed.xml'),
      f('Age of Invention', 'https://www.ageofinvention.xyz/feed'),
      f('Creatures of Thought', 'https://technicshistory.com/feed/'),
      f('The Public Domain Review', 'https://publicdomainreview.org/rss.xml'),
      f('History Today', 'https://www.historytoday.com/feed/rss.xml'),
    ],
    hn: ['history', 'historical', 'ancient', 'medieval', 'roman', 'rome', 'archaeology', 'archaeologists', 'empire', 'world war',
      'cold war', 'industrial revolution', 'manuscript', 'manuscripts', 'bronze age', 'byzantine',
      'history of computing', '19th century', '18th century', 'victorian'],
    search: ['history essay new research {month}', 'archaeology discovery peer reviewed {month}', 'history of technology essay {month}'],
  },
};

export const TOPIC_IDS = Object.keys(SOURCES);

/** Fills {month} and {year} in the search templates of the given topics. */
export function searchQueries(topicIds, now = Date.now()) {
  const d = new Date(now);
  const month = d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }) + ' ' + d.getUTCFullYear();
  const out = {};
  for (const id of topicIds) {
    if (!Object.hasOwn(SOURCES, id)) continue;
    out[id] = SOURCES[id].search.map((q) => q.replaceAll('{month}', month).replaceAll('{year}', String(d.getUTCFullYear())));
  }
  return out;
}
