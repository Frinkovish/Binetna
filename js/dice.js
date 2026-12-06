// Spicy dice rules. Pure functions; the state lives in game.js.

/** A "night" runs from noon to noon, so 1 a.m. still counts as the same evening. */
export function nightKey(now = Date.now()) {
  const d = new Date(now - 12 * 3600 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function defaultDiceState(dice, now = Date.now()) {
  return {
    night: nightKey(now),
    rerollsUsed: [0, 0],
    used: [], // faces already shown tonight
    face: null,
    downgraded: false,
    category: 'any',
    maxDifficulty: dice?.defaultMaxDifficulty ?? 1,
    agreedNight: null,
  };
}

/** Faces matching the chosen category and maximum difficulty. */
export function eligibleFaces(dice, category, maxDifficulty) {
  return dice.faces.filter((f) => f.isActive && f.difficulty <= maxDifficulty && (category === 'any' || f.category === category));
}

/**
 * Picks a face: not shown yet tonight if possible, never the same as `current`
 * when there is another choice. Returns { face, used } (used = updated list).
 */
export function rollFace(dice, { category, maxDifficulty, used, current, random = Math.random }) {
  const eligible = eligibleFaces(dice, category, maxDifficulty);
  if (!eligible.length) return { face: null, used };
  let pool = eligible.filter((f) => !used.includes(f.face) && f.face !== current);
  let nextUsed = used;
  if (!pool.length) {
    // Everything in this selection has been seen: start this selection over.
    const ids = new Set(eligible.map((f) => f.face));
    nextUsed = used.filter((n) => !ids.has(n));
    pool = eligible.filter((f) => f.face !== current);
    if (!pool.length) pool = eligible;
  }
  const face = pool[Math.floor(random() * pool.length)].face;
  return { face, used: nextUsed.includes(face) ? nextUsed : [...nextUsed, face] };
}
