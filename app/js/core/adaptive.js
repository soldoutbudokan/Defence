// Adaptive difficulty: a weighted up/down staircase (Kaernbach 1991).
// Step up by D after a correct answer and down by D*p/(1-p) after a miss;
// the walk settles where P(correct) = p. With p = 0.85 the down step is
// 5.67x the up step. Wilson et al. 2019 put the optimum near 85% for a
// narrow class of learners, so the target is a setting, not a law.

export const TARGET = 0.83;
export const MIN_SKILL = 1;
export const MAX_SKILL = 10;

export function newSkill(start = 3) {
  return { skill: start, n: 0, right: 0, streak: 0, bestStreak: 0, recent: [], xp: 0, best: {} };
}

// Step size shrinks as evidence accumulates, so early answers place the
// player quickly and later ones only nudge.
export function stepSize(n) {
  return Math.max(0.07, 0.42 / Math.sqrt(n / 2 + 1));
}

export function update(state, correct, target = TARGET) {
  const s = { ...state, recent: state.recent.slice(-19), best: { ...state.best } };
  const d = stepSize(s.n);
  const before = s.skill;
  s.skill += correct ? d : -d * (target / (1 - target));
  s.skill = Math.min(MAX_SKILL, Math.max(MIN_SKILL, s.skill));
  s.n += 1;
  if (correct) {
    s.right += 1;
    s.streak += 1;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
  } else {
    s.streak = 0;
  }
  s.recent.push(correct ? 1 : 0);
  // XP rewards difficulty and streaks a little, never time spent.
  const gained = correct ? Math.round(8 + before * 1.5 + Math.min(s.streak, 10)) : 2;
  s.xp += gained;
  return { state: s, gained, leveledUp: Math.floor(s.skill) > Math.floor(before), leveledDown: Math.floor(s.skill) < Math.floor(before) };
}

export function accuracy(state, window = 20) {
  const r = state.recent.slice(-window);
  if (!r.length) return null;
  return r.reduce((a, b) => a + b, 0) / r.length;
}

export const levelOf = (state) => Math.floor(state.skill);
export const levelProgress = (state) => state.skill - Math.floor(state.skill);

// Personal bests: `lowerIsBetter` for times. Returns true on a new record.
export function recordBest(state, key, value, lowerIsBetter = false) {
  const prev = state.best[key];
  const better = prev == null || (lowerIsBetter ? value < prev : value > prev);
  if (better) state.best = { ...state.best, [key]: value };
  return better && prev != null ? 'beat' : better ? 'first' : false;
}

// Overall player level from total XP: each level costs 20% more than the last.
export function playerLevel(totalXp) {
  let level = 1, need = 120, left = totalXp;
  while (left >= need) { left -= need; level += 1; need = Math.round(need * 1.2); }
  return { level, into: left, need, frac: left / need };
}
