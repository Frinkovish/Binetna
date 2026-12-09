// Screens and interactions. Renders HTML from the game state; all
// texts come from content/strings.json and the card files.

import { icon } from './icons.js';
import { resolveText, DETAIL_KEYS } from './content.js';
import { feedback } from './feedback.js';
import { lockNow } from './lock.js';

const PLUM = '#702C50';
const BG = '#FFF8F4';
const INK = '#452033';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const fill = (str, params) => str.replace(/\{(\w+)\}/g, (m, k) => (k in params ? params[k] : m));

/** Mixes two #RRGGBB colours; `t` is the weight of `a`. */
function mix(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v * t + pb[i] * (1 - t)).toString(16).padStart(2, '0')).join('');
}

function levelVars(info) {
  return [
    `--lvl:${info.color}`,
    `--lvl-ink:${info.dark ? '#FFFFFF' : INK}`,
    `--accent:${info.accent ?? mix(info.color, PLUM, 0.35)}`,
    `--lvl-soft:${mix(info.color, BG, 0.28)}`,
    `--lvl-softer:${mix(info.color, BG, 0.12)}`,
  ].join(';');
}

const SIZES = ['xl', 'lg', 'md', 'sm'];
/** Font size class from text length; one step smaller when the card also has detail lines. */
function textSize(text, compact = false) {
  const n = text.length;
  const i = n <= 50 ? 0 : n <= 90 ? 1 : n <= 140 ? 2 : 3;
  return SIZES[Math.min(3, i + (compact ? 1 : 0))];
}

const DETAIL_ICONS = { time: 'clock', roles: 'roles', guidance: 'tips', consent: 'consent' };

const wave = () => `
  <svg class="bg-wave" viewBox="0 0 400 160" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0 72C90 22 170 112 260 72S360 42 400 62V160H0z" class="w1"/>
    <path d="M0 112C100 72 200 142 300 102S380 92 400 102V160H0z" class="w2"/>
  </svg>`;

export function startApp(root, game) {
  const { content } = game;
  const ui = {
    agreement: null, // { level, ready: [bool, bool], then }
    dialog: null, // { message, onConfirm }
    toast: null,
    toastTimer: null,
    timer: null, // { cardId, total, remaining, running, endAt, done }
    prevRoute: 'home',
    route: null,
    planChoice: null, // { duration, pace } on the planner screen
    gateReady: null, // { level, ready: [bool, bool] } plan level gate
    diceReady: [false, false], // dice agreement for tonight
    diceFromPlan: false, // dice opened from a plan item
    diceRolling: null, // { shown } while the die animates
    diceRules: false,
    adminLevel: null, // card browser filters; null = all
    adminType: null,
  };
  const anim = { seen: {}, touched: new Set() };

  // ---------- helpers ----------
  const lang = () => game.state.language;
  const tr = (loc, params = {}) => fill(resolveText(loc, lang(), game.config.defaultLanguage), params);
  const t = (key, params = {}) => (content.strings[key] ? tr(content.strings[key], params) : key);
  const player = (i) => t(`player.${i + 1}`);
  const turnParams = () => ({ player: player(game.state.currentPlayer), other: player(game.otherPlayer) });
  const sound = (kind) => feedback(kind, game.state.sound);
  const currentRoute = () => location.hash.replace(/^#\/?/, '') || 'home';
  const go = (r) => {
    if (currentRoute() === r) render();
    else location.hash = `#/${r}`;
  };

  /** Returns ' enter' the first time an element with this key is shown (plays its entry animation once). */
  function enterOnce(slot, key) {
    anim.touched.add(slot);
    if (anim.seen[slot] === key) return '';
    anim.seen[slot] = key;
    return ' enter';
  }

  function showToast(message) {
    ui.toast = message;
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => {
      ui.toast = null;
      render();
    }, 2200);
    render();
  }

  function askAgreement(level, then) {
    if (!game.config.requireBothPlayers) return then();
    ui.agreement = { level, ready: [false, false], then };
    render();
  }

  const btn = (label, action, { cls = 'primary', extra = '', trailing = 'chevron' } = {}) =>
    `<button class="btn ${cls}" data-action="${action}" ${extra}><span>${esc(label)}</span>${trailing ? icon(trailing, { size: 20 }) : ''}</button>`;

  const langToggle = () => `
    <div class="segmented" role="radiogroup" aria-label="${esc(t('settings.language'))}">
      ${game.config.languages
        .map(
          (l) =>
            `<button role="radio" aria-checked="${l.code === lang()}" class="${l.code === lang() ? 'on' : ''}" data-action="lang" data-lang="${esc(l.code)}">${esc(l.label)}</button>`,
        )
        .join('')}
    </div>`;

  const topbar = (left, center, right) => `<header class="topbar">${left}${center}${right}</header>`;
  const iconBtn = (name, action, label, extra = '') =>
    `<button class="icon-btn" data-action="${action}" ${extra} aria-label="${esc(label)}">${icon(name)}</button>`;
  const settingsBtn = () => iconBtn('settings', 'nav', t('settings.title'), 'data-to="settings"');

  // ---------- screens ----------

  function homeView() {
    const s = game.state;
    const startRoute = content.planner ? 'plan' : 'levels';
    const freeResumable = s.mode === 'free' && s.currentLevel != null && (s.currentCardId || game.isLevelFinished(s.currentLevel));
    let actions;
    if (game.inPlan) {
      actions =
        btn(t('welcome.resumePlan'), 'resume-plan') +
        btn(t('welcome.newEvening'), 'nav', { cls: 'ghost', extra: `data-to="${startRoute}"`, trailing: null });
    } else if (freeResumable) {
      actions =
        btn(t('welcome.resume', { level: s.currentLevel }), 'resume') +
        btn(t(content.planner ? 'welcome.newEvening' : 'welcome.newGame'), 'nav', { cls: 'ghost', extra: `data-to="${startRoute}"`, trailing: null });
    } else {
      actions = btn(t('welcome.start'), 'nav', { extra: `data-to="${startRoute}"` });
    }
    if (content.dice) {
      const locked = !game.isDiceUnlocked();
      actions += `<button class="btn text dice-link${locked ? ' locked' : ''}" data-action="open-dice">${icon('dice', { size: 20 })}<span>${esc(tr(content.dice.name))}</span>${locked ? icon('lock', { size: 16 }) : ''}</button>`;
    }
    return `
      <div class="screen home" style="${levelVars(content.level(2) ?? content.levels[0])}">
        ${wave()}
        ${topbar('<span></span>', '<span></span>', settingsBtn())}
        <div class="home-hero">
          <div class="logo-heart">${icon('heart', { size: 46 })}</div>
          <h1 class="logo">Binatna</h1>
          <p class="logo-ar" lang="ar" dir="rtl">بيناتنا</p>
          <p class="subtitle">${esc(t('app.subtitle'))} ${icon('heart', { size: 16, fill: true, cls: 'tiny-heart' })}</p>
        </div>
        <p class="tagline">${esc(t('app.tagline'))}</p>
        <div class="home-actions">
          ${langToggle()}
          ${actions}
        </div>
      </div>`;
  }

  function levelsView() {
    const tiles = content.levels
      .map((info) => {
        const n = info.level;
        const { played, total } = game.progress(n);
        const locked = !game.isUnlocked(n);
        const finished = game.isLevelFinished(n);
        const end = locked ? icon('lock', { size: 20 }) : finished ? icon('check', { size: 22 }) : icon('chevron', { size: 22 });
        return `
          <li>
            <button class="level-tile${info.dark ? ' dark' : ''}${locked ? ' locked' : ''}" style="${levelVars(info)}"
              data-action="level" data-level="${n}" aria-label="${esc(t('level.label', { level: n }))} — ${esc(tr(info.name))}${locked ? ' — ' + esc(t('levels.locked')) : ''}">
              <span class="lvl-num">${n}</span>
              <span class="lvl-icon">${icon(info.icon, { size: 30 })}</span>
              <span class="lvl-body">
                <strong>${esc(tr(info.name))}</strong>
                <small>${esc(tr(info.description))}</small>
                <span class="lvl-progress"><span class="bar"><i style="width:${total ? (played / total) * 100 : 0}%"></i></span><em>${played}/${total}</em></span>
              </span>
              <span class="lvl-end">${end}</span>
            </button>
          </li>`;
      })
      .join('');
    const hearts = content.levels
      .map((l) => `<span class="${game.hasEverCompleted(l.level) ? 'on' : ''}" style="--lvl:${l.color}">${icon('heart', { size: 22, fill: game.hasEverCompleted(l.level) })}</span>`)
      .join('<i></i>');
    return `
      <div class="screen levels" style="${levelVars(content.level(2) ?? content.levels[0])}">
        ${wave()}
        ${topbar(
          iconBtn('back', 'nav', t('common.back'), 'data-to="home"'),
          `<div class="topbar-title"><h1>${esc(t('levels.title'))}</h1><p>${esc(t('levels.subtitle'))} ${icon('heart', { size: 14, fill: true, cls: 'tiny-heart' })}</p></div>`,
          settingsBtn(),
        )}
        <ul class="level-list">${tiles}${diceTile()}</ul>
        ${game.unlockAll ? btn(t('admin.cards'), 'nav', { cls: 'text admin-link', extra: 'data-to="admin"' }) : ''}
        <footer class="journey">
          <span>${esc(t('levels.progress'))}</span>
          <div class="hearts">${hearts}</div>
        </footer>
      </div>`;
  }

  function cardView(cur) {
    const params = turnParams();
    if (cur.kind === 'special') {
      const sp = cur.special;
      return `
        <article class="card special${enterOnce('card', sp.id + ':' + game.state.currentVariant + ':' + game.progress(game.state.currentLevel).played)}">
          <div class="special-frame">
            <div class="special-crown">${icon('crown', { size: 34 })}</div>
            <p class="special-kicker">${esc(t('card.special'))}</p>
            <div class="special-icon">${icon(sp.icon, { size: 64 })}</div>
            <h2 class="special-title">${esc(tr(sp.title))}</h2>
            <p class="special-text">${esc(tr(cur.text, params))}</p>
            <div class="special-heart">${icon('heart', { size: 18, fill: true })}</div>
          </div>
        </article>`;
    }

    const c = cur.card;
    const info = content.level(c.level);
    const isQ = c.type === 'question';
    const text = tr(c.text, params);
    // Only show a translation when the main text really is in the chosen language.
    const other = c.text[lang()] ? game.config.languages.find((l) => l.code !== lang() && c.text[l.code]) : null;
    const translation =
      game.state.showTranslation && other
        ? `<div class="divider">${icon('heart', { size: 14, fill: true })}</div>
           <p class="card-translation" lang="${esc(other.code)}" dir="${other.rtl ? 'rtl' : 'ltr'}">${esc(fill(c.text[other.code], params))}</p>`
        : '';

    // Before starting: every detail line. Once started: only guidance and consent stay.
    const detailKeys = game.phase === 'active' ? ['guidance', 'consent'] : DETAIL_KEYS;
    const detailItems = c.details ? detailKeys.filter((k) => c.details[k]) : [];
    const details = detailItems.length
      ? `<ul class="card-details">${detailItems
          .map(
            (k) =>
              `<li class="detail-${k}">${icon(DETAIL_ICONS[k], { size: 18 })}<span><b>${esc(t(`detail.${k}`))}</b> ${esc(tr(c.details[k], params))}</span></li>`,
          )
          .join('')}</ul>`
      : '';
    const title = c.title ? `<p class="card-title">${esc(tr(c.title, params))}</p>` : '';

    let footer = '';
    if (game.phase === 'active') {
      if (isQ) {
        footer = `<p class="card-hint${enterOnce('hint', c.id)}">${esc(t('turn.answering', params))}<br><small>${esc(t('answer.hint'))}</small></p>`;
      } else if (c.duration) {
        footer = c.details ? '' : timerView(c);
      } else {
        footer = `<p class="card-hint${enterOnce('hint', c.id)}">${esc(t('turn.playing', params))}</p>`;
      }
    }

    return `
      <article class="card${info.dark ? ' dark' : ''}${game.phase === 'active' ? ' is-active' : ''}${enterOnce('card', c.id)}">
        <div class="card-scroll">
          ${c.details ? '' : `<div class="card-icon">${icon(isQ ? 'heart' : 'star', { size: 30 })}</div>`}
          <span class="card-type">${esc(t(isQ ? 'card.question' : 'card.challenge'))}</span>
          ${title}
          <p class="card-text ${textSize(text, !!c.details || !!c.title)}${c.title ? ' titled' : ''}">${esc(text)}</p>
          ${translation}
          ${c.details && c.duration && game.phase === 'active' ? timerView(c, true) : ''}
          ${details}
          ${footer}
        </div>
        <div class="card-deco">${icon(info.icon, { size: 44 })}</div>
        <svg class="card-wave" viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true"><path d="M0 30C60 5 120 50 190 28S270 10 300 22V60H0z"/></svg>
      </article>`;
  }

  /** Countdown ring. `compact` = small inline version used on cards with detail lines. */
  function timerView(card, compact = false) {
    const tm = ui.timer && ui.timer.cardId === card.id ? ui.timer : null;
    const total = card.duration * 1000;
    const remaining = tm ? tm.remaining : total;
    const done = tm?.done;
    return `
      <div class="timer${compact ? ' compact' : ''}${done ? ' done' : ''}${enterOnce('timer', card.id)}${done ? enterOnce('timer-done', card.id) : ''}" data-timer>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle class="track" cx="50" cy="50" r="44"/>
          <circle class="ring" cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${100 - (remaining / total) * 100}"/>
        </svg>
        <span class="timer-text" aria-live="polite">${done ? esc(t('timer.over')) : formatTime(remaining)}</span>
        ${
          done
            ? ''
            : `<button class="timer-btn" data-action="timer-toggle" aria-label="${esc(tm?.running ? t('timer.pause') : t('timer.resume'))}">${icon(tm?.running ? 'pause' : 'skip', { size: 18 })}</button>`
        }
      </div>`;
  }

  function formatTime(ms) {
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function completeView(level) {
    const next = content.nextLevel(level);
    const primary = next != null ? btn(t('complete.next'), 'next-level') : btn(t('complete.home'), 'nav', { extra: 'data-to="home"' });
    return `
      <div class="complete${enterOnce('complete', level)}">
        <div class="burst">
          ${Array.from({ length: 10 }, (_, i) => `<i style="--a:${i * 36}deg"></i>`).join('')}
          ${icon('heart', { size: 88, fill: true })}
        </div>
        <h2>${esc(t(next != null ? 'complete.title' : 'complete.finalTitle'))}</h2>
        <p>${esc(t(next != null ? 'complete.body' : 'complete.finalBody'))}</p>
        <div class="complete-actions">
          ${primary}
          ${btn(t('complete.replay'), 'replay', { cls: 'ghost', trailing: 'switch' })}
          ${btn(t('complete.pause'), 'pause', { cls: 'text', trailing: 'pause' })}
        </div>
      </div>`;
  }

  /** Turn chip + card + action buttons, shared by free mode and guided evenings. */
  function playArea(cur) {
    const isSpecial = cur.kind === 'special';
    let primaryLabel;
    if (isSpecial) primaryLabel = tr(cur.special.action);
    else if (cur.card.type === 'question') primaryLabel = t(game.phase === 'active' ? 'action.next' : 'action.answer');
    else primaryLabel = t(game.phase === 'active' ? 'action.done' : 'action.start');
    const dis = (on) => (on ? '' : 'disabled');
    return `
      <p class="turn-chip${isSpecial ? ' hidden' : ''}">${icon('heart', { size: 14, fill: true })} ${esc(t('turn.starts', turnParams()))}</p>
      <main class="card-zone">${cardView(cur)}</main>
      <div class="actions">
        ${btn(primaryLabel, 'primary', { cls: 'primary big' })}
        ${secondaryRow({ skip: !isSpecial, change: game.canSwitch })}
      </div>`;
  }

  const secondaryRow = ({ skip, change }) => `
    <div class="secondary">
      <button data-action="skip" ${skip ? '' : 'disabled'}>${icon('skip', { size: 18 })}<span>${esc(t('action.skip'))}</span></button>
      <button data-action="switch" ${change ? '' : 'disabled'}>${icon('switch', { size: 18 })}<span>${esc(t('action.switch'))}</span></button>
      <button data-action="pause">${icon('pause', { size: 18 })}<span>${esc(t('action.pause'))}</span></button>
    </div>`;

  /** Dice shortcut in the game header, from the dice level up. */
  function diceHeaderBtn(level) {
    const d = content.dice;
    if (!d || !game.isDiceUnlocked() || (d.unlockAtLevel != null && level < d.unlockAtLevel)) return '';
    return iconBtn('dice', 'open-dice', tr(d.name), 'style="margin-inline-start:auto"');
  }

  function gameView() {
    if (game.inPlan) return planGameView();
    const s = game.state;
    const level = s.currentLevel;
    const info = content.level(level);
    const { played, total } = game.progress(level);
    const finished = game.isLevelFinished(level);
    const cur = game.current;
    const body = finished || !cur ? completeView(level) : playArea(cur);
    const diceBtn = diceHeaderBtn(level);

    return `
      <div class="screen game${info.dark ? ' dark-level' : ''}" style="${levelVars(info)}">
        ${wave()}
        <header class="game-top">
          ${iconBtn('back', 'nav', t('common.back'), 'data-to="levels"')}
          <span class="lvl-pill">${icon(info.icon, { size: 16 })} ${esc(t('level.label', { level }))} · ${esc(tr(info.name))}</span>
          ${diceBtn}
          <span class="counter"${diceBtn ? ' style="margin-inline-start:0"' : ''}>${Math.min(played + (finished ? 0 : 1), total)} / ${total}</span>
        </header>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${played}"><i style="width:${total ? (played / total) * 100 : 0}%"></i></div>
        ${body}
      </div>`;
  }

  // ---------- guided evening ----------

  const formatDuration = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''}`);

  function planSetupView() {
    const P = content.planner;
    const choice = (ui.planChoice ??= { duration: P.defaultDuration, pace: P.defaultPace });
    const durations = P.durations
      .map(
        (d) =>
          `<button class="chip${d === choice.duration ? ' on' : ''}" role="radio" aria-checked="${d === choice.duration}" data-action="plan-duration" data-v="${d}">${icon('clock', { size: 18 })}<span>${formatDuration(d)}</span></button>`,
      )
      .join('');
    const paces = P.paces
      .map((pace) => {
        const top = content.level(pace.levels[pace.levels.length - 1]);
        const on = pace.id === choice.pace;
        const dots = pace.levels.map((l) => `<i style="background:${content.level(l).color}"></i>`).join('');
        return `
          <button class="pace-card${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-action="plan-pace" data-v="${esc(pace.id)}" style="${levelVars(top)}">
            <span class="pace-icon">${icon(pace.icon, { size: 26 })}</span>
            <span class="pace-body">
              <strong>${esc(tr(pace.name))}</strong>
              <small>${esc(tr(pace.description))}</small>
              <span class="pace-levels"><span class="dots">${dots}</span>${esc(t('plan.levels', { from: pace.levels[0], to: pace.levels[pace.levels.length - 1] }))}${pace.diceRolls && content.dice ? ` · ${icon('dice', { size: 14 })} ${esc(t('plan.withDice'))}` : ''}</span>
            </span>
            <span class="pace-check">${icon('check', { size: 18 })}</span>
          </button>`;
      })
      .join('');
    return `
      <div class="screen plan" style="${levelVars(content.level(2) ?? content.levels[0])}">
        ${wave()}
        ${topbar(iconBtn('back', 'nav', t('common.back'), 'data-to="home"'), `<div class="topbar-title"><h1>${esc(t('plan.title'))}</h1></div>`, settingsBtn())}
        <p class="plan-sub">${esc(t('plan.subtitle'))}</p>
        <h2 class="section-label">${esc(t('plan.duration'))}</h2>
        <div class="chips" role="radiogroup">${durations}</div>
        <h2 class="section-label">${esc(t('plan.pace'))}</h2>
        <div class="pace-list" role="radiogroup">${paces}</div>
        <div class="plan-actions">
          ${btn(t('plan.start'), 'plan-start', { cls: 'primary big', trailing: 'heart' })}
          ${btn(t('plan.free'), 'nav', { cls: 'text', extra: 'data-to="levels"', trailing: null })}
        </div>
      </div>`;
  }

  function planGameView() {
    const st = game.planStatus;
    const cur = game.current;
    const level = game.activeLevel;
    const info = content.level(level);
    let body;
    if (st.done || !cur) body = planDoneView(st);
    else if (cur.kind === 'gate') body = gateView(cur);
    else if (cur.kind === 'dice') body = diceItemView();
    else body = playArea(cur);
    const diceBtn = diceHeaderBtn(level);
    return `
      <div class="screen game plan-mode${info.dark ? ' dark-level' : ''}" style="${levelVars(info)}">
        ${wave()}
        <header class="game-top">
          ${iconBtn('back', 'nav', t('common.back'), 'data-to="home"')}
          <span class="lvl-pill">${icon(info.icon, { size: 16 })} ${esc(t('level.label', { level }))} · ${esc(tr(info.name))}</span>
          ${diceBtn}
          <span class="counter"${diceBtn ? ' style="margin-inline-start:0"' : ''}>${st.index} / ${st.total}</span>
        </header>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${st.total}" aria-valuenow="${st.index}"><i style="width:${st.fraction * 100}%"></i></div>
        ${st.done ? '' : `<p class="plan-remaining">${icon('clock', { size: 14 })} ${esc(t('plan.remaining', { minutes: st.remainingMinutes }))} · ${esc(tr(st.pace.name))}</p>`}
        ${body}
      </div>`;
  }

  function gateView(cur) {
    const info = content.level(cur.level);
    const p = game.state.plan;
    if (!ui.gateReady || ui.gateReady.level !== cur.level) ui.gateReady = { level: cur.level, ready: [false, false] };
    const ready = ui.gateReady.ready;
    const stayLabel = cur.first ? t('plan.notNow') : t('plan.stay', { level: Math.max(...p.agreed) });
    return `
      <main class="card-zone">
        <article class="card gate${info.dark ? ' dark' : ''}${enterOnce('card', 'gate' + cur.level)}" style="${levelVars(info)}">
          <div class="card-scroll">
            <p class="gate-kicker">${esc(t(cur.first ? 'plan.gateFirst' : 'plan.gateTitle'))}</p>
            <div class="gate-icon">${icon(info.icon, { size: 44 })}</div>
            <h2 class="gate-level">${esc(t('level.label', { level: cur.level }))}</h2>
            <p class="gate-name">${esc(tr(info.name))}</p>
            <p class="gate-desc">${esc(tr(info.description))}</p>
            <p class="gate-body">${esc(t('plan.gateBody', { level: cur.level }))}</p>
            ${info.notice ? `<p class="notice">${icon('consent', { size: 20 })}<span>${esc(tr(info.notice))}</span></p>` : ''}
          </div>
        </article>
      </main>
      <div class="actions">
        <div class="agree-buttons inline">
          ${[0, 1]
            .map(
              (i) =>
                `<button class="agree${ready[i] ? ' on' + enterOnce('gate-agree' + i, cur.level) : ''}" aria-pressed="${ready[i]}" data-action="gate-agree" data-player="${i}">${icon(ready[i] ? 'check' : 'heart', { size: 20 })}<span>${esc(t('agree.button', { player: player(i) }))}</span></button>`,
            )
            .join('')}
        </div>
        ${btn(stayLabel, 'gate-decline', { cls: 'text', trailing: null })}
      </div>`;
  }

  function diceItemView() {
    const d = content.dice;
    return `
      <p class="turn-chip hidden">.</p>
      <main class="card-zone">
        <article class="card special dice-card${enterOnce('card', 'dice' + game.state.plan.index)}">
          <div class="special-frame">
            <p class="special-kicker">${esc(tr(d.name))}</p>
            <div class="special-icon">${icon('dice', { size: 64 })}</div>
            <h2 class="special-title">${esc(t('plan.diceTitle'))}</h2>
            <p class="special-text">${esc(t('plan.diceBody'))}</p>
          </div>
        </article>
      </main>
      <div class="actions">
        ${btn(t('plan.diceGo'), 'plan-dice', { cls: 'primary big', trailing: 'dice' })}
        ${secondaryRow({ skip: true, change: false })}
      </div>`;
  }

  function planDoneView(st) {
    return `
      <div class="complete${enterOnce('complete', 'plan')}">
        <div class="burst">
          ${Array.from({ length: 10 }, (_, i) => `<i style="--a:${i * 36}deg"></i>`).join('')}
          ${icon('heart', { size: 88, fill: true })}
        </div>
        <h2>${esc(t('plan.doneTitle'))}</h2>
        <p>${esc(t('plan.doneBody', { cards: st.played, minutes: st.elapsedMinutes }))}</p>
        <div class="complete-actions">
          ${btn(t('plan.more', { minutes: content.planner.extendMinutes }), 'plan-extend', { trailing: 'clock' })}
          ${content.dice && game.isDiceUnlocked() ? btn(tr(content.dice.name), 'open-dice', { cls: 'ghost', trailing: 'dice' }) : ''}
          ${btn(t('plan.home'), 'plan-home', { cls: 'text', trailing: null })}
        </div>
      </div>`;
  }

  // ---------- spicy dice ----------

  function diceTile() {
    const d = content.dice;
    if (!d) return '';
    const locked = !game.isDiceUnlocked();
    return `
      <li>
        <button class="level-tile dark dice-tile${locked ? ' locked' : ''}" data-action="open-dice" style="--lvl:#4A1D36;--lvl-ink:#FCEFE6">
          <span class="lvl-num">${icon('dice', { size: 20 })}</span>
          <span class="lvl-icon">${icon('crown', { size: 26 })}</span>
          <span class="lvl-body">
            <strong>${esc(tr(d.name))}</strong>
            <small>${esc(locked ? t('dice.locked', { level: d.unlockAtLevel }) : tr(d.tagline ?? d.name))}</small>
          </span>
          <span class="lvl-end">${icon(locked ? 'lock' : 'chevron', { size: 20 })}</span>
        </button>
      </li>`;
  }

  function diceView() {
    const d = content.dice;
    const back = iconBtn('back', 'dice-back', t('common.back'));
    const head = topbar(back, `<div class="topbar-title"><h1>${esc(tr(d.name))}</h1></div>`, iconBtn('tips', 'dice-rules', t('dice.rules')));
    if (!game.diceAgreed) {
      const ready = ui.diceReady;
      return `
        <div class="screen dice">
          ${head}
          <div class="dice-agree">
            <div class="die big">${icon('dice', { size: 56 })}</div>
            ${d.tagline ? `<p class="dice-tagline">${esc(tr(d.tagline))}</p>` : ''}
            ${d.notice ? `<p class="notice">${icon('consent', { size: 20 })}<span>${esc(tr(d.notice))}</span></p>` : ''}
            <div class="agree-buttons">
              ${[0, 1]
                .map(
                  (i) =>
                    `<button class="agree${ready[i] ? ' on' + enterOnce('dice-agree' + i, 'd') : ''}" aria-pressed="${ready[i]}" data-action="dice-agree" data-player="${i}">${icon(ready[i] ? 'check' : 'heart', { size: 20 })}<span>${esc(t('agree.button', { player: player(i) }))}</span></button>`,
                )
                .join('')}
            </div>
            ${btn(t('agree.cancel'), 'dice-back', { cls: 'text', trailing: null })}
          </div>
        </div>`;
    }

    const ds = game.diceState;
    const face = ui.diceRolling ? null : game.currentFace;
    const cat = face ? d.category(face.category) : ds.category !== 'any' ? d.category(ds.category) : null;
    const catColor = cat?.color ?? '#B03F65';
    const cats = [{ id: 'any', name: null, color: '#B03F65' }, ...d.categories]
      .map(
        (c) =>
          `<button role="radio" aria-checked="${ds.category === c.id}" class="${ds.category === c.id ? 'on' : ''}" data-action="dice-cat" data-v="${esc(c.id)}" style="--cat:${c.color}"><i></i>${esc(c.name ? tr(c.name) : t('dice.any'))}</button>`,
      )
      .join('');
    const diffs = [1, 2, 3]
      .map(
        (n) =>
          `<button class="diff${ds.maxDifficulty === n ? ' on' : ''}" role="radio" aria-checked="${ds.maxDifficulty === n}" data-action="dice-diff" data-v="${n}" aria-label="${esc(t('dice.difficulty'))} ${n}">${Array.from({ length: n }, () => icon('flame', { size: 15 })).join('')}</button>`,
      )
      .join('');

    let faceHtml;
    if (ui.diceRolling) {
      faceHtml = '';
    } else if (face) {
      const row = (key) => (face[key] ? `<div class="face-row"><dt>${esc(t(`dice.${key}`))}</dt><dd>${esc(tr(face[key]))}</dd></div>` : '');
      const dots = [1, 2, 3].map((n) => `<i class="${n <= face.difficulty ? 'on' : ''}"></i>`).join('');
      faceHtml = `
        <article class="face-card${enterOnce('face', face.face + ':' + ds.used.length)}" style="--cat:${catColor}">
          <header class="face-head">
            <span class="face-cat">${esc(tr(d.category(face.category).name))}</span>
            <span class="face-diff" aria-label="${esc(t('dice.difficulty'))} ${face.difficulty}">${dots}</span>
          </header>
          <h2 class="face-title">${esc(tr(face.title))}</h2>
          ${face.bestFor ? `<p class="face-best"><b>${esc(t('dice.bestFor'))}</b> ${esc(tr(face.bestFor))}</p>` : ''}
          ${
            ds.downgraded
              ? `<div class="face-downgrade"><p>${icon('heart', { size: 16, fill: true })} ${esc(t('dice.downgraded'))}</p>${timerView({ id: 'dice-' + face.face, duration: d.downgradeSeconds }, true)}</div>`
              : ''
          }
          <dl class="face-rows">${row('setup')}${row('how')}${row('tips')}${row('avoid')}</dl>
          ${face.say ? `<blockquote class="face-say"><span>${esc(t('dice.say'))}</span>${esc(tr(face.say))}</blockquote>` : ''}
        </article>`;
    } else {
      const none = !d.faces.some((f) => f.isActive && f.difficulty <= ds.maxDifficulty && (ds.category === 'any' || f.category === ds.category));
      faceHtml = `<p class="dice-prompt">${esc(t(none ? 'dice.empty' : 'dice.prompt'))}</p>`;
    }

    const rerolls = face
      ? `<div class="dice-secondary">
          ${[0, 1]
            .map((i) => {
              const left = game.rerollsLeft(i);
              return `<button data-action="dice-reroll" data-player="${i}" ${left ? '' : 'disabled'}>${icon('switch', { size: 16 })}<span>${esc(t('dice.reroll'))} · ${esc(player(i))}</span></button>`;
            })
            .join('')}
          <button data-action="dice-downgrade" ${ds.downgraded ? 'disabled' : ''}>${icon('clock', { size: 16 })}<span>${esc(t('dice.downgrade'))}</span></button>
        </div>
        <p class="dice-hint">${esc(t('dice.rerollHint'))}</p>`
      : '';
    const backToPlan = ui.diceFromPlan && game.inPlan && game.current?.kind === 'dice' ? btn(t('dice.backToPlan'), 'dice-back-plan', { cls: 'ghost', trailing: null }) : '';
    const shown = ui.diceRolling ? ui.diceRolling.shown : face ? face.face : null;

    return `
      <div class="screen dice" style="--cat:${catColor}">
        ${head}
        <div class="segmented dice-cats" role="radiogroup">${cats}</div>
        <div class="dice-diff-row"><span>${esc(t('dice.maxDifficulty'))}</span><div class="diffs" role="radiogroup">${diffs}</div></div>
        <div class="die-wrap"><div class="die${ui.diceRolling ? ' rolling' : ''}" aria-live="polite">${shown != null ? `<span>${shown}</span>` : icon('dice', { size: 44 })}</div></div>
        ${faceHtml}
        <div class="dice-actions">
          ${btn(t(face ? 'dice.rollAgain' : 'dice.roll'), 'dice-roll', { cls: 'primary big', trailing: 'dice' })}
          ${rerolls}
          ${backToPlan}
        </div>
      </div>`;
  }

  function settingsView() {
    const sw = (on, action, label) =>
      `<button class="row" role="switch" aria-checked="${on}" data-action="${action}"><span>${esc(label)}</span><span class="switch${on ? ' on' : ''}"><i></i></span></button>`;
    return `
      <div class="screen settings" style="${levelVars(content.level(2) ?? content.levels[0])}">
        ${topbar(iconBtn('back', 'back-from-settings', t('common.back')), `<div class="topbar-title"><h1>${esc(t('settings.title'))}</h1></div>`, '<span class="icon-btn-space"></span>')}
        <section class="settings-list">
          <div class="row static"><span>${esc(t('settings.language'))}</span>${langToggle()}</div>
          ${sw(game.state.showTranslation, 'toggle-translation', t('settings.translation'))}
          ${sw(game.state.sound, 'toggle-sound', t('settings.sound'))}
          <button class="row" data-action="nav" data-to="rules"><span>${icon('consent', { size: 20 })} ${esc(t('settings.rules'))}</span>${icon('chevron', { size: 20 })}</button>
          ${content.config.access ? `<button class="row stacked" data-action="lock"><span>${icon('lock', { size: 20 })} ${esc(t('settings.lock'))}</span><small>${esc(t('settings.lockHint'))}</small></button>` : ''}
          ${content.config.adminUnlockAll ? `<h2 class="settings-heading">${esc(t('settings.admin'))}</h2>${sw(game.unlockAll, 'toggle-unlock-all', t('settings.unlockAll'))}${game.unlockAll ? `<button class="row" data-action="nav" data-to="admin"><span>${icon('cards', { size: 20 })} ${esc(t('admin.cards'))}</span>${icon('chevron', { size: 20 })}</button>` : ''}` : ''}
          <button class="row danger" data-action="reset"><span>${esc(t('settings.reset'))}</span></button>
        </section>
        <p class="version">BINATNA · v0.1</p>
      </div>`;
  }

  function rulesView() {
    const sections = content.rules
      .map(
        (s) => `
        <section class="rules-card">
          <h2>${icon(s.icon, { size: 26 })} ${esc(tr(s.title))}</h2>
          <ul>${s.bullets.map((b) => `<li>${icon('check', { size: 18 })}<span>${esc(tr(b))}</span></li>`).join('')}</ul>
        </section>`,
      )
      .join('');
    return `
      <div class="screen rules" style="${levelVars(content.level(2) ?? content.levels[0])}">
        ${topbar(iconBtn('back', 'nav', t('common.back'), 'data-to="settings"'), `<div class="topbar-title"><h1>${esc(t('settings.rules'))}</h1></div>`, '<span class="icon-btn-space"></span>')}
        <div class="rules-list">${sections}</div>
      </div>`;
  }

  // ---------- admin: every card of every level, without playing ----------

  function adminCard(c) {
    const params = turnParams();
    const others = game.config.languages.filter((l) => l.code !== lang() && c.text[l.code] && tr(c.text) !== c.text[l.code]);
    const details = DETAIL_KEYS.filter((k) => c.details?.[k])
      .map((k) => `<li>${icon(DETAIL_ICONS[k], { size: 16 })}<span><b>${esc(t(`detail.${k}`))}</b> ${esc(tr(c.details[k], params))}</span></li>`)
      .join('');
    return `
      <li class="admin-card${c.isActive ? '' : ' off'}">
        <p class="admin-meta"><b>${esc(c.id)}</b><span class="admin-type ${c.type}">${esc(t(`card.${c.type}`))}</span>${c.duration ? `<span>${icon('clock', { size: 14 })} ${formatTime(c.duration * 1000)}</span>` : ''}${c.isActive ? '' : `<span>${esc(t('admin.inactive'))}</span>`}</p>
        ${c.title ? `<p class="admin-title">${esc(tr(c.title, params))}</p>` : ''}
        <p class="admin-text">${esc(tr(c.text, params))}</p>
        ${others.map((l) => `<p class="admin-other" lang="${esc(l.code)}" dir="${l.rtl ? 'rtl' : 'ltr'}">${esc(fill(c.text[l.code], params))}</p>`).join('')}
        ${details ? `<ul class="admin-details">${details}</ul>` : ''}
      </li>`;
  }

  function adminView() {
    const match = (c) => ui.adminType == null || c.type === ui.adminType;
    const sections = content.levels
      .filter((l) => ui.adminLevel == null || l.level === ui.adminLevel)
      .map((l) => ({ info: l, cards: content.cards.filter((c) => c.level === l.level && match(c)) }))
      .filter((x) => x.cards.length);
    const total = sections.reduce((n, x) => n + x.cards.length, 0);
    const levelChip = (value, label, name) =>
      `<button class="chip${ui.adminLevel === value ? ' on' : ''}" aria-pressed="${ui.adminLevel === value}" aria-label="${esc(name)}" data-action="admin-level" data-v="${value ?? ''}">${esc(label)}</button>`;
    const typeBtn = (value, label) =>
      `<button class="${ui.adminType === value ? 'on' : ''}" aria-pressed="${ui.adminType === value}" data-action="admin-type" data-v="${value ?? ''}">${esc(label)}</button>`;
    return `
      <div class="screen admin" style="${levelVars(content.level(2) ?? content.levels[0])}">
        ${topbar(iconBtn('back', 'back-from-admin', t('common.back')), `<div class="topbar-title"><h1>${esc(t('admin.cards'))}</h1><p>${esc(t('admin.count', { n: total }))}</p></div>`, '<span class="icon-btn-space"></span>')}
        <div class="admin-filters">
          <div class="admin-levels">${levelChip(null, t('admin.all'), t('admin.allLevels'))}${content.levels.map((l) => levelChip(l.level, String(l.level), t('level.label', { level: l.level }))).join('')}</div>
          <div class="segmented">${typeBtn(null, t('admin.allTypes'))}${typeBtn('question', t('admin.questions'))}${typeBtn('challenge', t('admin.challenges'))}</div>
        </div>
        ${sections
          .map(
            ({ info, cards }) => `
          <section class="admin-section" style="${levelVars(info)}">
            <h2><span class="admin-num">${info.level}</span>${esc(tr(info.name))} <small>${cards.length}</small></h2>
            <ul>${cards.map(adminCard).join('')}</ul>
          </section>`,
          )
          .join('')}
      </div>`;
  }

  // ---------- overlays ----------

  function overlays() {
    let out = '';
    if (ui.route === 'game' && game.state.paused) {
      const start = game.state.sessionStart ? Date.parse(game.state.sessionStart) : null;
      const minutes = start ? Math.max(1, Math.round((Date.now() - start) / 60000)) : null;
      out += `
        <div class="overlay${enterOnce('pause', 'p')}">
          <div class="sheet center">
            <div class="sheet-icon">${icon('pause', { size: 34 })}</div>
            <h2>${esc(t('pause.title'))}</h2>
            <p>${esc(t('pause.body'))}</p>
            ${minutes ? `<p class="muted">${esc(t('pause.elapsed', { minutes }))}</p>` : ''}
            ${btn(t('pause.resume'), 'resume-game', { trailing: 'heart' })}
            ${btn(t('pause.quit'), 'quit', { cls: 'text', trailing: null })}
          </div>
        </div>`;
    }
    if (ui.agreement) {
      const { level, ready } = ui.agreement;
      const info = content.level(level);
      out += `
        <div class="overlay${enterOnce('agree', level)}" data-backdrop="agree-cancel">
          <div class="sheet bottom" style="${levelVars(info)}" role="dialog" aria-modal="true" aria-labelledby="agree-title">
            <div class="sheet-icon lvl">${icon(info.icon, { size: 34 })}</div>
            <h2 id="agree-title">${esc(t('agree.title'))}</h2>
            <p><strong>${esc(t('level.label', { level }))} · ${esc(tr(info.name))}</strong><br>${esc(t('agree.body', { level }))}</p>
            ${info.notice ? `<p class="notice">${icon('consent', { size: 20 })}<span>${esc(tr(info.notice))}</span></p>` : ''}
            <div class="agree-buttons">
              ${[0, 1]
                .map(
                  (i) =>
                    `<button class="agree${ready[i] ? ' on' + enterOnce('agree' + i, level) : ''}" aria-pressed="${ready[i]}" data-action="agree-player" data-player="${i}">${icon(ready[i] ? 'check' : 'heart', { size: 22 })}<span>${esc(t('agree.button', { player: player(i) }))}</span></button>`,
                )
                .join('')}
            </div>
            ${btn(t('agree.cancel'), 'agree-cancel', { cls: 'text', trailing: null })}
          </div>
        </div>`;
    }
    if (ui.dialog) {
      out += `
        <div class="overlay${enterOnce('dialog', ui.dialog.message)}" data-backdrop="dialog-cancel">
          <div class="sheet center" role="alertdialog" aria-modal="true">
            <p>${esc(ui.dialog.message)}</p>
            <div class="dialog-buttons">
              ${btn(t('common.cancel'), 'dialog-cancel', { cls: 'ghost', trailing: null })}
              ${btn(t('common.confirm'), 'dialog-confirm', { cls: 'primary danger', trailing: null })}
            </div>
          </div>
        </div>`;
    }
    if (ui.diceRules && content.dice) {
      out += `
        <div class="overlay${enterOnce('dice-rules', 'r')}" data-backdrop="dice-rules-close">
          <div class="sheet bottom" role="dialog" aria-modal="true">
            <div class="sheet-icon">${icon('dice', { size: 32 })}</div>
            <h2>${esc(t('dice.rules'))}</h2>
            <ul class="dice-rules">${content.dice.rules.map((r) => `<li>${icon('check', { size: 18 })}<span>${esc(tr(r))}</span></li>`).join('')}</ul>
            ${btn(t('common.ok'), 'dice-rules-close', { trailing: null })}
          </div>
        </div>`;
    }
    if (ui.toast) out += `<div class="toast" role="status">${esc(ui.toast)}</div>`;
    return out;
  }

  // ---------- render ----------

  function render() {
    const r = currentRoute();
    if (r !== ui.route) {
      if (ui.route) ui.prevRoute = ui.route;
      ui.route = r;
      window.scrollTo(0, 0);
    }
    if (r === 'game' && !game.inPlan && game.state.currentLevel == null) {
      location.replace('#/levels');
      return;
    }
    if ((r === 'plan' && !content.planner) || (r === 'dice' && !game.isDiceUnlocked()) || (r === 'admin' && !game.unlockAll)) {
      location.replace('#/');
      return;
    }
    const langInfo = game.config.languages.find((l) => l.code === lang());
    document.documentElement.lang = lang() === 'fr' ? 'fr' : 'aeb';
    document.documentElement.dir = langInfo?.rtl ? 'rtl' : 'ltr';

    anim.touched.clear();
    const view =
      { home: homeView, levels: levelsView, game: gameView, plan: planSetupView, dice: diceView, settings: settingsView, rules: rulesView, admin: adminView }[r] ?? homeView;
    root.innerHTML = view() + overlays();
    for (const slot of Object.keys(anim.seen)) if (!anim.touched.has(slot)) delete anim.seen[slot];
    syncTimer();
  }

  // ---------- timer ----------

  function startTimer(card) {
    stopTimer();
    const total = card.duration * 1000;
    ui.timer = { cardId: card.id, total, remaining: total, running: true, endAt: Date.now() + total, done: false };
    ui.timer.interval = setInterval(tick, 200);
  }

  function stopTimer() {
    if (ui.timer) clearInterval(ui.timer.interval);
    ui.timer = null;
  }

  function toggleTimer() {
    const tm = ui.timer;
    if (!tm || tm.done) return;
    if (tm.running) {
      tm.remaining = Math.max(0, tm.endAt - Date.now());
      tm.running = false;
      clearInterval(tm.interval);
    } else {
      tm.endAt = Date.now() + tm.remaining;
      tm.running = true;
      tm.interval = setInterval(tick, 200);
    }
    render();
  }

  function tick() {
    const tm = ui.timer;
    if (!tm || !tm.running) return;
    tm.remaining = Math.max(0, tm.endAt - Date.now());
    if (tm.remaining === 0) {
      tm.running = false;
      tm.done = true;
      clearInterval(tm.interval);
      sound('timer');
      render();
      return;
    }
    const el = root.querySelector('[data-timer]');
    if (!el) return;
    el.querySelector('.ring').setAttribute('stroke-dashoffset', String(100 - (tm.remaining / tm.total) * 100));
    el.querySelector('.timer-text').textContent = formatTime(tm.remaining);
  }

  /** Stops the timer when its card is no longer active on screen. */
  function syncTimer() {
    if (!ui.timer) return;
    const cur = game.current;
    const keepGame = ui.route === 'game' && game.phase === 'active' && cur?.kind === 'card' && cur.card.id === ui.timer.cardId;
    const ds = content.dice ? game.diceState : null;
    const keepDice = ui.route === 'dice' && ds?.downgraded && ui.timer.cardId === `dice-${ds.face}`;
    if (!keepGame && !keepDice) stopTimer();
  }

  // ---------- actions ----------

  function onLevel(n) {
    if (!game.isUnlocked(n)) {
      sound('tap');
      showToast(t('levels.locked'));
      return;
    }
    const open = () => {
      game.enterLevel(n);
      sound('card');
      go('game');
    };
    if (game.needsAgreement(n)) askAgreement(n, open);
    else open();
  }

  function onPrimary() {
    const cur = game.current;
    if (!cur) return;
    if (cur.kind === 'special') {
      game.resolveSpecial();
      sound('card');
      return;
    }
    if (game.phase === 'idle') {
      game.begin();
      if (cur.card.type === 'challenge' && cur.card.duration) {
        startTimer(cur.card);
        render();
      }
      sound('tap');
      return;
    }
    game.complete();
    afterAdvance();
  }

  function afterAdvance() {
    const finished = game.inPlan ? game.planStatus.done : game.isLevelFinished(game.state.currentLevel);
    if (finished) sound('success');
    else if (game.current?.kind === 'special') sound('special');
    else sound('card');
  }

  /** Rolls (or re-rolls), then shows a short tumbling animation before revealing the face. */
  function rollDice(doRoll) {
    if (ui.diceRolling) return;
    stopTimer();
    const face = doRoll();
    if (face == null) {
      render();
      return;
    }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      sound('special');
      render();
      return;
    }
    const n = content.dice.faces.length;
    ui.diceRolling = { shown: 1 + Math.floor(Math.random() * n) };
    sound('card');
    render();
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      const el = root.querySelector('.die span');
      if (el) el.textContent = String(1 + Math.floor(Math.random() * n));
      if (ticks >= 9) {
        clearInterval(timer);
        ui.diceRolling = null;
        sound('special');
        render();
      }
    }, 70);
  }

  const actions = {
    nav: (el) => {
      sound('tap');
      go(el.dataset.to);
    },
    lang: (el) => {
      sound('tap');
      game.setLanguage(el.dataset.lang);
    },
    resume: () => {
      game.enterLevel(game.state.currentLevel);
      sound('card');
      go('game');
    },
    level: (el) => onLevel(Number(el.dataset.level)),
    primary: onPrimary,
    skip: () => {
      game.skip();
      afterAdvance();
    },
    switch: () => {
      game.switchCard();
      sound('card');
    },
    pause: () => {
      sound('tap');
      game.pause();
    },
    'resume-game': () => {
      sound('tap');
      game.resume();
    },
    quit: () => {
      game.resume();
      go(game.inPlan ? 'home' : 'levels');
    },
    'next-level': () => {
      const next = content.nextLevel(game.state.currentLevel);
      if (next == null) return;
      const open = () => {
        game.enterLevel(next);
        sound('card');
      };
      if (game.needsAgreement(next)) askAgreement(next, open);
      else open();
    },
    replay: () => {
      const level = game.state.currentLevel;
      askAgreement(level, () => {
        game.restartLevel(level);
        sound('card');
      });
    },
    'agree-player': (el) => {
      const a = ui.agreement;
      if (!a || a.closing) return;
      const i = Number(el.dataset.player);
      a.ready[i] = !a.ready[i];
      sound('tap');
      render();
      if (a.ready.every(Boolean)) {
        a.closing = true;
        setTimeout(() => {
          ui.agreement = null;
          a.then();
        }, 450);
      }
    },
    'agree-cancel': () => {
      ui.agreement = null;
      render();
    },
    'timer-toggle': () => {
      sound('tap');
      toggleTimer();
    },
    'toggle-translation': () => game.setShowTranslation(!game.state.showTranslation),
    'toggle-sound': () => {
      game.setSound(!game.state.sound);
      sound('tap');
    },
    'back-from-settings': () => go(['home', 'levels', 'game', 'plan', 'dice'].includes(ui.prevRoute) ? ui.prevRoute : 'home'),

    // Guided evening
    'resume-plan': () => {
      game.resumePlan();
      sound('card');
      go('game');
    },
    'plan-duration': (el) => {
      ui.planChoice.duration = Number(el.dataset.v);
      sound('tap');
      render();
    },
    'plan-pace': (el) => {
      ui.planChoice.pace = el.dataset.v;
      sound('tap');
      render();
    },
    'plan-start': () => {
      game.startPlan(ui.planChoice.duration, ui.planChoice.pace);
      ui.gateReady = null;
      sound('card');
      go('game');
    },
    'gate-agree': (el) => {
      const g = ui.gateReady;
      if (!g || g.closing) return;
      const i = Number(el.dataset.player);
      g.ready[i] = !g.ready[i];
      sound('tap');
      render();
      if (g.ready.every(Boolean)) {
        g.closing = true;
        setTimeout(() => {
          ui.gateReady = null;
          game.agreeLevel();
          sound('card');
        }, 450);
      }
    },
    'gate-decline': () => {
      ui.gateReady = null;
      if (game.declineLevel() === 'ended') go('home');
      sound('tap');
    },
    'plan-dice': () => {
      ui.diceFromPlan = true;
      sound('tap');
      go('dice');
    },
    'plan-extend': () => {
      game.extendPlan();
      sound('card');
    },
    'plan-home': () => {
      game.endPlan();
      go('home');
    },

    // Spicy dice
    'open-dice': () => {
      if (!game.isDiceUnlocked()) {
        sound('tap');
        showToast(t('dice.locked', { level: content.dice.unlockAtLevel }));
        return;
      }
      ui.diceFromPlan = game.inPlan && game.current?.kind === 'dice';
      sound('tap');
      go('dice');
    },
    'dice-back': () => {
      ui.diceReady = [false, false];
      go(['home', 'levels', 'game'].includes(ui.prevRoute) ? ui.prevRoute : 'home');
    },
    'dice-back-plan': () => {
      ui.diceFromPlan = false;
      game.completeDice();
      go('game');
    },
    'dice-rules': () => {
      ui.diceRules = true;
      render();
    },
    'dice-rules-close': () => {
      ui.diceRules = false;
      render();
    },
    'dice-agree': (el) => {
      const i = Number(el.dataset.player);
      ui.diceReady[i] = !ui.diceReady[i];
      sound('tap');
      render();
      if (ui.diceReady.every(Boolean)) {
        setTimeout(() => {
          ui.diceReady = [false, false];
          game.agreeDice();
        }, 450);
      }
    },
    'dice-cat': (el) => {
      sound('tap');
      game.setDiceCategory(el.dataset.v);
    },
    'dice-diff': (el) => {
      sound('tap');
      game.setDiceMaxDifficulty(Number(el.dataset.v));
    },
    'dice-roll': () => rollDice(() => game.roll()),
    'dice-reroll': (el) => rollDice(() => game.reroll(Number(el.dataset.player))),
    'dice-downgrade': () => {
      const ds = game.diceState;
      if (ds.face == null) return;
      game.downgradeFace();
      startTimer({ id: `dice-${ds.face}`, duration: content.dice.downgradeSeconds });
      render();
    },
    'back-from-admin': () => go(ui.prevRoute === 'levels' ? 'levels' : 'settings'),
    'admin-level': (el) => {
      ui.adminLevel = el.dataset.v ? Number(el.dataset.v) : null;
      sound('tap');
      render();
      window.scrollTo(0, 0);
    },
    'admin-type': (el) => {
      ui.adminType = el.dataset.v || null;
      sound('tap');
      render();
      window.scrollTo(0, 0);
    },
    'toggle-unlock-all': () => {
      game.setUnlockAll(!game.unlockAll);
      showToast(t(game.unlockAll ? 'settings.unlockAllOn' : 'settings.unlockAllOff'));
      render();
    },
    lock: () => {
      stopTimer();
      lockNow();
    },
    reset: () => {
      ui.dialog = {
        message: t('settings.resetConfirm'),
        onConfirm: () => {
          stopTimer();
          game.reset();
          showToast(t('settings.resetDone'));
        },
      };
      render();
    },
    'dialog-cancel': () => {
      ui.dialog = null;
      render();
    },
    'dialog-confirm': () => {
      const fn = ui.dialog?.onConfirm;
      ui.dialog = null;
      fn ? fn() : render();
    },
  };

  root.addEventListener('click', (e) => {
    const backdrop = e.target.closest('[data-backdrop]');
    if (backdrop && e.target === backdrop) {
      actions[backdrop.dataset.backdrop]?.(backdrop);
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    actions[el.dataset.action]?.(el);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (ui.dialog) actions['dialog-cancel']();
    else if (ui.agreement) actions['agree-cancel']();
  });

  window.addEventListener('hashchange', render);
  game.subscribe(render);
  render();
}
