import * as E from './engine.js';
import * as store from './store.js';

const $ = document.getElementById('app');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const niceDate = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;

let S, core, data, cards = new Map(), library = null, groups, sources, topicName = {}, version = null, saving = true, update = null;
let cur = null, lastUndo = null, goalShown = false;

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
  data = {
    order: core.order, questions: core.questions.map(q => q.id), domains: core.domains, q: qs,
    has: id => cards.has(id) || qs.has(id), domainOf: id => cards.get(id).d[0].split('.')[0],
  };
  goalShown = E.today(S, new Date()).ms >= S.settings.minutes * 60000;
  addEventListener('hashchange', render);
  document.addEventListener('click', onClick);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (cur) cur.t = performance.now(); checkUpdate(); } });
  render();
  $.removeAttribute('aria-busy');
  if (!saving) toast('This browser can’t save progress. Open the app from your Home Screen instead.', 8000);
  worker();
  store.protect();
  // A card you have studied may later leave the study set; fetch it so its reviews still come round.
  if (Object.keys(S.items).some(id => !data.has(id))) needLibrary().catch(() => {});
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
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadOne && !reloading) { reloading = true; location.reload(); } });
    const found = w => { update = w; if (route()[0] === 'progress') render(); };
    if (reg.waiting && hadOne) {
      if (!lastUndo && !(cur && cur.done)) return reg.waiting.postMessage('use-new-version');   // nothing in hand: switch now
      found(reg.waiting);
    }
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && hadOne) found(w); }); });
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
  browse: '<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/>',
  progress: '<path d="M5 20v-6M12 20V5M19 20v-10"/>',
};
const tabs = on => `<nav class="tabs" aria-label="Main">${[['today', 'Today'], ['browse', 'Browse'], ['progress', 'Progress']].map(([k, n]) =>
  `<a class="tab" href="#/${k}"${on === k ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>${n}</a>`).join('')}</nav>`;

function render() {
  const [page, a] = route();
  if (page === 'today') return today();
  scrollTo(0, 0);
  const body = { browse, topic: topicPage, sources: disagreements, group: groupPage, card: cardPage, starred, progress: progressPage, credits, gaps }[page];
  if (!body) { location.hash = '#/today'; return; }
  const out = body(a);
  if (out !== undefined) show(out, page === 'progress' || page === 'credits' || page === 'gaps' ? 'progress' : 'browse');
}
function show(html, tab) { $.innerHTML = `<main class="page">${html}</main>${tabs(tab)}`; }

/* ---------- today ---------- */
function next() {
  const now = new Date(), prev = cur && cur.id;
  cur = null;
  if (!goalShown && E.today(S, now).ms >= S.settings.minutes * 60000) { goalShown = true; return today('goal'); }
  const p = E.pickNext(S, data, now, prev);
  if (p) cur = { ...p, t: performance.now(), open: false, done: null, order: shuffle(p.id) };
  today();
}
// Same question, same option order until it is next asked, so re-drawing never moves an answer under your thumb.
function shuffle(id) {
  const q = data.q.get(id); if (!q) return null;
  const o = q.o.map((_, i) => i);
  for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
}

function today(special) {
  if (ios && !installed && !sessionStorage.getItem('skip-install')) return installPage();
  if (!special && !cur) { const p = E.pickNext(S, data, new Date()); if (p) cur = { ...p, t: performance.now(), open: false, done: null, order: shuffle(p.id) }; }
  const t = E.today(S, new Date()), mins = Math.floor(t.ms / 60000), goal = S.settings.minutes;
  let [stage, dock] = special === 'goal' ? goalCard() : !cur ? caughtUp() : data.q.has(cur.id) ? questionView() : cardView();
  if (!cur || (!cur.open && !cur.done)) stage = stage.replace('class="q"', 'class="q in"');       // only a new card slides in
  $.innerHTML = `<div class="study"><header class="top">
      <button class="icon" data-act="undo" aria-label="Undo last answer"${lastUndo ? '' : ' disabled'}>↶</button>
      <div class="bar" role="img" aria-label="${mins} of ${goal} minutes today"><i style="width:${Math.min(100, t.ms / 600 / goal)}%"></i></div>
      <span class="num small muted">${mins}/${goal} min</span></header>
    <main class="stage" id="stage">${stage}</main><div class="dock">${dock}</div></div>${tabs('today')}`;
  const f = $.querySelector(cur && (cur.open || cur.done) ? '.answer, .verdict' : 'h1');
  if (f && document.activeElement !== document.body) { f.tabIndex = -1; f.focus({ preventScroll: true }); }
}

const chips = (c, why) => `<div class="over">${why === 'new' ? '<span class="tag">New</span>' : why === 'again' ? '<span class="tag">Once more</span>' : ''}<span>${h(short(topicName[c.d[0]]))}</span></div>`;
const short = name => name.replace(/\s*\(.*\)\s*$/, '');
const namedLine = c => c.nm ? `<p class="named small" style="margin-bottom:6px">According to ${h(c.l)}${c.r ? `, ${h(c.r)}` : ''}</p>` : '';
const isQuestion = t => t.trim().endsWith('?');

function cardView() {
  const c = cards.get(cur.id), yn = 'yn' in c;
  const ask = `${chips(c, cur.why)}${namedLine(c)}<h1>${h(c.t)}</h1>${isQuestion(c.t) || cur.open ? '' : '<p class="muted" style="margin-top:8px">What do you know about this?</p>'}`;
  if (yn && !cur.done) return [`<div class="q">${ask}</div>`, `<div class="pair"><button class="btn" data-act="yn" data-v="0">No</button><button class="btn" data-act="yn" data-v="1">Yes</button></div>`];
  if (yn) return [`<div class="q">${ask}<div class="answer">${verdict(cur.done.ok, c.yn ? 'Yes' : 'No')}${answer(c, !cur.done.ok)}</div></div>`, nextDock(cur.done.ok)];
  if (!cur.open) return [`<div class="q" data-act="open">${ask}</div>`, `<button class="btn go" data-act="open">Show answer</button>`];
  const fresh = cur.why === 'new';
  return [`<div class="q">${ask}<div class="answer" aria-live="polite">${answer(c)}</div></div>`,
    `<div class="pair"><button class="btn" data-act="rate" data-v="wrong">${fresh ? 'New to me' : 'Forgot'}</button><button class="btn go" data-act="rate" data-v="${fresh ? 'known' : 'right'}">${fresh ? 'Knew it' : 'Got it'}</button></div>`];
}
const verdict = (ok, right) => `<p class="verdict ${ok ? 'ok' : 'no'}" aria-live="polite">${ok ? '✓ Right' : right ? `✕ Not quite. The answer is ${h(right)}` : '✕ Not quite'}</p>`;
const nextDock = ok => `<button class="btn go" data-act="next">Next</button>${ok ? '<button class="link" data-act="guessed">I guessed, ask me again</button>' : ''}`;

function questionView() {
  const q = data.q.get(cur.id), d = cur.done;
  const shown = d ? [q.a, d.pick].filter((i, n, a) => a.indexOf(i) === n) : cur.order;       // afterwards: the right answer, then yours
  const opts = shown.map(i => {
    const [text, why] = q.o[i], n = cur.order.indexOf(i), right = i === q.a, picked = d && d.pick === i;
    const cls = d ? (right ? ' right' : picked ? ' wrong' : '') : '';
    const mark = d && right ? '✓' : picked ? '✕' : 'ABCD'[n];
    return `<button class="opt${cls}" ${d ? 'disabled' : `data-act="pick" data-v="${i}"`}><span class="k" aria-hidden="true">${mark}</span><span>${h(text)}${d && right ? '<span class="sr"> (right answer)</span>' : picked ? '<span class="sr"> (your answer)</span>' : ''}</span>${d && (right || picked) ? `<span class="why">${h(why)}</span>` : ''}</button>`;
  }).join('');
  const others = d ? cur.order.filter(i => i !== q.a && i !== d.pick).map(i => `<li><b>${h(q.o[i][0])}</b>${h(q.o[i][1])}</li>`).join('') : '';
  const after = d ? `<div class="answer"><details><summary>Why not the others?</summary><ul class="pos">${others}</ul></details>${q.c.map(id => cards.get(id)).filter(Boolean).map(c => `<p class="src"><a href="#/card/${c.id}">${h(c.t)}</a><br>${h(cite(c))}</p>`).join('')}${differ(q.c.map(id => cards.get(id)), !d.ok)}${tools(q.id)}</div>` : '';
  return [`<div class="q">${chips({ d: [q.d] }, cur.why)}<h1 style="font-size:1.12rem;font-weight:600">${h(q.s)}</h1>${d ? `<div style="margin-top:12px">${verdict(d.ok)}</div>` : ''}<div class="opts">${opts}</div>${after}</div>`, d ? nextDock(d.ok) : ''];
}

const cite = c => `${c.l}${c.c[0].p ? `, p. ${c.c[0].p}` : ''}`;
function answer(c, openPanel) {
  return `<p>${h(c.f)}</p>${c.x ? `<details><summary>More</summary><p>${h(c.x)}</p></details>` : ''}${differ([c], openPanel)}
    <p class="src">${h(cite(c))}. <a href="#/card/${c.id}">Open card</a></p>${tools(c.id)}`;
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
const tools = id => `<div class="tools">${cards.has(id) ? `<button class="tool" data-act="star" data-id="${id}" aria-pressed="${!!S.stars[id]}">${S.stars[id] ? '★ Starred' : '☆ Star'}</button>` : ''}<button class="tool" data-act="flag" data-id="${id}" aria-pressed="${!!S.flags[id]}">${S.flags[id] ? '⚑ Flagged' : '⚐ Something’s wrong'}</button></div>`;

function weekDots() {
  const w = E.week(S, new Date()), n = w.filter(d => d.done).length;
  return [`<div class="week" role="img" aria-label="${n} study days this week">${w.map((d, i) => `<div>${'MTWTFSS'[i]}<div class="dot${d.done ? ' done' : ''}${d.today ? ' now' : ''}">${d.done ? '✓' : ''}</div></div>`).join('')}</div>`, n];
}
function goalCard() {
  const [dots, n] = weekDots(), left = S.settings.daysPerWeek - n;
  return [`<div class="q" style="display:grid;gap:14px"><h1>That’s your ${S.settings.minutes} minutes.</h1><p>${left > 0 ? `${plural(left, 'more day')} this week and you’ve met your goal.` : 'You’ve met this week’s goal. Days off are part of the plan.'}</p>${dots}${backupNudge()}</div>`,
    '<button class="btn go" data-act="next">Keep going</button><p class="small muted" style="text-align:center">Or just close the app. Everything’s saved.</p>'];
}
function caughtUp() {
  const [dots] = weekDots(), more = core.order.some(id => !S.items[id]);
  return [`<div class="q" style="display:grid;gap:14px"><h1>You’re up to date.</h1><p>Nothing else is due today. Coming back tomorrow helps more than extra cards now.</p>${dots}${backupNudge()}</div>`,
    `${more ? '<button class="btn" data-act="more">Give me 5 more</button>' : ''}<a class="link" style="display:grid;place-items:center" href="#/sources">Read where sources disagree</a>`];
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
  <div class="box"><p><span class="big">${left > 0 ? left : 0}</span> ${left === 1 ? 'day' : 'days'} to the exam window, which opens ${niceDate(E.parseDay(S.settings.exam))}</p>${dots}<p class="small muted">${n} of ${S.settings.daysPerWeek} study days this week. A day counts after 5 minutes or 10 cards.</p></div>
  <div class="box"><h2>Covered and remembered</h2><p>You’ve met <b>${plural(p.seen, 'card')}</b> of ${p.total.toLocaleString('en-GB')}. About <b>${Math.round(p.recall).toLocaleString('en-GB')}</b> would come back to you today.</p>
    <p class="small muted">${p.left === 0 ? 'You’ve met every card. Now it’s about keeping them.' : p.onTrack ? `At this pace you’ll have met them all by about ${niceDate(p.finish)}.` : `At this pace you won’t meet them all in time. ${p.needPerDay} new cards a day would do it.`}</p>
    <div class="key"><span class="c">Covered</span><span>Remembered</span></div>
    ${p.domains.map(d => `<div><div class="field" style="min-height:28px"><span>${h(d.name)}</span><span class="small muted" style="white-space:nowrap">${Math.round(100 * d.items / 175)}% of exam</span></div><div class="meter" role="img" aria-label="${d.seen} of ${d.total} covered, about ${Math.round(d.recall)} remembered"><i style="width:${pc(d.seen, d.total)}"></i><i style="width:${pc(d.recall, d.total)}"></i></div></div>`).join('')}
    <p class="small muted">This shows what you’ve learned here. It can’t tell you whether you’d pass.</p>
    <a class="row" style="padding:0" href="#/gaps"><span class="grow">Topics these cards barely cover</span><span class="end">${core.thin.length} ›</span></a></div>
  <div class="box"><h2>Backup</h2><p>${S.lastBackup ? `Last backed up ${backupAge() === 0 ? 'today' : `${plural(backupAge(), 'day')} ago`}.` : '<b>Not backed up yet.</b>'} Your progress is only on this phone, so save a copy each week.</p>
    <button class="btn go" data-act="backup">Back up now</button><button class="link" data-act="restore">Restore from a backup</button><input type="file" id="file" accept=".json,.txt,application/json,text/plain" hidden></div>
  ${flagged ? `<div class="box"><h2>Flagged</h2><p>${plural(flagged, 'item')} to check.</p><button class="btn" data-act="sendflags">Share the list</button><button class="link" data-act="clearflags">Clear the list</button></div>` : ''}
  <div class="box"><h2>Settings</h2>
    <div class="field"><label for="s-new">New cards a day</label><select id="s-new" data-set="newPerDay">${optionList([3, 5, 8, 12, 16], S.settings.newPerDay)}</select></div>
    <div class="field"><label for="s-min">Minutes a day</label><select id="s-min" data-set="minutes">${optionList([5, 10, 15, 20, 30], S.settings.minutes)}</select></div>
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
function answerWith(result, extra) {
  lastUndo = { before: E.grade(S, cur.id, result, new Date(), performance.now() - cur.t, cur.why), cur: { ...cur, open: false, done: null } };
  persist([cur.id]);
  if (extra) { cur.done = extra; today(); } else next();
}
const ACT = {
  open() { cur.open = true; today(); },
  rate: v => answerWith(v),
  yn(v) { const ok = +v === cards.get(cur.id).yn; answerWith(ok ? 'right' : 'wrong', { ok }); },
  pick(v) { const ok = +v === data.q.get(cur.id).a; answerWith(ok ? 'right' : 'wrong', { ok, pick: +v }); },
  guessed() { E.undo(S, lastUndo.before); answerWith('wrong'); toast('No problem. You’ll see it again soon.'); },
  next,
  undo() { if (!lastUndo) return; E.undo(S, lastUndo.before); persist([lastUndo.before.id]); cur = { ...lastUndo.cur, t: performance.now() }; lastUndo = null; today(); },
  more() { const day = E.dayKey(new Date()); S.extra = { day, n: (S.extra?.day === day ? S.extra.n : 0) + 5 }; persist(); next(); },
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
function redraw() { const el = document.getElementById('stage'), y = el ? el.scrollTop : scrollY; render(); const s = document.getElementById('stage'); s ? s.scrollTop = y : scrollTo(0, y); }
function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled || (b.dataset.act === 'open' && e.target.closest('a'))) return;
  ACT[b.dataset.act](b.dataset.v, b.dataset.id);
}
function search() { const out = document.getElementById('out'); if (out && query) out.innerHTML = results(); }
let typing;
document.addEventListener('input', e => {
  if (e.target.id === 'find') { query = e.target.value; limit = 40; clearTimeout(typing); typing = setTimeout(() => { if (query) search(); else if (route()[0] === 'browse') { render(); document.getElementById('find').focus(); } }, 120); }
});
document.addEventListener('change', async e => {
  const k = e.target.dataset.set;
  if (k) { if (k === 'exam' && !e.target.value) return render(); S.settings[k] = k === 'exam' ? e.target.value : +e.target.value; goalShown = E.today(S, new Date()).ms >= S.settings.minutes * 60000; await persist(); redraw(); }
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
  S = b.state; cur = null; lastUndo = null; render(); toast(`Restored ${plural(n, 'card')}.`);
}
let toastTimer;
function toast(msg, ms = 3000) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg; document.body.append(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), ms);
}

boot().catch(err => { console.error(err); $.innerHTML = '<main class="page"><h1>Something went wrong</h1><p>Close the app and open it again. Your saved progress isn’t affected.</p><button class="btn go" onclick="location.reload()">Try again</button></main>'; });
