// The news outlets breaking-news alerts come from, by the site their stories are on.
// The alert checker (alerts/) takes links to these only, and the app opens no others.
export const OUTLETS = {
  'sports.yahoo.com': 'Yahoo Sports',
  'espn.com': 'ESPN',
  'espncricinfo.com': 'ESPNcricinfo',
  'sportsnet.ca': 'Sportsnet',
  'nytimes.com': 'The New York Times',
  'cbssports.com': 'CBS Sports',
  'bbc.com': 'BBC',
  'bbc.co.uk': 'BBC',
  'cbc.ca': 'CBC',
  'npr.org': 'NPR',
  'aljazeera.com': 'Al Jazeera',
  'cnbc.com': 'CNBC',
  'nbcnews.com': 'NBC News',
  'cbsnews.com': 'CBS News',
  'abcnews.go.com': 'ABC News',
  'abcnews.com': 'ABC News',
};

/** The outlet a link belongs to, or null when it is not a plain https link to one of them. */
export function outletOf(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (/(^|\.)nytimes\.com$/.test(u.hostname) && u.pathname.startsWith('/athletic/')) return 'The Athletic';
  for (const [host, name] of Object.entries(OUTLETS)) if (u.hostname === host || u.hostname.endsWith('.' + host)) return name;
  return null;
}
