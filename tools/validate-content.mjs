#!/usr/bin/env node
// Checks the content files before publishing.
// Usage: node tools/validate-content.mjs
// Errors stop the game from starting; warnings are things to review.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildContent } from '../js/content.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'content');
const read = (file) => {
  const raw = readFileSync(join(root, file), 'utf8');
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(`${file} : JSON invalide — ${e.message}`);
  }
};

let content;
try {
  content = buildContent(read);
} catch (e) {
  console.error(`✗ ${e.message}`);
  process.exit(1);
}

const errors = [];
const warnings = [];
const langs = content.config.languages.map((l) => l.code);
const missing = (loc) => langs.filter((l) => !loc[l]);

const levelNumbers = new Set(content.levels.map((l) => l.level));
for (const card of content.cards) {
  if (!levelNumbers.has(card.level)) errors.push(`carte ${card.id} : le niveau ${card.level} n'existe pas dans levels.json`);
  const m = missing(card.text);
  if (m.length === langs.length) errors.push(`carte ${card.id} : aucun texte`);
  else if (m.length) warnings.push(`carte ${card.id} : traduction manquante (${m.join(', ')})`);
}

for (const level of content.levels) {
  const cards = content.cardsForLevel(level.level);
  const q = cards.filter((c) => c.type === 'question').length;
  const c = cards.length - q;
  if (!cards.length) errors.push(`niveau ${level.level} : aucune carte active`);
  console.log(`  Niveau ${level.level} · ${level.name.fr ?? ''} : ${cards.length} cartes (${q} questions, ${c} défis)${level.order === 'sequential' ? ' — dans l\'ordre du fichier' : ''}`);
  for (const [field, loc] of [['name', level.name], ['description', level.description]]) {
    const m = missing(loc);
    if (m.length) warnings.push(`niveau ${level.level} : ${field} sans traduction (${m.join(', ')})`);
  }
}

for (const sp of content.specials) {
  for (const [i, text] of sp.texts.entries()) {
    const m = missing(text);
    if (m.length) warnings.push(`carte spéciale ${sp.id} (texte ${i + 1}) : traduction manquante (${m.join(', ')})`);
  }
}

for (const [key, loc] of Object.entries(content.strings)) {
  const m = missing(loc);
  if (m.length) warnings.push(`strings.json "${key}" : traduction manquante (${m.join(', ')})`);
}

// Keys used by the code that must exist in strings.json.
const uiSource = ['ui.js', 'lock.js'].map((f) => readFileSync(join(root, '..', 'js', f), 'utf8')).join('\n');
const usedKeys = new Set([...uiSource.matchAll(/\bt\('([\w.]+)'/g)].map((m) => m[1]));
for (const key of usedKeys) {
  if (!content.strings[key]) errors.push(`strings.json : la clé "${key}" est utilisée par l'app mais absente`);
}

if (content.planner) {
  for (const pace of content.planner.paces) {
    console.log(`  Soirée « ${pace.name.fr ?? pace.id} » : niveaux ${pace.levels.join(', ')}, ${Math.round(pace.challengeShare * 100)} % de défis${pace.diceRolls ? `, ${pace.diceRolls} lancer(s) de dés` : ''}`);
  }
}
if (content.dice) {
  const d = content.dice;
  const byCat = d.categories.map((c) => `${c.name.fr ?? c.id} ${d.faces.filter((f) => f.category === c.id).length}`).join(', ');
  console.log(`  Dés : ${d.faces.length} faces (${byCat}), disponibles dès le niveau ${d.unlockAtLevel ?? '—'}`);
  if (d.unlockAtLevel != null && !levelNumbers.has(d.unlockAtLevel)) errors.push(`dés : "unlockAtLevel" ${d.unlockAtLevel} n'existe pas`);
  let missingDice = 0;
  for (const f of d.faces) for (const k of ['title', 'bestFor', 'setup', 'how', 'tips', 'avoid', 'say']) if (f[k] && missing(f[k]).length) missingDice++;
  if (missingDice) warnings.push(`dés : ${missingDice} texte(s) sans traduction (${langs.filter((l) => d.faces.some((f) => !f.title[l])).join(', ')})`);
}

console.log(`  Mot de passe : ${content.config.access ? 'activé' : 'aucun'} · interrupteur admin « tout débloquer » : ${content.config.adminUnlockAll ? 'visible' : 'caché'}`);
const total = content.cards.filter((c) => c.isActive).length;
console.log(`  Total : ${total} cartes actives, ${content.activeSpecials().length} cartes spéciales actives`);
for (const w of warnings) console.warn(`⚠ ${w}`);
for (const e of errors) console.error(`✗ ${e}`);
if (errors.length) process.exit(1);
console.log(`✓ Contenu valide${warnings.length ? ` (${warnings.length} avertissement(s))` : ''}`);
