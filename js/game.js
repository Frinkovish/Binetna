// Game rules and session state. No DOM here: the UI calls these methods
// and re-renders when `subscribe` fires. Content comes from content.js.
//
// Two ways to play:
//  - free mode: the couple picks a level and plays its cards;
//  - plan mode: a guided evening built by planner.js from a duration and a pace.
// Plus the spicy dice (dice.js), which keep their own per-night state.

import { buildPlan, rebalance, remainingMinutes } from './planner.js';
import { defaultDiceState, nightKey, rollFace } from './dice.js';

export const SCHEMA_VERSION = 2;
const MAX_TICK_MS = 15 * 60 * 1000; // ignore gaps longer than this (app closed)

export function defaultState(content) {
  return {
    v: SCHEMA_VERSION,
    language: content.config.defaultLanguage,
    showTranslation: content.config.showTranslationByDefault,
    sound: content.config.soundByDefault,
    unlockAll: false, // admin switch: every level and the dice are open
    mode: 'free',
    // Free mode
    currentLevel: null,
    played: {}, // { [level]: [cardId, ...] } cards used in the current run of a level
    completed: [], // levels finished at least once (unlocks the next one)
    currentCardId: null, // ordinary card id or special card id
    currentVariant: 0, // which text of a special card is shown
    specialsInLevel: 0,
    cardsSinceSpecial: 0,
    // Shared
    currentPlayer: 0, // 0 or 1: who starts the current card
    sessionStart: null,
    paused: false,
    reachedLevel: 0, // highest level the couple has agreed to play, in any mode
    // Plan mode
    plan: null,
    planHistory: {}, // { [level]: [cardId] } cards seen in earlier guided evenings
    // Dice
    dice: defaultDiceState(content.dice),
  };
}

/** Restores a saved state, dropping anything that no longer matches the content. */
export function restoreState(saved, content) {
  const base = defaultState(content);
  if (!saved || typeof saved !== 'object' || ![1, SCHEMA_VERSION].includes(saved.v)) return base;
  const s = { ...base, ...saved, v: SCHEMA_VERSION };
  if (!content.config.languages.some((l) => l.code === s.language)) s.language = base.language;
  const validCard = (id) => content.card(id)?.isActive;
  const played = {};
  for (const [lvl, ids] of Object.entries(s.played ?? {})) played[lvl] = (Array.isArray(ids) ? ids : []).filter(validCard);
  s.played = played;
  s.completed = Array.isArray(s.completed) ? s.completed.filter(Number.isInteger) : [];
  if (s.currentLevel != null && !content.levels.some((l) => l.level === s.currentLevel)) {
    s.currentLevel = null;
    s.currentCardId = null;
  }
  if (s.currentCardId) {
    const card = content.card(s.currentCardId);
    const special = content.special(s.currentCardId);
    const valid = (card && card.isActive && card.level === s.currentLevel) || (special && special.isActive);
    if (!valid) s.currentCardId = null;
  }
  s.currentPlayer = s.currentPlayer === 1 ? 1 : 0;
  // Plan: drop items whose card or special no longer exists.
  if (s.plan) {
    if (!content.planner || !Array.isArray(s.plan.items)) {
      s.plan = null;
      s.mode = 'free';
    } else {
      const before = s.plan.items.slice(0, s.plan.index).filter((it) => it.k !== 'card' || validCard(it.id)).length;
      s.plan.items = s.plan.items.filter(
        (it) => (it.k === 'card' && validCard(it.id)) || (it.k === 'special' && content.special(it.id)) || (it.k === 'dice' && content.dice),
      );
      s.plan.index = Math.min(before, s.plan.items.length);
    }
  } else if (s.mode === 'plan') {
    s.mode = 'free';
  }
  s.planHistory = s.planHistory && typeof s.planHistory === 'object' ? s.planHistory : {};
  s.dice = { ...base.dice, ...(s.dice ?? {}) };
  return s;
}

export class Game {
  /**
   * @param content  result of loadContent/buildContent
   * @param options.store   { load(): object|null, save(obj), clear() }
   * @param options.random  () => number in [0, 1), injectable for tests
   * @param options.now     () => ms timestamp, injectable for tests
   */
  constructor(content, { store = null, random = Math.random, now = () => Date.now() } = {}) {
    this.content = content;
    this.store = store;
    this.random = random;
    this.now = now;
    this.state = restoreState(store?.load(), content);
    /** 'idle' before the players start the card, 'active' after (not saved). */
    this.phase = 'idle';
    this.listeners = new Set();
    if (this.state.mode === 'free' && this.state.currentLevel != null && !this.state.currentCardId && !this.isLevelFinished(this.state.currentLevel)) {
      this.#drawOrdinary();
    }
    if (this.state.plan) this.state.plan.lastTick = this.now();
    this.#refreshNight();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  #commit() {
    this.store?.save(this.state);
    for (const fn of this.listeners) fn();
  }

  // =====================================================================
  // Queries
  // =====================================================================

  get config() {
    return this.content.config;
  }

  get inPlan() {
    return this.state.mode === 'plan' && this.state.plan != null;
  }

  playedIds(level) {
    return this.state.played[level] ?? [];
  }

  progress(level) {
    const total = this.content.cardsForLevel(level).length;
    const played = Math.min(total, this.playedIds(level).length);
    return { played, total };
  }

  isLevelFinished(level) {
    const { played, total } = this.progress(level);
    return total > 0 && played >= total;
  }

  hasEverCompleted(level) {
    return this.state.completed.includes(level);
  }

  /** Admin switch from the settings (only when config.admin.unlockAllToggle is true). */
  get unlockAll() {
    return !!(this.config.adminUnlockAll && this.state.unlockAll);
  }

  setUnlockAll(on) {
    this.state.unlockAll = !!on;
    this.#commit();
  }

  isUnlocked(level) {
    if (this.unlockAll || level === this.content.firstLevel || !this.config.unlockOnlyAfterCompletion) return true;
    const prev = this.content.previousLevel(level);
    return prev == null || this.hasEverCompleted(prev);
  }

  /** True when a free-mode level has a run going on that can simply be resumed. */
  isInProgress(level) {
    if (this.isLevelFinished(level)) return false;
    return this.playedIds(level).length > 0 || (this.state.currentLevel === level && this.state.currentCardId != null);
  }

  /** Starting a fresh run of a level needs both players' agreement. */
  needsAgreement(level) {
    return this.config.requireBothPlayers && !this.isInProgress(level) && !this.isLevelFinished(level);
  }

  /** Level shown in the header: the free-mode level or the current plan item's level. */
  get activeLevel() {
    if (!this.inPlan) return this.state.currentLevel;
    const p = this.state.plan;
    const item = p.items[Math.min(p.index, p.items.length - 1)];
    return item?.level ?? p.agreed[p.agreed.length - 1] ?? this.content.firstLevel;
  }

  /**
   * What is on the table:
   *  { kind: 'card', card } | { kind: 'special', special, text } | { kind: 'dice' }
   *  | { kind: 'gate', level, first }  (plan: both players must agree to enter this level)
   *  | null  (free level finished, or plan finished)
   */
  get current() {
    if (this.inPlan) return this.#planCurrent();
    const id = this.state.currentCardId;
    if (!id) return null;
    return this.#describe(id, this.state.currentVariant);
  }

  #describe(id, variant) {
    const card = this.content.card(id);
    if (card) return { kind: 'card', card };
    const special = this.content.special(id);
    if (special) return { kind: 'special', special, text: special.texts[variant % special.texts.length] };
    return null;
  }

  #planCurrent() {
    const p = this.state.plan;
    const item = p.items[p.index];
    if (!item) return null;
    if (this.config.requireBothPlayers && !p.agreed.includes(item.level)) {
      return { kind: 'gate', level: item.level, first: p.agreed.length === 0 };
    }
    if (item.k === 'dice') return { kind: 'dice' };
    return this.#describe(item.id, item.variant ?? 0);
  }

  get canSwitch() {
    const cur = this.current;
    if (cur?.kind !== 'card') return false;
    if (this.inPlan) return this.#planSwitchTarget() != null;
    return this.#remaining(true).length > 0;
  }

  get otherPlayer() {
    return 1 - this.state.currentPlayer;
  }

  /** Unused cards of the current free-mode level, excluding the card on the table. */
  #remaining(excludeCurrent = true) {
    const level = this.state.currentLevel;
    const used = new Set(this.playedIds(level));
    return this.content
      .cardsForLevel(level)
      .filter((c) => !used.has(c.id) && !(excludeCurrent && c.id === this.state.currentCardId));
  }

  // =====================================================================
  // Free mode: level flow
  // =====================================================================

  /** Opens a level: resumes it, or starts it if nothing is on the table. Leaves plan mode. */
  enterLevel(level) {
    const s = this.state;
    s.mode = 'free';
    if (s.currentLevel !== level) {
      s.currentLevel = level;
      s.currentCardId = null;
      s.specialsInLevel = 0;
      s.cardsSinceSpecial = 0;
    }
    s.sessionStart ??= new Date(this.now()).toISOString();
    s.paused = false;
    s.reachedLevel = Math.max(s.reachedLevel, level);
    this.phase = 'idle';
    if (!s.currentCardId && !this.isLevelFinished(level)) this.#drawOrdinary();
    this.#commit();
  }

  /** Clears a level's played cards and starts it again. */
  restartLevel(level) {
    this.state.played[level] = [];
    this.state.currentLevel = null; // forces a fresh draw in enterLevel
    this.enterLevel(level);
  }

  // =====================================================================
  // Card actions (both modes)
  // =====================================================================

  /** "Répondre" / "C'est parti !" */
  begin() {
    if (this.current?.kind !== 'card') return;
    this.phase = 'active';
    this.#commit();
  }

  /** "Carte suivante" / "Terminé" */
  complete() {
    if (this.current?.kind !== 'card') return;
    if (this.inPlan) return this.#planAdvance(true);
    this.#markUsed();
    this.#nextTurn();
    this.#advance();
  }

  /** "Passer": the card counts as used, no penalty. */
  skip() {
    const kind = this.current?.kind;
    if (kind !== 'card' && !(this.inPlan && kind === 'dice')) return;
    if (this.inPlan) return this.#planAdvance(kind === 'card');
    this.#markUsed();
    this.#nextTurn();
    this.#advance();
  }

  /** "Changer": another card; this one goes back into the deck (or later in the evening). */
  switchCard() {
    if (!this.canSwitch) return;
    if (this.inPlan) {
      this.#planSwitch();
    } else {
      this.#drawOrdinary(true);
    }
    this.phase = 'idle';
    this.#commit();
  }

  /** Applies the special card on the table, then moves on. */
  resolveSpecial() {
    const cur = this.current;
    if (cur?.kind !== 'special') return;
    if (cur.special.effect === 'reverse') this.state.currentPlayer = this.otherPlayer;
    if (cur.special.effect === 'pause') this.state.paused = true;
    // skip, redraw and joker simply move on.
    if (this.inPlan) {
      this.#tick();
      this.state.plan.index += 1;
    } else {
      this.#drawOrdinary();
    }
    this.phase = 'idle';
    this.#commit();
  }

  pause() {
    this.#tick();
    this.state.paused = true;
    this.#commit();
  }

  resume() {
    if (this.state.plan) this.state.plan.lastTick = this.now();
    this.state.paused = false;
    this.#commit();
  }

  // =====================================================================
  // Plan mode: guided evening
  // =====================================================================

  pace(id) {
    return this.content.planner?.paces.find((p) => p.id === id) ?? null;
  }

  /** Builds and starts a guided evening. */
  startPlan(duration, paceId) {
    const pace = this.pace(paceId);
    if (!pace) return;
    const items = buildPlan(this.content, { pace, minutes: duration, history: this.state.planHistory, random: this.random });
    const now = this.now();
    this.state.mode = 'plan';
    this.state.plan = {
      duration,
      pace: paceId,
      items,
      index: 0,
      agreed: [],
      cap: null,
      activeMs: 0,
      lastTick: now,
      startedAt: new Date(now).toISOString(),
      played: 0,
      specialsByLevel: {},
      sinceSpecial: 0,
    };
    this.state.sessionStart = new Date(now).toISOString();
    this.state.paused = false;
    this.state.currentPlayer = 0;
    this.phase = 'idle';
    this.#commit();
  }

  /** Both players agreed to enter the level of the next item. */
  agreeLevel() {
    const cur = this.current;
    if (cur?.kind !== 'gate') return;
    this.#tick();
    this.state.plan.agreed.push(cur.level);
    this.state.reachedLevel = Math.max(this.state.reachedLevel, cur.level);
    this.#commit();
  }

  /**
   * The couple does not want to go up. First gate: the evening is cancelled.
   * Later gates: the rest of the evening stays at the current level.
   * Returns 'ended' or 'capped'.
   */
  declineLevel() {
    const cur = this.current;
    if (cur?.kind !== 'gate') return null;
    const p = this.state.plan;
    if (cur.first) {
      this.endPlan();
      return 'ended';
    }
    const cap = Math.max(...p.agreed);
    p.cap = cap;
    const upcoming = p.items.slice(p.index);
    const keep = upcoming.filter((it) => it.level <= cap);
    const removed = upcoming.filter((it) => it.level > cap && it.k === 'card');
    const minutes = remainingMinutes(removed, 0, this.content);
    const exclude = new Set(p.items.filter((it) => it.k === 'card').map((it) => it.id));
    const pace = this.pace(p.pace);
    const fill = minutes > 0 ? buildPlan(this.content, { pace, minutes, levels: [cap], history: this.state.planHistory, exclude, withDice: false, random: this.random }) : [];
    p.items = [...p.items.slice(0, p.index), ...keep, ...fill];
    this.#commit();
    return 'capped';
  }

  /** Dice item done (or skipped): next item. */
  completeDice() {
    if (this.current?.kind !== 'dice') return;
    this.#planAdvance(false);
  }

  /** Adds more time at the last level reached. */
  extendPlan(minutes = this.content.planner?.extendMinutes ?? 15) {
    const p = this.state.plan;
    if (!p) return;
    const level = p.cap ?? Math.max(...p.agreed, p.items[p.items.length - 1]?.level ?? this.content.firstLevel);
    const exclude = new Set(p.items.filter((it) => it.k === 'card').map((it) => it.id));
    const more = buildPlan(this.content, { pace: this.pace(p.pace), minutes, levels: [level], history: this.state.planHistory, exclude, withDice: false, random: this.random });
    p.items.push(...more);
    p.duration += minutes;
    p.lastTick = this.now();
    this.phase = 'idle';
    this.#commit();
  }

  /** Comes back to an evening left for free mode or the home screen. */
  resumePlan() {
    if (!this.state.plan) return;
    this.state.mode = 'plan';
    this.state.plan.lastTick = this.now();
    this.phase = 'idle';
    this.#commit();
  }

  endPlan() {
    this.state.mode = 'free';
    this.state.plan = null;
    this.state.paused = false;
    this.phase = 'idle';
    this.#commit();
  }

  /** Header numbers for plan mode. */
  get planStatus() {
    const p = this.state.plan;
    if (!p) return null;
    this.#tick(false);
    const done = p.index >= p.items.length;
    return {
      index: Math.min(p.index + 1, p.items.length),
      total: p.items.length,
      fraction: p.items.length ? p.index / p.items.length : 1,
      remainingMinutes: Math.round(remainingMinutes(p.items, p.index, this.content)),
      elapsedMinutes: Math.max(1, Math.round(p.activeMs / 60000)),
      played: p.played,
      done,
      pace: this.pace(p.pace),
      duration: p.duration,
    };
  }

  #planAdvance(cardPlayed) {
    const s = this.state;
    const p = s.plan;
    this.#tick();
    const item = p.items[p.index];
    if (cardPlayed && item?.k === 'card') {
      const hist = (s.planHistory[item.level] ??= []);
      if (!hist.includes(item.id)) hist.push(item.id);
      // Forget a level's history once every card has been seen, so it starts over.
      if (hist.length >= this.content.cardsForLevel(item.level).length) s.planHistory[item.level] = [item.id];
      p.played += 1;
      p.sinceSpecial += 1;
    }
    if (item?.k === 'card') this.#nextTurn();
    p.index += 1;
    this.phase = 'idle';

    if (this.content.planner.rebalance && p.index < p.items.length) {
      const minutesLeft = p.duration - p.activeMs / 60000;
      p.items = rebalance(p.items, p.index - 1, minutesLeft, this.content);
    }
    this.#maybeInsertSpecial(item);
    this.#commit();
  }

  /** Special cards can slip in between two cards of the same level. */
  #maybeInsertSpecial(prev) {
    const p = this.state.plan;
    const next = p.items[p.index];
    if (!prev || prev.k !== 'card' || !next || next.level !== prev.level) return;
    const cfg = this.config.specials;
    const specials = this.content.activeSpecials();
    const inLevel = p.specialsByLevel[prev.level] ?? 0;
    if (!cfg.enabled || !specials.length || inLevel >= cfg.maxPerLevel || p.sinceSpecial < cfg.minCardsBetween) return;
    if (this.random() >= cfg.chance) return;
    const special = this.#pickSpecial(specials);
    p.items.splice(p.index, 0, { k: 'special', id: special.id, variant: Math.floor(this.random() * special.texts.length), level: prev.level });
    p.specialsByLevel[prev.level] = inLevel + 1;
    p.sinceSpecial = 0;
  }

  /** Plan "Changer": sequential levels postpone the card by one; random levels swap in another card. */
  #planSwitchTarget() {
    const p = this.state.plan;
    const item = p.items[p.index];
    if (item?.k !== 'card') return null;
    if (this.content.level(item.level).order === 'sequential') {
      const j = p.items.findIndex((it, i) => i > p.index && it.k === 'card' && it.level === item.level);
      return j > 0 ? { swapWith: j } : null;
    }
    const inPlan = new Set(p.items.filter((it) => it.k === 'card').map((it) => it.id));
    const seen = new Set(this.state.planHistory[item.level] ?? []);
    const type = this.content.card(item.id).type;
    const candidates = this.content.cardsForLevel(item.level).filter((c) => !inPlan.has(c.id));
    const ranked = [
      ...candidates.filter((c) => c.type === type && !seen.has(c.id)),
      ...candidates.filter((c) => c.type !== type && !seen.has(c.id)),
      ...candidates.filter((c) => seen.has(c.id)),
    ];
    if (!ranked.length) return null;
    const firstGroup = ranked.filter((c) => c.type === ranked[0].type && seen.has(c.id) === seen.has(ranked[0].id));
    return { replaceWith: firstGroup[Math.floor(this.random() * firstGroup.length)].id };
  }

  #planSwitch() {
    const p = this.state.plan;
    const target = this.#planSwitchTarget();
    if (!target) return;
    if (target.swapWith != null) {
      [p.items[p.index], p.items[target.swapWith]] = [p.items[target.swapWith], p.items[p.index]];
    } else {
      p.items[p.index] = { ...p.items[p.index], id: target.replaceWith };
    }
  }

  /** Counts active play time (not paused, gaps over 15 min ignored). */
  #tick(save = true) {
    const p = this.state.plan;
    if (!p) return;
    const now = this.now();
    if (!this.state.paused) p.activeMs += Math.min(MAX_TICK_MS, Math.max(0, now - (p.lastTick ?? now)));
    p.lastTick = now;
    if (save) this.store?.save(this.state);
  }

  // =====================================================================
  // Spicy dice
  // =====================================================================

  get diceState() {
    this.#refreshNight();
    return this.state.dice;
  }

  isDiceUnlocked() {
    const dice = this.content.dice;
    if (!dice) return false;
    const n = dice.unlockAtLevel;
    return n == null || this.isUnlocked(n) || this.state.reachedLevel >= n;
  }

  /** Both players agreed to the dice for tonight. */
  get diceAgreed() {
    return !this.config.requireBothPlayers || this.diceState.agreedNight === nightKey(this.now());
  }

  agreeDice() {
    this.diceState.agreedNight = nightKey(this.now());
    this.#commit();
  }

  setDiceCategory(id) {
    const d = this.diceState;
    if (id !== 'any' && !this.content.dice.category(id)) return;
    d.category = id;
    this.#commit();
  }

  setDiceMaxDifficulty(n) {
    if (![1, 2, 3].includes(n)) return;
    this.diceState.maxDifficulty = n;
    this.#commit();
  }

  get currentFace() {
    const n = this.diceState.face;
    return n == null ? null : this.content.dice.faces.find((f) => f.face === n) ?? null;
  }

  /** New roll. Returns the face number, or null if nothing matches the filters. */
  roll() {
    const d = this.diceState;
    const { face, used } = rollFace(this.content.dice, {
      category: d.category,
      maxDifficulty: d.maxDifficulty,
      used: d.used,
      current: d.face,
      random: this.random,
    });
    d.face = face;
    d.used = used;
    d.downgraded = false;
    this.#commit();
    return face;
  }

  rerollsLeft(player) {
    return Math.max(0, this.content.dice.rerollsPerPlayer - (this.diceState.rerollsUsed[player] ?? 0));
  }

  /** A player refuses the face: uses one of their re-rolls. */
  reroll(player) {
    if (this.diceState.face == null || this.rerollsLeft(player) <= 0) return null;
    this.diceState.rerollsUsed[player] = (this.diceState.rerollsUsed[player] ?? 0) + 1;
    return this.roll();
  }

  /** "Just try it for a minute." */
  downgradeFace() {
    if (this.diceState.face == null) return;
    this.diceState.downgraded = true;
    this.#commit();
  }

  #refreshNight() {
    const key = nightKey(this.now());
    const d = this.state.dice;
    if (d.night !== key) {
      this.state.dice = { ...defaultDiceState(this.content.dice, this.now()), category: d.category, maxDifficulty: d.maxDifficulty };
    }
  }

  // =====================================================================
  // Settings
  // =====================================================================

  setLanguage(code) {
    if (!this.config.languages.some((l) => l.code === code)) return;
    this.state.language = code;
    this.#commit();
  }

  setShowTranslation(on) {
    this.state.showTranslation = !!on;
    this.#commit();
  }

  setSound(on) {
    this.state.sound = !!on;
    this.#commit();
  }

  /** Erases all progress; keeps language and preferences. */
  reset() {
    const { language, showTranslation, sound, unlockAll } = this.state;
    this.state = { ...defaultState(this.content), language, showTranslation, sound, unlockAll };
    this.phase = 'idle';
    this.#commit();
  }

  // =====================================================================
  // Free mode internals
  // =====================================================================

  #markUsed() {
    const s = this.state;
    const list = (s.played[s.currentLevel] ??= []);
    if (!list.includes(s.currentCardId)) list.push(s.currentCardId);
    s.cardsSinceSpecial += 1;
  }

  #nextTurn() {
    this.state.currentPlayer = this.otherPlayer;
  }

  #advance() {
    const s = this.state;
    this.phase = 'idle';
    if (this.isLevelFinished(s.currentLevel)) {
      s.currentCardId = null;
      if (!s.completed.includes(s.currentLevel)) s.completed.push(s.currentLevel);
    } else if (!this.#maybeDrawSpecial()) {
      this.#drawOrdinary();
    }
    this.#commit();
  }

  #drawOrdinary(excludeCurrent = false) {
    const pool = this.#remaining(excludeCurrent);
    // Sequential levels follow the card file order ("Changer" postpones the card by one).
    const sequential = this.content.level(this.state.currentLevel).order === 'sequential';
    const pick = sequential ? pool[0] : pool[Math.floor(this.random() * pool.length)];
    this.state.currentCardId = pick ? pick.id : null;
    this.state.currentVariant = 0;
  }

  #pickSpecial(specials) {
    const total = specials.reduce((sum, sp) => sum + sp.weight, 0);
    let roll = this.random() * total;
    return specials.find((sp) => (roll -= sp.weight) < 0) ?? specials[specials.length - 1];
  }

  #maybeDrawSpecial() {
    const s = this.state;
    const cfg = this.config.specials;
    const specials = this.content.activeSpecials();
    if (!cfg.enabled || !specials.length) return false;
    if (s.specialsInLevel >= cfg.maxPerLevel || s.cardsSinceSpecial < cfg.minCardsBetween) return false;
    if (this.random() >= cfg.chance) return false;
    const special = this.#pickSpecial(specials);
    s.currentCardId = special.id;
    s.currentVariant = Math.floor(this.random() * special.texts.length);
    s.specialsInLevel += 1;
    s.cardsSinceSpecial = 0;
    return true;
  }
}

/** Saves the session in the browser (survives closing the tab). */
export function localStore(key = 'binatna.session') {
  return {
    load() {
      try {
        return JSON.parse(localStorage.getItem(key));
      } catch {
        return null;
      }
    },
    save(state) {
      try {
        localStorage.setItem(key, JSON.stringify(state));
      } catch {
        /* storage full or disabled: the game still works for this visit */
      }
    },
    clear() {
      localStorage.removeItem(key);
    },
  };
}
