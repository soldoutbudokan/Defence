// Public feeds the checker reads. `every` is minutes between reads; `turn` spreads the slower
// ones over the minutes so that no single run has much to parse.
const yahoo = (p) => `https://sports.yahoo.com/${p}rss/`;
export const SOURCES = [
  { name: 'yahoo', kind: 'sports', url: yahoo('') },
  { name: 'yahoo-nba', kind: 'sports', url: yahoo('nba/') },
  { name: 'espn', kind: 'sports', url: 'https://now.core.api.espn.com/v1/sports/news?limit=8', json: true },
  { name: 'bbc', kind: 'world', url: 'https://feeds.bbci.co.uk/news/rss.xml' },
  { name: 'nyt', kind: 'world', url: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml' },
  { name: 'yahoo-nfl', kind: 'sports', url: yahoo('nfl/'), every: 3, turn: 0 },
  { name: 'sportsnet', kind: 'sports', url: 'https://www.sportsnet.ca/feed/', every: 3, turn: 0 },
  { name: 'nbc', kind: 'world', url: 'https://feeds.nbcnews.com/nbcnews/public/news', every: 3, turn: 0 },
  { name: 'aljazeera', kind: 'world', url: 'https://www.aljazeera.com/xml/rss/all.xml', every: 3, turn: 0 },
  { name: 'athletic', kind: 'sports', url: 'https://www.nytimes.com/athletic/rss/news/', every: 3, turn: 1 },
  { name: 'cricinfo', kind: 'sports', url: 'https://www.espncricinfo.com/rss/content/story/feeds/0.xml', every: 3, turn: 1 },
  { name: 'bbc-world', kind: 'world', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', every: 3, turn: 1 },
  { name: 'cbs', kind: 'world', url: 'https://www.cbsnews.com/latest/rss/main', every: 3, turn: 1 },
  { name: 'cnbc', kind: 'world', url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html', every: 3, turn: 1 },
  { name: 'cbssports', kind: 'sports', url: 'https://www.cbssports.com/rss/headlines/', every: 3, turn: 2 },
  { name: 'bbc-sport', kind: 'sports', url: 'https://feeds.bbci.co.uk/sport/rss.xml', every: 3, turn: 2 },
  { name: 'npr', kind: 'world', url: 'https://feeds.npr.org/1001/rss.xml', every: 3, turn: 2 },
  { name: 'cbc', kind: 'world', url: 'https://www.cbc.ca/webfeed/rss/rss-topstories', every: 3, turn: 2 },
  { name: 'abc', kind: 'world', url: 'https://abcnews.go.com/abcnews/topstories', every: 3, turn: 2 },
];
export const dueSources = (minute) => SOURCES.filter((s) => !s.every || minute % s.every === s.turn);
