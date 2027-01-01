// What the app says at the end of things. Every line must be true of what just happened.
const s = (n, one, many = one + 's') => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const pick = (list, n) => list[n % list.length];

export function praise({ why, days, turned, n }) {
  if (why === 'again') return 'Got it this time';
  if (turned) return 'You’ve got that one now';
  if (why === 'due' && days >= 14) return `Right, after ${s(Math.floor(days / 7), 'week')}`;
  return pick(['Right', 'Yes, that’s it', 'Right', 'Spot on'], n);
}
export const miss = why => why === 'again' ? 'Not yet' : 'Not quite';

export function levelLine({ firstRight: f, of, best }, subject, things = 'new cards') {
  const rest = of - f;
  if (!rest) return `All ${of} ${things} right first time.`;
  if (best) return `${f} of ${of} ${things} right first time, your best yet in ${subject}.`;
  if (!f) return `None of the ${of} ${things} right first time, and all put right since. That’s learning.`;
  return `${f} of ${of} ${things} right first time, and you put ${others(rest)} right.`;
}
const others = n => n === 1 ? 'the other one' : 'the others';
export function roundLine({ asked, right, gap = 0 }) {
  const far = gap >= 14 ? `, including one from ${s(Math.floor(gap / 7), 'week')} ago` : '';
  if (right === asked) return asked === 1 ? 'You remembered it.' : `You remembered all ${asked}${far}.`;
  if (!right) return asked === 1 ? 'A tough one, but you put it right.' : 'A tough few, but you put them all right.';
  return `You remembered ${right} of ${asked}${far}, and put ${others(asked - right)} right.`;
}
// The biggest milestone passed between two counts of cards met.
export const milestone = (before, after) => [1000, 750, 500, 250, 100, 50].find(m => before < m && after >= m);

// The week: every day, with days off to use. A week that has gone astray is never mentioned.
export function weekLine(week, goal) {
  const done = week.filter(d => d.done).length, off = 7 - goal, more = goal - done;
  if (more <= 0) return more ? `${s(done, 'day')} this week. More than you planned.` : `${s(done, 'day')} this week. That’s your week done.`;
  const spare = week.filter(d => d.future || (d.today && !d.done)).length - more;      // days still to come that you don't need
  if (!done) return spare < off ? '' : off ? `A new week, with ${s(off, 'day')} off to use.` : 'A new week.';
  return spare > 0 ? `${s(done, 'day')} done, and ${s(spare, 'day')} off still to use.` : spare === 0 ? `${s(done, 'day')} done. ${more} more ${more === 1 ? 'makes' : 'make'} your week.` : `${s(done, 'day')} done this week.`;
}

// Moments to hang the habit on: [id, button, "See you tomorrow, …", usual time]
export const MOMENTS = [
  ['coffee', 'With my first coffee', 'with your first coffee', '07:30'],
  ['travel', 'On the way to work', 'on the way to work', '08:15'],
  ['break', 'On my break', 'on your break', '12:30'],
  ['loo', 'On the loo', 'usual place', '13:00'],
  ['home', 'When I get home', 'when you get home', '18:00'],
  ['bed', 'In bed', 'at bedtime', '21:45'],
];
export const spokenTime = t => { const [hh, mm] = t.split(':').map(Number); return `${hh % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${hh < 12 ? 'am' : 'pm'}`; };
