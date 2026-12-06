// Password screen shown before the game starts.
// The password itself is never stored: config.json holds its SHA-256 hash
// (generate one with `npm run password -- <new password>`).
// Once unlocked, the hash is remembered on this device until "Verrouiller" in the settings.
//
// This is a privacy screen, not real security: the page and its content files are
// still public to anyone who knows their address.

import { resolveText } from './content.js';
import { icon } from './icons.js';

const UNLOCK_KEY = 'binatna.unlock';

// SHA-256 in plain JS: crypto.subtle only exists on https/localhost, and the game
// is often opened from a phone over plain http on the local network.
export function sha256(text) {
  const K = [];
  const H = [];
  const isPrime = (n) => {
    for (let d = 2; d * d <= n; d++) if (n % d === 0) return false;
    return true;
  };
  const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
  for (let n = 2, i = 0; i < 64; n++) {
    if (!isPrime(n)) continue;
    if (i < 8) H.push(frac(Math.sqrt(n)));
    K.push(frac(Math.cbrt(n)));
    i++;
  }

  const bytes = [...new TextEncoder().encode(text)];
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bitLength / 2 ** (i * 8)) & 0xff);

  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const w = new Array(64);
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => (H[i] = (H[i] + v) >>> 0));
  }
  return H.map((v) => v.toString(16).padStart(8, '0')).join('');
}

export function checkPassword(input, hash) {
  return sha256(String(input).trim()) === String(hash).toLowerCase();
}

function storage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isUnlocked(hash) {
  return storage()?.getItem(UNLOCK_KEY) === hash;
}

/** Forgets the password on this device and shows the password screen again. */
export function lockNow() {
  storage()?.removeItem(UNLOCK_KEY);
  location.reload();
}

/** Resolves once the right password has been entered (immediately if no password is set). */
export function requirePassword(root, content) {
  const hash = content.config.access?.passwordHash;
  if (!hash || isUnlocked(hash)) return Promise.resolve();

  let lang = content.config.defaultLanguage;
  try {
    lang = JSON.parse(storage()?.getItem('binatna.session') ?? '{}').language ?? lang;
  } catch {}
  const t = (key) => resolveText(content.strings[key], lang, content.config.defaultLanguage) ?? key;
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

  root.innerHTML = `
    <div class="screen lock">
      <div class="home-hero">
        <div class="logo-heart">${icon('heart', { size: 46 })}</div>
        <h1 class="logo">Binatna</h1>
        <p class="logo-ar" lang="ar" dir="rtl">بيناتنا</p>
      </div>
      <form class="lock-form" autocomplete="off">
        <label for="lock-input">${icon('lock', { size: 18 })} ${esc(t('lock.prompt'))}</label>
        <div class="lock-field">
          <input id="lock-input" type="password" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" required>
          <button type="button" class="lock-eye" aria-label="${esc(t('lock.show'))}" aria-pressed="false">${icon('eye', { size: 20 })}</button>
        </div>
        <p class="lock-error" role="alert" hidden>${esc(t('lock.wrong'))}</p>
        <button type="submit" class="btn primary big">${esc(t('lock.submit'))}</button>
      </form>
    </div>`;

  const form = root.querySelector('form');
  const input = root.querySelector('input');
  const error = root.querySelector('.lock-error');
  const eye = root.querySelector('.lock-eye');
  input.focus();

  eye.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.setAttribute('aria-pressed', String(show));
    input.focus();
  });
  input.addEventListener('input', () => {
    error.hidden = true;
    form.classList.remove('shake');
  });

  return new Promise((resolve) => {
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (checkPassword(input.value, hash)) {
        storage()?.setItem(UNLOCK_KEY, hash);
        resolve();
        return;
      }
      error.hidden = false;
      form.classList.remove('shake');
      void form.offsetWidth; // restart the animation
      form.classList.add('shake');
      input.select();
      navigator.vibrate?.(120);
    });
  });
}
