import * as E from './engine.js';
import * as store from './store.js';
import { CAP, bottle, house, milkFloat, skyBand, paintSky, delivered, resting, runLow, toppedUp, door } from './scenes.js';
import { praise, miss, levelLine, roundLine, milestone, weekLine, MOMENTS, spokenTime } from './words.js';
import { play as sound } from './sound.js';

const $ = document.getElementById('app');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const niceDate = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;

let S, core, data, cards = new Map(), library = null, groups, sources, topicName = {}, version = null, saving = true, update = null;
// cur: the question on screen. ended: how the run that has just finished went.
let cur = null, ended = null, lastUndo = null, touched = false, welcomed = null, shownDay = null, arriving = null, keep = null, lastLevel = null, changing = false, quiet = 0, streets, home = new Map(), leads = new Map();

/* ---------- start ---------- */
async function boot() {
  const loading = fetch('data/core.json').then(r => r.json());
  S = E.emptyState();
  try { await store.open(); await store.load(S); } catch { saving = false; }
  core = await loading;
  core.cards.forEach(c => cards.set(c.id, c));
  const qs = new Map(core.questions.map(q => [q.id, q]));
  groups = new Map(core.groups.map(g => [g.id, g]));
  sources = core.sources;
  core.domains.forEach(d => d.topics.forEach(([c, n]) => { topicName[c] = n; }));
  E.tidy(S.settings); E.applyMoves(S, core.moved);
  const domain = Object.fromEntries(core.domains.map(d => [d.code, d.name]));
  streets = core.streets.map((s, i) => ({ ...s, i, levels: [
    ...s.levels.map(l => ({ id: l.id, domain: l.d, cards: l.c, about: l.a, name: `${domain[l.d]} ${l.n}` })),
    { id: `check-${i + 1}`, domain: 'case', cards: s.check, about: `${s.check.length} short cases, one family`, name: s.family.names, check: true, family: s.family }] }));
  streets.forEach(s => s.check.forEach((q, i) => leads.set(q, s.family.leads[i])));
  const levels = streets.flatMap(s => s.levels);
  levels.forEach(l => l.cards.forEach(c => home.set(c, l)));
  data = {
    levels, order: levels.filter(l => !l.check).flatMap(l => l.cards), domains: core.domains, q: qs, has: id => home.has(id),
    domainOf: id => (qs.get(id)?.d || cards.get(id).d[0]).split('.')[0],
  };
  if (S.run && !E.fits(S.run, data)) S.run = null;      // an update has moved or changed what was under way; the answers are safe
  addEventListener('hashchange', render);
  document.addEventListener('touchstart', () => {}, { passive: true });      // without a touch listener, iPhones never show a button being pressed
  document.addEventListener('click', onClick);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return;
    if (cur) cur.t = performance.now();
    if (shownDay && shownDay !== E.dayKey(new Date())) { cur = null; ended = null; lastUndo = null; if (route()[0] === 'today') today(); }      // left open overnight
    checkUpdate();
  });
  render();
  $.removeAttribute('aria-busy');
  if (!saving && !installed) toast('This browser can’t save progress. Open the app from your Home Screen instead.', 8000);
  worker();
  store.protect();
}

const unsaved = new Set();                                   // answers that didn't save go in with the next save
async function persist(ids = []) {
  if (!saving) return;
  const all = [...new Set([...unsaved, ...ids])];
  try { await store.save(S, all); all.forEach(i => unsaved.delete(i)); } catch { all.forEach(i => unsaved.add(i)); toast('That didn’t save. Close the app and open it again before you carry on.', 8000); }
}

/* ---------- offline copy and updates ---------- */
async function worker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('sw.js');
    const hadOne = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if ((hadOne || update) && !reloading) { reloading = true; location.reload(); } });
    const found = w => { update = w; if (route()[0] === 'progress') render(); };
    if (reg.waiting && hadOne) {
      if (!lastUndo && !(cur && cur.done)) return reg.waiting.postMessage('use-new-version');   // nothing in hand: switch now
      found(reg.waiting);
    }
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) found(w); }); });
    worker.reg = reg;
    fetch('data/version.json').then(r => r.json()).then(v => { version = v; }).catch(() => {});
  } catch { /* the app still works online */ }
}
let checked = 0;
function checkUpdate() { if (worker.reg && Date.now() - checked > 6 * 36e5) { checked = Date.now(); worker.reg.update().catch(() => {}); } }

/* ---------- routing ---------- */
const route = () => { try { return (location.hash.replace(/^#\/?/, '') || 'today').split('/').map(decodeURIComponent); } catch { return ['today']; } };
const ICON = {
  today: '<path d="M12 3c0 0-6 7.5-6 12a6 6 0 0 0 12 0c0-4.500-6-12-6-12z"/>',
  journey: '<path d="M7 20c8 0 10-3 10-5.500S7 11 7 8.500 10 4 17 4"/><circle cx="5" cy="20" r="1.500"/><circle cx="19" cy="4" r="1.500"/>',
  browse: '<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/>',
  progress: '<path d="M5 20v-6M12 20V5M19 20v-10"/>',
};
const tabs = on => `<nav class="tabs" aria-label="Main">${[['today', 'Today'], ['journey', 'Journey'], ['browse', 'Browse'], ['progress', 'Progress']].map(([k, n]) =>
  `<a class="tab" href="#/${k}"${on === k ? ' aria-current="page"' : ''}><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>${k === 'progress' && (update || backupDue()) ? `<i class="spot"></i><span class="sr">${update ? 'Update ready.' : 'Backup due.'}</span>` : ''}</span>${n}</a>`).join('')}</nav>`;

function render() {
  const [page, a] = route();
  if (!saving && installed && ['today', 'journey', 'progress', 'level', 'moment'].includes(page)) return notLoaded();
  if (page === 'today') return today();
  scrollTo(0, 0);
  if (ended && !cur && page !== 'moment') ended = null;
  const body = { journey, moment, level: levelPage, browse, topic: topicPage, sources: disagreements, group: groupPage, card: cardPage, starred, progress: progressPage, credits, gaps }[page];
  if (!body) { location.hash = '#/today'; return; }
  const out = body(a);
  if (out !== undefined) show(out, { progress: 'progress', credits: 'progress', gaps: 'progress', journey: 'journey', level: 'journey', moment: 'today' }[page] || 'browse');
  if (page === 'journey') {
    const here = !arriving && lastLevel ? `.stop[href="#/level/${lastLevel}"]` : '.stop.now, .finish'; lastLevel = null;      // back from a level: to where you were on the map
    document.querySelector(here)?.scrollIntoView({ block: 'center' }); arrive(); keep = here;
  }
  focusOn('.page h1');
}
// Never show an empty app as if the progress had gone.
function notLoaded() {
  show('<h1>Your progress didn’t load</h1><p>It’s still on this phone. Close the app and open it again.</p><button class="btn go" data-act="reload">Try again</button><p class="muted small">You can still look things up in Browse.</p>', 'today');
}
function show(html, tab) { $.innerHTML = `<main class="page">${html}</main>${tabs(tab)}`; }

/* ---------- today ---------- */
const levelBy = id => data.levels.find(l => l.id === id);
const short = name => name.replace(/\s*\(.*\)\s*$/, '');
const mins = n => n * 13 < 90 ? 'about a minute' : `about ${Math.round(n * 13 / 60)} minutes`;
const cite = c => `${c.l}${c.c[0].p ? `, p. ${c.c[0].p}` : ''}`;
const TAG = { new: 'New', again: 'Once more', due: 'From earlier', easy: 'One you know', practice: 'Practice' };

function choose(prev) {
  const p = E.pickNext(S, data, new Date(), prev);
  cur = p ? { ...p, t: performance.now(), done: null, order: shuffle(p.id) } : null;
}
// One shape for both kinds of question. o: [text, why]; the right one is at index a.
function questionFor(id) {
  const q = data.q.get(id); if (q) return { s: q.s, o: q.o, a: q.a, topic: q.d, cards: q.c.map(c => cards.get(c)).filter(Boolean) };
  const c = cards.get(id); return { s: c.m[0], o: c.m.slice(1).map(x => [x]), a: 0, topic: c.d[0], card: c, cards: [c] };
}
// The order is set when a question is asked and kept until it is next asked, so nothing moves under your thumb.
function shuffle(id) {
  const o = questionFor(id).o.map((_, i) => i);
  for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
}

// What Today shows: the end of a run, a welcome back, a question, or a rest.
function today() {
  if (ios && !installed && !sessionStorage.getItem('skip-install')) return installPage();
  const now = new Date(); shownDay = E.dayKey(now); lastLevel = null;
  if (ended && !cur) return endView(ended);
  if (!cur && welcomed !== shownDay && E.daysAway(S, now) >= E.AWAY) return welcomeView();
  if (!cur) { E.autoStart(S, data, now); if (S.run && !S.run.knocked && familyOf(S.run)) return doorView(familyOf(S.run)); choose(); }
  return cur ? playView() : restView();
}
function next() { const prev = cur?.id; cur = null; if (!ended) choose(prev); today(); }
const familyOf = run => { const lv = run.kind === 'level' && levelBy(run.id); return lv?.check && !E.metIn(S, lv) ? lv.family : null; };

/* ----- a question ----- */
const runName = r => r.kind === 'round' ? 'Top-up round' : r.kind === 'practice' && !levelBy(r.id).check ? `Practice: ${levelBy(r.id).name}` : levelBy(r.id).name;
// The frame stays put between questions, so the float can drive and the sky can brighten.
function playView() {
  const r = S.run || cur.run, total = r.cards.length, at = S.run ? E.cleared(S) : total, d = cur.done;
  let el = $.querySelector('.playing');
  if (!el) {
    $.innerHTML = `<div class="study playing"><header>${skyBand()}<button class="round-btn" data-act="close" aria-label="Close and see my journey">✕</button><button class="round-btn undo" data-act="undo" aria-label="Undo last answer">↶</button>
      <div class="crumb"><b id="run-name"></b><span class="num" id="run-count"></span></div><div id="run-bar" class="sr" role="progressbar" aria-labelledby="run-name" aria-valuemin="0"></div></header><main class="stage" id="stage"></main><section class="sheet" id="sheet" aria-label="Answer" hidden></section></div>`;
    el = $.querySelector('.playing');
  }
  const set = (id, t) => { const e = document.getElementById(id); if (e.textContent !== t) e.textContent = t; };
  set('run-name', runName(r)); set('run-count', `${at} of ${total}`); paintSky(el.querySelector('.sky'), at / total);
  const bar = document.getElementById('run-bar'); bar.setAttribute('aria-valuemax', total); bar.setAttribute('aria-valuenow', at); bar.setAttribute('aria-valuetext', `${at} of ${total} done`);
  el.querySelector('.undo').disabled = !lastUndo;
  const stage = document.getElementById('stage'), sheet = document.getElementById('sheet'), y = stage.scrollTop;
  stage.innerHTML = questionView(); stage.scrollTop = d ? y : 0;
  sheet.hidden = !d; sheet.innerHTML = d ? sheetView() : '';
  const body = sheet.querySelector('.sheet-body');
  if (d && sheet.offsetTop - stage.offsetTop < 90 && body.scrollHeight > body.clientHeight + 1) body.insertAdjacentHTML('beforeend', `<details><summary>See the question again</summary><p>${h(questionFor(cur.id).s)}</p></details>`);      // large text or landscape
  stage.style.paddingBottom = d ? `${sheet.offsetHeight + 12}px` : '';
  if (d && !d.shown) { d.shown = true; quiet = performance.now() + 450; sheet.classList.remove('up'); void sheet.offsetWidth; sheet.classList.add('up'); }
  focusOn(d ? '.verdict' : '.lead, .named, .ask');
}
// Moves VoiceOver and keyboard focus along with the screen, but not on first opening. keep: stay on the control that was just used.
function focusOn(sel) {
  const kept = keep, f = (kept && $.querySelector(kept)) || $.querySelector(sel); keep = null;
  if (!f || !touched) return;
  if (!f.matches('a, button, input, select, [tabindex]')) f.tabIndex = -1;
  f.focus({ preventScroll: true });
}

const namedLine = c => c?.nm ? `<p class="named small">According to ${h(c.l)}${c.r ? `, ${h(c.r)}` : ''}</p>` : '';
function questionView() {
  const q = questionFor(cur.id), d = cur.done, lead = cur.why === 'new' && leads.get(cur.id);
  const opts = cur.order.map((i, n) => {
    const right = i === q.a, picked = d?.pick === i, mark = d && right ? '✓' : picked ? '✕' : 'ABCD'[n];
    return `<button class="opt${d ? right ? ' right' : picked ? ' wrong' : ' other' : ''}${picked && right ? ' pop' : ''}" ${d ? 'disabled' : `data-act="pick" data-v="${i}"`}><span class="k"${d ? ' aria-hidden="true"' : ''}>${mark}</span><span>${h(q.o[i][0])}${d && (right || picked) ? `<span class="sr"> (${right ? 'right answer' : 'your answer'})</span>` : ''}</span></button>`;
  }).join('');
  return `<div class="q${d ? '' : ' in'}">${lead ? `<p class="lead">${h(lead)}</p>` : ''}<p class="topic">${TAG[cur.why]} · ${h(!['new', 'practice'].includes(cur.why) && !lead && leads.has(cur.id) ? home.get(cur.id).name : short(topicName[q.topic]))}</p>${namedLine(q.card)}<h1 class="ask">${h(q.s)}</h1><div class="opts">${opts}</div></div>`;
}

/* ----- the answer, which slides up from the bottom ----- */
function sheetView() {
  const q = questionFor(cur.id), d = cur.done, c = q.card, star = c && `<button class="chip-btn icon-only" data-act="star" data-id="${c.id}" aria-pressed="${!!S.stars[c.id]}" aria-label="Star this card">${S.stars[c.id] ? '★' : '☆'}</button>`;
  const head = `<div class="sheet-head"><h2 class="verdict ${d.ok ? 'ok' : 'no'}"><span aria-hidden="true">${d.ok ? '✓' : '✕'}</span> ${h(d.say)}</h2>${d.ok && cur.why !== 'practice' ? '<button class="chip-btn" data-act="guessed">I guessed</button>' : ''}${star || ''}</div>`;
  const key = d.ok ? '' : `<p class="key-line"><span class="sr">The right answer: </span>${h(q.o[q.a][0])}</p>${c ? `<p class="small muted">You said: ${h(q.o[d.pick][0])}</p>` : ''}`;
  const flag = `<button class="tool" data-act="flag" data-id="${cur.id}" aria-pressed="${!!S.flags[cur.id]}"><span aria-hidden="true">${S.flags[cur.id] ? '⚑' : '⚐'}&nbsp;</span>${S.flags[cur.id] ? 'Flagged' : 'Something’s wrong'}</button>`;
  const body = c
    ? `${/^(Yes|No|Not|Wrong|Both)\b/.test(c.f) ? `<p><b>${h(c.t)}</b></p>` : ''}<p class="full">${h(c.f)}</p>${c.x ? `<p class="muted">${h(c.x)}</p>` : ''}${differ([c], !d.ok)}<p class="src">${h(cite(c))}</p><div class="tools"><a class="tool" href="#/card/${c.id}">Open card</a>${flag}</div>`
    : `<p class="full">${h(q.o[q.a][1])}</p>${d.ok ? '' : `<p><b>${h(q.o[d.pick][0])}:</b> ${h(q.o[d.pick][1])}</p>`}<details><summary>Why not the others?</summary><ul class="pos">${cur.order.filter(i => i !== q.a && i !== d.pick).map(i => `<li><b>${h(q.o[i][0])}</b>${h(q.o[i][1])}</li>`).join('')}</ul></details>${differ(q.cards, !d.ok)}${q.cards.map(x => `<p class="src"><a href="#/card/${x.id}">${h(x.t)}</a><br>${h(cite(x))}</p>`).join('')}<div class="tools">${flag}</div>`;
  return `<div class="sheet-body" tabindex="-1">${head}${key}${body}</div><div class="sheet-dock"><button class="btn go" data-act="next">${ended ? 'Finish' : 'Next'}</button></div>`;
}
// One line by default; opens by itself after a wrong answer.
function differ(cs, open) {
  const ids = [...new Set(cs.flatMap(c => c?.cg || []))].filter(id => groups.has(id));
  if (ids.length) return ids.slice(0, 2).map(id => { const g = groups.get(id); return `<details class="differ"${open ? ' open' : ''}><summary><span class="bang" aria-hidden="true">!</span><span>Sources differ: ${h(g.t)}</span></summary>${panel(g)}</details>`; }).join('');
  const note = cs.find(c => c?.w);
  return note ? `<details class="differ"${open ? ' open' : ''}><summary><span class="bang" aria-hidden="true">!</span><span>Sources differ</span></summary><p>${h(note.w)}</p></details>` : '';
}
const ROLE = { default: 'Exam default', scored: 'Agrees or adds to it', alternative: 'Another view', historical: 'Used to be advised' };
const panel = g => `<ul class="pos">${g.p.map(([s, says, role]) => `<li><b>${h(s)}</b>${role === 'contested' ? '' : ` <em>${ROLE[role]}</em><br>`}${h(says)}</li>`).join('')}</ul><p class="small"><b>Why they differ:</b> ${h(g.why)}</p><p class="small" style="margin:8px 0 12px"><b>For the exam:</b> ${h(g.tip)}</p>`;
const tools = id => `<div class="tools">${cards.has(id) ? `<button class="tool" data-act="star" data-id="${id}" aria-pressed="${!!S.stars[id]}">${S.stars[id] ? '★ Starred' : '☆ Star'}</button>` : ''}<button class="tool" data-act="flag" data-id="${id}" aria-pressed="${!!S.flags[id]}"><span aria-hidden="true">${S.flags[id] ? '⚑' : '⚐'}&nbsp;</span>${S.flags[id] ? 'Flagged' : 'Something’s wrong'}</button></div>`;

/* ----- endings, rests and welcomes: a picture above, a few words below ----- */
const speaker = on => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z"/>${on ? '<path d="M15.500 9a4.500 4.500 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>' : '<path d="m15.500 9.500 5 5m0-5-5 5"/>'}</svg>`;
function picture(scene, pane, { tab = '', undo = false, over = '' } = {}) {
  quiet = performance.now() + 350;
  $.innerHTML = `<div class="study pictured${tab ? '' : ' full'}${over ? ' noted' : ''}">${undo && lastUndo ? '<button class="round-btn undo" data-act="undo" aria-label="Undo last answer">↶</button>' : ''}${undo ? `<button class="round-btn sound" data-act="sound" aria-pressed="${!!S.sound}" aria-label="Sounds">${speaker(S.sound)}</button>` : ''}${scene}<main class="${over ? 'noted-main' : 'pane'}">${over ? `${over}<div class="pane">${pane}</div>` : pane}</main></div>${tab ? tabs(tab) : ''}`;
  focusOn('.letter, .pane h1');
}
function weekDots() {
  const w = E.week(S, new Date()), n = w.filter(d => d.done).length;
  return [`<div class="week" role="img" aria-label="${plural(n, 'study day')} this week">${w.map((d, i) => `<div>${'MTWTFSS'[i]}<div class="dot${d.done ? ' done' : ''}${d.today ? ' now' : ''}">${d.done ? '✓' : ''}</div></div>`).join('')}</div>`, n, weekLine(w, S.settings.daysPerWeek)];
}
const weeks = () => Object.keys(S.weeks).length;
const weekBlock = hit => { const [dots, , line] = weekDots(); return `${hit ? dots.replace('class="week"', 'class="week hit"') : dots}${hit ? `<p class="small"><b>That’s your week done.</b> ${weeks() === 1 ? 'Your first full week.' : `${weeks()} full weeks so far.`}</p>` : line ? `<p class="small muted">${line}</p>` : ''}`; };
const btn = (act, label, sub, main = true, extra = '') => `<button class="${main ? 'btn go' : 'link'}" data-act="${act}"${extra}>${h(label)}${sub ? `<small>${h(sub)}</small>` : ''}</button>`;
const topUp = main => { const r = E.roundsToday(S, data, new Date()), due = dueNow(), n = due <= E.ROUND + 3 ? due : E.ROUND; return btn('topup', `Top up ${n}`, `${mins(n)}${!main || !E.today(S, new Date()).levels ? '' : r.left > 1 ? ` · ${r.left} rounds to go today` : r.left === 1 ? ' · last round today' : ''}`, main); };
// A family is visited, not played.
const playBtn = (nx, main) => btn('play', nx.check ? `Visit ${nx.name}` : main ? `Play ${nx.name.replace(/ (\d+)$/, '\u00a0$1')}` : 'Play the next level now', main && !nx.check ? nx.about.split('; ')[0] : '', main);
const lower = t => t.replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase());
const nextUp = nx => nx.check ? `Next up: a visit to ${nx.name}.` : `Next up: ${nx.name}, ${lower(nx.about.split('; ')[0])}.`;
const dueNow = () => E.dueList(S, new Date(), data.has).length;

function endView(e) {
  const now = new Date(), lv = e.level, rounds = E.roundsToday(S, data, now), nx = E.nextLevel(S, data), levelDue = E.levelDue(S, data, now);
  const chips = [e.back && `↻ ${plural(e.back, 'old miss', 'old misses')} now right`, e.milestone && `${e.milestone.toLocaleString('en-GB')} cards met`].filter(Boolean);
  let title, line, scene, over = '', onward = null;
  if (e.kind === 'level' && lv.check && e.of) {
    const street = streets.find(s => s.levels.includes(lv)), whole = street.levels.every(l => E.isDone(S, l));
    scene = door(street.i, lv.family.door); over = letter(lv.family);
    title = whole ? `${street.name} complete` : `You helped ${lv.name}`; onward = whole && nx && streets.find(s => s.levels.includes(nx));
    line = `${levelLine({ ...e, best: false }, '', 'cases')}${onward ? ` Next stop: ${onward.name}.` : ''}`;
  } else if (e.kind === 'level') {
    const street = streets.find(s => s.levels.includes(lv)), n = street.levels.filter(l => E.isDone(S, l)).length, whole = n === street.levels.length; onward = whole && nx && streets.find(s => s.levels.includes(nx));      // whole: the family was visited early
    scene = delivered(CAP[lv.domain]); title = `${lv.name} delivered`; line = `${e.of ? levelLine(e, subjectOf(lv)) : ''}${onward ? ` Next stop: ${onward.name}.` : ''}`;
    chips.push(whole ? `${street.name} complete` : `${street.name}: ${n} of ${street.levels.length}`);
  } else if (e.kind === 'practice') { scene = lv.check ? door(streets.find(s => s.levels.includes(lv)).i, lv.family.door) : toppedUp(now.getHours()); title = lv.check ? `Another visit to ${lv.name}` : `${lv.name}, practised`; line = roundLine({ ...e, gap: 0 }); }
  else { scene = toppedUp(now.getHours()); title = rounds.left || levelDue ? 'Topped up' : 'All done for today'; line = roundLine(e); }
  // Asked once, at the end of one level. After that it lives in Progress.
  const ask = !S.plan && e.kind === 'level' && !lv.check && (!S.asked || S.asked === lv.id) ? '<a class="nudge" href="#/moment"><span class="grow"><b>When will you usually play?</b><br>People who pick a moment are more likely to stick with it.</span><span aria-hidden="true">›</span></a>' : '';
  if (ask && !S.asked) { S.asked = lv.id; persist(); }
  const main = onward ? `<a class="btn go" href="#/journey">On to ${h(onward.name)}</a>` : levelDue ? playBtn(nx, true) : rounds.left ? topUp(true) : '<a class="btn go" href="#/journey">See my journey</a>';
  const other = onward && rounds.left ? topUp(false) : levelDue || rounds.left ? btn('rest', 'Done for today', '', false) : nx && !onward ? playBtn(nx, false) : '';
  picture(scene, `<h1>${h(title)}</h1><p class="muted">${h(line)}</p>${chips.length ? `<p class="chips">${chips.map(c => `<span>${h(c)}</span>`).join('')}</p>` : ''}${weekBlock(e.week)}${ask}<div class="acts">${main}${other}</div>`, { undo: true, over });
}
const letter = (f, head = '<h2 class="sr">Their note</h2>') => `<div class="letter">${head}<p>${h(f.note)}</p><p class="from">${h(f.from)} x</p></div>`;
const subjectOf = lv => core.domains.find(d => d.code === lv.domain)?.name || '';

const caseMins = n => Math.round(n * .7);
function doorView(f) {
  const street = streets.find(s => s.family === f), n = street.check.length;
  picture(door(street.i, f.door), `<p class="small muted">${h(f.door)} ${h(street.name)}</p><h1>${h(f.names)}</h1><p>${h(f.intro)}</p><div class="acts">${btn('knock', 'Knock', `${n} short cases, about ${caseMins(n)} minutes`)}<a class="link mid" href="#/journey">See my journey</a></div>`);
}
function welcomeView() {
  const now = new Date(), p = E.progress(S, data, now), due = dueNow(), n = due <= E.ROUND + 3 ? due : E.ROUND;
  picture(runLow(now.getHours()), `<h1>Good to have you back</h1><p>${due ? 'A few bottles have run low while you were away. That’s normal, and relearning is usually quicker than learning.' : 'Nothing needs topping up yet, so you can go straight on.'}</p><p class="small muted">You’d still remember about ${Math.round(p.recall).toLocaleString('en-GB')} of your ${plural(p.seen, 'card')}.</p><div class="acts">${due ? btn('topup', `Top up ${n}`, `${mins(n)}, starting with ones you’re likely to know`) : btn('onward', 'Carry on')}<a class="link mid" href="#/journey">See my journey</a></div>`);
}
function restView() {
  const now = new Date(), nx = E.nextLevel(S, data), rounds = E.roundsToday(S, data, now), due = dueNow(), t = E.today(S, now), m = MOMENTS.find(x => x[0] === S.plan?.id);
  const full = !rounds.left && !E.levelDue(S, data, now) && (t.levels || !nx || t.rounds), g = [...groups.values()][((S.reads + Math.floor(E.parseDay(shownDay) / 864e5)) * 29) % groups.size];
  const line = nx ? nextUp(nx) : 'You’ve delivered every level. Top-ups keep coming until the exam.';
  picture(resting(now.getHours()), `<h1>${full ? 'All done for today' : 'Done for today'}</h1><p>See you tomorrow${m ? `, ${h(m[2])}` : ''}. <span class="muted">${h(line)}</span></p>${weekBlock()}
    <div class="acts">${due ? topUp(false) : ''}${nx ? playBtn(nx, false) : ''}</div>
    <a class="nudge" href="#/group/${g.id}" data-extra="1"><span class="bang" aria-hidden="true">!</span><span class="grow"><small>A quick read, if you’d like one</small><br>${h(g.q)}</span><span aria-hidden="true">›</span></a>`, { tab: 'today' });
}

/* ----- picking a moment ----- */
const siri = () => `“Remind me every day at ${spokenTime(S.plan.time)} to do my milk round.”`;
function moment() {
  const p = S.plan, m = MOMENTS.find(x => x[0] === p?.id), list = !m || changing; changing = false;
  return `<button class="back" data-act="back">‹ Back</button><h1>When will you usually play?</h1><p class="muted">Tie it to something you already do. For many people that becomes a habit after two months or so, though it can take longer.</p>
    ${list ? `<div class="moments" role="group" aria-label="Moments">${MOMENTS.map(([id, label]) => `<button data-act="moment" data-id="${id}" aria-pressed="${p?.id === id}">${h(label)}</button>`).join('')}</div>` : ''}
    ${m && !list ? `<div class="box" id="plan"><p><b>${h(m[1])}, I’ll play one level and top up.</b></p>${S.settings.daysPerWeek < 7 ? '<p class="small muted">If the day goes astray, you have days off to use.</p>' : ''}<button class="link" data-act="change" style="justify-self:start;padding:0">Change the moment</button><div class="field"><label for="s-time">Roughly when is that?</label><input id="s-time" type="time" data-plan="time" value="${h(p.time)}"></div>
      <p>Want a nudge while it becomes a habit? Say to Siri:</p><p class="say">${siri()}</p><p class="small muted">One reminder at your own time helps. Once you’re going without it, turn it off.</p></div><a class="btn go mid" href="#/today">Done</a>` : ''}`;
}

/* ---------- journey ---------- */
const SWAY = [64, 78, 64, 36, 22, 36];
function journey() {
  const now = new Date(), going = S.run?.kind === 'level' ? levelBy(S.run.id) : E.nextLevel(S, data);
  const big = Math.max(1, parseFloat(getComputedStyle(document.documentElement).fontSize) / 17), tight = big * 360 / Math.min(innerWidth, 560) > 1.1 ? 1.22 : 1, STEP = Math.round(104 * big * tight), HEAD = Math.round(108 * big * tight);   // room for larger text
  let k = 0, ahead = 0, before = null, above = 0;
  const parts = streets.map(s => {
    const spots = s.levels.map((lv, i) => ({ lv, x: SWAY[k++ % 6], y: HEAD + STEP * i + 44 })), height = HEAD + STEP * s.levels.length + 8;
    const pts = [[50, 0], ...spots.map(p => [p.x, p.y]), [50, height]];
    const road = pts.slice(1).reduce((d, [x, y], i) => { const [a, b] = pts[i], m = (b + y) / 2; return `${d}C${a} ${m} ${x} ${m} ${x} ${y}`; }, `M${pts[0]}`);
    const done = s.levels.filter(l => E.isDone(S, l)).length; ahead += s.levels.length - done;
    let van = ''; if (before) before = { ...before, y: before.y - above, across: true }; above = height;      // the float can drive in from the street above
    const stops = spots.map(({ lv, x, y }) => {
      const full = E.levelRecall(S, lv, now), n = E.metIn(S, lv), whole = n === lv.cards.length, on = going?.id === lv.id;
      const line = `${lv.about.split('; ')[0]}${whole ? `\u00a0· ${Math.round(100 * full)}%`.replace(' ', '\u00a0') : n ? ` · ${n} of ${lv.cards.length}` : ''}`, mid = before && !before.across ? before.x * .42 + x * .58 : 50;
      if (on) van = milkFloat(`mapvan${before && !before.across && x < before.x ? ' left' : ''}`).replace('<svg ', `<svg style="left:calc(${mid}% - 24px);top:${y - 72}px" data-from="${before ? `${before.id}|${before.x}|${before.y}` : ''}" `);
      before = { id: lv.id, x, y };
      return `<a class="stop${on ? ' now' : ''}${whole ? ' whole' : ''}${x > 50 ? ' flip' : ''}" href="#/level/${lv.id}" style="top:${y - 44}px;${x > 50 ? `right:calc(${100 - x}% - 32px);left:10px` : `left:calc(${x}% - 32px);right:10px`}"${on ? ' aria-current="step"' : ''}><span class="step">${lv.check ? house(whole) : bottle(full, CAP[lv.domain])}</span><span class="lab">${on ? '<em>You’re here</em>' : ''}<b>${h(lv.name.replace(/ (\d+)$/, '\u00a0$1'))}</b><small>${h(line)}</small></span></a>`;
    }).join('');
    const when = done === s.levels.length ? 'All delivered' : `${done} of ${s.levels.length} delivered · finish about ${niceDate(E.dateAfter(S, ahead, now))}`;
    return `<section class="street" style="height:${height}px" aria-label="${h(s.name)}"><svg class="road" viewBox="0 0 100 ${height}" preserveAspectRatio="none" aria-hidden="true"><path d="${road}"/><path class="line" d="${road}"/></svg><div class="sign"><h2>${h(s.name)}<i aria-hidden="true">MR${s.i + 1}</i></h2><p class="when small">${when}</p></div>${stops}${van}</section>`;
  }).join('');
  const p = E.progress(S, data, now);
  return `<div><h1>My journey</h1><p class="muted">${p.levelsDone} of ${data.levels.length} levels delivered. A bottle’s milk, and the %, show how much of that level you’d remember today.</p></div>
    <div class="map">${parts}<div class="finish" tabindex="-1"><span aria-hidden="true">🏁</span><b>Exam window opens ${niceDate(E.parseDay(S.settings.exam))}</b>${E.daysToExam(S, now) > 0 ? `<span class="muted small">${plural(E.daysToExam(S, now), 'day')} to go</span>` : ''}</div></div>`;
}
// After a level, the float drives on from the stop you've just left.
function arrive() {
  const van = document.querySelector('.mapvan'), from = van?.dataset.from?.split('|'), was = arriving; arriving = null; if (!was || from?.[0] !== was) return;
  const left = van.style.left, top = van.style.top;
  van.style.transition = 'none'; van.style.left = `calc(${from[1]}% - 24px)`; van.style.top = `${from[2] - 72}px`; van.getBoundingClientRect();
  van.style.transition = ''; van.style.left = left; van.style.top = top;
}
function levelPage(id) {
  const lv = levelBy(id); if (!lv) { location.hash = '#/journey'; return; }
  const n = E.metIn(S, lv), whole = n === lv.cards.length, full = Math.round(100 * E.levelRecall(S, lv, new Date())); lastLevel = id;
  const head = `<a class="back" href="#/journey">‹ My journey</a>
    <div class="box"><div class="won">${lv.check ? house(whole) : bottle(full / 100, CAP[lv.domain])}<div><h1>${h(lv.name)}</h1><p class="muted">${h(lv.about)}</p></div></div>${lv.check && !whole ? `<p>${h(lv.family.intro)}</p>${streets.find(s => s.levels.includes(lv)).levels.every(l => l.check || E.isDone(S, l)) ? '' : '<p class="small muted">Their cases use what you learn on this street, so they’re best left until last.</p>'}` : ''}
    <p>${whole ? `Done. You’d remember about ${full}% of it today.` : `${plural(lv.cards.length, 'question')}, about ${lv.check ? caseMins(lv.cards.length) : Math.max(2, Math.round(lv.cards.length * .55))} minutes.${n ? ` You’ve met ${n} already.` : ''}`}</p>
    ${whole ? `<button class="btn go" data-act="practise" data-id="${lv.id}">${lv.check ? 'Visit again' : 'Practise it again'}</button>` : `<button class="btn go" data-act="start" data-id="${lv.id}">${n ? 'Carry on' : lv.check ? 'Visit' : 'Start'}</button>`}</div>`;
  if (lv.check) return `${head}${whole ? `<h2>Their note</h2>${letter(lv.family, '')}<h2>The cases</h2><ul class="list">${lv.cards.map(c => `<li><div class="row"><span class="grow">${h(data.q.get(c).s)}</span></div></li>`).join('')}</ul>` : ''}`;
  return `${head}<h2>What’s in it</h2><ul class="list">${lv.cards.map(c => { const seen = S.items[c]?.c; return `<li>${seen ? `<a class="row" href="#/card/${c}">` : '<div class="row">'}<span class="grow">${h(cards.get(c).t)}</span><span class="end">${seen ? '✓<span class="sr"> met</span>' : ''}</span>${seen ? '</a>' : '</div>'}</li>`; }).join('')}</ul>`;
}

const backupAge = () => S.lastBackup ? Math.floor((Date.now() - Date.parse(S.lastBackup)) / 864e5) : Infinity;
const backupDue = () => backupAge() >= 7 && Object.keys(S.items).length >= 20;

/* ---------- browse ---------- */
const SAME = [['dummy', 'dummies', 'pacifier'], ['pethidine', 'meperidine'], ['paracetamol', 'acetaminophen'], ['nappy', 'nappies', 'diaper'], ['kmc', 'kangaroo'], ['tongue-tie', 'tongue tie', 'ankyloglossia'], ['ssri', 'antidepressant', 'sertraline'], ['thrush', 'candida', 'candidiasis'], ['caesarean', 'cesarean', 'c-section'], ['oversupply', 'hyperlactation'], ['weaning', 'complementary food', 'solids'], ['jaundice', 'bilirubin', 'hyperbilirubinaemia'], ['hypoglycaemia', 'hypoglycemia', 'low glucose'], ['bfi', 'bfhi', 'baby-friendly', 'baby friendly'], ['skin-to-skin', 'skin to skin'], ['galactagogue', 'galactogogue'], ['breast pump', 'pumping', 'expressing', 'express'], ['tb', 'tuberculosis'], ['pill', 'contracepti'], ['low supply', 'insufficient milk', 'not enough milk'], ['co-sleeping', 'bedsharing', 'bed sharing'], ['adrenaline', 'epinephrine'], ['salbutamol', 'albuterol'], ['co-trimoxazole', 'trimethoprim'], ['carbimazole', 'methimazole', 'thiamazole'], ['nipple shield', 'nipple-shield'], ['cleft', 'palate'], ['depression', 'postnatal depression', 'pnd']];
let query = '', limit = 40;
async function needLibrary() {
  if (!library) library = fetch('data/library.json').then(r => r.json()).then(l => { l.cards.forEach(c => cards.set(c.id, c)); cards.forEach(c => { c.ti = c.t.toLowerCase(); c.hay = `${c.t} ${c.f} ${c.g.join(' ')} ${c.l} ${c.x || ''}`.toLowerCase(); }); return true; });
  return library;
}
const ready = () => [...cards.values()].some(c => !c.hay) || !library;
function find(text) {
  const words = text.toLowerCase().trim().split(/\s+/).filter(Boolean), phrase = words.join(' ');
  const same = w => (SAME.find(g => g.includes(w)) || [w]);
  const terms = SAME.some(g => g.includes(phrase)) ? [same(phrase)] : words.map(same);
  const out = [];
  for (const c of cards.values()) {
    if (!terms.every(t => t.some(w => c.hay.includes(w)))) continue;
    const inTitle = terms.filter(t => t.some(w => c.ti.includes(w))).length;
    out.push([-(inTitle * 4 + (c.ti.includes(phrase) ? 3 : 0) + (c.r ? 0 : 1)), c]);
  }
  return out.sort((a, b) => a[0] - b[0]).map(x => x[1]);
}
const cardRow = c => `<li><a class="row" href="#/card/${c.id}"><span class="grow">${h(c.t)}<br><span class="muted small">${h(c.l)}${c.r ? ` · ${h(c.r)}` : ''}</span></span>${c.cg || c.w ? '<span class="bang" role="img" aria-label="Sources differ">!</span>' : ''}${S.stars[c.id] ? '<span role="img" aria-label="Starred">★</span>' : ''}</a></li>`;
const cardList = list => list.length ? `<ul class="list">${list.slice(0, limit).map(cardRow).join('')}</ul>${list.length > limit ? `<button class="btn" data-act="longer">Show more (${plural(list.length - limit, 'card')})</button>` : ''}` : '';
const waitFor = again => { needLibrary().then(() => { if (location.hash === waitFor.at) again(); }).catch(() => show('<p class="note">The full card library hasn’t downloaded yet. Connect once, then it works offline.</p>', 'browse')); waitFor.at = location.hash; show('<p class="muted">Loading cards…</p>', 'browse'); };

function results() {
  const list = find(query);
  return list.length ? `<p class="muted small" aria-live="polite">${plural(list.length, 'card')}</p>${cardList(list)}` : `<p class="note" aria-live="polite">No cards match “${h(query)}”. Try fewer words, or a drug’s UK name.</p>`;
}
function browse() {
  if (ready()) return waitFor(render);
  const count = {}; cards.forEach(c => { const k = c.d[0].split('.')[0]; count[k] = (count[k] || 0) + 1; });
  const stars = Object.keys(S.stars).length;
  return `<h1>Browse</h1><label class="sr" for="find">Search all cards</label><input class="search" id="find" type="search" enterkeyhint="search" autocomplete="off" placeholder="Search ${plural(cards.size, 'card')}" value="${h(query)}">
    <div id="out" class="prose">${query ? results() : `<ul class="list"><li><a class="row" href="#/sources"><span class="bang" aria-hidden="true">!</span><span class="grow">Where sources disagree</span><span class="end">${groups.size}</span></a></li>
      <li><a class="row" href="#/starred"><span aria-hidden="true">★</span><span class="grow">Starred</span><span class="end">${stars}</span></a></li></ul>
      <h2>By exam discipline</h2><ul class="list">${core.domains.map(d => `<li><a class="row" href="#/topic/${d.code}"><span class="grow">${h(d.name)}</span><span class="end">${count[d.code] || 0} ›</span></a></li>`).join('')}</ul>`}</div>`;
}
function topicPage(code) {
  if (ready()) return waitFor(render);
  if (code.includes('.')) {
    const list = [...cards.values()].filter(c => c.d.includes(code)).sort((a, b) => !!a.r - !!b.r);
    return `<a class="back" href="#/topic/${code.split('.')[0]}">‹ Back</a><h1>${h(topicName[code])}</h1>${cardList(list) || '<p class="note">No cards cover this topic yet. Read it in a textbook.</p>'}`;
  }
  const d = core.domains.find(x => x.code === code); if (!d) { location.hash = '#/browse'; return; }
  const n = {}; cards.forEach(c => c.d.forEach(t => { n[t] = (n[t] || 0) + 1; }));
  return `<a class="back" href="#/browse">‹ Browse</a><h1>${h(d.name)}</h1><p class="muted">${d.items} of 175 exam questions</p><ul class="list">${d.topics.map(([c, name]) => `<li><a class="row" href="#/topic/${c}"><span class="grow">${h(name)}</span><span class="end">${n[c] || 0} ›</span></a></li>`).join('')}</ul>`;
}
function starred() {
  if (ready()) return waitFor(render);
  return `<a class="back" href="#/browse">‹ Browse</a><h1>Starred</h1>${cardList(Object.keys(S.stars).map(id => cards.get(id)).filter(Boolean)) || '<p class="note">Star a card while you study and it appears here.</p>'}`;
}
const STATUS = { contested: ['No agreed answer', 'Questions on these always name the source.'], 'rule-decided': ['One answer for the exam', 'Sources differ, but one takes priority.'], explained: ['Only looks like a clash', 'The figures answer different questions.'] };
function disagreements() {
  return `<a class="back" href="#/browse">‹ Browse</a><h1>Where sources disagree</h1>${Object.entries(STATUS).map(([k, [t, sub]]) => { const l = [...groups.values()].filter(g => g.st === k); return `<section class="prose"><div><h2>${t} (${l.length})</h2><p class="muted small">${sub}</p></div><ul class="list">${l.map(g => `<li><a class="row" href="#/group/${g.id}"><span class="grow">${h(g.t)}</span><span class="end">›</span></a></li>`).join('')}</ul></section>`; }).join('')}`;
}
function groupPage(id) {
  const g = groups.get(id); if (!g) { location.hash = '#/sources'; return; }
  if (ready()) return waitFor(render);
  return `<a class="back" href="#/sources">‹ All disagreements</a><p class="muted small">${STATUS[g.st][0]}</p><h1>${h(g.q)}</h1><div class="box">${panel(g)}</div><h2>Cards</h2>${cardList([...new Set(g.p.flatMap(p => p[3]))].map(i => cards.get(i)).filter(Boolean))}`;
}
function cardPage(id) {
  const c = cards.get(id); if (!c) return ready() ? waitFor(render) : '<p class="note">That card no longer exists.</p>';
  const notes = [...new Set(c.c.map(x => sources[x.s]?.c).filter(Boolean))];
  return `<button class="back" data-act="back">‹ Back</button><div class="box"><div class="over" style="margin:0"><span>${h(topicName[c.d[0]])}</span>${c.r ? `<span class="tag">${h(c.r)} only</span>` : ''}${c.sc === 'historical' ? '<span class="tag">Superseded</span>' : ''}</div><h1>${h(c.t)}</h1><p>${h(c.f)}</p>${c.x ? `<p class="muted">${h(c.x)}</p>` : ''}
    ${c.n ? `<ul class="pos">${c.n.map(([v, m]) => `<li><b class="num">${h(v)}</b>${h(m)}</li>`).join('')}</ul>` : ''}${differ([c], true)}${c.cg && c.w ? `<p class="small">${h(c.w)}</p>` : ''}</div>
    <div class="box"><h2>Source</h2>${c.c.map(x => { const s = sources[x.s]; const lm = x.s.startsWith('lactmed:') ? x.s.slice(8) : null; return `<p class="small">${lm ? `LactMed (US National Library of Medicine), public domain. <a href="https://www.ncbi.nlm.nih.gov/books/NBK501922/" target="_blank" rel="noopener">Look up the current record</a>` : `<a href="${h(s?.u)}" target="_blank" rel="noopener">${h(s?.t)}</a>`}${x.p ? `, page ${h(x.p)}` : ''}${x.n ? `. ${h(x.n)}` : ''}</p>`; }).join('')}
    ${notes.map(n => `<p class="small muted">${h(n)}</p>`).join('')}${c.sn ? `<p class="small muted">${h(c.sn)}</p>` : ''}<p class="small muted">Study only. Don’t use this card for patient care.</p>${tools(c.id)}</div>`;
}

/* ---------- progress ---------- */
const optionList = (vals, now, label = v => v) => vals.map(v => `<option value="${v}"${v === now ? ' selected' : ''}>${label(v)}</option>`).join('');
function progressPage() {
  const now = new Date(), p = E.progress(S, data, now), left = E.daysToExam(S, now), [dots, , line] = weekDots(), turned = E.turnedRound(S), pc = (a, b) => `${b ? 100 * a / b : 0}%`;
  const flagged = Object.keys(S.flags).length, gain = gains(p);
  return `<h1>Progress</h1>${update ? '<div class="note"><p><b>A new version is ready.</b> Your progress is kept.</p><button class="link" data-act="update" style="padding-left:0">Update now</button></div>' : ''}
  <div class="box">${left > 0 ? `<p id="exam-line"><span class="big">${left}</span> ${left === 1 ? 'day' : 'days'} to the exam window, which opens ${niceDate(E.parseDay(S.settings.exam))}</p>` : '<p id="exam-line"><b>Your exam window has opened.</b> Good luck.</p>'}${dots}<p class="small muted">${line}${weeks() ? ` ${plural(weeks(), 'full week')} so far.` : ''} A level or a round of ten counts as a day.</p></div>
  <div class="box"><h2>Getting better</h2>${chart()}${turned ? `<p><b>${plural(turned, 'card')}</b> you once missed, you’ve since got right on a later day.</p>` : '<p class="small muted">Cards you miss, then get right on a later day, will be counted here.</p>'}</div>
  <div class="box"><h2>Covered and remembered</h2><p>You’ve met <b>${plural(p.seen, 'card')}</b> of ${p.total.toLocaleString('en-GB')}. You’d remember about <b>${Math.round(p.recall).toLocaleString('en-GB')}</b> of them today.</p>
    <p class="small muted" id="pace-line">${p.levelsLeft === 0 ? 'Every level is delivered. Now it’s about keeping them.' : p.onTrack ? `${plural(p.levelsLeft, 'level')} to go. At this pace you’ll finish about ${niceDate(p.finish)}.${p.needPerWeek <= S.settings.daysPerWeek ? ' One level a day, plus the top-ups it offers, is enough.' : ''}` : `${plural(p.levelsLeft, 'level')} to go.${left > 0 ? ` To finish in time for the exam, aim for about ${p.needPerWeek} a week.` : ''}`}</p>
    <div class="key"><span class="c">Covered</span><span>Remembered</span></div>
    ${p.domains.map(d => `<div><div class="field" style="min-height:28px;flex-wrap:wrap;gap:0 12px"><span>${h(d.name)}</span><span class="small muted">${gain[d.code] > 0 ? `<b class="gain">+${gain[d.code]} this week</b> · ` : ''}${Math.round(100 * d.items / 175)}% of exam</span></div><div class="meter" aria-hidden="true"><i style="width:${pc(d.seen, d.total)}"></i><i style="width:${pc(d.recall, d.total)}"></i></div><p class="small muted">${d.seen} of ${d.total} covered${d.seen ? `, about ${Math.round(d.recall)} remembered` : ''}</p></div>`).join('')}
    <p class="small muted">This shows what you’ve learned here. It can’t tell you whether you’d pass.</p>
    <a class="row" style="padding:0" href="#/gaps"><span class="grow">Topics these cards barely cover</span><span class="end">${core.thin.length} ›</span></a></div>
  <div class="box"><h2>Backup</h2><p>${S.lastBackup ? `Last backed up ${backupAge() === 0 ? 'today' : `${plural(backupAge(), 'day')} ago`}.` : '<b>Not backed up yet.</b>'} Your progress is only on this phone, so save a copy each week.</p>
    <button class="btn go" data-act="backup">Back up now</button><button class="link" data-act="restore">Restore from a backup</button><input type="file" id="file" accept=".json,.txt,application/json,text/plain" hidden></div>
  ${flagged ? `<div class="box"><h2>Flagged</h2><p>${plural(flagged, 'item')} to check.</p><button class="btn" data-act="sendflags">Share the list</button><button class="link" data-act="clearflags">Clear the list</button></div>` : ''}
  <div class="box"><h2>Settings</h2>
    <div class="field"><label for="s-lev">Levels a day</label><select id="s-lev" data-set="levels">${optionList([1, 2, 3], S.settings.levels)}</select></div>
    <div class="field"><label for="s-days">Days off a week</label><select id="s-days" data-set="daysPerWeek">${optionList([7, 6, 5, 4, 3], S.settings.daysPerWeek, v => 7 - v)}</select></div>
    <div class="field"><label for="s-sound">Sounds</label><select id="s-sound" data-sound="1">${optionList(['Off', 'On'], S.sound ? 'On' : 'Off')}</select></div>${S.sound ? '<p class="small muted">Silent mode mutes these.</p>' : ''}
    <div class="field"><label for="s-exam">Exam date</label><input id="s-exam" type="date" data-set="exam" value="${S.settings.exam}" min="2027-01-01" max="2029-12-31"></div>
    <a class="row" style="padding:0" href="#/moment"><span class="grow">When you usually play</span><span class="end">${h(MOMENTS.find(m => m[0] === S.plan?.id)?.[1] || 'Choose')} ›</span></a></div>
  <a class="back" href="#/credits">Sources, credits and disclaimer ›</a><p class="small muted">${version ? `Version ${h(version.version)}` : ''}</p>`;
}
// How many more cards in each subject you'd remember than a week ago.
function gains(p) {
  const now = E.parseDay(E.dayKey(new Date())), old = Object.keys(S.days).filter(k => S.days[k].by && now - E.parseDay(k) >= 6.5 * 864e5).sort().pop();
  return Object.fromEntries(p.domains.map(d => [d.code, old ? Math.round(d.recall) - (S.days[old].by[d.code] || 0) : 0]));
}
// One line: cards you'd remember at the end of each study day. Tap it to read a day; the table has the same numbers.
const points = () => Object.entries(S.days).filter(([, d]) => d.known !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([k, d]) => ({ k, t: E.parseDay(k).getTime(), v: d.known }));
const shortDate = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
function chart() {
  const pts = points(); if (pts.length < 3) return '<p class="muted">After three study days, a line here shows how many cards you’d remember.</p>';
  const big = Math.max(1, Math.min(1.7, parseFloat(getComputedStyle(document.documentElement).fontSize) / 17)), W = Math.round(Math.min(616, innerWidth - 64) / big), H = 132, L = 34, R = 44, T = 12, B = 22, t0 = pts[0].t, t1 = pts.at(-1).t, top = Math.max(...pts.map(p => p.v)), step = [5, 10, 20, 25, 50, 100, 200, 250, 500].find(s => top / s <= 3) || 500, max = Math.ceil(top / step) * step;
  const x = t => L + (W - L - R) * (t - t0) / (t1 - t0), y = v => T + (H - T - B) * (1 - v / max), line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join(''), last = pts.at(-1);
  const weekly = pts.filter((p, i) => i === pts.length - 1 || Math.floor((p.t - t0) / 6048e5) !== Math.floor((pts[i + 1].t - t0) / 6048e5));
  return `<div><h3 id="chart-title">Cards you’d remember</h3><p class="small muted">At the end of each study day</p></div>
    <figure class="chart" data-w="${W}" data-x="${pts.map(p => x(p.t).toFixed(1))}" data-y="${pts.map(p => y(p.v).toFixed(1))}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="chart-title" aria-describedby="chart-sum">${Array.from({ length: max / step + 1 }, (_, i) => `<path class="grid" d="M${L} ${y(i * step)}H${W - R}"/><text x="${L - 6}" y="${y(i * step) + 4}" text-anchor="end">${i * step}</text>`).join('')}
      <path class="wash" d="${line}L${x(t1)} ${y(0)}L${x(t0)} ${y(0)}z"/><path class="line" d="${line}"/><text x="${L}" y="${H - 5}">${shortDate(t0)}</text><text x="${W - R}" y="${H - 5}" text-anchor="end">${shortDate(t1)}</text>
      <path class="cross" d="M0 ${T}V${H - B}" hidden/><circle class="end" r="4.500" cx="${x(t1)}" cy="${y(last.v)}"/><text class="val" x="${x(t1) + 9}" y="${y(last.v) + 4}">${last.v}</text></svg><figcaption class="tip" hidden></figcaption></figure>
    <p class="sr" id="chart-sum">From ${pts[0].v} on ${shortDate(t0)} to ${last.v} on ${shortDate(t1)}.</p>
    <details><summary class="small">See it as a table</summary><table><tr><th>Week ending</th><th>Cards</th></tr>${weekly.map(p => `<tr><td>${shortDate(p.t)}</td><td class="num">${p.v}</td></tr>`).join('')}</table></details>`;
}
function readChart(e) {
  const f = e.target.closest?.('.chart'); document.querySelectorAll('.chart .tip, .chart .cross').forEach(n => { if (!f) n.toggleAttribute('hidden', true); }); if (!f) return;
  const svg = f.querySelector('svg').getBoundingClientRect(), xs = f.dataset.x.split(',').map(Number), ys = f.dataset.y.split(',').map(Number), at = (e.clientX - svg.left) * f.dataset.w / svg.width;
  const i = xs.reduce((a, v, n) => Math.abs(v - at) < Math.abs(xs[a] - at) ? n : a, 0), p = points()[i], tip = f.querySelector('.tip'), cross = f.querySelector('.cross');
  cross.setAttribute('d', `M${xs[i]} 12V110`); cross.toggleAttribute('hidden', false); tip.hidden = false; tip.innerHTML = `<b>${p.v}</b> ${shortDate(p.t)}`;
  tip.style.left = `${Math.min(Math.max(100 * xs[i] / f.dataset.w, 14), 84)}%`; tip.style.top = `${Math.max(0, ys[i] / 1.32 - 34)}%`;
}
function gaps() {
  return `<a class="back" href="#/progress">‹ Progress</a><h1>Topics these cards barely cover</h1><p>The cards come from guidelines, not textbooks. Read these ${core.thin.length} topics in a lactation textbook as well.</p><ul class="list">${core.thin.map(c => `<li><a class="row" href="#/topic/${c}"><span class="grow">${h(topicName[c])}<br><span class="small muted">${h(core.domains.find(d => d.code === c.split('.')[0]).name)}</span></span><span class="end">›</span></a></li>`).join('')}</ul>`;
}
function credits() {
  const by = {}; Object.entries(sources).forEach(([k, s]) => { const g = k.startsWith('abm') ? 'Academy of Breastfeeding Medicine' : k.startsWith('who') ? 'World Health Organization' : k.startsWith('iblce') ? 'IBLCE' : k.startsWith('nice') ? 'NICE' : 'Unicef UK Baby Friendly Initiative'; (by[g] = by[g] || []).push(s); });
  return `<a class="back" href="#/progress">‹ Progress</a><h1>Sources and credits</h1><div class="prose">
    <p><b>A personal study aid, not medical advice.</b> Don’t use it for patient care. The cards are summaries in our own words, checked against their sources by AI reviewers. They may contain mistakes or go out of date.</p>
    <p>Not affiliated with or endorsed by IBLCE, WHO, ABM, NICE, Unicef or the US National Library of Medicine. IBCLC is a registered certification mark of IBLCE.</p>
    <p><b>WHO:</b> cards based on WHO publications are adaptations. This is an adaptation of original works by WHO. Views and opinions expressed in the adaptation are the sole responsibility of its author and are not endorsed by WHO. Cards from WHO works licensed <a href="https://creativecommons.org/licenses/by-nc-sa/3.0/igo" target="_blank" rel="noopener">CC BY-NC-SA 3.0 IGO</a> are shared under the same licence.</p>
    <p><b>LactMed:</b> National Institute of Child Health and Human Development, public domain.</p>
    ${Object.entries(by).map(([g, l]) => `<h2>${h(g)}</h2><ul>${l.map(s => `<li class="small"><a href="${h(s.u)}" target="_blank" rel="noopener">${h(s.t)}</a>. <span class="muted">${h(s.y)}</span></li>`).join('')}</ul>`).join('')}
    <p class="small muted">Scheduling: ts-fsrs, MIT licence.</p></div>`;
}
function installPage() {
  $.innerHTML = `<main class="page"><h1>Put this on your Home Screen first</h1><p>It then opens like any other app, works with no signal, and keeps its own saved progress. Progress made here in the browser doesn’t carry over.</p>
    <div class="box"><ol class="steps"><li>Tap the <b>Share</b> button <span aria-hidden="true">(the square with an arrow)</span>. In some versions it’s behind the <b>…</b> button.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open <b>Milk Round</b> from your Home Screen.</li></ol></div>
    <p class="muted">Tip: put it where your thumb usually finds Instagram.</p><button class="link" data-act="skipinstall">Just have a look first</button></main>`;
}

/* ---------- actions ---------- */
function answerWith(pick) {
  const now = new Date(), it = S.items[cur.id], ok = pick === questionFor(cur.id).a;
  const turned = ok && cur.why !== 'again' && it?.wrong && it.ok !== true && it.miss !== E.dayKey(now), days = it?.c ? (now - new Date(it.at || it.c.last_review)) / 864e5 : 0;
  const say = ok ? praise({ why: cur.why, days, turned, n: S.count }) : miss(cur.why);
  grade(ok ? 'right' : 'wrong', now); cur.done = { ok, pick, say };
  if (S.sound && ok) sound(ended ? 'done' : 'right');
  today();
}
function grade(result, now = new Date()) {
  lastUndo = { cur: { ...cur, done: null }, before: E.grade(S, cur.id, result, now, performance.now() - cur.t, cur.why) };
  const thisWeek = E.week(S, now)[0].key; if (E.markWeek(S, now) && S.run) S.run.week = thisWeek;
  cur.run = structuredClone(S.run); ended = E.finishRun(S, data, now); E.note(S, data, now);
  if (ended) {
    const met = S.days[E.dayKey(now)] && E.progress(S, data, now).seen; arriving = ended.kind === 'level' ? ended.id : arriving;
    ended.week = E.markWeek(S, now) || ended.week === thisWeek; ended.milestone = ended.fresh && !ended.level?.check ? milestone(met - ended.fresh, met) : undefined;
  }
  persist([cur.id]);
}
const ACT = {
  pick: v => answerWith(+v),
  guessed() { E.undo(S, lastUndo.before); ended = null; grade('wrong'); toast('No problem. You’ll see it again soon.'); next(); },
  next,
  undo() { if (!lastUndo) return; E.undo(S, lastUndo.before); ended = null; persist([lastUndo.before.id]); cur = { ...lastUndo.cur, t: performance.now() }; lastUndo = null; today(); },
  close() { if (cur?.done) cur = null; if (S.run?.kind === 'practice') { S.run = null; cur = null; persist(); } location.hash = '#/journey'; },
  play() { const nx = E.nextLevel(S, data); if (nx) E.startLevel(S, data, new Date(), nx.id); go(); },
  topup() { E.startRound(S, data, new Date()); go(); },
  onward() { go(); },
  rest() { S.rest = E.dayKey(new Date()); go(); },
  knock() { S.run.knocked = true; go(); },
  start(_, id) { if (S.run?.id !== id || S.run.kind !== 'level') E.startLevel(S, data, new Date(), id); go(); },
  practise(_, id) { E.startPractice(S, data, new Date(), id); go(); },
  sound() { S.sound = !S.sound; persist(); if (S.sound) sound('right'); const b = $.querySelector('.sound'); if (b) { b.setAttribute('aria-pressed', S.sound); b.innerHTML = speaker(S.sound); } },
  moment(_, id) { S.plan = { id, time: S.plan?.id === id ? S.plan.time : MOMENTS.find(m => m[0] === id)[3] }; persist(); keep = '#plan'; render(); },
  change() { changing = true; keep = '.moments button'; render(); },
  star(_, id) { S.stars[id] ? delete S.stars[id] : S.stars[id] = 1; persist(); keep = '[data-act=star]'; redraw(); },
  flag(_, id) { S.flags[id] ? delete S.flags[id] : S.flags[id] = new Date().toISOString().slice(0, 10); persist(); toast(S.flags[id] ? 'Flagged. The list is in Progress.' : 'Flag removed.'); keep = '[data-act=flag]'; redraw(); },
  longer() { const y = scrollY, n = limit; limit += 80; keep = '#out'; route()[0] === 'browse' ? search() : render(); scrollTo(0, y); document.querySelectorAll('.list .row')[n]?.focus({ preventScroll: true }); },
  back() { history.length > 1 ? history.back() : location.hash = '#/browse'; },
  reload: () => location.reload(),
  skipinstall() { sessionStorage.setItem('skip-install', '1'); today(); },
  update() { update?.postMessage('use-new-version'); },
  backup, restore: () => document.getElementById('file').click(),
  sendflags() { const t = Object.entries(S.flags).map(([id, d]) => `${id} | ${cards.get(id)?.t || data.q.get(id)?.s || ''} | flagged ${d}`).join('\n'); share(new File([t], 'flagged-cards.txt', { type: 'text/plain' }), 'Flagged cards'); },
  clearflags() { if (confirm('Clear the flagged list? Share it first if you haven’t.')) { S.flags = {}; persist(); render(); } },
};
function go() { cur = null; ended = null; lastUndo = null; welcomed = E.dayKey(new Date()); persist(); route()[0] === 'today' ? today() : location.hash = '#/today'; }
function redraw() { const at = () => document.querySelector('.sheet-body') || null, el = at(), y = el ? el.scrollTop : scrollY; render(); const s = at(); s ? s.scrollTop = y : scrollTo(0, y); }
function onClick(e) {
  if (performance.now() < quiet && e.target.closest('.sheet, .pictured, .tabs')) return e.preventDefault();      // the second half of a double tap
  touched = true; readChart(e); if (e.target.closest('[data-extra]')) { S.reads += 1; persist(); }
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  ACT[b.dataset.act](b.dataset.v, b.dataset.id);
}
function search() { const out = document.getElementById('out'); if (out && query) out.innerHTML = results(); }
let typing;
document.addEventListener('input', e => {
  if (e.target.id === 'find') { query = e.target.value; limit = 40; clearTimeout(typing); typing = setTimeout(() => { if (query) search(); else if (route()[0] === 'browse') { render(); document.getElementById('find').focus(); } }, 120); }
});
document.addEventListener('change', async e => {
  const k = e.target.dataset.set;
  if (k) {
    if (k === 'exam' && !e.target.value) return render();
    S.settings[k] = k === 'exam' ? e.target.value : +e.target.value; cur = null; await persist();
    if (k === 'exam') { const f = document.createElement('div'); f.innerHTML = progressPage(); ['#exam-line', '#pace-line'].forEach(q => document.querySelector(q)?.replaceWith(f.querySelector(q))); return; }      // iPhones send a change for every turn of a wheel, so redrawing now would close the picker
    keep = `#${e.target.id}`; redraw();
  }
  if (e.target.dataset.sound) { S.sound = e.target.value === 'On'; persist(); if (S.sound) sound('right'); keep = '#s-sound'; redraw(); }
  if (e.target.dataset.plan && e.target.value) { S.plan.time = e.target.value; await persist(); const say = document.querySelector('.say'); if (say) say.textContent = siri(); }
  if (e.target.id === 'file' && e.target.files[0]) restore(await e.target.files[0].text());
});

async function share(file, title) {
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title }); return true; }
  } catch (err) { if (err.name === 'AbortError' || err.name === 'InvalidStateError') return false; }      // cancelled, or already sharing
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
async function backup() {
  if (!saving) return toast('Your progress didn’t load, so there’s nothing to back up yet. Close the app and open it again.', 6000);
  const now = new Date(), text = JSON.stringify(E.toBackup({ ...S, lastBackup: now.toISOString() }, now));
  const name = `milk-round-${E.dayKey(now)}`;
  let file = new File([text], `${name}.json`, { type: 'application/json' });
  if (navigator.canShare && !navigator.canShare({ files: [file] })) file = new File([text], `${name}.txt`, { type: 'text/plain' });
  if (!await share(file, 'Milk Round backup')) return;
  S.lastBackup = now.toISOString(); await persist(); toast('Backup made. Keep it in Files or iCloud.'); if (route()[0] === 'progress') redraw(); else today();
}
async function restore(text) {
  let b; try { b = E.fromBackup(text); } catch (err) { return toast(err.message, 6000); }
  const n = Object.keys(b.state.items).length, mine = Object.keys(S.items).length;
  if (!confirm(`Restore the backup from ${niceDate(new Date(b.saved))}? It has ${plural(n, 'card')}. It replaces the ${plural(mine, 'card')} on this phone.`)) return render();
  E.applyMoves(b.state, core.moved);
  try { if (saving) await store.replaceAll(b.state); } catch { return toast('The restore didn’t save. Nothing was changed.', 6000); }
  if (b.state.run && !E.fits(b.state.run, data)) b.state.run = null;
  S = b.state; cur = null; lastUndo = null; ended = null; render(); toast(`Restored ${plural(n, 'card')}.`);
}
let toastTimer;
function toast(msg, ms = 3000) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg; document.body.append(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), ms);
}

boot().catch(err => { console.error(err); $.innerHTML = '<main class="page"><h1>Something went wrong</h1><p>Close the app and open it again. Your saved progress isn’t affected.</p><button class="btn go" onclick="location.reload()">Try again</button></main>'; });
