import * as E from './engine.js';
import * as store from './store.js';

const $ = document.getElementById('app');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const niceDate = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;

let S, core, data, cards = new Map(), library = null, groups, sources, topicName = {}, version = null, saving = true, update = null;
let cur = null, lastUndo = null, finished = null, reviewTotal = 0, streets, home = new Map();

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
  E.applyMoves(S, core.moved);
  const domain = Object.fromEntries(core.domains.map(d => [d.code, d.name]));
  streets = core.streets.map((s, i) => ({ ...s, i, levels: [
    ...s.levels.map(l => ({ id: l.id, domain: l.d, cards: l.c, about: l.a, name: `${domain[l.d]} ${l.n}` })),
    { id: `check-${i + 1}`, domain: 'case', cards: s.check, about: 'Short clinical cases', name: `Checkpoint ${i + 1}`, check: true }] }));
  const levels = streets.flatMap(s => s.levels);
  levels.forEach(l => l.cards.forEach(c => home.set(c, l)));
  data = {
    levels, order: levels.filter(l => !l.check).flatMap(l => l.cards), domains: core.domains, q: qs, has: id => home.has(id),
    domainOf: id => (qs.get(id)?.d || cards.get(id).d[0]).split('.')[0],
  };
  addEventListener('hashchange', render);
  document.addEventListener('click', onClick);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (cur) cur.t = performance.now(); checkUpdate(); } });
  render();
  $.removeAttribute('aria-busy');
  if (!saving) toast('This browser can’t save progress. Open the app from your Home Screen instead.', 8000);
  worker();
  store.protect();
}

async function persist(ids) {
  if (!saving) return;
  try { await store.save(S, ids); } catch { toast('That didn’t save. Close the app and open it again before you carry on.', 8000); }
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
const route = () => (location.hash.replace(/^#\/?/, '') || 'today').split('/').map(decodeURIComponent);
const ICON = {
  today: '<path d="M12 3c0 0-6 7.5-6 12a6 6 0 0 0 12 0c0-4.500-6-12-6-12z"/>',
  journey: '<path d="M7 20c8 0 10-3 10-5.500S7 11 7 8.500 10 4 17 4"/><circle cx="5" cy="20" r="1.500"/><circle cx="19" cy="4" r="1.500"/>',
  browse: '<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/>',
  progress: '<path d="M5 20v-6M12 20V5M19 20v-10"/>',
};
const tabs = on => `<nav class="tabs" aria-label="Main">${[['today', 'Today'], ['journey', 'Journey'], ['browse', 'Browse'], ['progress', 'Progress']].map(([k, n]) =>
  `<a class="tab" href="#/${k}"${on === k ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>${n}</a>`).join('')}</nav>`;

function render() {
  const [page, a] = route();
  if (page === 'today') return today();
  scrollTo(0, 0);
  const body = { journey, level: levelPage, browse, topic: topicPage, sources: disagreements, group: groupPage, card: cardPage, starred, progress: progressPage, credits, gaps }[page];
  if (!body) { location.hash = '#/today'; return; }
  const out = body(a);
  if (out !== undefined) show(out, { progress: 'progress', credits: 'progress', gaps: 'progress', journey: 'journey', level: 'journey' }[page] || 'browse');
  if (page === 'journey') document.querySelector('.stop.now, .finish')?.scrollIntoView({ block: 'center' });
}
function show(html, tab) { $.innerHTML = `<main class="page">${html}</main>${tabs(tab)}`; }

/* ---------- today ---------- */
function choose(prev) {
  if (S.practice && !S.practice.left.length) S.practice = null;      // the app was closed just after a practice round
  const p = E.pickNext(S, data, new Date(), prev);
  cur = p ? { ...p, t: performance.now(), done: null, order: shuffle(p.id) } : null;
}
function next() {
  const prev = cur && cur.id;
  if (finished) { const lv = finished; finished = null; cur = null; return today(lv); }
  if (S.practice && !S.practice.left.length) { const lv = levelBy(S.practice.level); S.practice = null; cur = null; persist(); return today(lv, true); }
  choose(prev); today();
}
const levelBy = id => data.levels.find(l => l.id === id);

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

function today(doneLevel, practised) {
  if (ios && !installed && !sessionStorage.getItem('skip-install')) return installPage();
  if (!doneLevel && !cur) choose();
  let [stage, dock] = doneLevel ? levelDone(doneLevel, practised) : cur ? questionView() : caughtUp();
  if (!cur || !cur.done) stage = stage.replace('class="q"', 'class="q in"');       // only a new card slides in
  const [name, bar, count] = where(doneLevel);
  $.innerHTML = `<div class="study"><header class="top">
      <button class="icon" data-act="undo" aria-label="Undo last answer"${lastUndo ? '' : ' disabled'}>↶</button>
      <a class="where" href="#/journey"><b>${h(name)}</b><span class="bar"><i style="width:${bar}%"></i></span></a>
      ${cur?.why === 'practice' ? '<button class="link small" data-act="stop">Stop</button>' : `<span class="num small muted count">${count}</span>`}</header>
    <main class="stage" id="stage">${stage}</main><div class="dock">${dock}</div></div>${tabs('today')}`;
  const f = $.querySelector(cur && cur.done ? '.verdict' : 'h1');
  if (f && document.activeElement !== document.body) { f.tabIndex = -1; f.focus({ preventScroll: true }); }
}
function where(doneLevel) {
  if (doneLevel) return [doneLevel.name, 100, 'Done'];
  if (!cur) return ['Up to date', 100, ''];
  if (cur.why === 'practice' || S.practice) { const lv = levelBy(S.practice.level), left = S.practice.left.length; return [`Practice: ${lv.name}`, 100 * (1 - left / lv.cards.length), '']; }
  const lv = levelBy(S.level || cur.level);
  if (lv) { const n = E.metIn(S, lv); return [lv.name, 100 * n / lv.cards.length, `${n}/${lv.cards.length}`]; }
  const left = E.dueList(S, new Date(), data.has).length; reviewTotal = Math.max(reviewTotal, left);
  return ['Mixed review', reviewTotal ? 100 * (1 - left / reviewTotal) : 100, left ? `${left} left` : ''];
}

const short = name => name.replace(/\s*\(.*\)\s*$/, '');
const TAG = { new: 'New', again: 'Once more', due: 'Review', practice: 'Practice' };
const namedLine = c => c?.nm ? `<p class="named small" style="margin-bottom:6px">According to ${h(c.l)}${c.r ? `, ${h(c.r)}` : ''}</p>` : '';
const verdict = ok => `<p class="verdict ${ok ? 'ok' : 'no'}" aria-live="polite">${ok ? '✓ Right' : '✕ Not quite'}</p>`;
const nextDock = ok => `<button class="btn go" data-act="next">Next</button>${ok && cur.why !== 'practice' ? '<button class="link" data-act="guessed">I guessed, ask me again</button>' : ''}`;

function questionView() {
  const q = questionFor(cur.id), d = cur.done, c = q.card;
  const shown = d ? [q.a, d.pick].filter((i, n, a) => a.indexOf(i) === n) : cur.order;       // afterwards: the right answer, then yours
  const opts = shown.map(i => {
    const [text, why] = q.o[i], n = cur.order.indexOf(i), right = i === q.a, picked = d && d.pick === i;
    const mark = d && right ? '✓' : picked ? '✕' : 'ABCD'[n];
    return `<button class="opt${d ? (right ? ' right' : ' wrong') : ''}" ${d ? 'disabled' : `data-act="pick" data-v="${i}"`}><span class="k" aria-hidden="true">${mark}</span><span>${h(text)}${d ? `<span class="sr"> (${right ? 'right answer' : 'your answer'})</span>` : ''}</span>${d && why ? `<span class="why">${h(why)}</span>` : ''}</button>`;
  }).join('');
  let after = '';
  if (d && c) after = `<div class="answer">${/^(Yes|No)\b/.test(c.f) ? `<p><b>${h(c.t)}</b></p>` : ''}<p class="full">${h(c.f)}</p>${c.x ? `<p class="muted">${h(c.x)}</p>` : ''}${differ([c], !d.ok)}<p class="src">${h(cite(c))}. <a href="#/card/${c.id}">Open card</a></p>${tools(c.id)}</div>`;
  else if (d) after = `<div class="answer"><details><summary>Why not the others?</summary><ul class="pos">${cur.order.filter(i => i !== q.a && i !== d.pick).map(i => `<li><b>${h(q.o[i][0])}</b>${h(q.o[i][1])}</li>`).join('')}</ul></details>${q.cards.map(x => `<p class="src"><a href="#/card/${x.id}">${h(x.t)}</a><br>${h(cite(x))}</p>`).join('')}${differ(q.cards, !d.ok)}${tools(cur.id)}</div>`;
  return [`<div class="q"><div class="over"><span class="tag">${TAG[cur.why]}</span><span>${h(short(topicName[q.topic]))}</span></div>${namedLine(c)}<h1 class="ask">${h(q.s)}</h1>${d ? `<div style="margin-top:12px">${verdict(d.ok)}</div>` : ''}<div class="opts">${opts}</div>${after}</div>`, d ? nextDock(d.ok) : ''];
}

const cite = c => `${c.l}${c.c[0].p ? `, p. ${c.c[0].p}` : ''}`;
// One line by default; opens by itself after a wrong answer.
function differ(cs, open) {
  const ids = [...new Set(cs.flatMap(c => c?.cg || []))].filter(id => groups.has(id));
  if (ids.length) return ids.slice(0, 2).map(id => { const g = groups.get(id); return `<details class="differ"${open ? ' open' : ''}><summary><span class="bang" aria-hidden="true">!</span><span>Sources differ: ${h(g.t)}</span></summary>${panel(g)}</details>`; }).join('');
  const note = cs.find(c => c?.w);
  return note ? `<details class="differ"${open ? ' open' : ''}><summary><span class="bang" aria-hidden="true">!</span><span>Sources differ</span></summary><p>${h(note.w)}</p></details>` : '';
}
const ROLE = { default: 'Exam default', scored: 'Agrees or adds to it', alternative: 'Another view', historical: 'Used to be advised' };
const panel = g => `<ul class="pos">${g.p.map(([s, says, role]) => `<li><b>${h(s)}</b>${role === 'contested' ? '' : ` <em>${ROLE[role]}</em><br>`}${h(says)}</li>`).join('')}</ul><p class="small"><b>Why they differ:</b> ${h(g.why)}</p><p class="small" style="margin:8px 0 12px"><b>For the exam:</b> ${h(g.tip)}</p>`;
const tools = id => `<div class="tools">${cards.has(id) ? `<button class="tool" data-act="star" data-id="${id}" aria-pressed="${!!S.stars[id]}">${S.stars[id] ? '★ Starred' : '☆ Star'}</button>` : ''}<button class="tool" data-act="flag" data-id="${id}" aria-pressed="${!!S.flags[id]}">${S.flags[id] ? '⚑ Flagged' : '⚐ Something’s wrong'}</button></div>`;

function weekDots() {
  const w = E.week(S, new Date()), n = w.filter(d => d.done).length;
  return [`<div class="week" role="img" aria-label="${n} study days this week">${w.map((d, i) => `<div>${'MTWTFSS'[i]}<div class="dot${d.done ? ' done' : ''}${d.today ? ' now' : ''}">${d.done ? '✓' : ''}</div></div>`).join('')}</div>`, n];
}
const mins = n => n * 13 < 90 ? 'about a minute' : `about ${Math.round(n * 13 / 60)} minutes`;
const dueNow = () => E.dueList(S, new Date(), data.has).length;
function levelDone(lv, practised) {
  const right = lv.cards.filter(id => !S.items[id].wrong).length, due = dueNow(), nx = E.nextLevel(S, data), [dots] = weekDots();
  const play = nx ? `<button class="${due ? 'link' : 'btn'}" data-act="more">Play ${h(nx.name)} now</button>` : '';
  return [`<div class="q" style="display:grid;gap:14px"><div class="won">${bottle(1, CAP[lv.domain])}<div><h1>${h(lv.name)} ${practised ? 'practised' : 'delivered'}.</h1><p class="muted">${practised ? 'Anything you missed will come back sooner.' : `${right} of ${lv.cards.length} right first time.`}</p></div></div>
      ${nx && !practised ? `<p><b>Next: ${h(nx.name)}</b><br><span class="muted">${h(nx.about)}</span></p>` : ''}${dots}${backupNudge()}</div>`,
    due ? `<button class="btn go" data-act="next">Review ${plural(due, 'earlier card')}<small>${mins(due)}</small></button>${practised ? '' : play}` : `${practised ? '<button class="btn go" data-act="next">Carry on</button>' : play}<a class="link mid" href="#/journey">See my journey</a>`];
}
function caughtUp() {
  const [dots] = weekDots(), nx = E.nextLevel(S, data);
  return [`<div class="q" style="display:grid;gap:14px"><h1>That’s today’s round done.</h1><p>${nx ? `Tomorrow: <b>${h(nx.name)}</b>. Coming back then helps more than extra now.` : 'You’ve delivered every level. Reviews will keep coming until the exam.'}</p>${dots}${backupNudge()}</div>`,
    `${nx ? `<button class="btn" data-act="more">Play ${h(nx.name)} now</button>` : ''}<a class="link mid" href="#/journey">See my journey</a>`];
}

/* ---------- journey ---------- */
const CAP = { I: 'red', II: 'gold', III: 'blue', IV: 'green', V: 'purple', VI: 'pink', VII: 'slate', case: 'house' };
// The same outline is the clip path #milk in index.html.
const BODY = 'M14 8h12v8c0 6 8 9 8 18v22a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6V34c0-9 8-12 8-18z';
const bottle = (full, cap) => `<svg class="bottle cap-${cap}" viewBox="0 0 40 66" aria-hidden="true"><path class="glass" d="${BODY}"/><rect class="milk" x="4" width="32" height="54" y="${(62 - 48 * full).toFixed(1)}" clip-path="url(#milk)"/><path class="edge" d="${BODY}"/><rect class="foil" x="11" y="2" width="18" height="8" rx="2.500"/></svg>`;
const HOUSE = done => `<svg class="bottle house${done ? ' done' : ''}" viewBox="0 0 48 48" aria-hidden="true"><path d="M6 24 24 8l18 16"/><path class="wall" d="M11 21v20h26V21L24 10z"/><path class="door" d="M20 41V30h8v11"/></svg>`;
const SWAY = [64, 78, 64, 36, 22, 36];
function journey() {
  const now = new Date(), going = S.practice ? null : E.levelInPlay(S, data, now, 0) || E.nextLevel(S, data);
  const big = Math.max(1, parseFloat(getComputedStyle(document.documentElement).fontSize) / 17), tight = big * 360 / Math.min(innerWidth, 560) > 1.1 ? 1.22 : 1, STEP = Math.round(104 * big * tight), HEAD = Math.round(108 * big * tight);   // room for larger text
  let k = 0, ahead = 0;
  const parts = streets.map(s => {
    const spots = s.levels.map((lv, i) => ({ lv, x: SWAY[k++ % 6], y: HEAD + STEP * i + 44 })), height = HEAD + STEP * s.levels.length + 8;
    const pts = [[50, 0], ...spots.map(p => [p.x, p.y]), [50, height]];
    const road = pts.slice(1).reduce((d, [x, y], i) => { const [a, b] = pts[i], m = (b + y) / 2; return `${d}C${a} ${m} ${x} ${m} ${x} ${y}`; }, `M${pts[0]}`);
    const done = s.levels.filter(l => E.isDone(S, l)).length; ahead += s.levels.length - done;
    const stops = spots.map(({ lv, x, y }) => {
      const full = E.levelRecall(S, lv, now), n = E.metIn(S, lv), whole = n === lv.cards.length, on = going?.id === lv.id;
      const line = whole ? `Done · ${Math.round(100 * full)}% remembered` : n ? `${n} of ${lv.cards.length} met` : lv.about.split('; ')[0];
      return `<a class="stop${on ? ' now' : ''}${whole ? ' whole' : ''}${x > 50 ? ' flip' : ''}" href="#/level/${lv.id}" style="top:${y - 44}px;${x > 50 ? `right:calc(${100 - x}% - 32px);left:10px` : `left:calc(${x}% - 32px);right:10px`}"${on ? ' aria-current="step"' : ''}><span class="step">${lv.check ? HOUSE(whole) : bottle(full, CAP[lv.domain])}</span><span class="lab">${on ? '<em>You’re here</em>' : ''}<b>${h(lv.name.replace(/ (\d+)$/, '\u00a0$1'))}</b><small>${h(line)}</small></span></a>`;
    }).join('');
    const when = done === s.levels.length ? 'All delivered' : `${done} of ${s.levels.length} delivered · finish about ${niceDate(E.dateAfter(S, ahead, now))}`;
    return `<section class="street" style="height:${height}px" aria-label="${h(s.name)}"><svg class="road" viewBox="0 0 100 ${height}" preserveAspectRatio="none" aria-hidden="true"><path d="${road}"/><path class="line" d="${road}"/></svg><div class="sign"><h2>${h(s.name)}<i>MR${s.i + 1}</i></h2><p class="when small">${when}</p></div>${stops}</section>`;
  }).join('');
  const p = E.progress(S, data, now);
  return `<div><h1>My journey</h1><p class="muted">${p.levelsDone} of ${data.levels.length} levels delivered. A bottle’s milk shows how much of that level you’d remember today.</p></div>
    <div class="map">${parts}<div class="finish"><span aria-hidden="true">🏁</span><b>Exam window opens ${niceDate(E.parseDay(S.settings.exam))}</b><span class="muted small">${plural(Math.max(0, E.daysToExam(S, now)), 'day')} to go</span></div></div>`;
}
function levelPage(id) {
  const lv = levelBy(id); if (!lv) { location.hash = '#/journey'; return; }
  const n = E.metIn(S, lv), whole = n === lv.cards.length, full = Math.round(100 * E.levelRecall(S, lv, new Date()));
  const title = c => data.q.has(c) ? data.q.get(c).s : cards.get(c).t;
  return `<a class="back" href="#/journey">‹ My journey</a>
    <div class="box"><div class="won">${lv.check ? HOUSE(whole) : bottle(full / 100, CAP[lv.domain])}<div><h1>${h(lv.name)}</h1><p class="muted">${h(lv.about)}</p></div></div>
    <p>${whole ? `Done. You’d remember about ${full}% of it today.` : `${plural(lv.cards.length, 'question')}, about 4 minutes.${n ? ` You’ve met ${n} already.` : ''}`}</p>
    ${whole ? `<button class="btn go" data-act="practise" data-id="${lv.id}">Practise it again</button>` : `<button class="btn go" data-act="start" data-id="${lv.id}">${n ? 'Carry on' : 'Start'}</button>`}</div>
    <h2>What’s in it</h2><ul class="list">${lv.cards.map(c => { const seen = S.items[c]?.c; return `<li>${seen && !data.q.has(c) ? `<a class="row" href="#/card/${c}">` : '<div class="row">'}<span class="grow">${h(title(c))}</span><span class="end">${seen ? '✓' : ''}</span>${seen && !data.q.has(c) ? '</a>' : '</div>'}</li>`; }).join('')}</ul>`;
}

const backupAge = () => S.lastBackup ? Math.floor((Date.now() - Date.parse(S.lastBackup)) / 864e5) : Infinity;
const backupNudge = () => backupAge() >= 7 && Object.keys(S.items).length >= 20 ? `<div class="note"><p><b>${S.lastBackup ? `Last backup: ${plural(backupAge(), 'day')} ago.` : 'You haven’t backed up yet.'}</b> Your progress is only on this phone.</p><button class="link" data-act="backup" style="padding-left:0">Back up now</button></div>` : '';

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
  const now = new Date(), p = E.progress(S, data, now), left = E.daysToExam(S, now), [dots, n] = weekDots(), pc = (a, b) => `${b ? 100 * a / b : 0}%`;
  const flagged = Object.keys(S.flags).length;
  return `<h1>Progress</h1>${update ? '<div class="note"><p><b>A new version is ready.</b> Your progress is kept.</p><button class="link" data-act="update" style="padding-left:0">Update now</button></div>' : ''}
  <div class="box"><p><span class="big">${left > 0 ? left : 0}</span> ${left === 1 ? 'day' : 'days'} to the exam window, which opens ${niceDate(E.parseDay(S.settings.exam))}</p>${dots}<p class="small muted">${n} of ${S.settings.daysPerWeek} study days this week. A day counts after a level, 5 minutes or 10 cards.</p></div>
  <div class="box"><h2>Covered and remembered</h2><p>You’ve met <b>${plural(p.seen, 'card')}</b> of ${p.total.toLocaleString('en-GB')}. About <b>${Math.round(p.recall).toLocaleString('en-GB')}</b> would come back to you today.</p>
    <p class="small muted">${p.levelsLeft === 0 ? 'Every level is delivered. Now it’s about keeping them.' : p.onTrack ? `${plural(p.levelsLeft, 'level')} to go. At this pace you’ll finish about ${niceDate(p.finish)}.` : `${plural(p.levelsLeft, 'level')} to go. That needs about ${p.needPerWeek} a week.`}</p>
    <div class="key"><span class="c">Covered</span><span>Remembered</span></div>
    ${p.domains.map(d => `<div><div class="field" style="min-height:28px"><span>${h(d.name)}</span><span class="small muted" style="white-space:nowrap">${Math.round(100 * d.items / 175)}% of exam</span></div><div class="meter" role="img" aria-label="${d.seen} of ${d.total} covered, about ${Math.round(d.recall)} remembered"><i style="width:${pc(d.seen, d.total)}"></i><i style="width:${pc(d.recall, d.total)}"></i></div></div>`).join('')}
    <p class="small muted">This shows what you’ve learned here. It can’t tell you whether you’d pass.</p>
    <a class="row" style="padding:0" href="#/gaps"><span class="grow">Topics these cards barely cover</span><span class="end">${core.thin.length} ›</span></a></div>
  <div class="box"><h2>Backup</h2><p>${S.lastBackup ? `Last backed up ${backupAge() === 0 ? 'today' : `${plural(backupAge(), 'day')} ago`}.` : '<b>Not backed up yet.</b>'} Your progress is only on this phone, so save a copy each week.</p>
    <button class="btn go" data-act="backup">Back up now</button><button class="link" data-act="restore">Restore from a backup</button><input type="file" id="file" accept=".json,.txt,application/json,text/plain" hidden></div>
  ${flagged ? `<div class="box"><h2>Flagged</h2><p>${plural(flagged, 'item')} to check.</p><button class="btn" data-act="sendflags">Share the list</button><button class="link" data-act="clearflags">Clear the list</button></div>` : ''}
  <div class="box"><h2>Settings</h2>
    <div class="field"><label for="s-lev">Levels a day</label><select id="s-lev" data-set="levels">${optionList([1, 2, 3], S.settings.levels)}</select></div>
    <div class="field"><label for="s-days">Days a week</label><select id="s-days" data-set="daysPerWeek">${optionList([3, 4, 5, 6, 7], S.settings.daysPerWeek)}</select></div>
    <div class="field"><label for="s-exam">Exam date</label><input id="s-exam" type="date" data-set="exam" value="${S.settings.exam}" min="2027-01-01" max="2029-12-31"></div></div>
  <a class="back" href="#/credits">Sources, credits and disclaimer ›</a><p class="small muted">${version ? `Version ${h(version.version)}` : ''}</p>`;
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
  const ok = pick === questionFor(cur.id).a;
  finish(ok ? 'right' : 'wrong'); cur.done = { ok, pick }; today();
}
function finish(result) {
  const now = new Date();
  lastUndo = { before: E.grade(S, cur.id, result, now, performance.now() - cur.t, cur.why, cur.level), cur: { ...cur, done: null } };
  finished = E.finishLevel(S, data, now); reviewTotal = Math.max(reviewTotal, 0);
  persist([cur.id]);
}
const ACT = {
  pick: v => answerWith(+v),
  guessed() { E.undo(S, lastUndo.before); finish('wrong'); toast('No problem. You’ll see it again soon.'); next(); },
  next,
  undo() { if (!lastUndo) return; E.undo(S, lastUndo.before); finished = null; persist([lastUndo.before.id]); cur = { ...lastUndo.cur, t: performance.now() }; lastUndo = null; today(); },
  more() { const day = E.dayKey(new Date()); S.bonus = { day, n: (S.bonus?.day === day ? S.bonus.n : 0) + 1 }; S.level = E.nextLevel(S, data)?.id || null; persist(); next(); },
  start(_, id) { S.level = id; S.practice = null; go(); },
  practise(_, id) { S.practice = { level: id, left: [...levelBy(id).cards] }; go(); },
  stop() { S.practice = null; go(); },
  star(_, id) { S.stars[id] ? delete S.stars[id] : S.stars[id] = 1; persist(); redraw(); },
  flag(_, id) { S.flags[id] ? delete S.flags[id] : S.flags[id] = new Date().toISOString().slice(0, 10); persist(); toast(S.flags[id] ? 'Flagged. The list is in Progress.' : 'Flag removed.'); redraw(); },
  longer() { limit += 80; const y = scrollY; route()[0] === 'browse' ? search() : render(); scrollTo(0, y); },
  back() { history.length > 1 ? history.back() : location.hash = '#/browse'; },
  skipinstall() { sessionStorage.setItem('skip-install', '1'); today(); },
  update() { update?.postMessage('use-new-version'); },
  backup, restore: () => document.getElementById('file').click(),
  sendflags() { const t = Object.entries(S.flags).map(([id, d]) => `${id} | ${cards.get(id)?.t || data.q.get(id)?.s || ''} | flagged ${d}`).join('\n'); share(new File([t], 'flagged-cards.txt', { type: 'text/plain' }), 'Flagged cards'); },
  clearflags() { if (confirm('Clear the flagged list? Share it first if you haven’t.')) { S.flags = {}; persist(); render(); } },
};
function go() { cur = null; finished = null; lastUndo = null; persist(); route()[0] === 'today' ? today() : location.hash = '#/today'; }
function redraw() { const el = document.getElementById('stage'), y = el ? el.scrollTop : scrollY; render(); const s = document.getElementById('stage'); s ? s.scrollTop = y : scrollTo(0, y); }
function onClick(e) {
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
  if (k) { if (k === 'exam' && !e.target.value) return render(); S.settings[k] = k === 'exam' ? e.target.value : +e.target.value; cur = null; await persist(); redraw(); }
  if (e.target.id === 'file' && e.target.files[0]) restore(await e.target.files[0].text());
});

async function share(file, title) {
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title }); return true; }
  } catch (err) { if (err.name === 'AbortError') return false; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
async function backup() {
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
  S = b.state; cur = null; lastUndo = null; finished = null; reviewTotal = 0; render(); toast(`Restored ${plural(n, 'card')}.`);
}
let toastTimer;
function toast(msg, ms = 3000) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg; document.body.append(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), ms);
}

boot().catch(err => { console.error(err); $.innerHTML = '<main class="page"><h1>Something went wrong</h1><p>Close the app and open it again. Your saved progress isn’t affected.</p><button class="btn go" onclick="location.reload()">Try again</button></main>'; });
