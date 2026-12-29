// The topic catalogue the feed agent curates from. `hint` is what the agent
// is told to look for; `not` is what to leave out even when it is on topic.

export const TOPICS = [
  { id: 'ai', label: 'AI research & engineering', hint: 'new models, evals, agent tooling, papers with results, practitioner write-ups', not: 'funding rounds, AGI timelines takes, product hype' },
  { id: 'forecasting', label: 'Forecasting & statistics', hint: 'methods, calibration, model evaluation, good applied stats', not: 'horse-race punditry' },
  { id: 'markets', label: 'Prediction markets & betting', hint: 'market structure, pricing, regulation, modelling edges, sportsbook practice', not: 'tout picks, parlays, bonus offers' },
  { id: 'sports', label: 'Sports analytics', hint: 'modelling, tracking data, published methods across football, hockey, cricket, basketball', not: 'transfer gossip, hot takes' },
  { id: 'finance', label: 'Markets & macro', hint: 'primary data releases, clear explanations of mechanisms, long-run investing evidence', not: 'price predictions, stock tips' },
  { id: 'software', label: 'Software craft', hint: 'post-mortems, performance work, tools that change how you build', not: 'framework wars, listicles' },
  { id: 'science', label: 'Science', hint: 'results with real effect sizes in physics, biology, maths, space', not: 'press-release science, single small studies sold as breakthroughs' },
  { id: 'health', label: 'Health & longevity evidence', hint: 'trials, meta-analyses, mechanisms; exercise, sleep, nutrition', not: 'supplements marketing, biohacker anecdotes' },
  { id: 'econ', label: 'Economics & policy', hint: 'empirical papers, data, how institutions actually work', not: 'partisan framing, culture war' },
  { id: 'games', label: 'Games & simulation', hint: 'game design, simulation methods, poker and game theory', not: 'console wars, release rumours' },
  { id: 'security', label: 'Security', hint: 'incident write-ups, vulnerabilities that affect you, practical defence', not: 'vendor FUD' },
  { id: 'startups', label: 'Building companies', hint: 'operator write-ups with numbers, pricing, distribution', not: 'founder worship, hustle threads' },
  { id: 'news', label: 'World & Canadian news', hint: 'the few events of the day with lasting consequences, from AP, CBC, CNBC, BBC, NPR and the like: elections, wars, courts, disasters, rates, big company news', not: 'celebrity, crime of the day, reaction pieces, politics as team sport, live blogs, opinion' },
  { id: 'history', label: 'History & ideas', hint: 'well-sourced long reads, primary documents', not: 'this-day-in-history trivia' },
];

export const DEFAULT_TOPICS = ['ai', 'forecasting', 'science', 'software', 'news'];

// Starting suggestions only. The list you actually pick is saved privately.
export const SUGGESTED_ACCOUNTS = [
  { handle: 'gwern', why: 'AI and statistics; also read on Hacker News, LessWrong and Reddit' },
  { handle: 'karpathy', why: 'AI research and teaching' },
  { handle: 'simonw', why: 'hands-on LLM tooling notes' },
  { handle: 'emollick', why: 'AI at work, with studies' },
  { handle: 'patio11', why: 'finance and software plumbing' },
  { handle: 'NateSilver538', why: 'forecasting and odds' },
  { handle: 'tylercowen', why: 'economics links' },
  { handle: 'ID_AA_Carmack', why: 'engineering judgement' },
  { handle: 'paulg', why: 'startups and essays' },
];

export const topicLabel = (id) => TOPICS.find((t) => t.id === id)?.label || id;
