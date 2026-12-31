// Study engine: what to show next, and when to show it again. No screens, no storage.
import { fsrs, createEmptyCard, Rating } from '../vendor/ts-fsrs.mjs';

const DAY = 86400000;
const DAY_STARTS_AT = 4;                       // a 1 am night-shift session still counts as "today"
const scheduler = fsrs({ request_retention: 0.9, enable_short_term: false, enable_fuzz: true, maximum_interval: 180 });

export const DEFAULTS = { newPerDay: 8, minutes: 10, daysPerWeek: 5, exam: '2027-09-08' };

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
  return { items: {}, days: {}, settings: { ...DEFAULTS }, stars: {}, flags: {}, again: [], extra: null, count: 0, lastBackup: null, started: null };
}

export const today = (s, now) => s.days[dayKey(now)] || { n: 0, fresh: 0, ms: 0, right: 0 };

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

export function newAllowance(s, now, dueCount) {
  const t = today(s, now);
  let cap = s.settings.newPerDay;
  if (dueCount > 60) cap = Math.ceil(cap / 3);          // after time off, clear the backlog before adding more
  if (dueCount > 120) cap = 0;
  if (s.extra && s.extra.day === dayKey(now)) cap += s.extra.n;
  return Math.max(0, cap - t.fresh);
}

// data: { order: [card ids], questions: [question ids], has: id => bool }
export function pickNext(s, data, now, avoid) {
  const due = dueList(s, now, data.has).filter(i => i.id !== avoid);
  const ready = s.again.find(a => a.at <= s.count && a.id !== avoid && data.has(a.id));
  if (ready) return { id: ready.id, why: 'again' };

  const room = newAllowance(s, now, due.length);
  const unseen = ids => ids.find(id => !s.items[id] && id !== avoid);
  const freshQuestion = room > 0 ? unseen(data.questions) : undefined;
  const freshCard = room > 0 ? unseen(data.order) : undefined;

  const slot = s.count % 6;
  if (slot === 3 && freshQuestion) return { id: freshQuestion, why: 'new' };
  if ((slot === 0 || slot === 5) && freshCard) return { id: freshCard, why: 'new' };
  if (due.length) return { id: due[0].id, why: 'due' };
  if (freshCard || freshQuestion) return { id: freshCard || freshQuestion, why: 'new' };
  const waiting = s.again.find(a => a.id !== avoid && data.has(a.id)) || s.again.find(a => data.has(a.id));
  return waiting ? { id: waiting.id, why: 'again' } : null;
}

// result: 'known' (knew it before learning it), 'right' or 'wrong'. Returns what is needed to undo it.
export function grade(s, id, result, now, ms, why) {
  const key = dayKey(now);
  const before = { id, item: s.items[id] ? structuredClone(s.items[id]) : null, day: s.days[key] ? { ...s.days[key] } : null, key, again: s.again.map(a => ({ ...a })), count: s.count };
  const day = s.days[key] || (s.days[key] = { n: 0, fresh: 0, ms: 0, right: 0 });
  const item = s.items[id] || { id, seen: 0, wrong: 0, c: null };
  day.n += 1;
  day.ms += Math.min(Math.max(ms, 1000), 60000);        // ignore time when the phone was put down
  if (result !== 'wrong') day.right += 1;
  s.count += 1;
  s.started = s.started || key;
  s.again = s.again.filter(a => a.id !== id);
  if (result === 'wrong') s.again.push({ id, at: s.count + 7 });

  if (why !== 'again') {                                // repeats within a session are practice; they don't move the schedule
    if (!item.c) day.fresh += 1;
    const rating = result === 'wrong' ? Rating.Again : result === 'known' ? Rating.Easy : Rating.Good;
    const card = item.c ? { ...item.c, due: new Date(item.c.due), last_review: new Date(item.c.last_review) } : createEmptyCard(now);
    const next = scheduler.next(card, now, rating).card;
    next.due = clampDue(next.due, id, now, s.settings.exam);
    item.c = { ...next, due: next.due.toISOString(), last_review: next.last_review.toISOString() };
    item.seen += 1;
    if (result === 'wrong') item.wrong += 1;
  }
  s.items[id] = item;
  return before;
}

export function undo(s, before) {
  if (before.item) s.items[before.id] = before.item; else delete s.items[before.id];
  if (before.day) s.days[before.key] = before.day; else delete s.days[before.key];
  s.again = before.again;
  s.count = before.count;
}

export function recall(item, now) {
  if (!item || !item.c) return 0;
  return scheduler.get_retrievability({ ...item.c, due: new Date(item.c.due), last_review: new Date(item.c.last_review) }, now, false);
}

export const dayCounts = d => !!d && (d.n >= 10 || d.ms >= 5 * 60000);

export function week(s, now) {
  const t = parseDay(dayKey(now));
  const monday = new Date(t.getFullYear(), t.getMonth(), t.getDate() - (t.getDay() + 6) % 7);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    const key = dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12));
    return { key, done: dayCounts(s.days[key]), today: key === dayKey(now), future: d > t };
  });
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
  const left = sum('total') - sum('seen');
  const perDay = s.settings.newPerDay * s.settings.daysPerWeek / 7;
  const finish = new Date(now.getTime() + Math.ceil(left / perDay) * DAY);
  const lastNew = new Date(parseDay(s.settings.exam).getTime() - 28 * DAY);
  return { domains: out, total: sum('total'), seen: sum('seen'), recall: sum('recall'), left, finish, onTrack: finish <= lastNew, needPerDay: Math.ceil(left / Math.max(1, (lastNew - now) / DAY) * 7 / s.settings.daysPerWeek) };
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
  for (const [id, i] of Object.entries(s.items)) if (!i || i.id !== id || (i.c && Number.isNaN(Date.parse(i.c.due)))) throw new Error('That backup is damaged.');
  return { state: s, saved: b.saved };
}

// Cards that were merged keep their history under the new card.
export function applyMoves(s, moved) {
  for (const [from, to] of Object.entries(moved)) {
    if (s.items[from]) { if (!s.items[to]) s.items[to] = { ...s.items[from], id: to }; delete s.items[from]; }
    if (s.stars[from]) { s.stars[to] = s.stars[from]; delete s.stars[from]; }
    s.again = s.again.filter(a => a.id !== from);
  }
}
