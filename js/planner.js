// Builds a guided evening: a list of cards spread over the pace's levels,
// sized to the chosen duration. Pure functions (no state, no DOM).
// Item shapes: { k: 'card', id, level } | { k: 'dice', level } | { k: 'special', id, variant, level }

/** Estimated minutes a card takes to play. */
export function estimateMinutes(card, minutes) {
  if (card.estimate) return card.estimate;
  if (card.type === 'question') return minutes.question;
  if (card.duration) return card.duration / 60 + minutes.timedChallengeExtra;
  return minutes.challenge;
}

export function itemMinutes(item, content) {
  const m = content.planner.minutes;
  if (item.k === 'dice') return m.dice;
  if (item.k === 'card') {
    const card = content.card(item.id);
    return card ? estimateMinutes(card, m) : 0;
  }
  return 0;
}

function shuffle(list, random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Picks cards of one level for a time budget.
 * Random levels: unused cards first (shuffled), types mixed to match `share`.
 * Sequential levels: cards keep their file order (questions first in the file come first).
 */
export function pickLevel(content, level, budget, share, { exclude = new Set(), history = [], random = Math.random } = {}) {
  const info = content.level(level);
  const minutes = content.planner.minutes;
  const all = content.cardsForLevel(level);
  const order = new Map(all.map((c, i) => [c.id, i]));
  const cards = all.filter((c) => !exclude.has(c.id));
  const seen = new Set(history);
  const queue = (type) => {
    const list = cards.filter((c) => c.type === type);
    if (info.order === 'sequential') return list;
    return [...shuffle(list.filter((c) => !seen.has(c.id)), random), ...shuffle(list.filter((c) => seen.has(c.id)), random)];
  };
  const queues = { question: queue('question'), challenge: queue('challenge') };
  const chosen = [];
  let used = 0;
  let nq = 0;
  let nc = 0;
  while (queues.question.length || queues.challenge.length) {
    // Start each level with a question when there is one, then follow the target share.
    let type = chosen.length === 0 ? 'question' : nc < share * (nq + nc + 1) ? 'challenge' : 'question';
    if (!queues[type].length) type = type === 'question' ? 'challenge' : 'question';
    const card = queues[type][0];
    const est = estimateMinutes(card, minutes);
    if (chosen.length && used + est > budget) {
      // Allow a small overshoot rather than leaving a big gap.
      if (used + est - budget > est / 2) break;
      chosen.push(card);
      break;
    }
    queues[type].shift();
    chosen.push(card);
    used += est;
    if (type === 'question') nq++;
    else nc++;
  }
  if (info.order === 'sequential') chosen.sort((a, b) => order.get(a.id) - order.get(b.id));
  return chosen.map((c) => ({ k: 'card', id: c.id, level }));
}

/**
 * Builds the whole evening.
 * @param opts.pace      a pace from planner.json
 * @param opts.minutes   total duration
 * @param opts.levels    optional level list (defaults to the pace's levels)
 * @param opts.history   { [level]: [cardId] } cards seen in earlier evenings (used last)
 * @param opts.exclude   Set of card ids not to use (already in the plan)
 * @param opts.withDice  include the pace's dice rolls
 */
export function buildPlan(content, { pace, minutes, levels, history = {}, exclude = new Set(), withDice = true, random = Math.random }) {
  const P = content.planner;
  const lv = (levels ?? pace.levels).filter((l) => content.levels.some((x) => x.level === l));
  if (!lv.length) return [];
  const weights = lv.map((l) => {
    const i = pace.levels.indexOf(l);
    return i >= 0 ? pace.weights[i] : 1;
  });
  const diceRolls = withDice && content.dice ? pace.diceRolls : 0;
  const budget = Math.max(minutes - diceRolls * P.minutes.dice, lv.length * P.minutes.question);
  const total = weights.reduce((a, b) => a + b, 0);

  const items = [];
  lv.forEach((level, i) => {
    items.push(...pickLevel(content, level, (budget * weights[i]) / total, pace.challengeShare, { exclude, history: history[level] ?? [], random }));
  });

  // One dice roll at the end of each of the last levels (several on the last one if needed).
  for (let d = 0; d < diceRolls; d++) {
    const level = lv[Math.max(0, lv.length - diceRolls + d)];
    let at = items.length;
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].level === level) {
        at = i + 1;
        break;
      }
    }
    items.splice(at, 0, { k: 'dice', level });
  }
  return items;
}

/** Sum of estimated minutes of items from `from` to the end. */
export function remainingMinutes(items, from, content) {
  let sum = 0;
  for (let i = from; i < items.length; i++) sum += itemMinutes(items[i], content);
  return sum;
}

/**
 * When the couple is behind schedule, drops upcoming cards so the evening
 * still reaches its last levels on time. Never drops dice, cards of
 * sequential levels, or the last remaining card of a level.
 * Returns the new item list.
 */
export function rebalance(items, index, minutesLeft, content) {
  const out = [...items];
  const tolerance = (left) => Math.max(3, left * 0.15);
  let planned = remainingMinutes(out, index + 1, content);
  while (planned > minutesLeft + tolerance(minutesLeft)) {
    let dropped = false;
    for (let j = index + 1; j < out.length; j++) {
      const it = out[j];
      if (it.k !== 'card' || content.level(it.level).order === 'sequential') continue;
      const sameLevelLeft = out.slice(index + 1).filter((x) => x.k === 'card' && x.level === it.level).length;
      if (sameLevelLeft < 2) continue;
      planned -= itemMinutes(it, content);
      out.splice(j, 1);
      dropped = true;
      break;
    }
    if (!dropped) break;
  }
  return out;
}
