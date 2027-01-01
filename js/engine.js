// Study engine: what to show next, and when to show it again. No screens, no storage.
import { fsrs, createEmptyCard, Rating } from '../vendor/ts-fsrs.mjs';

const DAY = 86400000;
const DAY_STARTS_AT = 4;                       // a 1 am night-shift session still counts as "today"
const scheduler = fsrs({ request_retention: 0.9, enable_short_term: false, enable_fuzz: true, maximum_interval: 180 });

export const DEFAULTS = { levels: 1, daysPerWeek: 5, exam: '2027-09-08' };
const BACKLOG = 60;                            // more reviews than this waiting: clear some before opening a new level
export const ROUND = 10;                       // reviews come in rounds of this many, about two minutes each
const ROUNDS = 3;                              // a level and this many rounds is a full day. In simulations, one round a day isn't enough; three are
export const AWAY = 5;                         // this many days without studying gets a welcome back

export function dayKey(now) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() - DAY_STARTS_AT, now.getMinutes());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function endOfDay(now) {
  const [y, m, d] = dayKey(now).split('-').map(Number);
  return new Date(y, m - 1, d + 1, DAY_STARTS_AT);
}

export const parseDay = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };

export function emptyState() {
  return { items: {}, days: {}, settings: { ...DEFAULTS }, stars: {}, flags: {}, again: [], run: null, results: {}, rest: null, plan: null, asked: null, sound: false, reads: 0, weeks: {}, count: 0, lastBackup: null, started: null };
}

export const today = (s, now) => s.days[dayKey(now)] || { n: 0, fresh: 0, ms: 0, right: 0, levels: 0 };

const hash = id => { let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };

// Nothing is scheduled for after the exam. Anything that would be comes back once in the last three weeks.
export function clampDue(due, id, now, exam) {
  const last = parseDay(exam).getTime() - 2 * DAY;
  if (due.getTime() <= last) return due;
  const slot = new Date(last - (hash(id) % 20) * DAY);
  return slot.getTime() > now.getTime() + DAY ? slot : due;
}

export function dueList(s, now, known) {
  const end = endOfDay(now).getTime();
  return Object.values(s.items)
    .filter(i => i.c && known(i.id) && new Date(i.c.due).getTime() < end && dayKey(new Date(i.c.last_review)) !== dayKey(now))
    .sort((a, b) => new Date(a.c.due) - new Date(b.c.due));
}

// ---- Levels. data.levels: [{ id, domain, cards }] in journey order.
const met = (s, id) => !!s.items[id]?.c;
export const isDone = (s, lv) => lv.cards.every(id => met(s, id));
export const metIn = (s, lv) => lv.cards.filter(id => met(s, id)).length;
export const nextLevel = (s, data) => data.levels.find(l => !isDone(s, l)) || null;

// ---- Runs. A run is one sitting with a clear end: a level, a round of reviews, or a level practised again.
// run: { kind, id, cards, left, asked, right, back }. left = cards not asked yet. A card is cleared once its last answer was right.
const waiting = s => s.again.filter(a => s.run.cards.includes(a.id));
export const cleared = s => s.run ? s.run.cards.filter(id => !s.run.left.includes(id) && !s.again.some(a => a.id === id)).length : 0;
export const runOver = s => !!s.run && !s.run.left.length && !waiting(s).length;
const begin = (s, kind, id, cards, left) => { s.run = { kind, id, cards, left, asked: 0, right: 0, back: 0, fresh: 0 }; s.again = s.again.filter(a => !left.includes(a.id)); };      // a miss waits for its own level; one that's about to be asked anyway needn't

// A level: its new cards, with up to three earlier cards on the same subject mixed in, ending on one you know well.
export function startLevel(s, data, now, id) {
  const lv = data.levels.find(l => l.id === id), fresh = lv.cards.filter(c => !met(s, c));
  if (!fresh.length) return startPractice(s, data, now, id);
  const same = c => data.domainOf(c) === lv.domain && !lv.cards.includes(c);
  const due = dueList(s, now, data.has).map(i => i.id).filter(same), sure = c => recall(s.items[c], now);
  const t = parseDay(dayKey(now)), rested = i => dayKey(new Date(i.c.last_review)) !== dayKey(now) && !(i.easy && t - parseDay(i.easy) < 14 * DAY);
  const known = Object.values(s.items).filter(i => i.c && i.ok !== false && rested(i) && data.has(i.id) && !lv.cards.includes(i.id) && !due.slice(0, 3).includes(i.id))
    .sort((a, b) => same(b.id) - same(a.id) || sure(b.id) - sure(a.id) || b.seen - a.seen);
  const mixed = due.slice(0, 3), left = [];
  fresh.forEach((c, i) => { left.push(c); if (i % 2 && mixed.length) left.push(mixed.shift()); });
  left.push(...mixed);
  if (known[0] && lv.domain !== 'case') left.push(known[0].id);                       // a family's story ends on the family
  begin(s, 'level', id, [...lv.cards, ...left.filter(c => !lv.cards.includes(c))], left);
}

// A round: ten reviews. After time away the ones you're likeliest to know come first, which also rescues the most cards.
export function startRound(s, data, now) {
  const due = dueList(s, now, data.has), sure = i => recall(i, now);
  if (!due.length) return;
  if (due.length > BACKLOG || daysAway(s, now) >= AWAY) due.sort((a, b) => sure(b) - sure(a));
  const pick = due.slice(0, due.length <= ROUND + 3 ? due.length : ROUND);           // no stray round of one or two
  const easiest = pick.reduce((a, b) => sure(b) > sure(a) ? b : a);
  const ids = [...pick.filter(i => i !== easiest), easiest].map(i => i.id);
  begin(s, 'round', null, ids, [...ids]);
}
export function startPractice(s, data, now, id) {
  const ids = data.levels.find(l => l.id === id).cards;
  begin(s, 'practice', id, [...ids], [...ids]);
  s.run.day = dayKey(now);                                  // yesterday's practice isn't carried on today
}

// How many rounds make a full day: three after a level, five on a day without one (backlog, all levels done, or the last weeks).
export function roundsToday(s, data, now) {
  const n = dueList(s, now, data.has).length, due = n && Math.max(1, Math.ceil((n - 3) / ROUND)), t = today(s, now), full = t.levels ? ROUNDS : ROUNDS + 2;
  return { done: t.rounds || 0, left: Math.min(due, Math.max(0, full - (t.rounds || 0))), due };
}

export const levelDue = (s, data, now) => !!nextLevel(s, data) && (today(s, now).levels || 0) < s.settings.levels && dueList(s, now, data.has).length <= BACKLOG;

// A run that still matches its level, in case an update has changed it.
export const fits = (r, data) => r.cards.every(data.has) && (r.kind === 'round' || !!data.levels.find(l => l.id === r.id)?.cards.every(c => r.cards.includes(c)));

// What opens by itself: whatever is unfinished, then today's level, then a round. Null when the day is done.
export function autoStart(s, data, now) {
  if (s.run && !runOver(s) && fits(s.run, data) && (s.run.kind !== 'practice' || s.run.day === dayKey(now))) return;
  s.run = null;
  if (s.rest === dayKey(now)) return;
  if (levelDue(s, data, now)) startLevel(s, data, now, nextLevel(s, data).id);
  else if (roundsToday(s, data, now).left) startRound(s, data, now);
}

// data: { levels, has: id => bool, domainOf: id => 'I' }
export function pickNext(s, data, now, avoid) {
  const r = s.run; if (!r) return null;
  const miss = waiting(s), due = id => new Date(s.items[id].c.due) < endOfDay(now) && dayKey(new Date(s.items[id].c.last_review)) !== dayKey(now);
  const ready = miss.find(a => a.at <= s.count && a.id !== avoid);
  if (ready) return { id: ready.id, why: 'again' };
  const hold = miss.length && r.left.length === 1 && r.kind !== 'practice' && miss.some(a => a.id !== avoid);      // keep the last, easy one until the misses are put right
  if (r.left.length && !hold) { const id = r.left[0]; return { id, why: r.kind === 'practice' ? 'practice' : !met(s, id) ? 'new' : due(id) ? 'due' : 'easy' }; }
  if (miss.length) return { id: (miss.find(a => a.id !== avoid) || miss[0]).id, why: 'again' };
  return null;
}

// Call after each answer. When the run is over it closes it and says how it went.
export function finishRun(s, data, now) {
  if (!runOver(s)) return null;
  const r = s.run, key = dayKey(now), day = s.days[key], lv = r.id && data.levels.find(l => l.id === r.id);
  const out = { ...r, level: lv || null };
  s.run = null;
  if (r.kind === 'level' && isDone(s, lv)) {
    const of = lv.cards.length, right = lv.cards.filter(id => s.items[id].first ?? !s.items[id].wrong).length;
    const past = data.levels.filter(l => l.domain === lv.domain && l.id !== lv.id && isDone(s, l)).map(l => s.results[l.id] ? s.results[l.id].right / s.results[l.id].of : l.cards.filter(id => !s.items[id].wrong).length / l.cards.length);
    day.levels = (day.levels || 0) + 1;
    s.results[lv.id] = { right, of, day: key };
    Object.assign(out, { firstRight: right, of, best: past.length >= 2 && right / of > Math.max(...past) });
  } else if (r.kind === 'round') day.rounds = (day.rounds || 0) + 1;
  return out;
}

// result: 'right' or 'wrong'. Returns what is needed to undo it.
export function grade(s, id, result, now, ms, why) {
  const key = dayKey(now);
  const before = { id, item: s.items[id] ? structuredClone(s.items[id]) : null, day: s.days[key] ? { ...s.days[key] } : null, key, again: s.again.map(a => ({ ...a })), count: s.count, run: structuredClone(s.run), results: { ...s.results }, weeks: { ...s.weeks }, rest: s.rest };
  const day = s.days[key] || (s.days[key] = { n: 0, fresh: 0, ms: 0, right: 0, levels: 0 });
  const item = s.items[id] || { id, seen: 0, wrong: 0, c: null };
  day.n += 1;
  day.ms += Math.min(Math.max(ms, 1000), 60000);        // ignore time when the phone was put down
  if (result !== 'wrong') day.right += 1;
  s.count += 1;
  s.started = s.started || key;
  s.again = s.again.filter(a => a.id !== id);
  if (result === 'wrong') s.again.push({ id, at: s.count + 7 });

  const ok = result !== 'wrong', missed = item.miss || (item.c && dayKey(new Date(item.c.last_review)));
  if (s.run && why !== 'again') {
    s.run.left = s.run.left.filter(x => x !== id);
    s.run.asked += 1;
    if (!item.c) s.run.fresh += 1;
    if (ok) s.run.right += 1;
    if (ok && item.wrong && item.ok !== true && missed !== key) s.run.back += 1;    // an old miss, now right
    if (ok && item.c) s.run.gap = Math.max(s.run.gap || 0, (now - new Date(item.at || item.c.last_review)) / DAY);      // the longest anything was remembered for
  }
  if (why === 'due') { day.due = (day.due || 0) + 1; if (ok) day.dueRight = (day.dueRight || 0) + 1; }
  if (why !== 'again') {
    if (!item.c) item.first = ok;
    if (why === 'easy') item.easy = key;
    if (!ok) { item.ok = false; item.miss = key; } else if (item.wrong && missed !== key) item.ok = true;
  }

  // Repeats, practice and the easy last card don't move the schedule, unless they show that a card has been forgotten.
  if (why !== 'again' && !((why === 'practice' || why === 'easy') && ok)) {
    if (!item.c) day.fresh += 1;
    const rating = result === 'wrong' ? Rating.Again : Rating.Good;
    const card = item.c ? { ...item.c, due: new Date(item.c.due), last_review: new Date(item.c.last_review) } : createEmptyCard(now);
    const next = scheduler.next(card, new Date(Math.max(now, card.last_review || 0)), rating).card;      // in case the phone's clock has gone back
    next.due = clampDue(next.due, id, now, s.settings.exam);
    item.c = { ...next, due: next.due.toISOString(), last_review: next.last_review.toISOString() };
    item.seen += 1;
    if (result === 'wrong') item.wrong += 1;
  }
  item.at = now.toISOString();
  s.items[id] = item;
  return before;
}

export function undo(s, before) {
  if (before.item) s.items[before.id] = before.item; else delete s.items[before.id];
  if (before.day) s.days[before.key] = before.day; else delete s.days[before.key];
  s.again = before.again;
  s.count = before.count;
  s.run = before.run;
  s.results = before.results;
  s.weeks = before.weeks;
  s.rest = before.rest;
}

export function recall(item, now) {
  if (!item || !item.c) return 0;
  return scheduler.get_retrievability({ ...item.c, due: new Date(item.c.due), last_review: new Date(item.c.last_review) }, now, false);
}

export const dayCounts = d => !!d && (d.levels > 0 || d.rounds > 0 || d.n >= 10 || d.ms >= 5 * 60000);

// How full a level's bottle is: the share of its cards you'd remember today.
export const levelRecall = (s, lv, now) => lv.cards.reduce((a, id) => a + recall(s.items[id], now), 0) / lv.cards.length;

// Levels a week: the plan to begin with, then what you've really been doing over the last four weeks if that's slower.
export function pace(s, now) {
  const plan = s.settings.levels * s.settings.daysPerWeek, t = parseDay(dayKey(now));
  const age = s.started ? Math.round((t - parseDay(s.started)) / DAY) + 1 : 0; if (age < 14) return plan;
  const span = Math.min(28, age), n = Object.entries(s.days).reduce((a, [k, d]) => a + (t - parseDay(k) < span * DAY ? d.levels || 0 : 0), 0);
  return Math.min(plan, Math.max(n * 7 / span, .5));
}
export const dateAfter = (s, levels, now) => new Date(now.getTime() + Math.ceil(levels * 7 / pace(s, now)) * DAY);

export function week(s, now) {
  const t = parseDay(dayKey(now));
  const monday = new Date(t.getFullYear(), t.getMonth(), t.getDate() - (t.getDay() + 6) % 7);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    const key = dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12));
    return { key, done: dayCounts(s.days[key]), today: key === dayKey(now), future: d > t };
  });
}

// Weeks that reached the goal. The count only ever goes up, so a missed week costs nothing. True when this answer reached it.
export function markWeek(s, now) {
  const w = week(s, now), key = w[0].key;
  if (s.weeks[key] || w.filter(d => d.done).length < s.settings.daysPerWeek) return false;
  s.weeks[key] = 1; return true;
}
// Days since you last studied, or null if you haven't started.
export function daysAway(s, now) {
  const last = Object.keys(s.days).filter(k => s.days[k].n).sort().pop();
  return last ? Math.round((parseDay(dayKey(now)) - parseDay(last)) / DAY) : null;
}
// Cards you once got wrong and have since got right on a later day.
export const turnedRound = s => Object.values(s.items).filter(i => i.wrong && i.ok === true).length;

// One note a day of how many cards you'd remember, for the chart. Old days are never changed.
export function note(s, data, now) {
  const day = s.days[dayKey(now)]; if (!day) return;
  const p = progress(s, data, now); day.known = Math.round(p.recall); day.by = Object.fromEntries(p.domains.map(d => [d.code, Math.round(d.recall)]));
}

export const daysToExam = (s, now) => Math.round((parseDay(s.settings.exam) - parseDay(dayKey(now))) / DAY);

export function progress(s, data, now) {
  const out = data.domains.map(d => ({ code: d.code, name: d.name, items: d.items, total: 0, seen: 0, recall: 0 }));
  const by = Object.fromEntries(out.map(d => [d.code, d]));
  for (const id of data.order) {
    const d = by[data.domainOf(id)], item = s.items[id];
    d.total += 1;
    if (item && item.c) { d.seen += 1; d.recall += recall(item, now); }
  }
  const sum = k => out.reduce((a, d) => a + d[k], 0);
  const levelsLeft = data.levels.filter(l => !isDone(s, l)).length;
  const finish = dateAfter(s, levelsLeft, now), lastNew = new Date(parseDay(s.settings.exam).getTime() - 28 * DAY);
  const weeks = Math.max(1, ((now < lastNew ? lastNew : parseDay(s.settings.exam)) - now) / DAY / 7);
  return { domains: out, total: sum('total'), seen: sum('seen'), recall: sum('recall'), levelsLeft, levelsDone: data.levels.length - levelsLeft, finish,
    onTrack: finish <= lastNew, needPerWeek: Math.ceil(levelsLeft / weeks) };
}

export function toBackup(s, now) {
  return { app: 'ibclc-study', schema: 1, saved: now.toISOString(), state: s };
}

export function fromBackup(text) {
  let b;
  try { b = JSON.parse(text); } catch { throw new Error('That file isn’t a backup from this app.'); }
  if (!b || b.app !== 'ibclc-study' || !b.state || typeof b.state.items !== 'object') throw new Error('That file isn’t a backup from this app.');
  if (b.schema > 1) throw new Error('That backup is from a newer version. Update the app first.');
  const s = { ...emptyState(), ...b.state };
  s.settings = { ...DEFAULTS, ...b.state.settings };
  if (!/^\d{4}-\d\d-\d\d$/.test(s.settings.exam)) s.settings.exam = DEFAULTS.exam;
  tidy(s);
  for (const [id, i] of Object.entries(s.items)) if (!i || i.id !== id || (i.c && Number.isNaN(Date.parse(i.c.due)))) throw new Error('That backup is damaged.');
  return { state: s, saved: b.saved };
}

// Names that versions 1 and 2 used for other things. What was learned is safe in items.
export function tidy(s) { for (const k of ['bonus', 'level', 'practice', 'extra', 'newPerDay', 'minutes']) delete s[k]; }

// Cards that were merged keep their history under the new card.
export function applyMoves(s, moved) {
  for (const [from, to] of Object.entries(moved)) {
    if (s.items[from]) { if (!s.items[to]) s.items[to] = { ...s.items[from], id: to }; delete s.items[from]; }
    if (s.stars[from]) { s.stars[to] = s.stars[from]; delete s.stars[from]; }
    s.again = s.again.filter(a => a.id !== from);
    if (s.run?.cards.includes(from)) s.run = null;
  }
}
