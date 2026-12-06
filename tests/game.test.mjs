// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildContent, createContent, parseConfig } from '../js/content.js';
import { Game } from '../js/game.js';

const contentDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'content');
const realContent = () => buildContent((f) => JSON.parse(readFileSync(join(contentDir, f), 'utf8')));

/** Small hand-made deck: 2 levels × 3 cards, optional specials. */
function tinyContent({ specials = [], specialCfg = {} } = {}) {
  const config = parseConfig({
    languages: [{ code: 'fr' }, { code: 'derja' }],
    specialCards: { enabled: true, chanceAfterEachCard: 1, maxPerLevel: 3, minCardsBetween: 0, ...specialCfg },
  });
  const level = (n) => ({ level: n, icon: 'heart', color: '#F6B98F', dark: false, name: { fr: `N${n}` }, description: { fr: '' } });
  const card = (id, lvl, type = 'question') => ({ id, level: lvl, type, text: { fr: id, derja: id }, duration: null, isActive: true });
  return createContent({
    config,
    levels: [level(1), level(2)],
    cards: [card('a', 1), card('b', 1, 'challenge'), card('c', 1), card('d', 2), card('e', 2), card('f', 2)],
    specials,
    strings: {},
    rules: [],
  });
}

const memoryStore = () => {
  let data = null;
  return { load: () => (data ? structuredClone(data) : null), save: (s) => (data = structuredClone(s)), clear: () => (data = null) };
};

const special = (id, effect) => ({ id, effect, icon: 'gift', weight: 1, title: { fr: id }, texts: [{ fr: id }], action: { fr: 'ok' }, isActive: true });

test('the shipped content loads: levels 1-5 have 8+8 cards, levels 6-7 have 10+10 in order', () => {
  const content = realContent();
  assert.equal(content.levels.length, 7);
  for (const l of content.levels) {
    const cards = content.cardsForLevel(l.level);
    const per = l.level <= 5 ? 8 : 10;
    assert.equal(cards.filter((c) => c.type === 'question').length, per, `level ${l.level}`);
    assert.equal(cards.filter((c) => c.type === 'challenge').length, per, `level ${l.level}`);
    assert.equal(l.order, l.level <= 5 ? 'random' : 'sequential');
  }
  const c = content.card('L7-C02');
  assert.equal(c.title.fr, 'Le préservatif, ensemble');
  assert.ok(c.details.consent.fr && c.details.guidance.fr && c.details.roles.fr && c.details.time.fr);
  assert.equal(content.specials.length, 5);
});

test('a sequential level plays in file order; "Changer" postpones the card by one', () => {
  const content = realContent();
  const game = new Game(content);
  game.enterLevel(7);
  const order = content.cardsForLevel(7).map((c) => c.id);
  assert.equal(game.current.card.id, order[0]);
  game.switchCard();
  assert.equal(game.current.card.id, order[1]);
  game.complete();
  assert.equal(game.current.kind === 'card' ? game.current.card.id : 'special', order[0]);
});

test('unknown detail keys are rejected with a clear message', () => {
  assert.throws(
    () => buildContent((f) => {
      const data = JSON.parse(readFileSync(join(contentDir, f), 'utf8'));
      if (f === 'cards/level_7.json') data.cards[10].details.tip = { fr: 'x' };
      return data;
    }),
    /details\.tip/,
  );
});

test('a level plays every card exactly once, then completes', () => {
  const game = new Game(tinyContent());
  game.enterLevel(1);
  const seen = [];
  while (game.current) {
    seen.push(game.current.card.id);
    game.begin();
    game.complete();
  }
  assert.deepEqual([...seen].sort(), ['a', 'b', 'c']);
  assert.ok(game.isLevelFinished(1));
  assert.ok(game.hasEverCompleted(1));
});

test('level 2 is locked until level 1 is completed', () => {
  const game = new Game(tinyContent());
  assert.ok(game.isUnlocked(1));
  assert.ok(!game.isUnlocked(2));
  game.enterLevel(1);
  while (game.current) game.skip();
  assert.ok(game.isUnlocked(2));
});

test('skip uses up the card; switch puts it back in the deck', () => {
  const game = new Game(tinyContent());
  game.enterLevel(1);
  const first = game.current.card.id;
  game.switchCard();
  assert.notEqual(game.current.card.id, first);
  assert.equal(game.progress(1).played, 0);
  game.skip();
  assert.equal(game.progress(1).played, 1);
});

test('switch is unavailable on the last remaining card', () => {
  const game = new Game(tinyContent());
  game.enterLevel(1);
  game.skip();
  game.skip();
  assert.equal(game.canSwitch, false);
});

test('turns alternate after each card', () => {
  const game = new Game(tinyContent());
  game.enterLevel(1);
  assert.equal(game.state.currentPlayer, 0);
  game.complete();
  assert.equal(game.state.currentPlayer, 1);
});

test('special cards: reverse flips the turn, pause pauses, and they do not count as played', () => {
  let game = new Game(tinyContent({ specials: [special('R', 'reverse')] }));
  game.enterLevel(1);
  game.complete();
  assert.equal(game.current.kind, 'special');
  const before = game.state.currentPlayer;
  game.resolveSpecial();
  assert.equal(game.state.currentPlayer, 1 - before);
  assert.equal(game.progress(1).played, 1);
  assert.equal(game.current.kind, 'card');

  game = new Game(tinyContent({ specials: [special('P', 'pause')] }));
  game.enterLevel(1);
  game.complete();
  game.resolveSpecial();
  assert.ok(game.state.paused);
});

test('special cards respect maxPerLevel', () => {
  const game = new Game(tinyContent({ specials: [special('J', 'joker')], specialCfg: { maxPerLevel: 1 } }));
  game.enterLevel(1);
  game.complete();
  assert.equal(game.current.kind, 'special');
  game.resolveSpecial();
  game.complete();
  assert.equal(game.current.kind, 'card');
});

test('the session survives a reload', () => {
  const store = memoryStore();
  const content = tinyContent();
  const g1 = new Game(content, { store });
  g1.enterLevel(1);
  g1.skip();
  const cardId = g1.current.card.id;
  g1.setLanguage('derja');

  const g2 = new Game(content, { store });
  assert.equal(g2.state.currentLevel, 1);
  assert.equal(g2.current.card.id, cardId);
  assert.equal(g2.progress(1).played, 1);
  assert.equal(g2.state.language, 'derja');
});

test('a saved card removed from the content is replaced, not crashed on', () => {
  const store = memoryStore();
  const g1 = new Game(tinyContent(), { store });
  g1.enterLevel(1);
  store.save({ ...store.load(), currentCardId: 'deleted-card', played: { 1: ['deleted-too', 'a'] } });
  const g2 = new Game(tinyContent(), { store });
  assert.equal(g2.progress(1).played, 1);
  assert.ok(['b', 'c'].includes(g2.current.card.id));
});

test('agreement is needed to start a fresh level, not to resume one', () => {
  const game = new Game(tinyContent());
  assert.ok(game.needsAgreement(1));
  game.enterLevel(1);
  game.skip();
  assert.ok(!game.needsAgreement(1));
});

test('restarting a finished level makes all its cards available again', () => {
  const game = new Game(tinyContent());
  game.enterLevel(1);
  while (game.current) game.skip();
  game.restartLevel(1);
  assert.equal(game.progress(1).played, 0);
  assert.ok(game.current);
  assert.ok(game.hasEverCompleted(1), 'unlock is kept');
});

// ---------------------------------------------------------------------------
// Guided evening (planner)
// ---------------------------------------------------------------------------
import { buildPlan, remainingMinutes } from '../js/planner.js';
import { nightKey } from '../js/dice.js';

const seeded = (seed = 42) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test('plans fit the chosen duration and stay inside the pace levels', () => {
  const content = realContent();
  for (const pace of content.planner.paces) {
    for (const minutes of content.planner.durations) {
      const items = buildPlan(content, { pace, minutes, random: seeded() });
      const total = remainingMinutes(items, 0, content);
      assert.ok(total >= minutes * 0.75 && total <= minutes * 1.25, `${pace.id} ${minutes}min planned ${total.toFixed(1)}min`);
      assert.ok(items.every((it) => pace.levels.includes(it.level)), `${pace.id} levels`);
      const levelsInOrder = items.map((it) => it.level);
      assert.deepEqual(levelsInOrder, [...levelsInOrder].sort((a, b) => a - b), 'levels only go up');
      const ids = items.filter((it) => it.k === 'card').map((it) => it.id);
      assert.equal(new Set(ids).size, ids.length, 'no card twice');
    }
  }
});

test('intense pace: more challenges than slow, dice at the end of the last levels, sequential order kept', () => {
  const content = realContent();
  const share = (paceId) => {
    const items = buildPlan(content, { pace: content.planner.paces.find((p) => p.id === paceId), minutes: 90, random: seeded() });
    const cards = items.filter((it) => it.k === 'card').map((it) => content.card(it.id));
    return { items, ratio: cards.filter((c) => c.type === 'challenge').length / cards.length };
  };
  const slow = share('slow');
  const intense = share('intense');
  assert.ok(intense.ratio > slow.ratio, `intense ${intense.ratio} > slow ${slow.ratio}`);
  assert.equal(intense.items.filter((it) => it.k === 'dice').length, 2);
  assert.equal(slow.items.filter((it) => it.k === 'dice').length, 0);
  // Level 7 cards appear in file order (questions before challenges, condom before entry).
  const order = content.cardsForLevel(7).map((c) => c.id);
  const l7 = intense.items.filter((it) => it.k === 'card' && it.level === 7).map((it) => order.indexOf(it.id));
  assert.deepEqual(l7, [...l7].sort((a, b) => a - b));
  assert.equal(content.card(intense.items.find((it) => it.level === 7).id).id, 'L7-Q01', 'level 7 opens with the contraception question');
});

test('a guided evening asks both players before each level, and can stay at a level', () => {
  const content = realContent();
  const game = new Game(content, { random: seeded() });
  game.startPlan(60, 'average');
  assert.equal(game.current.kind, 'gate');
  assert.ok(game.current.first);
  game.agreeLevel();
  assert.equal(game.current.kind, 'card');
  // Play until the next gate.
  let guard = 0;
  while (game.current.kind !== 'gate' && guard++ < 50) {
    if (game.current.kind === 'special') game.resolveSpecial();
    else game.complete();
  }
  assert.equal(game.current.kind, 'gate');
  assert.equal(game.current.level, 2);
  assert.equal(game.declineLevel(), 'capped');
  const rest = game.state.plan.items.slice(game.state.plan.index);
  assert.ok(rest.length > 0 && rest.every((it) => it.level === 1), 'rest of the evening stays at level 1');
});

test('declining the first gate cancels the evening', () => {
  const game = new Game(realContent(), { random: seeded() });
  game.startPlan(30, 'slow');
  assert.equal(game.declineLevel(), 'ended');
  assert.equal(game.inPlan, false);
});

test('running late drops upcoming cards so the evening still reaches its last level', () => {
  const content = realContent();
  let t = 0;
  const game = new Game(content, { random: seeded(), now: () => t });
  game.startPlan(30, 'average');
  game.agreeLevel();
  const before = game.state.plan.items.length;
  const lastLevel = game.state.plan.items[before - 1].level;
  t += 20 * 60 * 1000; // first card took 20 minutes (within the 15 min cap → counts 15)
  game.complete();
  assert.ok(game.state.plan.items.length < before, 'some cards were dropped');
  assert.equal(game.state.plan.items[game.state.plan.items.length - 1].level, lastLevel, 'last level kept');
});

test('the evening survives a reload and can be extended at the end', () => {
  const store = memoryStore();
  const content = realContent();
  const g1 = new Game(content, { store, random: seeded() });
  g1.startPlan(30, 'slow');
  g1.agreeLevel();
  g1.complete();
  const g2 = new Game(content, { store, random: seeded() });
  assert.ok(g2.inPlan);
  assert.equal(g2.state.plan.index, g1.state.plan.index);
  const n = g2.state.plan.items.length;
  g2.extendPlan(15);
  assert.ok(g2.state.plan.items.length > n);
});

// ---------------------------------------------------------------------------
// Spicy dice
// ---------------------------------------------------------------------------

test('dice: filters by category and difficulty, no repeat until the selection is exhausted', () => {
  const content = realContent();
  const game = new Game(content, { random: seeded() });
  game.setDiceCategory('he');
  game.setDiceMaxDifficulty(1);
  const seen = new Set();
  for (let i = 0; i < 5; i++) seen.add(game.roll());
  assert.deepEqual([...seen].sort((a, b) => a - b), [11, 12, 13, 14, 15]);
  game.setDiceMaxDifficulty(3);
  game.setDiceCategory('together');
  const f = game.roll();
  assert.ok(f >= 21 && f <= 30);
});

test('dice: one re-roll per player per night, reset the next night', () => {
  let t = new Date('2026-12-05T21:00:00').getTime();
  const game = new Game(realContent(), { random: seeded(), now: () => t });
  game.roll();
  assert.ok(game.reroll(0) != null);
  assert.equal(game.reroll(0), null, 'player 1 has no re-roll left');
  assert.ok(game.reroll(1) != null);
  t = new Date('2026-12-06T02:00:00').getTime(); // 2 a.m.: still the same night
  assert.equal(game.rerollsLeft(0), 0);
  t = new Date('2026-12-06T20:00:00').getTime(); // next evening
  assert.equal(game.rerollsLeft(0), 1);
  assert.equal(nightKey(new Date('2026-12-06T02:00:00').getTime()), '2026-12-05');
});

test('dice open as soon as level 5 is unlocked or reached', () => {
  let game = new Game(realContent());
  assert.equal(game.isDiceUnlocked(), false);
  game.state.completed = [1, 2, 3];
  assert.equal(game.isDiceUnlocked(), false);
  game.state.completed = [1, 2, 3, 4]; // level 5 is now playable
  assert.equal(game.isDiceUnlocked(), true);
  game = new Game(realContent());
  game.state.reachedLevel = 5; // a guided evening got to level 5
  assert.equal(game.isDiceUnlocked(), true);
});

test('admin switch unlocks every level and the dice, survives reset, and obeys config', () => {
  const content = realContent();
  const game = new Game(content);
  assert.ok(!game.isUnlocked(7));
  game.setUnlockAll(true);
  assert.ok(content.levels.every((l) => game.isUnlocked(l.level)));
  assert.ok(game.isDiceUnlocked());
  game.reset();
  assert.ok(game.unlockAll);
  game.setUnlockAll(false);
  assert.ok(!game.isUnlocked(7));
  // Hidden in config: the saved switch has no effect.
  const off = new Game({ ...content, config: { ...content.config, adminUnlockAll: false } });
  off.state.unlockAll = true;
  assert.ok(!off.isUnlocked(7) && !off.unlockAll);
});

test('dice: legacy unlockAfterLevel N means unlockAtLevel N + 1', async () => {
  const { parseDice } = await import('../js/content.js');
  const face = { face: 1, category: 'a', difficulty: 1, title: { fr: 'x' } };
  const base = { categories: [{ id: 'a', name: { fr: 'A' }, color: '#000000' }], faces: [face] };
  assert.equal(parseDice({ ...base, unlockAfterLevel: 4 }).unlockAtLevel, 5);
  assert.equal(parseDice({ ...base, unlockAtLevel: 5 }).unlockAtLevel, 5);
  assert.equal(parseDice(base).unlockAtLevel, null);
});

test('planner: the Équilibré evening ends level 5 with a dice roll', () => {
  const content = realContent();
  const plan = buildPlan(content, { pace: content.planner.paces.find((p) => p.id === 'average'), minutes: 60, withDice: true, random: () => 0.3 });
  const dice = plan.filter((i) => i.k === 'dice');
  assert.equal(dice.length, 1);
  assert.equal(dice[0].level, 5);
});

// ---------- password ----------

test('password: sha256 matches node:crypto, incl. multi-block and unicode input', async () => {
  const { sha256, checkPassword } = await import('../js/lock.js');
  const { createHash } = await import('node:crypto');
  for (const s of ['', 'abc', 'M281198R', 'x'.repeat(55), 'y'.repeat(64), 'z'.repeat(200), 'بيناتنا é']) {
    assert.equal(sha256(s), createHash('sha256').update(s, 'utf8').digest('hex'));
  }
  const hash = sha256('Secret1');
  assert.ok(checkPassword(' Secret1 ', hash));
  assert.ok(!checkPassword('secret1', hash));
});

test('password: config access is optional and must be a sha-256 hash', async () => {
  const { parseConfig } = await import('../js/content.js');
  const base = { languages: [{ code: 'fr' }] };
  assert.equal(parseConfig(base).access, null);
  assert.equal(parseConfig({ ...base, access: { passwordHash: '' } }).access, null);
  assert.equal(parseConfig({ ...base, access: { passwordHash: 'A'.repeat(64) } }).access.passwordHash, 'a'.repeat(64));
  assert.throws(() => parseConfig({ ...base, access: { passwordHash: 'M281198R' } }), /SHA-256/);
});
