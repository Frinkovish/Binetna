// Entry point: load content, ask for the password, restore the saved session, start the UI.

import { loadContent } from './content.js';
import { Game, localStore } from './game.js';
import { startApp } from './ui.js';
import { requirePassword } from './lock.js';

const root = document.getElementById('app');

try {
  const content = await loadContent('content/');
  await requirePassword(root, content);
  const game = new Game(content, { store: localStore() });
  startApp(root, game);
} catch (err) {
  console.error(err);
  // Shown when a content file is broken, so editors see what to fix.
  root.innerHTML = `
    <div class="screen error">
      <h1>Oups…</h1>
      <p>Le jeu n'a pas pu démarrer.</p>
      <pre></pre>
    </div>`;
  root.querySelector('pre').textContent = String(err.message ?? err);
}
