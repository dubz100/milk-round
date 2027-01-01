// The pictures: sky, milk float, bottles, doorsteps. All drawn here, so nothing extra to download. Decorative, so hidden from screen readers.
const h = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/* ---------- bottles and houses ---------- */
export const CAP = { I: 'red', II: 'gold', III: 'blue', IV: 'green', V: 'purple', VI: 'pink', VII: 'slate', case: 'house' };
// The same outline is the clip path #milk in index.html.
const BODY = 'M14 8h12v8c0 6 8 9 8 18v22a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6V34c0-9 8-12 8-18z';
const bottleParts = full => `<path class="glass" d="${BODY}"/><g clip-path="url(#milk)"><rect class="milk" x="4" width="32" height="54" y="${(62 - 48 * full).toFixed(1)}"/></g><path class="edge" d="${BODY}"/><rect class="foil" x="11" y="2" width="18" height="8" rx="2.500"/>`;
export const bottle = (full, cap) => `<svg class="bottle cap-${cap}" viewBox="0 0 40 66" aria-hidden="true">${bottleParts(full)}</svg>`;
export const house = done => `<svg class="bottle house${done ? ' done' : ''}" viewBox="0 0 48 48" aria-hidden="true"><path d="M6 24 24 8l18 16"/><path class="wall" d="M11 21v20h26V21L24 10z"/><path class="door" d="M20 41V30h8v11"/></svg>`;

/* ---------- the milk float ---------- */
const CRATE = Array.from({ length: 6 }, (_, i) => `<rect x="${18 + 13 * i}" y="34" width="10" height="18" rx="3" fill="#fffdf4" stroke="#587279" stroke-width="1.400"/><rect x="${20 + 13 * i}" y="30" width="6" height="4" fill="#c44b3c"/>`).join('');
const floatParts = `<path d="M100 10h22q9 0 13 12l6 20v18h-41z" fill="#0a7a75"/><path d="M107 18h14q5 0 8 9l3 11h-25z" fill="#d8eef2"/><rect x="8" y="10" width="95" height="7" rx="3" fill="#0a7a75"/><path d="M12 17v36M97 17v36" stroke="#0a7a75" stroke-width="3"/>${CRATE}<rect x="8" y="52" width="133" height="11" rx="3" fill="#fffdf4" stroke="#587279" stroke-width="1"/><circle cx="34" cy="66" r="10" fill="#24343a"/><circle cx="34" cy="66" r="4" fill="#c9d6d8"/><circle cx="114" cy="66" r="10" fill="#24343a"/><circle cx="114" cy="66" r="4" fill="#c9d6d8"/>`;
export const milkFloat = cls => `<svg class="${cls}" viewBox="0 0 150 80" aria-hidden="true">${floatParts}</svg>`;

/* ---------- the sky: night at the start of a run, sunrise by the end, which is where the ending picks up ---------- */
const SKIES = [[0, '#14213f', '#2b3f6b', '#5b6796', '#20304a'], [.5, '#1f335a', '#6f6690', '#c98f92', '#415a62'], [1, '#27406b', '#b98a9e', '#ffcf9a', '#6f8f7c']];
const mix = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
export function skyAt(p) {
  const i = Math.max(1, SKIES.findIndex(s => s[0] >= p)), a = SKIES[i - 1], b = SKIES[i], t = Math.min(1, Math.max(0, (p - a[0]) / (b[0] - a[0])));
  return [1, 2, 3, 4].map(k => mix(a[k], b[k], t));
}
export function paintSky(el, p) {
  skyAt(p).forEach((c, i) => el.style.setProperty(['--s1', '--s2', '--s3', '--hill'][i], c));
  el.style.setProperty('--p', p.toFixed(3));
}
const DOTS = [[8, 20], [19, 48], [27, 14], [38, 34], [47, 12], [58, 40], [69, 18], [78, 46], [90, 26]];
export const skyBand = () => `<div class="sky"><div class="stars" aria-hidden="true">${DOTS.map(([x, y]) => `<i style="left:${x}%;top:${y}%"></i>`).join('')}</div><i class="sun" aria-hidden="true"></i>
  <svg class="hills" viewBox="0 0 390 40" preserveAspectRatio="none" aria-hidden="true"><path d="M0 22Q80 2 170 16T390 8V40H0z"/></svg><i class="lane" aria-hidden="true"></i>
  <svg class="home" viewBox="0 0 48 52" aria-hidden="true"><path d="M8 22h32v28H8z" fill="#f4e4cf"/><path d="M3 24 24 6l21 18z" fill="#8b4a3b"/><path d="M20 34h9v16h-9z" fill="#0a7a75"/><path d="M12 28h6v6h-6zM31 28h6v6h-6z" fill="#ffe08f"/></svg>${milkFloat('van')}</div>`;

/* ---------- full scenes ---------- */
const gradient = (id, [a, b, c]) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset=".82" stop-color="${c}"/></linearGradient>`;
const scene = (cls, body) => `<div class="scene ${cls}" aria-hidden="true"><svg viewBox="0 0 390 384" preserveAspectRatio="xMidYMax slice">${body}</svg></div>`;
const cottage = lit => `<path d="M28 150h120v140H28z" fill="#f4e4cf"/><path d="M14 154 88 96l74 58z" fill="#8b4a3b"/><rect x="72" y="212" width="36" height="78" rx="3" fill="#0a7a75"/><circle cx="101" cy="252" r="2.600" fill="#ffd98a"/><path d="M40 170h24v26H40zM112 170h24v26h-24z" fill="${lit ? '#ffe08f' : '#bcd6dc'}"/>`;
const road = '<path d="M0 290h390v94H0z" fill="#56707a"/><path d="M0 338h390" stroke="#e9dcc0" stroke-width="3" stroke-dasharray="20 16"/>';
const placed = (x, y, w, parts, box, cls = '') => `<svg class="${cls}" x="${x}" y="${y}" width="${w}" height="${w * box[1] / box[0]}" viewBox="0 0 ${box[0]} ${box[1]}">${parts}</svg>`;

// The end of a level: sunrise, the bottle fills and lands on the doorstep, the float pulls away.
export const delivered = cap => scene(`delivered cap-${cap}`, `<defs>${gradient('dawn', ['#27406b', '#b98a9e', '#ffcf9a'])}</defs><path d="M0 0h390v384H0z" fill="url(#dawn)"/><circle class="rise" cx="300" cy="216" r="44" fill="#ffe9b8"/>
  <path d="M0 254q90-50 190-14t200-22v80H0z" fill="#6f8f7c"/>${cottage(true)}${road}<g class="drop">${placed(116, 250, 26, bottleParts(1), [40, 66])}</g><g class="away">${placed(206, 276, 150, floatParts, [150, 80])}</g>`);

// Resting: the time of day outside your window.
export function resting(hour) {
  const night = hour >= 20 || hour < 6, eve = hour >= 17 && hour < 20;
  const sky = night ? ['#14213f', '#2b3f6b', '#5b6796'] : eve ? ['#5d7fb0', '#f0b59a', '#ffdfae'] : ['#8ecbe6', '#cfeaf0', '#fff3cf'];
  return scene('resting', `<defs>${gradient('now', sky)}</defs><path d="M0 0h390v384H0z" fill="url(#now)"/>${night ? '<circle cx="300" cy="172" r="24" fill="#fdf3d0"/><g fill="#fff" opacity=".85"><circle cx="40" cy="60" r="1.800"/><circle cx="176" cy="150" r="1.500"/><circle cx="224" cy="120" r="1.700"/><circle cx="352" cy="140" r="1.500"/><circle cx="200" cy="196" r="1.400"/></g>' : `<circle cx="300"  cy="${eve ? 205 : 172}" r="34" fill="#ffe9b8"/><g fill="#fff" opacity=".85"><ellipse cx="206" cy="150" rx="38" ry="12"/><ellipse cx="230" cy="141" rx="24" ry="12"/></g>`}
    <path d="M0 254q90-50 190-14t200-22v80H0z" fill="${night ? '#2c4250' : '#8fb89a'}"/>${cottage(night || eve)}${road}${placed(116, 250, 26, bottleParts(1), [40, 66], 'cap-red')}`);
}

// Time away: three bottles that have run low, but not dry.
const row = (cls, full, hour) => { const night = hour >= 20 || hour < 6; return scene(`runlow ${cls}${night ? ' dusk' : ''}`, `<defs>${gradient('day', night ? ['#14213f', '#2b3f6b', '#5b6796'] : ['#9fd0df', '#d5ebee', '#eef4f4'])}</defs><path d="M0 0h390v384H0z" fill="url(#day)"/><circle cx="96" cy="170" r="24" fill="#fff3c9"/>${night ? '' : '<g fill="#fff" opacity=".9"><ellipse cx="290" cy="150" rx="40" ry="13"/><ellipse cx="316" cy="141" rx="26" ry="13"/></g>'}
  <path d="M0 280q120-34 210-10t180-16v60H0z" fill="${night ? '#3c5a5c' : '#a9c8b0'}"/><path d="M0 312h390v72H0z" fill="${night ? '#8f8674' : '#d8cdb8'}"/>${[['blue', 78], ['gold', 164], ['red', 250]].map(([c, x]) => placed(x, 232, 62, bottleParts(full), [40, 66], `cap-${c}`)).join('')}`); };
export const runLow = hour => row('', .4, hour);
// The end of a round: the same three, filling up again one after another.
export const toppedUp = hour => row('filling', 1, hour);

// A front door, for the family at the end of each street. The note goes on top as real text.
const DOORS = [['#b5533f', '#a14735', '#0f5f66'], ['#8c9a8f', '#7c8a7f', '#8a2f3d'], ['#c98f5a', '#b87f4c', '#2f4a7a'], ['#9a5a4c', '#894d40', '#d79a1e', '#3a2c0d'], ['#7d8fa0', '#6e8090', '#4b7a3f'], ['#b9694f', '#a75c44', '#5d4a86'], ['#a8796a', '#966a5c', '#0a7a75']];
export function door(i, number) {
  const [brick, line, paint, brass = '#f6d27c'] = DOORS[i % DOORS.length];
  return scene('doorway', `<path d="M0 0h390v384H0z" fill="${brick}"/><path d="${Array.from({ length: 11 }, (_, k) => `M0 ${14 + 34 * k}h390`).join('')}" stroke="${line}" stroke-width="2"/><rect x="99" y="24" width="192" height="330" rx="6" fill="#f4ead9"/><rect x="110" y="35" width="170" height="319" rx="4" fill="${paint}"/>
    <rect x="128" y="53" width="134" height="92" rx="5" fill="#f7e3a7"/><path d="M195 53v92M128 99h134" stroke="${paint}" stroke-width="5"/><text x="195" y="186" text-anchor="middle" font-size="30" font-weight="700" fill="${brass}" font-family="Georgia, serif">${h(number)}</text><rect x="160" y="208" width="70" height="12" rx="6" fill="${brass}"/><circle cx="262" cy="222" r="6" fill="${brass}"/><path d="M0 354h390v30H0z" fill="#cdbfa6"/><path d="M78 346h234v18H78z" fill="#e6dac2"/>`);
}
