// Loads and checks the game content (content/*.json).
// Parsing is pure (no fetch, no DOM) so the same code is used by the app
// and by tools/validate-content.mjs.

export const SPECIAL_EFFECTS = ['skip', 'redraw', 'pause', 'joker', 'reverse'];
export const CARD_TYPES = ['question', 'challenge'];
/** Optional extra lines on a card, shown in this order. */
export const DETAIL_KEYS = ['time', 'roles', 'guidance', 'consent'];
export const LEVEL_ORDERS = ['random', 'sequential'];

export class ContentError extends Error {
  constructor(source, message) {
    super(`Erreur de contenu dans ${source} : ${message}`);
    this.source = source;
  }
}

/** Text in `lang`, else in `fallback`, else whatever language exists. */
export function resolveText(localized, lang, fallback) {
  if (!localized) return '';
  return localized[lang] ?? localized[fallback] ?? Object.values(localized)[0] ?? '';
}

function localized(value, source, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ContentError(source, `"${field}" doit être un objet {"fr": "...", "derja": "..."}`);
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string' && v.trim()) out[k] = v;
  }
  return out;
}

function hexColor(value, source) {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new ContentError(source, `couleur invalide "${value}" (format #RRGGBB)`);
  }
  return value;
}

export function parseConfig(j, source = 'config.json') {
  const languages = (j.languages ?? []).map((l) => ({
    code: l.code,
    label: l.label ?? l.code,
    rtl: !!l.rtl,
  }));
  if (!languages.length) throw new ContentError(source, '"languages" est vide');
  const sp = j.specialCards ?? {};
  const pr = j.progression ?? {};
  return {
    languages,
    defaultLanguage: j.defaultLanguage ?? languages[0].code,
    cardFiles: j.cardFiles ?? [],
    specials: {
      enabled: sp.enabled ?? true,
      chance: Math.min(1, Math.max(0, sp.chanceAfterEachCard ?? 0.1)),
      maxPerLevel: sp.maxPerLevel ?? 3,
      minCardsBetween: sp.minCardsBetween ?? 3,
    },
    unlockOnlyAfterCompletion: pr.unlockNextLevelOnlyAfterCompletion ?? true,
    requireBothPlayers: pr.requireBothPlayersToStartLevel ?? true,
    showTranslationByDefault: j.showTranslationByDefault ?? true,
    soundByDefault: j.soundEffectsByDefault ?? true,
    // Optional features: { planner: 'planner.json', dice: 'dice.json' }. Remove a key to switch it off.
    features: j.features ?? {},
    access: parseAccess(j.access, source),
    // Shows the "unlock all levels" switch in the settings (for testing). false hides it and disables it.
    adminUnlockAll: j.admin?.unlockAllToggle ?? false,
  };
}

// Optional password screen: { "passwordHash": "<sha-256 in hex>" }. Remove it (or set null) for no password.
function parseAccess(a, source) {
  if (!a || a.passwordHash == null || a.passwordHash === '') return null;
  const hash = String(a.passwordHash).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw new ContentError(source, '"access.passwordHash" doit être un hash SHA-256 (64 caractères). Générez-le avec : npm run password -- <mot de passe>');
  }
  return { passwordHash: hash };
}

export function parseLevels(j, source = 'levels.json') {
  const levels = (j.levels ?? []).map((l) => {
    if (!Number.isInteger(l.level)) throw new ContentError(source, 'chaque niveau doit avoir un "level" numérique');
    const where = `${source} (niveau ${l.level})`;
    return {
      level: l.level,
      icon: l.icon ?? 'heart',
      color: hexColor(l.color, where),
      accent: l.accent == null ? null : hexColor(l.accent, where),
      dark: !!l.dark,
      name: localized(l.name, where, 'name'),
      description: localized(l.description, where, 'description'),
      // 'random' (default) or 'sequential' (cards are played in file order).
      order: (() => {
        const order = l.order ?? 'random';
        if (!LEVEL_ORDERS.includes(order)) throw new ContentError(where, `"order" doit être "random" ou "sequential"`);
        return order;
      })(),
      // Optional warning shown when both players are asked to agree.
      notice: l.notice ? localized(l.notice, where, 'notice') : null,
    };
  });
  if (!levels.length) throw new ContentError(source, 'aucun niveau défini');
  return levels.sort((a, b) => a.level - b.level);
}

function parseDetails(details, where) {
  if (details == null) return null;
  if (typeof details !== 'object' || Array.isArray(details)) throw new ContentError(where, '"details" doit être un objet');
  const out = {};
  for (const [key, value] of Object.entries(details)) {
    if (!DETAIL_KEYS.includes(key)) {
      throw new ContentError(where, `"details.${key}" inconnu (autorisés : ${DETAIL_KEYS.join(', ')})`);
    }
    out[key] = localized(value, where, `details.${key}`);
  }
  return out;
}

export function parseCard(c, source) {
  if (typeof c.id !== 'string' || !c.id) throw new ContentError(source, 'une carte n\'a pas d\'"id"');
  const where = `${source} (carte ${c.id})`;
  if (!Number.isInteger(c.level)) throw new ContentError(where, '"level" doit être un nombre');
  if (!CARD_TYPES.includes(c.type)) {
    throw new ContentError(where, `"type" doit être "question" ou "challenge", pas "${c.type}"`);
  }
  if (c.duration != null && !(Number.isInteger(c.duration) && c.duration > 0)) {
    throw new ContentError(where, '"duration" doit être un nombre de secondes positif');
  }
  if (c.estimate != null && !(typeof c.estimate === 'number' && c.estimate > 0)) {
    throw new ContentError(where, '"estimate" doit être un nombre de minutes positif');
  }
  return {
    id: c.id,
    level: c.level,
    type: c.type,
    text: localized(c.text, where, 'text'),
    duration: c.duration ?? null,
    estimate: c.estimate ?? null,
    title: c.title ? localized(c.title, where, 'title') : null,
    details: parseDetails(c.details, where),
    isActive: c.is_active ?? true,
  };
}

export function parseSpecial(s, source = 'specials.json') {
  const where = `${source} (carte spéciale ${s.id})`;
  if (typeof s.id !== 'string' || !s.id) throw new ContentError(source, 'une carte spéciale n\'a pas d\'"id"');
  if (!SPECIAL_EFFECTS.includes(s.effect)) {
    throw new ContentError(where, `"effect" doit être l'un de : ${SPECIAL_EFFECTS.join(', ')}`);
  }
  const texts = [
    ...(s.text ? [localized(s.text, where, 'text')] : []),
    ...(s.variants ?? []).map((v) => localized(v, where, 'variants')),
  ];
  if (!texts.length) throw new ContentError(where, 'il faut "text" ou "variants"');
  return {
    id: s.id,
    effect: s.effect,
    icon: s.icon ?? 'gift',
    weight: Math.max(0, s.weight ?? 1),
    title: localized(s.title, where, 'title'),
    texts,
    action: localized(s.action, where, 'action'),
    isActive: s.is_active ?? true,
  };
}

/**
 * Builds the content object from already-decoded JSON files.
 * @param {(file: string) => object} read returns the decoded JSON of a file.
 */
export function buildContent(read) {
  const config = parseConfig(read('config.json'));
  const levels = parseLevels(read('levels.json'));

  const cards = [];
  const seen = new Set();
  for (const file of config.cardFiles) {
    for (const raw of read(file).cards ?? []) {
      const card = parseCard(raw, file);
      if (seen.has(card.id)) throw new ContentError(file, `l'id "${card.id}" est utilisé deux fois`);
      seen.add(card.id);
      cards.push(card);
    }
  }

  const specials = (read('specials.json').specials ?? []).map((s) => parseSpecial(s));

  const strings = {};
  for (const [key, value] of Object.entries(read('strings.json').strings ?? {})) {
    strings[key] = localized(value, 'strings.json', key);
  }

  const rules = (read('rules.json').sections ?? []).map((s) => ({
    title: localized(s.title, 'rules.json', 'title'),
    icon: s.icon ?? 'tips',
    bullets: (s.bullets ?? []).map((b) => localized(b, 'rules.json', 'bullets')),
  }));

  const planner = config.features.planner ? parsePlanner(read(config.features.planner), config.features.planner, levels) : null;
  const dice = config.features.dice ? parseDice(read(config.features.dice), config.features.dice) : null;

  return createContent({ config, levels, cards, specials, strings, rules, planner, dice });
}

export function parsePlanner(j, source = 'planner.json', levels = []) {
  const known = new Set(levels.map((l) => l.level));
  const paces = (j.paces ?? []).map((p) => {
    const where = `${source} (rythme ${p.id})`;
    if (typeof p.id !== 'string' || !p.id) throw new ContentError(source, 'chaque rythme doit avoir un "id"');
    const lv = (p.levels ?? []).filter((l) => known.has(l));
    if (!lv.length) throw new ContentError(where, '"levels" doit contenir au moins un niveau existant');
    const weights = lv.map((l) => {
      const w = p.weights?.[p.levels.indexOf(l)];
      return typeof w === 'number' && w > 0 ? w : 1;
    });
    return {
      id: p.id,
      icon: p.icon ?? 'heart',
      levels: lv,
      weights,
      challengeShare: Math.min(1, Math.max(0, p.challengeShare ?? 0.5)),
      diceRolls: Math.max(0, p.diceRolls ?? 0),
      name: localized(p.name, where, 'name'),
      description: p.description ? localized(p.description, where, 'description') : {},
    };
  });
  if (!paces.length) throw new ContentError(source, 'aucun rythme défini');
  const durations = (j.durations ?? [30, 60, 90]).filter((d) => Number.isFinite(d) && d > 0);
  const m = j.minutes ?? {};
  return {
    durations,
    defaultDuration: durations.includes(j.defaultDuration) ? j.defaultDuration : durations[0],
    defaultPace: paces.some((p) => p.id === j.defaultPace) ? j.defaultPace : paces[0].id,
    extendMinutes: j.extendMinutes ?? 15,
    rebalance: j.rebalance ?? true,
    minutes: {
      question: m.question ?? 2,
      challenge: m.challenge ?? 3,
      timedChallengeExtra: m.timedChallengeExtra ?? 1,
      dice: m.dice ?? 6,
    },
    paces,
  };
}

export const DICE_FIELDS = ['setup', 'how', 'tips', 'avoid', 'say'];

export function parseDice(j, source = 'dice.json') {
  const categories = (j.categories ?? []).map((c) => ({
    id: c.id,
    color: hexColor(c.color, `${source} (catégorie ${c.id})`),
    name: localized(c.name, `${source} (catégorie ${c.id})`, 'name'),
  }));
  if (!categories.length) throw new ContentError(source, 'aucune catégorie définie');
  const catIds = new Set(categories.map((c) => c.id));
  const seen = new Set();
  const faces = (j.faces ?? []).map((f) => {
    const where = `${source} (face ${f.face})`;
    if (!Number.isInteger(f.face)) throw new ContentError(source, 'chaque face doit avoir un numéro "face"');
    if (seen.has(f.face)) throw new ContentError(where, 'numéro de face utilisé deux fois');
    seen.add(f.face);
    if (!catIds.has(f.category)) throw new ContentError(where, `catégorie "${f.category}" inconnue`);
    if (![1, 2, 3].includes(f.difficulty)) throw new ContentError(where, '"difficulty" doit être 1, 2 ou 3');
    const face = {
      face: f.face,
      category: f.category,
      difficulty: f.difficulty,
      title: localized(f.title, where, 'title'),
      bestFor: f.bestFor ? localized(f.bestFor, where, 'bestFor') : null,
      isActive: f.is_active ?? true,
    };
    for (const k of DICE_FIELDS) face[k] = f[k] ? localized(f[k], where, k) : null;
    return face;
  });
  if (!faces.length) throw new ContentError(source, 'aucune face définie');
  return {
    // Dice open as soon as this level is unlocked (null = always open).
    // Legacy "unlockAfterLevel": N means the same as "unlockAtLevel": N + 1.
    unlockAtLevel: j.unlockAtLevel ?? (j.unlockAfterLevel != null ? j.unlockAfterLevel + 1 : null),
    rerollsPerPlayer: j.rerollsPerPlayerPerNight ?? 1,
    downgradeSeconds: j.downgradeSeconds ?? 60,
    defaultMaxDifficulty: [1, 2, 3].includes(j.defaultMaxDifficulty) ? j.defaultMaxDifficulty : 1,
    name: localized(j.name ?? { fr: 'Dés' }, source, 'name'),
    tagline: j.tagline ? localized(j.tagline, source, 'tagline') : null,
    notice: j.notice ? localized(j.notice, source, 'notice') : null,
    rules: (j.rules ?? []).map((r) => localized(r, source, 'rules')),
    categories,
    faces: faces.sort((a, b) => a.face - b.face),
    category: (id) => categories.find((c) => c.id === id),
  };
}

/** Wraps parsed data with lookup helpers. */
export function createContent({ config, levels, cards, specials, strings, rules, planner = null, dice = null }) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  return {
    config,
    levels,
    cards,
    specials,
    strings,
    rules,
    planner,
    dice,
    card: (id) => byId.get(id),
    special: (id) => specials.find((s) => s.id === id),
    level: (n) => levels.find((l) => l.level === n) ?? levels[0],
    firstLevel: levels[0].level,
    lastLevel: levels[levels.length - 1].level,
    nextLevel: (n) => levels.find((l) => l.level > n)?.level ?? null,
    previousLevel: (n) => [...levels].reverse().find((l) => l.level < n)?.level ?? null,
    cardsForLevel: (n) => cards.filter((c) => c.level === n && c.isActive),
    activeSpecials: () => specials.filter((s) => s.isActive && s.weight > 0),
  };
}

/** Browser loader: fetches every content file, then builds the content. */
export async function loadContent(base = 'content/') {
  const cache = {};
  const fetchJson = async (file) => {
    let res;
    try {
      res = await fetch(base + file, { cache: 'no-cache' });
    } catch {
      throw new ContentError(file, 'impossible de charger le fichier (la page doit être servie par un serveur web)');
    }
    if (!res.ok) throw new ContentError(file, `fichier introuvable (${res.status})`);
    try {
      cache[file] = await res.json();
    } catch (e) {
      throw new ContentError(file, `JSON invalide — ${e.message}`);
    }
  };
  await fetchJson('config.json');
  const cfg = cache['config.json'];
  const files = [
    'levels.json',
    'specials.json',
    'strings.json',
    'rules.json',
    ...(cfg.cardFiles ?? []),
    ...Object.values(cfg.features ?? {}),
  ];
  await Promise.all(files.map(fetchJson));
  return buildContent((file) => {
    if (!(file in cache)) throw new ContentError(file, 'fichier non chargé');
    return cache[file];
  });
}
