/**
 * Headless controller and touch checks: aim assist geometry against a fake world, and the
 * stick response curve. Run with `npm run check:controls`.
 *
 * Aim assist must pull onto a zombie near the crosshair only while the player moves or turns
 * (or just pressed aim), never through a wall, never onto one outside its cone, and never
 * when switched off.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import * as THREE from 'three';
import type { Simulation } from '@dead-hours/shared';
import type { Physics } from '../src/core/Physics';
import { AimAssist } from '../src/gameplay/AimAssist';

let failures = 0;
const check = (cond: boolean, msg: string) => {
  if (cond) console.log('  ok   ' + msg);
  else { failures++; console.log('  FAIL ' + msg); }
};

let wall: number | null = null;
const physics = { raycast: () => wall } as unknown as Physics;
const zombie = (x: number, z: number, alive = true) => ({ alive, pos: { x, y: 0, z }, scale: 1, def: { height: 1.75, radius: 0.3 } });

/** Camera at eye height looking down -Z (yaw 0). */
const origin = new THREE.Vector3(0, 1.6, 0);
const dirFor = (yaw: number, pitch: number) => new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
const chestPitch = Math.atan2(1.75 * 0.68 - 1.6, 12);

/** Runs the assist for `secs` at 60 fps, turning the view as the game does; returns the angle left (deg). */
function run(sim: Simulation, start: number, opts: { aiming: boolean; active: boolean; level?: 'off' | 'low' | 'standard'; secs?: number; snap?: boolean }): number {
  const a = new AimAssist(physics);
  if (opts.snap) a.aimPressed();
  let yaw = start, pitch = chestPitch;
  for (let i = 0; i < (opts.secs ?? 1) * 60; i++) {
    const r = a.update(1 / 60, sim, origin, dirFor(yaw, pitch), yaw, pitch, opts.aiming, opts.active, opts.level ?? 'standard');
    if (r) { yaw += r.yaw; pitch += r.pitch; }
  }
  const z = sim.zombies[0];
  const want = Math.atan2(-(z.pos.x - origin.x), -(z.pos.z - origin.z));
  return Math.abs(THREE.MathUtils.radToDeg(want - yaw));
}

const sim = { zombies: [zombie(0, -12)], raid: { raiders: [] } } as unknown as Simulation;
const off = THREE.MathUtils.degToRad(4);

console.log('Aim assist');
check(run(sim, off, { aiming: true, active: true }) < 0.5, 'aiming and moving: pulls onto a zombie 4° off the crosshair');
check(run(sim, off, { aiming: false, active: true }) < 1, 'hip fire and moving: pulls too, more gently');
check(Math.abs(run(sim, off, { aiming: true, active: false }) - 4) < 0.01, 'standing still with the stick at rest: no pull');
check(run(sim, off, { aiming: true, active: false, snap: true, secs: 0.3 }) < 1.5, 'just pressed aim: snaps onto it even standing still');
check(Math.abs(run(sim, off, { aiming: true, active: true, level: 'off' }) - 4) < 0.01, 'switched off: no pull');
const low = run(sim, off, { aiming: true, active: true, level: 'low', secs: 0.3 });
const std = run(sim, off, { aiming: true, active: true, secs: 0.3 });
check(low < 4 && low > std, `low helps less than standard (${low.toFixed(2)}° vs ${std.toFixed(2)}° left after 0.3 s)`);
const far = THREE.MathUtils.degToRad(15);
check(Math.abs(run(sim, far, { aiming: true, active: true }) - 15) < 0.01, 'a zombie 15° away is left alone');
wall = 5;
check(Math.abs(run(sim, off, { aiming: true, active: true }) - 4) < 0.01, 'behind a wall: no pull');
wall = null;
check(Math.abs(run({ zombies: [zombie(0, -12, false)], raid: { raiders: [] } } as unknown as Simulation, off, { aiming: true, active: true }) - 4) < 0.01, 'dead zombies are ignored');
check(Math.abs(run({ zombies: [zombie(0, -80)], raid: { raiders: [] } } as unknown as Simulation, THREE.MathUtils.degToRad(1), { aiming: true, active: true }) - 1) < 0.01, 'out of range (80 m) is ignored');

const a = new AimAssist(physics);
const on = a.update(1 / 60, sim, origin, dirFor(0, chestPitch), 0, chestPitch, true, false, 'standard');
check(!!on && on.friction < 0.6, `on target: turning slows (friction ${on?.friction.toFixed(2)})`);
const none = a.update(1 / 60, { zombies: [], raid: { raiders: [] } } as unknown as Simulation, origin, dirFor(0, 0), 0, 0, true, false, 'standard');
check(none === null, 'nothing near: full speed');
// Raiders are targets too: the assist only looked at the dead, so the one enemy that shoots back got no help.
{
  const raider = (x: number, z: number, alive = true) => ({ alive, pos: { x, y: 0, z }, chest: { x, y: 1.25, z } });
  const raid = (r: ReturnType<typeof raider>) => ({ zombies: [], raid: { raiders: [r] } }) as unknown as Simulation;
  const rp = Math.atan2(1.25 - 1.6, 12);
  const slowed = new AimAssist(physics).update(1 / 60, raid(raider(0, -12)), origin, dirFor(0, rp), 0, rp, true, false, 'standard');
  check(!!slowed && slowed.friction < 0.6, `on a raider: turning slows (friction ${slowed?.friction.toFixed(2)})`);
  const pull = (r: ReturnType<typeof raider>) => {
    const as = new AimAssist(physics);
    let yaw = off, pitch = rp;
    for (let i = 0; i < 60; i++) {
      const res = as.update(1 / 60, raid(r), origin, dirFor(yaw, pitch), yaw, pitch, true, true, 'standard');
      if (res) { yaw += res.yaw; pitch += res.pitch; }
    }
    return Math.abs(THREE.MathUtils.radToDeg(yaw));
  };
  const left = pull(raider(0, -12));
  check(left < 0.5, `aiming and moving: pulls onto a raider 4° off the crosshair (${left.toFixed(2)}° left)`);
  check(Math.abs(pull(raider(0, -12, false)) - 4) < 0.01, 'a dead raider is ignored');
  wall = 5;
  check(Math.abs(pull(raider(0, -12)) - 4) < 0.01, 'a raider behind a wall: no pull');
  wall = null;
}
// The help is for hands that can shoot. At a car's wheel it was already off; in a bike's saddle and down on the ground
// it still ran, and with no gun up and no crosshair the view was drawn onto the nearest of the dead and turned slower.
{
  const { aimHelped } = await import('../src/gameplay/AimAssist') as { aimHelped?: (device: string, handsTaken: boolean, up: boolean) => boolean };
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const asked = /if \(([^\n]*)\) \{\n\s*if \(input\.pressed\('aim'\)\) this\.assist\.aimPressed\(\);/.exec(game)?.[1] ?? '';
  check(!!aimHelped && aimHelped('pad', false, true) && aimHelped('touch', false, true) && !aimHelped('mouse', false, true),
    'help for a controller and a touch screen with the hands free, never for the mouse');
  check(!!aimHelped && !aimHelped('pad', true, true) && !aimHelped('touch', true, true) && !aimHelped('pad', false, false)
    && asked === 'aimHelped(input.device, !!this.driving || !!p.cycle, this.me.up)',
    `none at a wheel, on a bike's bars or down on the ground (the game asks: ${asked || 'nothing'})`);
}

// Controller: D-pad up taps the flashlight and, held, switches shoulders. Input needs a page,
// so it gets just enough of one (and a fake controller) to read the pad.
{
  const noop = () => {};
  const g = globalThis as Record<string, unknown>;
  g.window = Object.assign(globalThis, { addEventListener: noop, dispatchEvent: noop });
  // Input brings in the pad menus' on-screen keyboard, and with it GSAP, which makes a scratch element as it loads,
  // and the sound engine for its clicks, which lists its recordings with Vite's import.meta.glob (node has none):
  // a silent stand-in takes the engine's place here.
  register('data:text/javascript,' + encodeURIComponent('export async function resolve(s, c, next) { return /\\/audio\\/AudioEngine(\\.ts)?$/.test(s) '
    + "? { url: 'data:text/javascript,export const audio = new Proxy({}, { get: () => () => {} });', shortCircuit: true } : next(s, c); }"));
  const element = () => ({ style: {} });
  g.KeyboardEvent = class extends Event { constructor(type: string, init: EventInit) { super(type, init); } };
  // (An empty page for the pad's menus: nothing to focus.)
  g.document = { body: { classList: { toggle: noop, add: noop, remove: noop }, querySelectorAll: () => [], querySelector: () => null, matches: () => false },
    addEventListener: noop, pointerLockElement: null, getElementById: () => null, activeElement: null,
    createElement: element, createElementNS: element, documentElement: { style: {} } };
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const pad = { buttons, axes: [0, 0, 0, 0], connected: true, index: 0, mapping: 'standard', id: 'test pad' };
  Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad], userAgent: 'node' }, configurable: true });
  const { Input } = await import('../src/core/Input');
  const input = new Input({ requestPointerLock: noop } as unknown as HTMLElement);
  input.enabled = true;
  input.uiNav = false;
  const UP = 12;
  /** Holds D-pad up for `secs` at 60 fps, then lets go; which actions were pressed on the way. */
  const hold = (secs: number) => {
    const seen = new Set<string>();
    const frame = (down: boolean) => {
      buttons[UP].pressed = down;
      input.poll(1 / 60);
      for (const a of ['flashlight', 'shoulder'] as const) if (input.pressed(a)) seen.add(a);
      input.endFrame();
    };
    for (let t = 0; t < secs; t += 1 / 60) frame(true);
    frame(false);
    frame(false);
    return [...seen].sort().join(',');
  };
  hold(0.05);
  check(hold(0.12) === 'flashlight', 'controller: a tap of D-pad up switches the flashlight');
  check(hold(0.8) === 'shoulder', 'controller: holding D-pad up switches shoulders (and leaves the light alone)');
  check(hold(0.3) === 'flashlight', 'controller: a slow tap still switches the flashlight');

  // Every action can be reached on a pad: a press or a hold of some button, or a menu (chat).
  const { settings, ACTION_LABELS } = await import('../src/core/Settings');
  const L = await import('../src/core/PadLayout');
  const { PAD } = L;
  const moves = ['forward', 'back', 'left', 'right', 'chat'];
  const missing = Object.keys(ACTION_LABELS).filter((a) => !moves.includes(a) && !L.PAD_PLAY[a as keyof typeof L.PAD_PLAY]);
  check(!missing.length, missing.length ? `actions with no controller button: ${missing.join(', ')}` : 'controller: every action has a button (moving is the stick, chat is in the pause menu)');
  const taken = new Map<string, string>();
  for (const [a, at] of Object.entries(L.PAD_PLAY)) {
    // Weapon 1/2/3 all ride the one switch button, the throwables the one LB hold.
    const k = `${at!.button}${at!.hold ? 'h' : ''}`;
    const group = a.startsWith('weapon') ? 'weapon' : a === 'grenade' || a === 'molotov' ? 'throw' : a;
    if (taken.has(k) && taken.get(k) !== group) check(false, `controller: ${a} and ${taken.get(k)} share ${k}`);
    taken.set(k, group);
  }
  check(L.PAD_ROWS.every((r) => !L.FIXED_BUTTONS.includes(r.button)) && new Set(L.PAD_ROWS.map((r) => r.button)).size === L.PAD_ROWS.length,
    `controller: the layout list in Settings has each movable button once (${L.PAD_ROWS.length})`);

  // Whose button names: by vendor id first (Chrome), then by the name (Firefox, Safari).
  const ids: [string, string][] = [
    ['Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', 'xbox'], ['xinput', 'xbox'], ['045e-02ea-Microsoft X-Box One S pad', 'xbox'],
    ['DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'playstation'], ['Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 'playstation'],
    ['054c-05c4-Wireless Controller', 'playstation'], ['Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'nintendo'],
    ['USB Gamepad (STANDARD GAMEPAD Vendor: 0079 Product: 0006)', 'generic'], ['8BitDo SN30 Pro (Vendor: 2dc8 Product: 6001)', 'generic'],
  ];
  const wrongIds = ids.filter(([id, want]) => L.styleOf(id) !== want).map(([id, want]) => `${id} read as ${L.styleOf(id)}, not ${want}`);
  check(!wrongIds.length, wrongIds.length ? wrongIds.join('; ') : `controller: Xbox, PlayStation, Nintendo and other pads are told apart (${ids.length} ids)`);
  const names = (style: 'auto' | 'xbox' | 'playstation' | 'nintendo' | 'generic') => {
    settings.update((s) => { s.controls.padGlyphs = style; });
    return [L.padLabel('jump'), L.padLabel('prone'), L.padLabel('fire'), L.padLabel('grenade')].map(L.plain).join(' ');
  };
  const want = { xbox: 'A HOLD B RT HOLD LB', playstation: '✕ HOLD ○ R2 HOLD L1', nintendo: 'B HOLD A ZR HOLD L', generic: '▼ HOLD ▶ R2 HOLD L1' } as const;
  const wrongNames = (Object.keys(want) as (keyof typeof want)[]).filter((st) => names(st) !== want[st]).map((st) => `${st}: ${names(st)}`);
  check(!wrongNames.length, wrongNames.length ? `prompt names: ${wrongNames.join('; ')}` : 'controller: prompts name buttons the Xbox, PlayStation, Nintendo or generic way');
  // The player's own mic line in PLAYERS: a phone has no keys and no radio, so it names the TALK button.
  {
    const { talkHint } = await import('../src/core/Input');
    const phone = [talkHint(false, true, 'touch'), talkHint(false, false, 'touch'), talkHint(true, true, 'touch')];
    const keys = talkHint(false, true, 'mouse'), padKeys = talkHint(false, true, 'pad');
    check(phone.every((t) => !/RADIO|\bT\b|\bB\b|—/.test(t)) && /TALK BUTTON/.test(phone[0]) && /NIGHT STARTS/.test(phone[1]) && phone[2] === 'YOUR MIC OPENS WHEN YOU TALK',
      `phone: the mic line names the TALK button, no keys and no radio ("${phone[0]}", in the lobby "${phone[1]}")`);
    check(keys === 'HOLD T TO TALK, B FOR RADIO' && /FOR RADIO$/.test(padKeys) && padKeys !== keys && talkHint(true, true, 'mouse') === 'YOUR MIC OPENS WHEN YOU TALK. B FOR RADIO',
      `keyboard and controller: the mic line still names their talk and radio buttons ("${keys}", "${padKeys}")`);
  }
  // In a vehicle seat the prompt ends with how to move over. A phone has no key for it: it read "SEAT CHANGE SEAT".
  {
    const { seatHint } = await import('../src/core/Input');
    const phone = seatHint('touch'), keys = seatHint('mouse'), padKeys = seatHint('pad');
    check(phone === ', SEAT MOVES OVER' && keys === ', G CHANGE SEAT' && /^, .+ CHANGE SEAT$/.test(padKeys) && !/SEAT CHANGE SEAT/.test(phone + keys + padKeys),
      `seat prompt: a phone names its SEAT button once, keys and pads name theirs ("GET OUT${phone}", "GET OUT${keys}", "GET OUT${padKeys}")`);
  }
  // "<NAME> IS DOWN" told the team to "hold interact", which no key, pad button or thumb button is called: the
  // line names the button on the device in use, and the night uses it.
  {
    const { reviveHint } = await import('../src/core/Input');
    const phone = reviveHint('touch'), keys = reviveHint('mouse'), padKeys = reviveHint('pad');
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    check(keys === 'Get to them and hold E to pick them up.' && phone === 'Get to them and hold USE to pick them up.'
      && L.plain(padKeys) === `Get to them and hold ${L.plain(L.padLabel('interact'))} to pick them up.` && padKeys !== L.plain(padKeys)
      && !/interact/i.test(phone + keys + L.plain(padKeys)) && /IS DOWN`, reviveHint\(\)/.test(game) && !/hold interact/i.test(game),
      `teammate down: the notice names the button that picks them up ("${keys}", "${L.plain(padKeys)}", "${phone}")`);
  }
  // A supply crate gives each survivor two takes. After them it kept offering "TAKE UNIVERSAL AMMO, 1 LEFT" with
  // the key and the phone's USE button lit, and a press only said YOU TOOK YOUR SHARE in the feed: the night counts
  // its own takes from each crate and shows that as a status.
  {
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    check(/e\.item === 'supply'\) \{\s*this\.sharesTaken\.set\(e\.source, \(this\.sharesTaken\.get\(e\.source\) \?\? 0\) \+ 1\);/.test(game)
      && /if \(\(this\.sharesTaken\.get\(it\.id\) \?\? 0\) >= SUPPLY_DROPS\.perPlayerLimit\) this\.hud\.setPrompt\(null, 'YOU TOOK YOUR SHARE'\);\s*else if [^\n]*\n\s*else this\.hud\.setPrompt\('interact', `TAKE \$\{what\}/.test(game),
      'supply crate: past your share the prompt is a status, not an offer to take');
  }
  // A gun rack holds a few of its gun, and the one just taken from it read "TAKE M249 SAW, REPLACES M249 SAW"; a bat
  // found by a bat carrier read "SWAP FOR BASEBALL BAT, LEAVES THE BASEBALL BAT". The night refuses both, so the
  // prompt is a status (no key, the phone's USE button dark), worded like the syringe's.
  {
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    check(/if \(gun === mine\) this\.hud\.setPrompt\(null, `\$\{WEAPONS\[gun\]\.model\}, YOU ALREADY CARRY ONE`\);\s*else this\.hud\.setPrompt\('interact', `TAKE \$\{WEAPONS\[gun\]\.model\}, REPLACES/.test(game)
      && /else if \(best\.it!\.weapon === mine && !pair\) this\.hud\.setPrompt\(null, `\$\{what\}, YOU ALREADY CARRY ONE`\);\s*else this\.hud\.setPrompt\('interact', pair \?/.test(game),
      'a weapon already carried (a rack\'s gun, a found bat) is a status, not an offer to take it');
  }
  // The serum at a full dose (the sim tops nothing up) kept offering INJECT with the key and the phone's USE lit: a
  // status now. And a syringe's prompt ended "90S"; seconds are written "90 s" everywhere else (docs/style.md).
  {
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    check(/if \(this\.me\.armor >= SERUM\.armor\) this\.hud\.setPrompt\(null, `\$\{SERUM\.name\.toUpperCase\(\)\}, YOURS IS STILL AT FULL STRENGTH`\);\s*else this\.hud\.setPrompt\('interact', `INJECT \$\{SERUM\.name\.toUpperCase\(\)\}, ARMOR AGAINST THE DEAD`\);/.test(game),
      'a serum at a full dose is a status, not an offer to inject it');
    const glued = game.split('\n').filter((l) => /setPrompt\(|hud\.notify\(|hud\.feedLine\(/.test(l) && /\}S[`,. ]/.test(l));
    check(!glued.length && game.includes('${b.duration} S`'), glued.length ? `seconds glued to their number: ${glued.map((l) => l.trim().slice(0, 80)).join(' | ')}` : 'a syringe\'s prompt writes its seconds apart from the number (90 S)');
  }
  // A crate with nothing for full pockets kept offering "TAKE AMMUNITION, 3 LEFT" (and the first aid box "TAKE
  // BANDAGES, 2 LEFT") with the key and the phone's USE button lit; a press only wrote AMMUNITION FULL in the feed.
  // Each is a status then, with what is left in it (Arsenal.hasRoomFor is checked against the crate in check:sim).
  {
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    check(/if \(!this\.me\.arsenal\.hasRoomFor\(true, true\)\) this\.hud\.setPrompt\(null, `AMMUNITION FULL, \$\{best\.it!\.supply\} LEFT HERE`\);\s*else this\.hud\.setPrompt\('interact', `TAKE AMMUNITION,/.test(game)
      && /if \(this\.me\.bandages >= COMBAT\.maxBandages\) this\.hud\.setPrompt\(null, `BANDAGES FULL, \$\{best\.it!\.supply\} LEFT HERE`\);\s*else this\.hud\.setPrompt\('interact', `TAKE BANDAGES,/.test(game)
      && /else if \(!this\.me\.arsenal\.hasRoomFor\(!!it\.frags, !!it\.molotovs\)\) this\.hud\.setPrompt\(null, `AMMUNITION FULL, \$\{it\.supply\} LEFT HERE`\);/.test(game),
      'crates: with full pockets the ammunition crate, the first aid box and a supply crate say FULL, not TAKE');
  }
  // The feed is capitals, a comma between two things (docs/style.md). The two lines at the start of a quiet spell
  // were typed in sentence case with a colon ("Downtime: no zombies coming for 01:30") and stood out in it.
  {
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    const phrases = game.split('\n').filter((l) => l.includes('hud.feedLine(')).flatMap((l) => l.slice(l.indexOf('hud.feedLine(')).match(/'[^']*'|`[^`]*`/g) ?? [])
      .map((q) => q.slice(1, -1).replace(/\$\{[^}]*\}/g, '')).filter((q) => q.includes(' '));
    const wrong = phrases.filter((q) => /[a-z]|[:·!]/.test(q));
    check(phrases.length >= 30 && !wrong.length, wrong.length ? `feed lines not in capitals or with a colon, dot or shout: ${wrong.join(' | ')}`
      : `the feed's lines are all capitals, none with a colon or a middle dot (${phrases.length} phrases)`);
  }
  // The loading tip about a downed teammate also said "hold interact". A tip names that button as "{use}" and the
  // loading card writes it for the device in use, drawing a controller's button.
  {
    const { tipText } = await import('../src/core/Input');
    const { TIPS } = await import('../src/ui/LoadingScreen');
    const card = readFileSync(new URL('../src/ui/LoadingScreen.ts', import.meta.url), 'utf8');
    const tip = TIPS.find((t) => /downed teammate/i.test(t)) ?? '';
    const shown = (['mouse', 'pad', 'touch'] as const).map((d) => tipText(tip, d));
    const left = TIPS.flatMap((t) => (['mouse', 'pad', 'touch'] as const).map((d) => L.plain(tipText(t, d)))).filter((t) => /[{}]|\binteract\b/i.test(t));
    check(shown[0] === 'A downed teammate can be picked up. Get to them and hold E.' && shown[2] === 'A downed teammate can be picked up. Get to them and hold USE.'
      && L.plain(shown[1]) === `A downed teammate can be picked up. Get to them and hold ${L.plain(L.padLabel('interact'))}.` && shown[1] !== L.plain(shown[1])
      && !left.length && /h\('p', \{ class: 'loading-tip' \}, \.\.\.richNodes\(tipText\(tip\)\)\)/.test(card),
      left.length ? `loading tips still name an action or a placeholder: ${left.join(' | ')}` : `loading tips name the button that picks things up ("${shown[0]}", "${shown[2]}")`);
  }
  // The weapon table said "Your M17 pistol and machete stay holstered" to everyone: to a survivor whose loadout
  // sidearm is the akimbo pair, and to one who swapped the machete for a katana or a bat found in a house.
  {
    const { keptLine } = await import('../src/ui/WeaponTablePanel');
    const { WEAPONS, SECONDARY_WEAPONS } = await import('@dead-hours/shared');
    const panel = readFileSync(new URL('../src/ui/WeaponTablePanel.ts', import.meta.url), 'utf8');
    const session = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    const melee = (Object.keys(WEAPONS) as (keyof typeof WEAPONS)[]).filter((id) => WEAPONS[id].slot === 'melee');
    const lines = SECONDARY_WEAPONS.flatMap((s) => melee.map((m) => [s, m, keptLine(s, m)] as const));
    const off = lines.filter(([s, m, l]) => !l.includes(WEAPONS[s].name.toLowerCase()) || !l.includes(WEAPONS[m].name.toLowerCase()) || /[A-Z]{2}|[·!]/.test(l));
    check(SECONDARY_WEAPONS.length >= 2 && melee.length >= 7 && !off.length
      && keptLine('pistol', 'machete') === 'Your pistol and machete stay with you.' && keptLine('akimbo', 'katana') === 'Your akimbo pistols and katana stay with you.',
      `the weapon table names the sidearm and the melee weapon carried (${lines.length} pairs, "${keptLine('akimbo', 'katana')}")`);
    check(/new WeaponTablePanel\(this\.me\.arsenal\.primary\.id, \{ secondary: this\.me\.arsenal\.secondary\.id, melee: this\.me\.arsenal\.meleeId \}/.test(session)
      && /\$\{keptLine\(kept\.secondary, kept\.melee\)\}/.test(panel) && !/M17 pistol and machete/.test(panel),
      'the table is told what this survivor carries, and no longer says "M17 pistol and machete" to everyone');
  }
  // A weapon's description is read on the notice when a rare gun is taken from a drop, so what it promises is held to
  // the numbers. The SCAR-H said it "drops anything in two or three rounds" at 50 a round (a bloater takes 4 to the
  // body, a brute 9) and the akimbo pair "twice the rate" at 600 a minute against the M17's 360.
  {
    const { WEAPONS, ZOMBIES, ZONE_MULTIPLIER } = await import('@dead-hours/shared');
    const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
    const kinds = Object.values(ZOMBIES);
    const wrong: string[] = [];
    for (const w of Object.values(WEAPONS)) {
      const d = w.description;
      const body = (rounds: number) => kinds.filter((z) => Math.ceil(z.health / (w.damage * w.pellets)) <= rounds).length;
      const drops = /drops (anything|everything|most of the dead) in (\w+)(?: or (\w+))? rounds/.exec(d);
      if (drops) {
        const n = NUM[drops[3] ?? drops[2]] ?? 0;
        const need = drops[1] === 'most of the dead' ? Math.floor(kinds.length / 2) + 1 : kinds.length;
        if (body(n) < need) wrong.push(`${w.model}: ${body(n)} of ${kinds.length} kinds drop in ${n} rounds to the body`);
      }
      const belt = /(\d+)-round/.exec(d);
      if (belt && Number(belt[1]) !== w.magazine) wrong.push(`${w.model}: holds ${w.magazine}, says ${belt[1]}`);
      if (/head shot drops a brute/.test(d) && w.damage * ZONE_MULTIPLIER.head < ZOMBIES.brute.health) wrong.push(`${w.model}: a head shot leaves a brute standing`);
    }
    const pair = WEAPONS.akimbo, one = WEAPONS.pistol;
    if (/twice the rate/.test(pair.description) && pair.fireRate < one.fireRate * 2) wrong.push(`${pair.model}: ${(pair.fireRate / one.fireRate).toFixed(2)} times the rate, says twice`);
    if (/twice the rounds/.test(pair.description) && pair.magazine !== one.magazine * 2) wrong.push(`${pair.model}: ${pair.magazine} rounds against ${one.magazine}, says twice`);
    if (/faster rate/.test(pair.description) && pair.fireRate <= one.fireRate) wrong.push(`${pair.model}: no faster than one`);
    const read = /hud\.notify\(`\$\{WEAPONS\[e\.weapon\]\.model\} EQUIPPED`, WEAPONS\[e\.weapon\]\.description,/.test(readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8'));
    check(read && !wrong.length, wrong.length ? `weapon descriptions promise more than their numbers give: ${wrong.join('; ')}` : 'weapon descriptions keep to their numbers (rounds to drop the dead, rates, belts, head shots)');
  }
  // A card on the weapon table printed the stock gun: "30 rounds" for a rifle that comes off the table with 45 in an
  // extended magazine, and stock bars under a suppressor and a grip (the bag's cards had stock bars too). The cards
  // read the survivor's own guns, and again when the workbench hands back to the table.
  {
    const { WeaponTablePanel } = await import('../src/ui/WeaponTablePanel');
    const { WEAPONS, PRIMARY_WEAPONS, defaultBuild, tunedWeapon } = await import('@dead-hours/shared');
    type Build = ReturnType<typeof defaultBuild>;
    const page = (globalThis as unknown as { document: { createElement: unknown } }).document;
    const made = page.createElement;
    page.createElement = () => ({ style: {} as Record<string, string>, className: '', textContent: '', kids: [] as unknown[], append(...c: unknown[]) { this.kids.push(...c); },
      setAttribute() {}, addEventListener() {}, classList: { toggle() {}, add() {}, remove() {} } });
    const builds: Partial<Record<string, Build>> = {};
    const Panel = WeaponTablePanel as unknown as new (...a: unknown[]) => { refresh?: () => void; figures?: Map<string, { spec: { textContent: string }; bars: { fill: { style: { width: string } } }[] }> };
    const table = new Panel('ar', { secondary: 'pistol', melee: 'machete' }, (id: keyof typeof WEAPONS) => tunedWeapon(id, builds[id]), { onHover() {}, onPick() {}, onClose() {} });
    const read = (id: string) => { const f = table.figures?.get(id); return f ? `${f.spec.textContent} [${f.bars.map((b) => b.fill.style.width).join(' ')}]` : 'stock numbers typed into the card'; };
    const stock = read('ar');
    builds.ar = { ...defaultBuild('ar'), muzzle: 'suppressor', grip: 'angled', mag: 'extended' };
    table.refresh?.();
    const fitted = read('ar');
    page.createElement = made;
    const d = tunedWeapon('ar', builds.ar);
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    const session = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    const bag = readFileSync(new URL('../src/ui/Inventory.ts', import.meta.url), 'utf8');
    check(d.magazine > WEAPONS.ar.magazine && stock.startsWith(`${WEAPONS.ar.magazine} rounds, auto, `) && fitted.startsWith(`${d.magazine} rounds, auto, `)
      && fitted.endsWith(`[${pct(d.stats.damage)} ${pct(d.stats.fireRate)} ${pct(d.stats.handling)} ${pct(d.stats.range)}]`) && fitted.split('[')[1] !== stock.split('[')[1]
      && PRIMARY_WEAPONS.every((id) => table.figures?.has(id))
      && /new WeaponTablePanel\([^\n]*\(id\) => this\.me\.arsenal\.defOf\(id\), \{/.test(session) && /this\.table\.refresh\(\);\s*this\.ui\.append\(this\.table\.el\)/.test(session),
      `the weapon table's cards show each gun as fitted, and again after the workbench (stock "${stock}", with an extended magazine, a suppressor and an angled grip "${fitted}")`);
    check(/const w = a\.defOf\(id\);/.test(bag) && !/WEAPONS\[id\]/.test(bag) && /a\.builds\[a\.primary\.id\], a\.builds\[a\.secondary\.id\]/.test(bag),
      "the bag's weapon cards draw their bars from the guns as fitted");
  }
  // The pause menu was the last screen that takes over the night without telling a screen reader so: its items were
  // loose page content. The menu itself is a named dialog, and the panels it opens stay beside it, not inside it.
  {
    const pause = readFileSync(new URL('../src/ui/PauseMenu.ts', import.meta.url), 'utf8');
    const named = /this\.main = h\('div', \{ class: 'menu-main', role: 'dialog', 'aria-label': online \? 'Game menu' : 'Pause menu' \}/.test(pause);
    const beside = /this\.el = h\('div', \{ class: online \? 'pause live' : 'pause' \}, this\.main\);/.test(pause) && /this\.el\.append\(panel\)/.test(pause) && !/this\.main\.append\(/.test(pause);
    const layers = /const LAYERS = '\[role="dialog"\], \.panel, \.pause,/.test(readFileSync(new URL('../src/ui/PadMenus.ts', import.meta.url), 'utf8'));
    check(named && beside && layers, `the pause menu is a named dialog for screen readers, its panels beside it (${named ? 'named' : 'no role or name'}, ${beside ? 'panels beside it' : 'panels inside it'})`);
  }
  // The host's lobby hint said "Everyone plays the survivor and rifle they joined with", also over a list of players
  // who brought a shotgun or a submachine gun (their M870 or MP5 is printed beside their name), and the sidearm
  // chosen in the loadout comes along too. It says weapons.
  {
    const { WEAPONS, PRIMARY_WEAPONS, SECONDARY_WEAPONS } = await import('@dead-hours/shared');
    const menu = readFileSync(new URL('../src/ui/OnlineMenu.ts', import.meta.url), 'utf8');
    const hint = /link\.isHost \? '(Send your friends the code[^']*)'/.exec(menu)?.[1] ?? '';
    const notRifles = PRIMARY_WEAPONS.filter((id) => !/rifle/i.test(WEAPONS[id].name)).map((id) => WEAPONS[id].name.toLowerCase());
    const oneKind = /\b(rifle|shotgun|pistol|gun)\b/i.exec(hint)?.[1];
    check(hint.endsWith('Everyone plays the survivor and weapons they joined with.') && !oneKind && notRifles.length >= 2 && SECONDARY_WEAPONS.length >= 2
      && /primary: p\.primary, secondary: p\.secondary/.test(menu) && /WEAPONS\[p\.primary as WeaponId\]\?\.model/.test(menu),
      oneKind ? `the host's lobby hint says everyone plays the "${oneKind}" they joined with, and a player can bring a ${notRifles.join(' or a ')}`
        : `the host's lobby hint names no one kind of gun (players bring any of ${PRIMARY_WEAPONS.length} primaries and ${SECONDARY_WEAPONS.length} sidearms)`);
  }
  // A blade or a club has no model of its own (its entry repeats the name), so its card in the bag said "MACHETE"
  // and under it "MACHETE, MELEE", and "BASEBALL BAT" over "BASEBALL BAT, MELEE". Under the name it says MELEE alone.
  {
    const { modelLine } = await import('../src/ui/Inventory') as { modelLine?: (w: { name: string; model: string; mode: string }) => string };
    const { WEAPONS } = await import('@dead-hours/shared');
    const all = Object.values(WEAPONS);
    const line = (w: typeof all[number]) => modelLine?.(w) ?? `${w.model}, ${w.mode}`;
    const twice = all.filter((w) => line(w).toUpperCase().includes(w.name.toUpperCase()));
    const guns = all.filter((w) => w.slot !== 'melee');
    const bag = readFileSync(new URL('../src/ui/Inventory.ts', import.meta.url), 'utf8');
    check(!twice.length && all.length - guns.length >= 7 && all.every((w) => (w.slot === 'melee' ? line(w) === 'MELEE' : line(w) === `${w.model}, ${w.mode}`))
      && /class: 'wmodel' \}, modelLine\(w\)\)/.test(bag),
      twice.length ? `the bag prints a name twice on a card: ${twice.map((w) => `${w.name.toUpperCase()} over "${line(w)}"`).join(', ')}`
        : `no card in the bag prints its name twice (${guns.length} guns with model and mode, ${all.length - guns.length} blades and clubs with "${line(WEAPONS.machete)}")`);
  }
  // The screamer tip said "A single hit cuts the scream short". A scream is cut by a stagger, and a round only
  // staggers a screamer when it does `staggerAt` damage (or lands on the head): one submachine gun round to the
  // chest does 19 against 20, and an arm takes 0.6 of a round. Two rounds inside the sim's 0.4 s tally do it.
  {
    const { TIPS } = await import('../src/ui/LoadingScreen');
    const { WEAPONS, ZOMBIES, ZONE_MULTIPLIER } = await import('@dead-hours/shared');
    const sim = readFileSync(new URL('../../shared/src/sim/Zombie.ts', import.meta.url), 'utf8');
    const tip = TIPS.find((t) => /scream/i.test(t)) ?? '';
    const need = ZOMBIES.screamer.staggerAt;
    const starting = Object.values(WEAPONS).filter((w) => w.slot !== 'melee' && !w.exclusive);
    const round = (w: (typeof starting)[number]) => w.damage * w.pellets;
    const weak = starting.filter((w) => round(w) < need);
    check(starting.length >= 6 && (!/single hit|one hit/i.test(tip) || !weak.length),
      `the screamer tip promises one hit only while one round to the chest staggers a screamer with every starting gun (short now: ${weak.map((w) => `${w.name}, ${round(w)} against ${need}`).join('; ') || 'none'})`);
    const tally = /this\.sim\.time - this\.recentT > 0\.4\) this\.recentDamage = 0/.test(sim) && /zone === 'head' \|\| this\.recentDamage >= this\.def\.staggerAt/.test(sim);
    const slow = starting.filter((w) => round(w) * ZONE_MULTIPLIER.armL < need && (round(w) * ZONE_MULTIPLIER.armL * 2 < need || 60 / w.fireRate >= 0.4));
    check(/head shot or two quick hits/.test(tip) && tally && !slow.length,
      `the screamer tip asks for a head shot or two quick hits, and two rounds to an arm stagger one with every starting gun${slow.length ? ` but ${slow.map((w) => w.name).join(', ')}` : ''}`);
    // The notice at a screamer's first scream kept the old promise ("A hit cuts the scream short") after the tip
    // lost it. Every line that says how a scream is cut short is held to the same rule.
    const session = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    const notice = /notify\('SCREAMER', '([^']*)'/.exec(session)?.[1] ?? '';
    const said = [...readdirSync(new URL('../src/ui/', import.meta.url)).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')), session]
      .flatMap((src) => src.match(/'[^'\n]*scream[^'\n]*short[^'\n]*'|'[^'\n]*short[^'\n]*scream[^'\n]*'/gi) ?? []);
    const oneHit = said.filter((t) => /\b(a|one|single|any) hit\b/i.test(t) && weak.length);
    check(/head shot or two quick hits/.test(notice) && /\.$/.test(notice) && said.length >= 2 && !oneHit.length && tally && !slow.length,
      oneHit.length ? `a line still promises that one hit cuts a scream short: ${oneHit.join(' | ')}`
        : `the notice at a screamer's first scream asks for a head shot or two quick hits too (${said.length} lines say how a scream is cut short)`);
  }
  // Something in reach that no button does anything to (a door boarded from inside, a syringe whose boost is
  // still running, a third katana) is a status: it read "[E] BOTH HANDS HOLD A KATANA" and lit the phone's USE
  // button with "BOTH HANDS" (and its BOARD button at the boarded door).
  {
    const { HUD } = await import('../src/ui/HUD');
    const { TouchControls } = await import('../src/ui/TouchControls');
    const button = () => { const on = new Set<string>(); return { on, textContent: '', classList: { toggle: (c: string, v: boolean) => { if (v) on.add(c); else on.delete(c); } } }; };
    const use = button(), board = button();
    const touch = { buttons: new Map([['interact', use], ['barricade', board]]) };
    let shown = false, nodes: unknown[] = [];
    const hud = { promptKey: '', onPrompt: (a: unknown, t: string) => (TouchControls.prototype.setUse as (a: unknown, t: string) => void).call(touch, a, t),
      prompt: { classList: { add: () => { shown = true; }, remove: () => { shown = false; } }, replaceChildren: (...n: unknown[]) => { nodes = n.filter((x) => x !== ''); } } };
    const set = (a: string | null, t?: string) => (HUD.prototype.setPrompt as (a: unknown, t?: string) => void).call(hud, a, t);
    const made = g.document.createElement;
    g.document.createElement = () => ({ style: {}, className: '', kids: [] as unknown[], append(c: unknown) { this.kids.push(c); }, setAttribute: noop });
    const states: string[] = [];
    const state = () => `${shown ? nodes.map((n) => (typeof n === 'string' ? n : '[key]')).join('') : 'hidden'} / USE ${use.on.has('ready') ? 'lit' : 'dark'} "${use.textContent}" / BOARD ${board.on.has('ready') ? 'lit' : 'dark'}`;
    for (const [a, t] of [['interact', 'OPEN DOOR'], [null, 'BOARDED UP FROM INSIDE'], ['interact', 'PICK UP KATANA'], [null, 'BOTH HANDS HOLD A KATANA'], [null, '']] as [string | null, string][]) { set(a, t); states.push(state()); }
    g.document.createElement = made;
    const key = states[0].startsWith('[key]') ? '[key]' : '';
    check(states.join('; ') === [`${key}OPEN DOOR / USE lit "OPEN DOOR" / BOARD dark`, 'BOARDED UP FROM INSIDE / USE dark "USE" / BOARD dark', `${key}PICK UP KATANA / USE lit "PICK UP" / BOARD dark`,
      'BOTH HANDS HOLD A KATANA / USE dark "USE" / BOARD dark', 'hidden / USE dark "USE" / BOARD dark'].join('; '),
      `status prompts show their words with no key and leave the phone's USE dark (${states.join('; ')})`);
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    const statuses = ["'BOARDED UP FROM INSIDE'", '`${b.name.toUpperCase()}, YOURS IS STILL RUNNING`', "'BOTH HANDS HOLD A KATANA'"];
    const loose = statuses.filter((t) => !game.includes(`setPrompt(null, ${t})`) || game.split(t).length !== 2);
    check(!loose.length, loose.length ? `status prompts still named with a key: ${loose.join(', ')}` : 'the boarded door, the running boost and the third katana are status prompts (no key)');
  }
  // A phone's AIM button latches: a tap lights it and holds aim. Everything held is let go when the window loses
  // focus (another app, a notification) and when the chat opens, but the latch was kept: AIM stayed lit with the
  // survivor no longer aiming, and the next tap only switched the light off. A latch the game no longer holds goes.
  {
    const { Input: In } = await import('../src/core/Input');
    const { TouchControls } = await import('../src/ui/TouchControls');
    const held = new In({ requestPointerLock: noop } as unknown as HTMLElement);
    held.enabled = true;
    held.uiNav = false;
    const lit = new Set(['on']);
    const touch = { input: held, latched: new Set(['aim']), buttons: new Map([['aim', { classList: { remove: (c: string) => lit.delete(c) } }]]) };
    const sync = () => (TouchControls.prototype.sync as (() => void) | undefined)?.call(touch);
    held.virtual('Touch', 'aim', true);
    sync();
    const kept = touch.latched.has('aim') && lit.has('on') && held.held('aim');
    held.clear();
    sync();
    const dropped = !touch.latched.size && !lit.has('on') && !held.held('aim');
    const src = readFileSync(new URL('../src/core/Input.ts', import.meta.url), 'utf8');
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    const everyFrame = /private updateHud\(dt: number\): void \{[^]*?this\.touch\.sync\(\);/.test(game) && /window\.addEventListener\('blur', \(\) => \{\s*this\.down\.clear\(\);/.test(src);
    check(kept && dropped && everyFrame,
      `touch: a latched AIM goes dark when the game lets go of it (${kept ? 'kept while held' : 'lost while held'}, ${dropped ? 'dark after a release' : 'still lit after a release'})`);
    // With Aim behavior on Toggle the tap is not latched (the game keeps the aim), so AIM went dark as the finger left
    // it with the survivor still aiming. The button is lit from the survivor's own aim, the same way a latch lights it.
    const aimLit = new Set<string>();
    const aimBtn = { buttons: new Map([['aim', { classList: { toggle: (c: string, v: boolean) => { if (v) aimLit.add(c); else aimLit.delete(c); } } }]]) };
    const setAim = (on: boolean) => (TouchControls.prototype.setAim as ((on: boolean) => void) | undefined)?.call(aimBtn, on);
    setAim(true);
    const shown = aimLit.has('lit');
    setAim(false);
    const tc = readFileSync(new URL('../src/ui/TouchControls.ts', import.meta.url), 'utf8');
    check(shown && !aimLit.has('lit') && /private updateHud\(dt: number\): void \{[^]*?this\.touch\.setAim\(p\.aiming\);/.test(game)
      && /\n\.tc-btn\.on, \.tc-btn\.aim\.lit \{[^}]*border-color: var\(--accent\)/.test(readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8')) && /action === 'aim' && settings\.value\.controls\.aimMode === 'toggle'/.test(tc),
      `touch: AIM is lit while the survivor aims, also with Aim behavior on Toggle (${shown ? 'lit from the aim' : 'dark while aiming'})`);
    // At the wheel LIGHT switches the headlights, but its glow stayed with the chest lamp: it glowed on with the
    // headlights off, or stayed dark with them on. The glow follows the light the button switches.
    const { lightShown } = await import('../src/ui/TouchControls') as { lightShown?: (headlights: boolean | null, lamp: boolean) => boolean };
    const glow = lightShown ? [lightShown(null, true), lightShown(null, false), lightShown(false, true), lightShown(true, false)].join(',') : 'no rule';
    const drive = readFileSync(new URL('../src/gameplay/Driving.ts', import.meta.url), 'utf8');
    check(glow === 'true,false,false,true' && /if \(input\.pressed\('flashlight'\)\) this\.lights = !this\.lights;/.test(drive)
      && /private updateHud\(dt: number\): void \{[^]*?this\.touch\.setLight\(lightShown\(wheel \? wheel\.lights && wheel\.vehicle\.engine : null, flashlight\(\)\?\.on \?\? true\)\);/.test(game),
      `touch: LIGHT glows with the headlights at the wheel and with the chest lamp on foot (${glow})`);
  }
  // Aim behavior on Toggle: the toggle was kept at the wheel (where nothing is aimed, and an aim press flipped it
  // unseen), so getting out of a car dropped the survivor straight down the sights. The wheel lets it go, as the
  // handlebars always did.
  {
    const { aimToggle } = await import('../src/gameplay/PlayerController') as { aimToggle?: (pressed: boolean, toggled: boolean, handsTaken: boolean) => boolean };
    // Aiming, then a frame at the wheel, then on foot again; and a press made at the wheel.
    const through = aimToggle ? [aimToggle(true, false, false), aimToggle(false, true, true), aimToggle(false, aimToggle(false, true, true), false), aimToggle(true, false, true), aimToggle(false, true, false)].join(',') : 'no rule';
    const pc = readFileSync(new URL('../src/gameplay/PlayerController.ts', import.meta.url), 'utf8');
    check(through === 'true,false,false,false,true' && /const handsTaken = !!this\.cycle \|\| !!this\.seated\?\.driver;/.test(pc)
      && /this\.aimToggled = aimToggle\(input\.pressed\('aim'\), this\.aimToggled, handsTaken\);/.test(pc) && /if \(handsTaken\) this\.aiming = this\.aimToggled = false;/.test(pc),
      `a toggled aim is let go at the wheel, not kept for the way out of the car (${through})`);
  }
  // A grenade readied with its key held is thrown when the key is let go. The key also read as let go when the pause
  // menu or the chat took the keys and when the window lost focus: the grenade flew as the menu closed, with no key
  // held (solo: 2 grenades, 1 after RESUME), or as another window came to the front. It is put away then.
  {
    const { Input: In } = await import('../src/core/Input');
    const { readiedThrow } = await import('../src/gameplay/Throwables') as { readiedThrow?: (held: boolean, readiedAt: number, letGo: number) => string };
    const keys = new In({ requestPointerLock: noop } as unknown as HTMLElement);
    keys.enabled = true;
    keys.uiNav = false;
    const count = () => (keys as unknown as { letGo?: number }).letGo ?? -1;
    const fate = (at: number) => readiedThrow?.(keys.held('grenade'), at, count()) ?? 'no rule';
    keys.virtual('Touch', 'grenade', true);
    const at = count();
    const held = fate(at);
    keys.virtual('Touch', 'grenade', false);
    const released = fate(at);
    keys.virtual('Touch', 'grenade', true);
    keys.clear();
    const taken = fate(at);
    const src = readFileSync(new URL('../src/core/Input.ts', import.meta.url), 'utf8');
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    const wired = /addEventListener\('blur', \(\) => \{\s*this\.down\.clear\(\);\s*this\.letGo\+\+;/.test(src)
      && /t\.priming = kind;\s*this\.readiedAt = input\.letGo;/.test(game)
      && /const fate = t\.priming === kind \? readiedThrow\(input\.held\(action\), this\.readiedAt, input\.letGo\) : 'held';\s*if \(fate === 'away'\) t\.priming = null;\s*if \(fate === 'thrown'\) \{/.test(game)
      && /private clearIntents\(\): void \{[^}]*this\.wantThrow = null;\s*this\.throws\.priming = null;/.test(game);
    check(held === 'held' && released === 'thrown' && taken === 'away' && wired,
      `a readied grenade is put away, not thrown, when a menu, the chat or another window takes the keys (key held: ${held}, let go: ${released}, keys taken: ${taken})`);
  }
  // Hosting the night on this device, LEAVE GAME asks for a second press. Its words stay on one line of the menu
  // column (30em of 1.55em capitals: about 40 letters) and name the press: it read "LEAVING ENDS THE NIGHT FOR
  // EVERYONE. LEAVE?" on two lines.
  {
    const pause = readFileSync(new URL('../src/ui/PauseMenu.ts', import.meta.url), 'utf8');
    const armed = /export const LEAVE_ENDS_NIGHT = '([^']*)';/.exec(pause)?.[1] ?? '';
    check(armed.length > 0 && armed.length <= 38 && /^LEAVE [A-Z ]+$/.test(armed) && pause.includes('leave.textContent = LEAVE_ENDS_NIGHT;'),
      `pause menu: the host's second-press item is one short line that starts with LEAVE ("${armed}", ${armed.length} letters)`);
  }
  // A controller throws both kinds from one held button: it readies one, and the weapon button switches to the
  // other. With both in the pockets the weapon panel read "HOLD L1" on the grenade line and on the Molotov line.
  {
    const { throwLabels } = await import('../src/core/Input');
    const { plain, padLabel } = await import('../src/core/PadLayout');
    const g = throwLabels('grenade', true, 'pad'), m = throwLabels('molotov', true, 'pad'), one = throwLabels('molotov', false, 'pad');
    const hold = padLabel('grenade');
    check(g.grenade === hold && m.molotov === hold && g.molotov !== hold && m.grenade !== hold && g.molotov === m.grenade && g.molotov.startsWith(`${hold} + `) && /^HOLD \S+ \+ \S+$/.test(plain(g.molotov)),
      `weapon panel on a controller with both: the readied one says "${plain(g.grenade)}", the other "${plain(g.molotov)}"`);
    check(one.grenade === hold && one.molotov === hold, 'weapon panel on a controller with one kind: its line keeps the held button');
    const keys = throwLabels('grenade', true, 'mouse'), phone = throwLabels('grenade', true, 'touch');
    check(keys.grenade !== keys.molotov && keys.grenade.length > 0 && phone.grenade === '' && phone.molotov === '',
      `weapon panel on keys names each key ("${keys.grenade}", "${keys.molotov}"), a phone none`);
    const hud = readFileSync(new URL('../src/ui/HUD.ts', import.meta.url), 'utf8');
    const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    check(/throwLabels\(r\.throwFirst \?\? 'grenade', !!r\.frags && !!r\.molotovs\)/.test(hud) && /throwFirst: this\.input\.throwPick\?\.\(\)/.test(game),
      'weapon panel asks which throwable the held button readies, and the night tells it');
  }
  // The phone's USE button says the prompt's first two words. It read "DRIVE THE" beside a car, "RIDE THE" at a
  // skateboard, "PRY A" at a boarded door and "HOLD TO" over a downed teammate.
  {
    const { shortUse } = await import('../src/ui/TouchControls');
    const says: [string, string][] = [
      ['DRIVE THE HUMVEE, GAS 72%', 'DRIVE'], ['GET IN THE POLICE CAR, GAS 40%', 'GET IN'], ['RIDE THE SKATEBOARD', 'RIDE'],
      ['PRY A BOARD OFF THE DOOR, 2 OF 3', 'PRY'], ['HOLD TO REVIVE DANA', 'REVIVE DANA'], ['HOP OFF THE SKATEBOARD', 'HOP OFF'],
      ['OPEN DOOR', 'OPEN DOOR'], ['TAKE AMMUNITION, 3 LEFT', 'TAKE AMMUNITION'], ['GET OUT, SEAT MOVES OVER', 'GET OUT'],
      ['PICK UP A SECOND KATANA FOR TWO HANDS', 'PICK UP'], ['SELECT WEAPON', 'SELECT WEAPON'],
      // A name of several words is not cut in half: it read "INJECT RAPID", "INJECT HALBERG", "TAKE UNIVERSAL", and
      // "SWAP BASEBALL" where the prompt was "SWAP BASEBALL BAT FOR KATANA" (now worded like a severed arm's).
      ['SWAP FOR KATANA, LEAVES THE BASEBALL BAT', 'SWAP FOR'], ['INJECT RAPID RELOAD SHOT, RELOAD TWICE AS FAST, 90 S', 'INJECT'],
      ['INJECT HALBERG SERUM, ARMOR AGAINST THE DEAD', 'INJECT'], ['TAKE UNIVERSAL AMMO + GRENADES, 3 LEFT', 'TAKE'], ['TAKE M249 SAW, REPLACES M4A1', 'TAKE'],
      ['HOLD TO REVIVE DANA LEE', 'REVIVE'], ['TAKE AT4, REPLACES M4A1', 'TAKE AT4'], ['TAKE M107 .50 CAL, REPLACES M4A1', 'TAKE M107'],
      ['TAKE BANDAGES, 2 LEFT', 'TAKE BANDAGES'], ['SWAP FOR SEVERED ARM, 1 HIT', 'SWAP FOR'], ['PICK UP PIPE WRENCH', 'PICK UP'],
      ['SLOW DOWN TO GET OUT, SEAT MOVES OVER', 'SLOW DOWN'],
      // Held over a downed teammate the prompt counts up, and the button read "REVIVING DANA" for Dana Lee.
      ['REVIVING DANA LEE, 42%', 'REVIVING'], ['REVIVING DANA, 42%', 'REVIVING DANA'], ['PRYING A BOARD OFF, 2/3, 40%', 'PRYING'],
    ];
    const wrong = says.filter(([prompt, want]) => shortUse(prompt) !== want).map(([prompt]) => `"${prompt}" reads "${shortUse(prompt)}"`);
    check(!wrong.length, wrong.length ? `phone: USE label ${wrong.join('; ')}` : `phone: the USE button never stops at "THE", "A" or "HOLD TO", or halfway through a name (${says.length} prompts)`);
    const session = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    check(/`SWAP FOR \$\{what\}, LEAVES THE \$\{WEAPONS\[mine\]\.model\}`/.test(session) && !/`SWAP \$\{WEAPONS\[mine\]/.test(session),
      'a found melee weapon is offered as SWAP FOR it, so the USE button never reads SWAP BASEBALL (or plain SWAP beside the weapon SWAP button)');
  }
  L.setPadModel('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)');
  const auto = names('auto');
  L.setPadModel('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 05c4)');
  const share = L.plain(L.padLabel('inventory'));
  L.setPadModel('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)');
  check(auto === want.playstation && share === 'SHARE' && names('auto') === want.xbox,
    `controller: Auto follows the pad plugged in (DualSense ${auto}, a DualShock 4's view button reads ${share})`);
  check(L.menuButtons().ok === PAD.A && (settings.update((s) => { s.controls.padGlyphs = 'nintendo'; }), L.menuButtons().ok === PAD.B),
    'controller: menus confirm with the bottom button, and with A (the right one) on a Nintendo pad');
  settings.update((s) => { s.controls.padGlyphs = 'auto'; });

  /** Runs frames with buttons held (by physical index) and sticks leaned; what was pressed and held, and the wheel. */
  const frames = (secs: number, down: number[], axes = [0, 0, 0, 0]) => {
    const pressed = new Set<string>(), held = new Set<string>();
    let wheel = 0;
    for (let t = 0; t < secs; t += 1 / 60) {
      buttons.forEach((b, i) => { b.pressed = down.includes(i); b.value = b.pressed ? 1 : 0; });
      pad.axes = axes;
      input.poll(1 / 60);
      for (const a of Object.keys(ACTION_LABELS) as (keyof typeof ACTION_LABELS)[]) {
        if (input.pressed(a)) pressed.add(a);
        if (input.held(a)) held.add(a);
      }
      wheel += input.consumeWheel();
      input.endFrame();
    }
    return { pressed, held, wheel, move: { ...input.move }, turn: input.consumeTurn() };
  };
  const rest = () => frames(0.1, []);
  rest();
  const lbTap = frames(0.1, [PAD.LB]);
  const lbTapUp = rest();
  check(!lbTap.pressed.has('heal') && lbTapUp.pressed.has('heal') && !lbTapUp.pressed.has('grenade'), 'controller: a tap of LB puts on a bandage');
  const ready = frames(0.5, [PAD.LB]);
  check(ready.held.has('grenade') && !ready.pressed.has('heal'), 'controller: holding LB readies a grenade (no bandage)');
  const switched = frames(0.15, [PAD.LB, PAD.Y]);
  const back = frames(0.1, [PAD.LB]);
  const thrown = rest();
  check(switched.held.has('molotov') && !switched.held.has('grenade') && switched.wheel === 0 && !switched.pressed.has('gunsmith') && back.wheel === 0,
    'controller: Y with a throw ready switches to the Molotov (and does not switch weapon)');
  check(!thrown.held.has('molotov') && !thrown.held.has('grenade'), 'controller: letting go of LB throws it');
  input.throwPick = () => 'molotov';
  check(frames(0.5, [PAD.LB]).held.has('molotov') && (rest(), true), 'controller: LB readies whichever the game picks (the last kind thrown)');
  input.throwPick = null;
  frames(0.1, [PAD.Y]);
  const yTap = rest();
  const yHold = frames(0.9, [PAD.Y]);
  const yHoldUp = rest();
  check(yTap.wheel === 1 && yHold.pressed.has('gunsmith') && yHold.wheel === 0 && yHoldUp.wheel === 0, 'controller: a tap of Y switches weapon, holding it opens the gunsmith');
  const bTap = frames(0.1, [PAD.B]);
  rest();
  const bHold = frames(0.6, [PAD.B]);
  rest();
  check(bTap.pressed.has('crouch') && !bTap.pressed.has('prone') && bHold.pressed.has('prone'), 'controller: B crouches, held it goes prone');
  // B that skipped the opening shot (a menu's back) is still down as play begins: it must not crouch.
  input.uiNav = true;
  frames(0.1, [PAD.B, PAD.A]);
  input.uiNav = false;
  const carried = frames(0.6, [PAD.B, PAD.A]);
  rest();
  const fresh = frames(0.1, [PAD.B]);
  rest();
  check(!carried.pressed.has('crouch') && !carried.pressed.has('prone') && !carried.pressed.has('jump') && fresh.pressed.has('crouch'),
    'controller: buttons still held from a menu do nothing in play until let go');

  // Moving buttons about: Tactical puts crouch on the right stick's click and melee on B; Start never moves.
  settings.update((s) => { s.controls.padRemap = L.presetMap('tactical'); });
  const rsTactical = frames(0.1, [PAD.RS]);
  rest();
  const bTactical = frames(0.1, [PAD.B]);
  rest();
  check(rsTactical.pressed.has('crouch') && bTactical.pressed.has('melee') && L.currentPreset() === 'tactical' && L.plain(L.padLabel('crouch')) === 'R3',
    'controller: the Tactical layout crouches on R3 and swings on B (and the prompts say so)');
  const moved = L.moveButton(L.remap(), PAD.X, PAD.A);
  settings.update((s) => { s.controls.padRemap = moved; });
  const aReload = frames(0.1, [PAD.A]);
  rest();
  const xJump = frames(0.1, [PAD.X]);
  rest();
  check(aReload.pressed.has('reload') && xJump.pressed.has('jump') && L.currentPreset() === null, 'controller: a button moved onto another swaps the two');
  check(L.moveButton(L.remap(), PAD.RT, PAD.START).every((v, i) => v === moved[i]) && L.moveButton(L.remap(), PAD.START, PAD.A).every((v, i) => v === moved[i]),
    'controller: Start stays the pause button whatever is moved');
  settings.update((s) => { s.controls.padRemap = [3, 3, 3]; });
  check(L.remap().every((v, i) => v === i), 'controller: a broken saved layout falls back to the standard one');

  // Sticks: dead zones, southpaw and invert.
  settings.update((s) => { s.controls.padRemap = []; s.controls.padDeadzoneMove = 0.14; s.controls.padDeadzoneLook = 0.14; });
  const creep = frames(0.1, [], [0, -0.1, 0, 0]);
  const walk = frames(0.1, [], [0, -0.8, 0, 0]);
  settings.update((s) => { s.controls.padDeadzoneMove = 0.3; });
  const drift = frames(0.1, [], [0, -0.25, 0, 0]);
  check(creep.move.y === 0 && walk.move.y > 0.7 && drift.move.y === 0, `controller: the move dead zone holds a resting stick still and can be raised for drift (${walk.move.y.toFixed(2)} at 0.8)`);
  settings.update((s) => { s.controls.padDeadzoneMove = 0.14; s.controls.padSwapSticks = true; });
  const south = frames(0.1, [], [0.9, 0, 0, -0.9]);
  settings.update((s) => { s.controls.padSwapSticks = false; });
  check(south.move.y > 0.7 && south.turn.x > 0 && Math.abs(south.turn.y) < 1e-9, 'controller: swapped sticks move with the right one and look with the left');
  const up = frames(0.1, [], [0, 0, 0, -0.9]).turn.y;
  settings.update((s) => { s.controls.padInvertY = true; });
  const upInv = frames(0.1, [], [0, 0, 0, -0.9]).turn.y;
  settings.update((s) => { s.controls.padInvertY = false; s.controls.invertY = true; });
  const upMouseInv = frames(0.1, [], [0, 0, 0, -0.9]).turn.y;
  settings.update((s) => { s.controls.invertY = false; });
  check(up < 0 && upInv > 0 && upMouseInv < 0, 'controller: its own invert flips the look stick (the mouse invert leaves it alone)');

  // The same, all the way to the view. The camera turned the thumb's and the stick's look over by the mouse's
  // setting a second time: Invert Y-axis ("mouse and touch") never inverted a thumb drag, and did invert a controller
  // whose own Invert look was off. + is the view going up.
  {
    const { ThirdPersonCamera } = await import('../src/gameplay/ThirdPersonCamera');
    const cam = new ThirdPersonCamera(new THREE.PerspectiveCamera(), {} as Physics);
    const went = (mouseInv: boolean, padInv: boolean, device: 'mouse' | 'thumb' | 'stick'): number => {
      settings.update((s) => { s.controls.invertY = mouseInv; s.controls.padInvertY = padInv; });
      rest();
      cam.pitch = 0;
      if (device === 'mouse') (input as unknown as { lookY: number }).lookY = -40;
      else if (device === 'thumb') input.addTurn(0, -0.1);
      else {
        pad.axes = [0, 0, 0, -0.9];
        input.poll(1 / 60);
        input.endFrame();
      }
      cam.look(input);
      pad.axes = [0, 0, 0, 0];
      return Math.sign(cam.pitch);
    };
    const wrong: string[] = [];
    for (const mouseInv of [false, true]) for (const padInv of [false, true]) {
      for (const [device, inverted] of [['mouse', mouseInv], ['thumb', mouseInv], ['stick', padInv]] as const) {
        const got = went(mouseInv, padInv, device);
        if (got !== (inverted ? -1 : 1)) wrong.push(`${device} up goes ${got > 0 ? 'up' : got < 0 ? 'down' : 'nowhere'} with Invert Y-axis ${mouseInv ? 'on' : 'off'} and the controller's ${padInv ? 'on' : 'off'}`);
      }
    }
    settings.update((s) => { s.controls.invertY = false; s.controls.padInvertY = false; });
    rest();
    check(!wrong.length, wrong.length ? `look: ${wrong.join('; ')}` : 'look: Invert Y-axis turns the mouse and a thumb drag over, the controller\'s Invert look its stick, each once, in all four mixes');
  }

  // Rumble: scaled by the strength setting, a weaker one never cuts a stronger one short, shots kick the trigger.
  const { Rumble } = await import('../src/core/Rumble');
  const played: { type: string; p: Record<string, number> }[] = [];
  const actuated = { vibrationActuator: { effects: ['dual-rumble', 'trigger-rumble'], playEffect: (type: string, p: Record<string, number>) => { played.push({ type, p }); return Promise.resolve(); } } } as unknown as Gamepad;
  const r = new Rumble();
  settings.update((s) => { s.controls.vibrationStrength = 0.5; });
  r.play(actuated, 1, 400, 'blast', 0);
  const cut = r.play(actuated, 0.3, 80, 'shot', 100);
  const after = r.play(actuated, 0.3, 80, 'shot', 500);
  settings.update((s) => { s.controls.vibration = false; });
  const off = r.play(actuated, 1, 100, '', 1000);
  settings.update((s) => { s.controls.vibration = true; s.controls.vibrationStrength = 1; });
  check(played[0]?.p.strongMagnitude === 0.5 && !cut && after && played[1]?.type === 'trigger-rumble' && played[1].p.rightTrigger > 0 && !off && played.length === 2,
    'controller: rumble follows the strength setting, keeps a blast going through gunfire, kicks the trigger on shots, and stays off when off');

  // Moving a button in Settings: the next button pressed is where it goes; Start leaves it.
  let got: number | null = null;
  input.capturePad = (b) => { got = b; };
  frames(0.1, [PAD.DOWN]);
  rest();
  const first = got;
  input.capturePad = (b) => { got = b; };
  frames(0.1, [PAD.START]);
  rest();
  check(first === PAD.DOWN && got === -1, 'controller: Settings hears the next button pressed when one is being moved (Start backs out)');
}

// Online on a phone the chat and the speaking list sit over the move stick's zone. `#ui-root > *` hands
// every overlay pointer events, so the column has to give them back, or touches on a chat line (a third
// of the zone once a few lines came in) never reach the stick. Only the open chat box takes them.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const prop = (sel: string, name: string) => {
    const esc = sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&');
    // The last rule with exactly this selector that sets the property.
    const rules = [...css.matchAll(new RegExp(`(?:^|[\\n}])\\s*${esc}\\s*\\{([^}]*)\\}`, 'g'))];
    const vals = rules.map((r) => r[1].match(new RegExp(`(?:^|[;{\\s])${name}:\\s*([^;]+);`))?.[1].trim()).filter(Boolean);
    return vals.at(-1) ?? null;
  };
  // A panel's row of buttons wraps onto a second row when it runs out of room. Without it the buttons were squeezed
  // and each label broke in two: SERVERS ARE FULL has four buttons, and at UI scale 140% none fit their words.
  check(prop('.actions', 'display') === 'flex' && prop('.actions', 'flex-wrap') === 'wrap',
    'a row of buttons that does not fit wraps to a second row (labels stay whole)');
  const pointer = (sel: string) => prop(sel, 'pointer-events');
  check(pointer('#ui-root > .comms-hud') === 'none', 'touch: the in-game chat column lets touches through to the move stick');
  check(pointer('.chat-game') === 'none', 'touch: closed chat lines let touches through');
  check(pointer('.chat-game.open') === 'auto', 'the open chat box still takes clicks');
  // The opening shot skips on a tap or click on the canvas: its black bars and "TAP TO SKIP" line must
  // let it through (a tap on the line itself, or on a bar, did nothing).
  check(pointer('#ui-root > .letterbox, #ui-root > .skip') === 'none', 'touch: a tap on the intro bars or the skip line skips the opening shot');
  // In a small window (a 960x540 game frame) the centred interaction prompt ran over the chat column's lines.
  // The prompt wraps to the band the column leaves in the middle, so both read the column's width from one place.
  check(prop('.comms-hud', 'width') === 'var(--comms-w)' && /^min\(/.test(prop('#ui-root', '--comms-w') ?? '')
    && /^calc\(100vw - 2 \* \(3vw \+ var\(--comms-w\)\)/.test(prop('.prompt', 'max-width') ?? ''),
    'the interaction prompt wraps beside the chat column instead of printing over its lines');
  // A resize rewraps the chat lines (a smaller window narrows the column, a phone turns or goes fullscreen), and
  // the newest line sat cut off below the log until another came in: the log re-pins itself when it changes size.
  const chat = readFileSync(new URL('../src/ui/ChatBox.ts', import.meta.url), 'utf8');
  check(/new ResizeObserver\([^]*?scrollTop = this\.log\.scrollHeight[^]*?\.observe\(this\.log\)/.test(chat),
    'the in-game chat keeps its newest line in view when the window changes size');
  // Panels centre themselves with a CSS translate(-50%); a slide-in that leaves GSAP's transform behind can freeze
  // that as pixels, and the leaderboard (taller once its rows come in) sat 193 px low with its bottom cut off.
  const slides = ['../src/ui/MainMenu.ts', '../src/ui/PauseMenu.ts', '../src/gameplay/GameSession.ts']
    .flatMap((f) => readFileSync(new URL(f, import.meta.url), 'utf8').match(/gsap\.fromTo\([^;]*\{ opacity: 0, x: 24 \}[^;]*;/g) ?? []);
  check(slides.length === 4 && slides.every((s) => s.includes("clearProps: 'transform'")),
    `menu and table panels hand their centring back to the stylesheet after sliding in (${slides.length} slides)`);
  // On the Humvee's roof gun both hands are on the .50, but the bag still marked the PRIMARY card as in the hands
  // (the HUD's slot row did too). Both go by Arsenal.out, which is none of the survivor's own slots on a mounted gun.
  const bag = readFileSync(new URL('../src/ui/Inventory.ts', import.meta.url), 'utf8');
  const session = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  check((bag.match(/a\.out === '(?:primary|secondary|melee)'/g) ?? []).length === 3 && !/a\.active ===|a\.meleeOut\b/.test(bag)
    && /JSON\.stringify\(\[a\.primary, a\.secondary, a\.out,/.test(bag) && /\n {6}slot: a\.out,/.test(session),
    'the bag and the HUD mark the weapon in the hands by Arsenal.out (none on a mounted gun)');
  // The main menu hides when a panel would slice through its words, but that was decided only as the panel opened:
  // a window that shrank afterwards (leaving fullscreen, a phone turning) had the panel printed over menu words.
  const menu = readFileSync(new URL('../src/ui/MainMenu.ts', import.meta.url), 'utf8');
  check(/new ResizeObserver\(\(\) => this\.coverMenu\(\)\)/.test(menu) && /\.observe\(this\.el\)/.test(menu) && /\.observe\(el\)/.test(menu),
    'the main menu re-checks whether a panel covers it when the window or the panel changes size');
  // The pause menu decided it the same way, once: with its settings open, a window that shrank to 768 px (a tablet
  // turned upright) had the panel printed over PAUSED and every item, and one opened narrow and then widened kept the
  // menu hidden beside the panel.
  {
    const pause = readFileSync(new URL('../src/ui/PauseMenu.ts', import.meta.url), 'utf8');
    const watches = /new ResizeObserver\(\(\) => this\.coverMenu\(\)\)/.test(pause) && /\.observe\(this\.el\)/.test(pause) && /\.observe\(panel\)/.test(pause);
    const cover = /private coverMenu\(\): void \{[^]*?\n {2}\}/.exec(pause)?.[0] ?? '';
    const bothWays = /panelCoversMenu\(this\.panel, this\.main\)/.test(cover) && /opacity: covered \? 0 : 1/.test(cover) && /pointerEvents = covered \? 'none' : ''/.test(cover);
    const fresh = /closeSettings\(\): void \{[^]*?unobserve\(this\.panel\)[^]*?this\.covered = false;/.test(pause) && /hide\(\): void \{[^]*?this\.sizes\?\.disconnect\(\)/.test(pause);
    check(watches && bothWays && fresh,
      `the pause menu re-checks whether a panel covers it when the window or the panel changes size (${watches ? 'watches both' : 'decided once'}, ${bothWays ? 'hides and shows' : 'one way only'})`);
  }
  // The touch hint said "Turn your phone sideways." to tablets already on their side (1024x768, 1024x600; phones on
  // their side hide the hint): that sentence shows only while the screen is upright.
  check(/h\('span', \{ class: 'upright' \}, ' Turn your phone sideways\.'\)/.test(menu) && prop('.menu-hint .upright', 'display') === 'none'
    && /@media \(orientation: portrait\) \{ \.menu-hint \.upright \{ display: inline; \} \}/.test(css),
    'touch: the menu asks to turn the screen sideways only while it is upright');
  // Settings on an upright phone (390 px): beside the 220 px controls each label got about 46 px and its hint one word
  // a line, and the fifth tab ran off the panel. The one-column rule sat above the .row rules it meant to override.
  const narrow = css.search(/@media \(max-width: 480px\) \{\s*\.row, \.row:has\(\.mic-test\), \.row:has\(\.stick-zone\) \{ grid-template-columns: 1fr;/);
  const rowRules = [...css.matchAll(/(?:^|[\n}])\s*\.row(?::has\(\.(?:mic-test|stick-zone)\))?\s*\{[^}]*grid-template-columns/g)].map((m) => m.index ?? 0);
  check(narrow > 0 && rowRules.length >= 3 && rowRules.every((i) => i < narrow)
    && /@media \(max-width: 480px\) \{[^@]*\.tabs \{ flex-wrap: wrap;/.test(css),
    `settings lay out in one column on upright phones and the tabs wrap (${rowRules.length} row rules before it)`);
  // On an upright phone the Settings panel's bottom edge ran through "Touch controls on." (390x844, 360x780, 412x915):
  // the hint and the build line hide while a panel crosses a line of them, and come back when it closes.
  check(/private coverMenu\(\)[^]*?querySelectorAll\('\.menu-hint, \.menu-footer'\)\)[^\n]*toggle\('under-panel', panelCrossesText\(this\.panel, e\)\)/.test(menu)
    && /private closePanel\(\)[^]*?classList\.remove\('under-panel'\)[^]*?gsap\.to\(p,/.test(menu)
    && prop('.menu-hint.under-panel, .menu-footer.under-panel', 'visibility') === 'hidden',
    'the menu hint and build line hide while a panel runs over them');
  // Held upright, "TURN YOUR PHONE SIDEWAYS TO PLAY" (35 px across the top) hid the creator's title and name box, DONE
  // on a tablet, and half of the armory's BACK: the bar's height is one variable and both screens start below it.
  const turn = css.match(/@media \(orientation: portrait\) and \(pointer: coarse\) \{([^@]*)\n\}/)?.[1] ?? '';
  check(/body\.touch-play \{ --turn-bar: calc\(35px \+ env\(safe-area-inset-top\)\); \}/.test(turn)
    && /body\.touch-play::after \{[^}]*box-sizing: border-box;[^}]*height: var\(--turn-bar\);/.test(turn)
    && /body\.touch-play \.creator, body\.touch-play \.armory \{ top: var\(--turn-bar\); \}/.test(turn),
    'touch: the survivor creator and the armory start below the turn-sideways bar on an upright screen');
  // On a phone the ammo panel is 0.75 of the HUD's letter size, and the item counts (BANDAGE × 2, GRENADE × 2, …)
  // and the fire mode kept the desktop's fraction inside it: 6.7 px letters, too small to read. They keep the
  // desktop's size in HUD letters.
  const em = (sel: string) => parseFloat(prop(sel, 'font-size') ?? 'NaN');
  const phonePanel = em('body.touch-play .weapon-panel');
  const small = [['.w-heal', 'body.touch-play .weapon-panel .w-heal'], ['.w-mode', 'body.touch-play .weapon-panel .w-mode']]
    .map(([desk, phone]) => [em(desk), phonePanel * em(phone)]);
  check(small.every(([desk, phone]) => phone >= desk * 0.98),
    `touch: the item counts and fire mode under the ammo are as big as on a desktop (${small.map(([d, p]) => `${p.toFixed(3)} vs ${d}`).join(', ')} em)`);
  // The gun's name over the ammo kept the desktop's 0.82 of the panel: 8.6 px on a phone, the smallest text on the
  // screen once the lines under it had grown. It is as big as the fire mode there.
  const phoneGun = phonePanel * em('body.touch-play .weapon-panel .w-model');
  check(phoneGun >= small[1][1] * 0.999 && phoneGun <= em('.w-model'),
    `touch: the gun's name over the ammo is as big as the fire mode under it (${phoneGun.toFixed(3)} vs ${small[1][1].toFixed(3)} of the HUD's letters)`);
  // The line under a notice ("Very rare. One .50 BMG round …", the driving keys) kept the desktop's 0.55 of the
  // notice on a phone: 7.7 px, the smallest letters on the screen. It is no smaller than the item counts there.
  const noticeSmall = em('body.touch-play .notice') * (em('body.touch-play .notice small') || em('.notice small'));
  check(noticeSmall >= small[0][1] && noticeSmall <= 0.7,
    `touch: the line under a notice is as big as the item counts (${noticeSmall.toFixed(3)} vs ${small[0][1].toFixed(3)} of the HUD's letters)`);
  // A boost chip is a syringe and the time left. The needle pokes 4 px out of the syringe's box and the room for it
  // was the name's margin, so on a phone (no name) it ran into the first digit, which was 7 px tall there.
  // Held on a phone, the bag's cards sat under the thumb buttons (SWAP, RELOAD, MELEE, FIRE … over the melee card
  // and the night's stats). The inventory covers them and lets touches through to them.
  check(+(prop('.inventory', 'z-index') ?? 0) > +(prop('.touch-controls', 'z-index') ?? 0)
    && prop('.inventory', 'pointer-events') === 'none !important' && prop('.inventory *', 'pointer-events') === 'none',
    'touch: the held bag covers the thumb buttons and touches still reach them');
  // On a phone the pause menu stands in the HUD's left column: PAUSED was printed over the item counts, and over the
  // ammo at 568x320 (nine crossings). The ammo or the gauges and the boost chips hide under it; health stays.
  check(prop('body.touch-play #ui-root:has(> .pause) :is(.weapon-panel, .car-panel, .vitals .boosts)', 'visibility') === 'hidden',
    'touch: the ammo panel and boost chips hide under the pause menu');
  // The held bag covers a phone's screen, where the HUD stands at the top: the ammo and item counts showed through
  // under INVENTORY, the prompt under the cards (13 crossings at 568x320, 5 at 844x390). They hide while it is open.
  // In a desktop window too: the prompt ran through the night's stats at 1280x720 and 1920x1080, and at 960x540 the
  // goals stood under INVENTORY, the ammo under the stats and the health bar under the list of keys.
  check(prop('#ui-root:has(> .inventory) :is(.weapon-panel, .car-panel, .vitals .boosts, .hud-top, .prompt, .feed, .goals, .waypoint)', 'visibility') === 'hidden'
    && !/body\.touch-play #ui-root:has\(> \.inventory\)/.test(css),
    'the ammo panel, boost chips, timer, prompt, feed and goals hide under the held bag on every device, not only on a phone');
  // A drawn controller button sits centred on the capitals beside it. The lettered ones (R1, R2, R3, SELECT) hung 5
  // to 8 px under a prompt's words: `vertical-align` moved the letters inside them, not the box, and their offsets
  // were too deep. With `contain: layout` it moves the box's bottom edge: -(height / 2 - 0.41 / font size) em each.
  {
    const em = (sel: string, name: string) => parseFloat(prop(sel, name) ?? 'NaN');
    const off = ['.pb', '.pb-stick', '.pb-bumper', '.pb-trigger', '.pb-meta'].map((sel) => {
      const want = -(em(sel, 'height') / 2 - 0.41 / em(sel, 'font-size'));
      return { sel, got: em(sel, 'vertical-align'), want };
    }).filter((r) => !(Math.abs(r.got - r.want) < 0.02));
    check(prop('.pb', 'contain') === 'layout' && !off.length,
      off.length ? `controller buttons off the capitals' centre: ${off.map((r) => `${r.sel} ${r.got}em, wants ${r.want.toFixed(2)}em`).join('; ')}`
        : 'controller: every drawn button (face, stick, bumper, trigger, SELECT) is centred on the capitals beside it');
  }
  // The bag's list of keys: with a controller the button is drawn inside the row's key cap. The cap's style, written
  // for any span in the list, reached the drawn button too (a wide dim box each, no shapes), and on the words'
  // baseline the lettered buttons hung 5 to 6 px low. The cap is the row's own span; pad rows centre button and words.
  check(prop('.inv-keys > div > span', 'border') !== null && prop('.inv-keys span', 'border') === null && prop('.inv-keys span', 'display') === null
    && prop('.inv-keys > div > span.pad', 'border') === 'none'
    && prop('.inv-keys.pad > div', 'display') === 'flex' && prop('.inv-keys.pad > div', 'align-items') === 'center'
    && /h\('div', \{\}, h\('span', \{ class: 'pad' \}, \.\.\.richNodes\(glyph\(/.test(readFileSync(new URL('../src/ui/Inventory.ts', import.meta.url), 'utf8')),
    'controller: the bag draws its buttons as buttons (the key cap style stops at the row\'s own span) and centres each on its words');
  // With a keyboard a row was a key cap in a line of text: words too long for their column ("Go prone (dive when
  // sprinting)" at a UI scale of 1.4) wrapped back under the cap. A row lays the cap and the words side by side.
  check(prop('.inv-keys > div', 'display') === 'flex' && prop('.inv-keys > div', 'align-items') === 'baseline' && prop('.inv-keys > div > span', 'flex') === 'none',
    'the bag\'s key list keeps long words beside their key cap when they wrap');
  // The health bar hides under the bag in a window too short for both. "Short" was 700 px, right at a UI scale of 1;
  // the bag grows with the scale, so at 1.2 and 1.4 the health number showed through the bag's list of keys in
  // 1280x720 to 1600x900 windows. It is counted in the HUD's letters now, and only where the panel is under the bag.
  {
    const m = /\nbody:not\(\.touch-play\) #ui-root:has\(> \.inventory\) \.vitals \{\s*translate: 0 clamp\(0px, min\((\d+)em - 100vh, 3vw \+ min\(260em \/ 14, 30vw\) \+ 1em - \(100vw - min\((\d+)px, 92vw\)\) \/ 2\) \* 9999, 100vh\); \}/.exec(css);
    const box = /\n\.inv-box \{ width: min\((\d+)px, 92vw\); \}/.exec(css);
    const hidden = (w: number, h: number, ui: number): boolean => {
      const em = 14 * ui;
      return !!m && Math.min(Number(m[1]) * em - h, 0.03 * w + Math.min(260 * ui, 0.3 * w) + em - (w - Math.min(Number(m[2]), 0.92 * w)) / 2) > 0;
    };
    // Measured on a real night with the bag open: where the two met, and where the panel stood clear.
    const met: [number, number, number][] = [[1366, 625, 1], [1280, 720, 1.2], [1366, 768, 1.2], [1440, 800, 1.2], [1280, 720, 1.4], [1366, 768, 1.4], [1440, 800, 1.4], [1600, 900, 1.4]];
    const clear: [number, number, number][] = [[1280, 720, 0.8], [1280, 720, 1], [1366, 768, 1], [1920, 1080, 1], [1600, 900, 1.2], [1920, 1080, 1.2], [1920, 1000, 1.4], [1920, 1080, 1.4]];
    const wrong = [...met.filter((c) => !hidden(...c)).map((c) => `${c[0]}x${c[1]} at ${c[2]} shows`), ...clear.filter((c) => hidden(...c)).map((c) => `${c[0]}x${c[1]} at ${c[2]} hides`)];
    check(!!m && !!box && m[2] === box[1] && !wrong.length && !/@media \(max-height: 700px\) \{\s*body:not\(\.touch-play\) #ui-root:has\(> \.inventory\) \.vitals/.test(css),
      !m || !box ? 'desktop: the health bar under the bag is not counted in the UI scale' : wrong.length ? `desktop: the health bar under the bag: ${wrong.join(', ')}`
        : `desktop: the health bar hides under the bag in a window under ${m[1]}em of the HUD's letters tall, at any UI scale, and stays where it stands clear`);
  }
  // Tonight's goals sit at the top left, where the menu's title lands in a short window: online (five items) in a
  // 960x540 or 800x450 frame MENU was printed over the last goal. The card hides under the menu.
  check(prop('#ui-root:has(> .pause) .goals', 'visibility') === 'hidden', "tonight's goals hide under the pause menu");
  // YOU DIED on a phone held sideways: in one column the page ran 488 px on an 844x390 screen and 572 px on 568x320
  // after a long run, RETRY and MAIN MENU under the fold. On short screens the stats stand beside the rest.
  const short = css.match(/@media \(max-height: 500px\) and \(min-width: 560px\) \{([^@]*)\n\}/)?.[1] ?? '';
  check(/\.results-main:not\(\.team\) \{ display: grid; grid-template-columns: [^;]+;/.test(short)
    && /\.results-main:not\(\.team\) > \* \{ grid-column: 1; \}/.test(short)
    && /\.results-main:not\(\.team\) > \.results-stats \{ grid-column: 2; grid-row: 1 \/ span 5;/.test(short)
    && css.indexOf('@media (max-height: 500px) and (min-width: 560px)') > css.indexOf('@media (max-height: 760px)'),
    'touch: the results page keeps RETRY on a sideways phone (stats beside the rest on short screens)');
  // The co-op results row has six cells (the name, four stats and XP). The narrow layout kept five columns from before
  // XP was a cell, so under 861 px XP wrapped beneath the name and each row was 30 px taller. Every layout wide
  // enough for one line a row has a column for each cell.
  const results = readFileSync(new URL('../src/ui/ResultsScreen.ts', import.meta.url), 'utf8');
  const cells = (results.match(/h\('div', \{ class: `team-row[^]*?\n {6}\);/)?.[0].match(/\n {8}h\('div'/g) ?? []).length;
  const columns = [...css.matchAll(/\.team-row \{ (?:display: grid; )?grid-template-columns: ([\d.]+fr) repeat\((\d+), 1fr\)/g)].map((m) => 1 + +m[2]);
  check(cells === 6 && columns.length === 2 && columns.every((n) => n === cells),
    `co-op results: a column for every cell of a survivor's row (${cells} cells, columns ${columns.join(' and ')})`);
  // Online the chat column stands over the menu's lower items (it is drawn above the menu): three fresh lines were
  // printed across PLAYERS, SETTINGS and LEAVE GAME. It hides under the menu, like the goals.
  check(prop('#ui-root:has(> .pause) .comms-hud', 'visibility') === 'hidden', 'the chat column hides under the pause menu');
  // A panel opened from the pause menu (settings, players) ends 6vw from the right edge of the window and the weapon
  // panel 3vw from it, so the panel's edge ran through the ammunition at any window size ("30 / 150" read "150").
  // Its left edge runs through the driver's panel and the prompt in the middle. The three hide while one is open.
  {
    // (Each block's own first rule: later ones move them on a phone.)
    const vw = (sel: string, side: string) => Number(new RegExp(`\\n\\${sel} \\{ position: absolute; ${side}: ([\\d.]+)vw`).exec(css)?.[1] ?? NaN);
    const mid = (sel: string) => new RegExp(`\\n\\${sel} \\{ position: absolute; left: 50%`).test(css);
    const pauseSrc = readFileSync(new URL('../src/ui/PauseMenu.ts', import.meta.url), 'utf8');
    check(vw('.panel', 'right') > vw('.weapon-panel', 'right') && mid('.car-panel') && mid('.prompt')
      && prop('#ui-root:has(> .pause > .panel) :is(.weapon-panel, .car-panel, .prompt)', 'visibility') === 'hidden' && /this\.el\.append\(panel\)/.test(pauseSrc),
      `the weapon panel, the driver's panel and the prompt hide while the pause menu has a panel open (the panel ends ${vw('.panel', 'right')}vw from the right edge, the weapon panel ${vw('.weapon-panel', 'right')}vw)`);
    // In a small window the panel's left edge reaches the health panel as well: at 960x600 the health number was cut,
    // at 900x600 and 800x600 it was wholly under the panel (a headless night). The panel is 620 px wide and ends 6vw
    // from the right; the health panel starts 3vw in and is at most 30vw wide, so the two meet under 620 / 0.61 px.
    {
      const panelW = Number(/\n\.panel \{ position: absolute; right: 6vw; [^}]*width: min\((\d+)px, 88vw\)/.exec(css)?.[1] ?? NaN);
      const vit = /\n\.vitals \{ position: absolute; left: 3vw; bottom: 4vh; width: min\(calc\(260em \/ 14\), 30vw\); \}/.test(css);
      const under = Number(/\n@media \(max-width: (\d+)px\) \{ body:not\(\.touch-play\) #ui-root:has\(> \.pause > \.panel\) \.vitals \{ visibility: hidden; \} \}/.exec(css)?.[1] ?? NaN);
      const meet = panelW / (1 - 0.06 - 0.03 - 0.3);
      check(vit && under >= meet && under < meet + 40, `the health panel hides under a pause menu panel in a window too small for both (they meet under ${Math.round(meet)} px, hidden under ${under} px)`);
    }
    // The field gunsmith's panel sits at the weapon panel's own right edge with the HUD still up, and its lower edge
    // ran through the ammunition (1280x720, 1024x700) or the fire mode (1366x650). The weapon panel hides under it.
    const smith = Number(/\n\.panel\.gunsmith-panel \{[^}]*right: ([\d.]+)vw/.exec(css)?.[1] ?? NaN);
    const sessionSrc = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
    check(smith === vw('.weapon-panel', 'right') && prop('#ui-root:has(> .gs-layer) .weapon-panel', 'visibility') === 'hidden'
      && /const el = h\('div', \{ class: 'gs-layer' \}[^]*?this\.ui\.append\(el\)/.test(sessionSrc),
      `the weapon panel hides while the gunsmith is open in the field (both end ${smith}vw from the right edge)`);
    // The notice stays up as well (12vh down, two lines), and the centred panel rose into it in windows under about
    // 700 px high: HORDE INCOMING sliced and its second line hidden at 900x600. The panel starts under the notice
    // where the middle has no room, and stays on the screen; the health panel hides where the lowered panel meets it.
    {
      const noticeTop = Number(/\n\.notice \{ position: absolute; left: 50%; top: (\d+)vh;/.exec(css)?.[1] ?? NaN);
      const rule = /\nbody:not\(\.touch-play\) \.gs-layer > \.gunsmith-panel \{ transform: translateY\(max\(-50%, calc\(([\d.]+)em - (\d+)vh\)\)\); max-height: min\(82vh, calc\((\d+)vh - ([\d.]+)em\)\); \}/.exec(css);
      const [em, up, tall, off] = rule ? rule.slice(1).map(Number) : [NaN, NaN, NaN, NaN];
      // The notice: a line at 1.15em and a small one at 0.55 of that with 0.7em above it, at a line height of 1.2 at most.
      const noticeEm = 1.15 * 1.2 + 1.15 * 0.55 * (0.7 + 1.2);
      check(50 - up === noticeTop && em >= noticeEm && off === em && tall <= 100 - noticeTop - 2,
        `the gunsmith's panel starts under the notice in a short window (${50 - up}vh + ${em}em down, the notice ends ${noticeTop}vh + ${noticeEm.toFixed(2)}em down) and ends on the screen`);
      const smithW = Number(/\n\.panel\.gunsmith-panel \{ width: min\((\d+)px, 92vw\)/.exec(css)?.[1] ?? NaN);
      const under = Number(/\n@media \(max-width: (\d+)px\) \{ body:not\(\.touch-play\) #ui-root:has\(> \.gs-layer\) \.vitals \{ visibility: hidden; \} \}/.exec(css)?.[1] ?? NaN);
      const meet = smithW / (1 - smith / 100 - 0.03 - 0.3);
      check(under >= meet && under < meet + 40, `the health panel hides under the gunsmith's panel in a window too small for both (they meet under ${Math.round(meet)} px, hidden under ${under} px)`);
      // Tonight's goals stay up too, 3vw in and 12em wide in a narrow window: at 800x600 and UI scale 1.4 the panel
      // stood over 43 px of the card. It hides wherever the two can meet, at the largest UI scale the slider gives.
      const goalsEm = Number(/\n\.goals \{ position: absolute; left: 3vw; [^}]*width: min\(19em, 30vw, max\((\d+)em, /.exec(css)?.[1] ?? NaN);
      const scaleMax = Number(/row\('UI scale', slider\([\d.]+, ([\d.]+),/.exec(readFileSync(new URL('../src/ui/SettingsPanel.ts', import.meta.url), 'utf8'))?.[1] ?? NaN);
      const goalsUnder = Number(/\n@media \(max-width: (\d+)px\) \{ body:not\(\.touch-play\) #ui-root:has\(> \.gs-layer\) \.goals \{ visibility: hidden; \} \}/.exec(css)?.[1] ?? NaN);
      const goalsMeet = (smithW + goalsEm * 14 * scaleMax) / (1 - smith / 100 - 0.03);
      check(goalsUnder >= goalsMeet && goalsUnder < goalsMeet + 40, `tonight's goals hide under the gunsmith's panel in a window too narrow for both (at UI scale ${scaleMax} they meet under ${Math.round(goalsMeet)} px, hidden under ${goalsUnder} px)`);
    }
  }
  // Online the night is not blurred behind the menu, and a panel was 6% see-through: the timer and the prompt
  // showed as faint letters under SETTINGS and PLAYERS. Over the running game a panel is solid.
  const livePanel = prop('.pause.live > .panel', 'background') ?? '';
  check(/rgb\(\d+, \d+, \d+\)$/.test(livePanel) && !/rgba|transparent|\/ *0?\./.test(livePanel)
    && /backdrop-filter: none/.test(css.match(/\n\.pause\.live \{[^}]*\}/)?.[0] ?? ''),
    `online: a panel over the running night is solid, the HUD does not show through (${livePanel})`);
  const needle = -parseFloat(prop('.boost-chip .ico::after', 'right') ?? '0');
  const room = parseFloat(prop('.boost-chip .ico', 'margin-right') ?? '0');
  const phoneTime = em('body.touch-play .vitals') * em('body.touch-play .boost-chip') * em('body.touch-play .boost-chip .t');
  check(needle > 0 && room >= needle && phoneTime >= em('.boost-chip') * 0.98,
    `boost chips: the needle clears the time left (${room} px room for ${needle} px), as big on a phone as on a desktop (${phoneTime.toFixed(3)} em)`);
  // Boost chips stack up over the health panel, and the online chat column sat at a fixed height above it: with
  // all five running it printed its lines over the chips (54 px deep at 1280x720). The HUD hands the panel's height
  // to the stylesheet and the column lifts clear.
  const hud = readFileSync(new URL('../src/ui/HUD.ts', import.meta.url), 'utf8');
  check(/new ResizeObserver\([^]*?--vitals-h[^]*?\.observe\(vitals\)/.test(hud) && /var\(--vitals-h/.test(prop('.comms-hud', 'bottom') ?? ''),
    'the in-game chat column lifts clear of boost chips stacked over the health panel');
  // On a phone the health bar sits right over the ammo panel, and chips stacked over the name pushed it down into the
  // gun slots: there they take the column under the pause button instead.
  check(prop('body.touch-play .vitals .boosts', 'position') === 'absolute' && prop('body.touch-play .vitals .boosts', 'flex-direction') === 'column',
    'touch: boost chips stack under the pause button, clear of the health bar and the gun slots');
  // The main menu's height bands each fit the column at one window height, and windows just under it (701 px,
  // 1536x864 laptops at about 714, 861 with the name hint) had SETTINGS and CREDITS under the fold with PLAY open,
  // as did half-screen laptop windows (683 px wide), which had no band at all: the bands start at 601 px wide.
  // Each band names the height it fits (holiday logo a bit more) and the column shrinks to it, never under 3/4
  // size at the bottom of a band. `node client/dev/menu-sweep.cjs` measures it in a browser.
  const bands = [...css.matchAll(/@media \(min-width: 601px\) and \(min-height: (\d+)px\)[^{]*\{/g)].map((m) => {
    let depth = 1, i = m.index + m[0].length;
    while (depth && i < css.length) { depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0; i++; }
    const body = css.slice(m.index + m[0].length, i - 1);
    const fit = (sel: string) => Number(body.match(new RegExp(`(?:^|[\\n}])\\s*${sel.replace(/\./g, '\\.')}\\s*\\{\\s*--menu-fit:\\s*(\\d+);`))?.[1]);
    const top = Number(m[0].match(/max-height: (\d+)px/)?.[1] ?? Infinity);
    const low = [501, 701, 861].filter((h) => h <= top).at(-1)!;
    return { low, plain: fit('.menu'), holiday: fit('.menu.holiday'), body };
  });
  const shrink = /font-size:\s*min\(1em, calc\(100vh \* 14 \/ var\(--menu-fit\) \* max\(1, var\(--ui-scale\)\)\)\)/;
  check(bands.length === 3 && shrink.test(bands[0].body) && prop('#ui-root', 'font-size') === 'calc(14px * var(--ui-scale))'
    && bands.every((b) => b.plain > 0 && b.holiday >= b.plain && b.low / b.holiday >= 0.75),
    `the main menu fits every desktop window height with PLAY open (${bands.map((b) => `${b.low}+: ${b.plain}/${b.holiday}`).join(', ')})`);
}

// The online screens build their buttons again: the lobby on every change in the room, the open games every 3 s, the
// host form when Public or Private is pressed. The focused button went off the page each time, so a controller's
// highlight vanished and its next A only picked the first control (measured with a host and a guest page: focus on
// the page body after each). Focus goes to the control that took the old one's place, in the same row.
{
  const { focusHeir, keepFocus } = await import('../src/ui/dom');
  // A lobby: the code's COPY, two players with three controls each, START. Focus on the second player's second control.
  const lobby = ['code', 'a', 'a', 'a', 'b', 'b', 'b', 'actions'];
  const rule = focusHeir({ group: 'b', inGroup: 1, inAll: 5 }, lobby) === 5
    // A third player joined above them: still that player's control, not the newcomer's.
    && focusHeir({ group: 'b', inGroup: 1, inAll: 5 }, ['code', 'a', 'a', 'a', 'c', 'c', 'c', 'b', 'b', 'b', 'actions']) === 8
    // START under a list that grew.
    && focusHeir({ group: 'actions', inGroup: 0, inAll: 7 }, ['code', 'a', 'a', 'a', 'c', 'c', 'c', 'b', 'b', 'b', 'actions']) === 10
    // That player left: the same place in the list. No group: the same place. Nothing left: nothing.
    && focusHeir({ group: 'b', inGroup: 1, inAll: 5 }, ['code', 'a', 'a', 'a', 'actions']) === 4
    && focusHeir({ group: null, inGroup: 1, inAll: 1 }, [null, null]) === 1
    && focusHeir({ group: null, inGroup: 0, inAll: 0 }, []) === -1;
  // The helper itself, on stand-in elements: a list drawn again with one more row above the focused one.
  type El = { group: string | null; isConnected: boolean; dataset: { focus?: string }; closest: () => El | null; focus: () => void };
  const doc = (globalThis as unknown as { document: Record<string, unknown> }).document;
  const kept = { body: doc.body, activeElement: doc.activeElement };
  const mk = (group: string | null): El => {
    const el: El = { group, isConnected: true, dataset: group === null ? {} : { focus: group }, closest: () => (group === null ? null : el), focus: () => { doc.activeElement = el; } };
    return el;
  };
  let shown = ['a', 'b', 'actions'].map(mk);
  const root = { contains: (e: unknown) => shown.includes(e as El), querySelectorAll: () => shown };
  doc.activeElement = shown[1];
  let next: El[] = [];
  keepFocus(root as unknown as HTMLElement, () => {
    for (const el of shown) el.isConnected = false;
    shown = next = ['a', 'c', 'b', 'actions'].map(mk);
    doc.activeElement = doc.body;
  });
  const followed = doc.activeElement === next[2];
  // Focus elsewhere on the page is left alone.
  doc.activeElement = doc.body;
  keepFocus(root as unknown as HTMLElement, () => { shown = ['a', 'b'].map(mk); });
  const left = doc.activeElement === doc.body;
  Object.assign(doc, kept);
  const online = readFileSync(new URL('../src/ui/OnlineMenu.ts', import.meta.url), 'utf8');
  const used = /const draw = \(\) => keepFocus\(seg, \(\) => seg\.replaceChildren\(/.test(online) && /keepFocus\(where, \(\) => where\.replaceChildren\(/.test(online)
    && /keepFocus\(list, \(\) => list\.replaceChildren\(/.test(online) && /class: 'room-row', 'data-focus': r\.roomId/.test(online)
    && /keepFocus\(this\.body, \(\) => \(chat \? chat\.preserve\(draw\) : draw\(\)\)\)/.test(online)
    && /class: 'lobby-entry', 'data-focus': p\.id/.test(online) && /class: 'actions', 'data-focus': 'actions'/.test(online);
  check(rule && followed && left && used, `online screens: a redraw keeps the focus on the same row's control (rule ${rule ? 'holds' : 'broken'}, a redrawn list ${followed ? 'hands it on' : 'drops it'}, the lobby, the open games and the host form ${used ? 'use it' : 'do not all use it'})`);
}

// The same in the menu's own panels: a settings row, the settings tabs, the gunsmith (a gun, a fitting, an option,
// a label on the gun), the loadout's CARRY button and the survivor screen's chips and swatches are all built again
// on a press. Measured on the menu page: after 11 of 14 presses focus was on the page body, so a controller's
// highlight was gone after every choice. Each redraw hands the focus on now.
{
  const src = (f: string) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');
  const settingsSrc = src('SettingsPanel.ts'), smith = src('GunsmithPanel.ts'), loadout = src('LoadoutPanel.ts'), creator = src('CharacterCreator.ts');
  const rows = /const render = \(\) => keepFocus\(wrap, \(\) => \{\n\s*wrap\.replaceChildren\(/.test(settingsSrc) && /keepFocus\(this\.tabs, \(\) => this\.tabs\.replaceChildren\(/.test(settingsSrc);
  const guns = /\n {2}render\(\): void \{\n\s*keepFocus\(this\.el, \(\) => this\.draw\(\)\);\n {2}\}/.test(smith)
    && /class: 'tabs gs-weapons', role: 'tablist', 'data-focus': 'guns'/.test(smith) && /class: 'gs-slots', 'data-focus': 'fittings'/.test(smith) && /class: 'gs-options', 'data-focus': 'options'/.test(smith)
    // A label over the gun is hidden until the stage places it: it takes the focus back then.
    && /if \(el === document\.activeElement\) this\.refocus = s;\n\s*this\.labels\.replaceChildren\(\);/.test(smith)
    && /el\.style\.display = '';\n[^\n]*\n\s*if \(this\.refocus === slot\) \{\n\s*this\.refocus = null;\n\s*el\.focus\(/.test(smith);
  const carry = /keepFocus\(this\.carry, \(\) => this\.carry\.replaceChildren\(/.test(loadout);
  const looks = /keepFocus\(this\.optionsEl, \(\) => this\.optionsEl\.replaceChildren\(\.\.\.out\)\);/.test(creator)
    && /class: 'creator-chips', 'data-focus': slot \}/.test(creator) && /class: 'creator-chips', 'data-focus': 'kits'/.test(creator) && /'data-focus': `color:\$\{key\}`/.test(creator);
  check(rows && guns && carry && looks, `menu panels: a press keeps the focus (settings rows and tabs ${rows ? 'yes' : 'NO'}, gunsmith ${guns ? 'yes' : 'NO'}, loadout carry ${carry ? 'yes' : 'NO'}, survivor screen ${looks ? 'yes' : 'NO'})`);
  // Voice settings: the orange mark on the Mic level bar is the Activation level, but only the mic test's loop moved
  // it. Measured with no test on: the slider at -25 dB and at -65 dB, the mark still at 40% (-48 dB) both times.
  const markMoves = /this\.markThreshold = \(db\) => \{ mark\.style\.left = at\(db\); \};/.test(settingsSrc)
    && /row\('Activation level', slider\(-70, -20, 1, this\.v\('threshold'\), \(x\) => \{ this\.setV\('threshold'\)\(x\); this\.markThreshold\?\.\(x\); \}/.test(settingsSrc);
  check(markMoves, `voice settings: the mark on the mic bar follows the Activation level slider with no mic test running (${markMoves ? 'yes' : 'NO'})`);
  // A running mic test was cut off when the Voice tab was drawn again (a Transmit press, a bound key, UNBLOCK): each
  // meter owned its test and stopped it on leaving the page. Measured with a stand-in microphone: STOP at -44 dB,
  // then TEST MIC and no level after the Transmit press. The panel keeps the test; only the newest meter lets it go.
  const micKept = /private micTest: MicTest \| null = null;/.test(settingsSrc) && !/let test: MicTest/.test(settingsSrc)
    && /if \(!wrap\.isConnected\) \{\n\s*if \(this\.meter === wrap\) stop\(\);\n\s*return;\n\s*\}/.test(settingsSrc)
    && /if \(this\.micTest\) \{\n\s*btn\.textContent = 'STOP';\n\s*requestAnimationFrame\(loop\);\n\s*\} else loop\(\);/.test(settingsSrc);
  check(micKept, `voice settings: a running mic test goes on when the tab is drawn again, and stops when its meter leaves the page (${micKept ? 'yes' : 'NO'})`);
  // Graphics settings: the Preset row lit the preset picked and kept it lit after a single setting left it (Low
  // picked, Film grain turned on or Render distance moved: Low still lit, measured). Every graphics setter marks the
  // row again; the buttons take their state from the settings, so the preset lights again when they match once more.
  const presetMarked = /private setG = [^\n]*=> \{\n\s*settings\.update\(\(s\) => \{ s\.graphics\[k\] = v; \}\);\n\s*this\.markPreset\?\.\(\);\n\s*\};/.test(settingsSrc)
    && /this\.markPreset = \(\) => presets\.forEach\(\(\[p\], i\) => \{\n\s*const on = matchesPreset\(p\);\n\s*presetButtons\[i\]\.classList\.toggle\('on', on\);\n\s*presetButtons\[i\]\.setAttribute\('aria-pressed', String\(on\)\);/.test(settingsSrc)
    // (No row of the tab writes a graphics setting past that setter.)
    && (settingsSrc.match(/s\.graphics\b/g) ?? []).length === 1;
  check(presetMarked, `graphics settings: the Preset row is marked again after every single setting (${presetMarked ? 'yes' : 'NO'})`);
  // The leaderboards' three tabs too (measured with the local server: focus on the page body after each tab press).
  const boardTabs = /keepFocus\(this\.tabs, \(\) => this\.tabs\.replaceChildren\(tab\('survival'/.test(src('LeaderboardPanel.ts'));
  check(boardTabs, `leaderboards: a pressed tab keeps the focus (${boardTabs ? 'yes' : 'NO'})`);
  // USE KEY with a key that is taken changes the account, and the tab is drawn again for it: the answer (SURVIVOR
  // LOADED, NO SURVIVOR SAVED UNDER THAT KEY YET) was written on the line the redraw had thrown away. Measured with
  // the local server: the line read LOADING… and then nothing. One line is kept for the panel's life now.
  const boardSrc = src('LeaderboardPanel.ts');
  const keyNote = /private readonly keyNote = h\('p', \{ class: 'board-note', role: 'status' \}\);/.test(boardSrc) && /const note = this\.keyNote;/.test(boardSrc)
    && !/const note = h\('p'/.test(boardSrc) && /else \{\n\s*this\.keyNote\.textContent = '';\n\s*this\.renderBoard\(this\.tab\);/.test(boardSrc);
  check(keyNote, `leaderboards: the line under the player key box outlives a redraw of the tab, and is cleared on the other tabs (${keyNote ? 'yes' : 'NO'})`);
  // What that line says came from "is there a profile now", but a key nobody had played under gets this browser's
  // survivor saved under it at once: it read SURVIVOR LOADED (measured), and with the server not answering it read
  // NO SURVIVOR SAVED UNDER THAT KEY YET. The account says what the server had, and the line goes by that.
  const accountSrc = readFileSync(new URL('../src/network/Account.ts', import.meta.url), 'utf8');
  const keyAnswer = /async sync\(\): Promise<KeyAnswer> \{\n\s*if \(!\(await net\.check\(\)\)\) return 'offline';/.test(accountSrc)
    && /return \(e as \{ status\?: number \}\)\.status === 404 \? 'none' : 'offline';/.test(accountSrc)
    && /const had = await this\.sync\(\);\n\s*this\.emit\(\);\n\s*return had;/.test(accountSrc)
    && /had === 'found' \? 'SURVIVOR LOADED' : had === 'none' \? 'NO SURVIVOR SAVED UNDER THAT KEY YET'\n\s*: had === 'offline' \? 'COULD NOT REACH THE GAME SERVER' : 'THAT IS NOT A PLAYER KEY';/.test(boardSrc)
    && !/account\.profile \? 'SURVIVOR LOADED'/.test(boardSrc);
  check(keyAnswer, `leaderboards: USE KEY tells a loaded survivor from a key with none saved and from no answer (${keyAnswer ? 'yes' : 'NO'})`);
  // The online screens' message line (CONNECTING…, A JOIN CODE IS 5 LETTERS AND NUMBERS, CODE COPIED) was a plain
  // paragraph: it changed under a screen reader that was told nothing (measured: "paragraph" in Chrome's tree after a
  // short code). It is a status now, and it is still the one line kept outside the body that each view replaces.
  const onlineSrc = src('OnlineMenu.ts');
  const saidAloud = /private readonly status = h\('p', \{ class: 'online-status', role: 'status' \}\);/.test(onlineSrc)
    && /this\.status\.className = `online-status \$\{tone\}`;/.test(onlineSrc) && !/this\.body\.replaceChildren\([^;]*this\.status/.test(onlineSrc);
  check(saidAloud, `online screens: the message line is a status a screen reader announces (${saidAloud ? 'yes' : 'NO'})`);
  // The HUD's notice (THEY COME, a horde, the van, SUPPLY DROP INBOUND) too: Chrome handed a screen reader its words
  // as loose text among the prompt and the timer (measured in a solo night), so nothing said that it had changed.
  const hudSrc = src('HUD.ts');
  const noticeSaid = /this\.notice = h\('div', \{ class: 'notice', role: 'status', style: 'opacity:0' \}\);/.test(hudSrc)
    && /this\.notice\.replaceChildren\(\.\.\.richNodes\(title\), sub \? h\('small', \{\}, \.\.\.richNodes\(sub\)\) : ''\);/.test(hudSrc);
  check(noticeSaid, `HUD: the notice is a status a screen reader announces (${noticeSaid ? 'yes' : 'NO'})`);
  // The two COPY buttons (the lobby's join code, the player key) were `navigator.clipboard?.writeText(...).then(...)`:
  // where the browser has no clipboard for the page (a plain http address, an old browser) the chain stopped at the
  // `?.` and the press said nothing (measured with the clipboard taken away: both lines stayed empty). They go
  // through one helper that answers false there, and say SELECT THE CODE (or KEY) TO COPY IT.
  const domSrc = src('dom.ts');
  const copySays = /export async function copyText\(text: string\): Promise<boolean> \{\n\s*try \{\n\s*await navigator\.clipboard\.writeText\(text\);\n\s*return true;\n\s*\} catch \{\n\s*return false;/.test(domSrc)
    && /void copyText\(m\.code\)\.then\(\(ok\) => this\.say\(ok \? 'CODE COPIED' : 'SELECT THE CODE TO COPY IT'\)\);/.test(onlineSrc)
    && /void copyText\(account\.key\)\.then\(\(ok\) => \{ note\.textContent = ok \? 'KEY COPIED' : 'SELECT THE KEY TO COPY IT'; \}\);/.test(boardSrc)
    && !readdirSync(new URL('../src/ui/', import.meta.url)).some((f) => f.endsWith('.ts') && /clipboard\?\./.test(src(f)));
  check(copySays, `COPY buttons: a browser with no clipboard is told to select the text, not left with silence (${copySays ? 'yes' : 'NO'})`);
  // A game's name is typed by its host (32 characters at most, the box's maxlength) and nothing breaks a name with
  // no space in it: measured, the lobby's title ran 186 px past what the panel shows (462 on an upright phone) and
  // the open games list pushed its DROP IN button 46 px out of the panel on the phone. Both wrap now.
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const namesWrap = /\.online h2, \.room-row b, \.room-row small \{ overflow-wrap: anywhere; \}/.test(css)
    && /\.room-row > div \{ min-width: 0; \}/.test(css) && /\.room-row > \.btn, \.room-row > \.room-state \{ flex: none; \}/.test(css)
    && /maxlength: 32, spellcheck: 'false', value: `\$\{name\}'s safehouse`, 'aria-label': 'Game name'/.test(onlineSrc)
    && /h\('h2', \{\}, m\.name\.toUpperCase\(\)\)/.test(onlineSrc);
  check(namesWrap, `online screens: a long game name with no space in it wraps inside the panel, in the lobby's title and in the open games list (${namesWrap ? 'yes' : 'NO'})`);
  // The lobby is drawn again on every change in the room. One that came while a voice volume slider was being
  // dragged replaced the slider under the hand (measured: dragged to 0.40, a teammate readied up, dragged on to the
  // right end: still 0.40). The redraw waits until the slider is let go, and is not lost.
  const sliderHeld = /this\.body\.addEventListener\('pointerdown', \(e\) => \{\n\s*if \(this\.sliding \|\| !\(e\.target instanceof HTMLElement\) \|\| !e\.target\.matches\('\.vox-vol'\)\) return;\n\s*this\.sliding = true;/.test(onlineSrc)
    && /if \(this\.sliding\) \{\n\s*this\.lobbyDue = true;\n\s*return;\n\s*\}/.test(onlineSrc)
    && /this\.sliding = false;\n\s*if \(this\.lobbyDue && this\.view === 'lobby'\) this\.renderLobby\(\);\n\s*this\.lobbyDue = false;/.test(onlineSrc)
    // (Let go, or the pointer lost: released elsewhere, the window left, the value committed.)
    && /for \(const type of \['pointerup', 'pointercancel', 'blur', 'change'\]\) addEventListener\(type, letGo\);/.test(onlineSrc);
  check(sliderHeld, `lobby: a change in the room waits for a held voice slider to be let go, then draws the lobby (${sliderHeld ? 'yes' : 'NO'})`);
}

// A screen opened from the main menu (settings, credits, the loadout, the survivor screen) took the focus off the
// page as it closed: measured on the menu page, focus was on the page body after each, so a controller's highlight
// was gone and its next step started from PLAY. The item that opened the screen gets the focus back.
{
  const { focusBackTo } = await import('../src/ui/dom');
  const doc = (globalThis as unknown as { document: Record<string, unknown> }).document;
  const kept = { body: doc.body, activeElement: doc.activeElement };
  type El = { isConnected: boolean; focus: () => void };
  const mk = (): El => { const el: El = { isConnected: true, focus: () => { doc.activeElement = el; } }; return el; };
  const item = mk(), other = mk(), inPanel = mk();
  const menu = { contains: (e: unknown) => e === item || e === other } as unknown as HTMLElement;
  const panel = { contains: (e: unknown) => e === inPanel } as unknown as HTMLElement;
  // Opened from the item, focus moved into the panel, closed: back on the item.
  doc.activeElement = item;
  const back = focusBackTo(menu);
  doc.activeElement = inPanel;
  back?.(panel);
  const returned = doc.activeElement === item;
  // Focus fell to the page (the panel's button was removed): back on the item too.
  doc.activeElement = doc.body;
  back?.(panel);
  const fromBody = doc.activeElement === item;
  // Another item was clicked meanwhile: left there. Not opened from the menu: nothing to go back to.
  doc.activeElement = other;
  back?.(panel);
  const leftAlone = doc.activeElement === other;
  doc.activeElement = inPanel;
  const none = focusBackTo(menu) === null;
  Object.assign(doc, kept);
  const menuSrc = readFileSync(new URL('../src/ui/MainMenu.ts', import.meta.url), 'utf8');
  const opens = (menuSrc.match(/this\.focusBack = focusBackTo\(this\.main\)/g) ?? []).length;
  const closes = /this\.focusBack\?\.\(p\);/.test(menuSrc) && /this\.focusBack\?\.\(c\.el\);/.test(menuSrc) && /this\.focusBack\?\.\(a\.el\);/.test(menuSrc);
  check(returned && fromBody && leftAlone && none && opens === 3 && closes,
    `main menu: closing a screen puts the focus back on the item that opened it (back ${returned && fromBody ? 'yes' : 'NO'}, another item left alone ${leftAlone ? 'yes' : 'NO'}, the panels, the creator and the armory ${opens === 3 && closes ? 'use it' : 'do not all use it'})`);
  // The pause menu's SETTINGS and PLAYERS panels closed the same way: in a night the highlight was on nothing after
  // Escape or CLOSE, with the menu's five items still up.
  const pauseSrc = readFileSync(new URL('../src/ui/PauseMenu.ts', import.meta.url), 'utf8');
  const pauseOpens = (pauseSrc.match(/this\.closeSettings\(\);\n\s*this\.focusBack = focusBackTo\(this\.main\);/g) ?? []).length;
  const pauseCloses = /this\.focusBack\?\.\(this\.panel\);\n\s*this\.panel\.remove\(\);/.test(pauseSrc);
  check(pauseOpens === 2 && pauseCloses,
    `pause menu: closing SETTINGS or PLAYERS puts the focus back on the item that opened it (${pauseOpens} of 2 panels note the item, handed back before the panel goes ${pauseCloses ? 'yes' : 'NO'})`);
  // PLAYERS builds every row again when a chip is pressed (measured in an online night: focus on the page body
  // after MUTE, HIDE CHAT and BLOCK). The lobby's list already kept it.
  const chips = /class: 'lobby-entry', 'data-focus': p\.id \}/.test(pauseSrc) && /keepFocus\(list, \(\) => list\.replaceChildren\(\.\.\.rows\.map\(\(r\) => r\.el\)\)\);/.test(pauseSrc);
  check(chips, `pause menu: a pressed chip in PLAYERS keeps the focus, in its own player's row (${chips ? 'yes' : 'NO'})`);
  // The weapon table's GUNSMITH button takes the table off the page and the workbench puts it back: the highlight
  // was on nothing after ◂ WEAPONS or Escape, and the stick's next step started from CLOSE.
  const nightSrc = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const benchNotes = /const back = bench && this\.table \? focusBackTo\(this\.table\.el\) : null;\n\s*if \(bench\) this\.table\?\.el\.remove\(\);/.test(nightSrc);
  const benchBack = /this\.ui\.append\(this\.table\.el\);\n\s*s\.back\?\.\(s\.el\);/.test(nightSrc);
  check(benchNotes && benchBack,
    `weapon table: back from the workbench the focus is on the button that opened it (noted before the table goes ${benchNotes ? 'yes' : 'NO'}, handed back once it is on the page again ${benchBack ? 'yes' : 'NO'})`);
}

// On a window 860 px wide or less the creator's category strip runs sideways past the edge (at 683 px EARRINGS,
// NECK, BACK, GEAR and SMOKES are off it), and the browser scrolls such a row only for a sideways wheel or Shift:
// with a mouse those tabs were out of reach. The ordinary wheel moves the strip now.
{
  const { wheelScrollsSideways } = await import('../src/ui/dom');
  let on: ((e: WheelEvent) => void) | null = null;
  const row = { scrollWidth: 980, clientWidth: 651, scrollLeft: 0, addEventListener: (_: string, f: (e: WheelEvent) => void) => { on = f; } };
  wheelScrollsSideways(row as unknown as HTMLElement);
  const wheel = (deltaY: number, more: Partial<WheelEvent> = {}) => {
    let used = false;
    on!({ deltaX: 0, deltaY, deltaMode: 0, ctrlKey: false, preventDefault: () => { used = true; }, ...more } as WheelEvent);
    return used;
  };
  const first = wheel(120);
  check(first && row.scrollLeft === 120, `a wheel notch over the creator's category strip moves it sideways (${row.scrollLeft} px)`);
  for (let i = 0; i < 3; i++) wheel(120);
  check(row.scrollLeft === 329 && !wheel(120), 'the strip stops at its last tab, and the wheel goes on to the page from there');
  wheel(-1000);
  check(row.scrollLeft === 0, 'the wheel the other way brings the first tabs back');
  check(!wheel(10, { deltaX: 50 }) && !wheel(120, { ctrlKey: true }) && row.scrollLeft === 0, 'a sideways swipe and a pinch are left to the browser');
  check(wheel(3, { deltaMode: 1 }) && row.scrollLeft === 48, 'a wheel that counts in lines (Firefox) moves it too');
  row.scrollWidth = row.clientWidth;
  row.scrollLeft = 0;
  check(!wheel(120), 'a strip that fits (the wide column layout) leaves the wheel alone');
  const creator = readFileSync(new URL('../src/ui/CharacterCreator.ts', import.meta.url), 'utf8');
  check(/wheelScrollsSideways\(this\.tabsEl\)/.test(creator), 'the creator hands its category strip to the wheel');
}

// The creator's survivor stands near the bottom of its picture (the boots reach 96% of the way down it), and the turn
// row (25 px tall, "DRAG TO TURN" between its two buttons) is set over the stage's bottom edge: the boots were drawn
// into the row at every phone size (15 to 26 px) and at 1280x720 (3 px). The picture ends short of the stage's edge.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const room = 16 * +(css.match(/\n\.creator-canvas \{[^}]*height: calc\(100% - ([\d.]+)em\)/)?.[1] ?? 0);
  // The row's own letters are 0.72em, and its bottom is set in them: [upright and desktop, a phone on its side].
  const bottoms = [...css.matchAll(/\.creator-turn \{[^}]*?bottom: ([\d.]+)em/g)].map((m) => +m[1] * 0.72 * 16);
  // Stage heights measured in the browser: phones on their side, upright phones, 1280x720 and 1920x1080.
  const stages: [number, number][] = [[268, 1], [323, 1], [338, 1], [343, 0], [371, 0], [650, 0], [1010, 0]];
  const into = stages.map(([h, b]) => Math.round(0.962 * (h - room) - (h - bottoms[b] - 25)));
  check(bottoms.length === 2 && room > 0 && into.every((px) => px < 0),
    `creator: the survivor's boots stay above the turn row at every stage height (${into.map((px) => -px).join(', ')} px clear)`);
}

// The YOU DIED screen after a long run (three lines of unlocks) is about 740 px tall at full size: on a 1366x768
// laptop (about 650 px) RETRY and MAIN MENU sat 60 px under the fold, and in a half-screen window (683 px wide,
// two stat columns) 190 px. The compact sizes reach up to 760 px tall, and three stat columns down to 601 px wide.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const blockWith = (rule: RegExp) => [...css.matchAll(/@media \(max-(height|width): (\d+)px\) \{/g)].map((m) => {
    let depth = 1, i = m.index + m[0].length;
    while (depth && i < css.length) { depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0; i++; }
    return { side: m[1], px: Number(m[2]), body: css.slice(m.index + m[0].length, i - 1) };
  }).filter((b) => rule.test(b.body));
  const compact = blockWith(/\.results \.title \{ font-size: 2\.4em; \}/);
  check(compact.length === 1 && compact[0].side === 'height' && compact[0].px >= 760,
    `the results page takes its compact sizes on windows up to ${compact[0]?.px} px tall (a 1366x768 laptop's 650 px included)`);
  const two = blockWith(/\.results-stats \{ grid-template-columns: repeat\(2, 1fr\); \}/);
  check(two.length === 1 && two[0].side === 'width' && two[0].px <= 600,
    `the results stats keep three columns down to ${(two[0]?.px ?? 0) + 1} px wide (half-screen laptop windows)`);
}

// The survivor tab's lifetime TIME SURVIVED was a run clock in minutes: 274 hours read "16460:54". Totals past an
// hour read h:mm:ss now; a single run still reads mm:ss.
{
  const { clock, longClock } = await import('../src/ui/clock');
  const cases: [number, string][] = [[0, '00:00'], [754, '12:34'], [3599, '59:59'], [3600, '1:00:00'], [5025, '1:23:45'], [987654, '274:20:54']];
  const wrong = cases.filter(([s, want]) => longClock(s) !== want).map(([s, want]) => `${s} s read ${longClock(s)}, not ${want}`);
  const board = readFileSync(new URL('../src/ui/LeaderboardPanel.ts', import.meta.url), 'utf8');
  check(!wrong.length && clock(3599) === '59:59' && /stat\('TIME SURVIVED', longClock\(/.test(board),
    wrong.length ? wrong.join('; ') : 'lifetime time survived reads hours past the first (274:20:54, not 16460:54); runs stay mm:ss');
}

// A weapon's model is its label in the HUD strip, prompts, notices and the feed, all in capitals. The machete's
// read "Machete" beside "M4A1" and "M17" ("LEFT THE Machete BEHIND").
{
  const { WEAPONS } = await import('@dead-hours/shared');
  const mixed = Object.values(WEAPONS).filter((w) => w.model !== w.model.toUpperCase()).map((w) => `${w.id} "${w.model}"`);
  check(!mixed.length, mixed.length ? `weapon labels not in capitals: ${mixed.join(', ')}` : `all ${Object.keys(WEAPONS).length} weapon labels are in capitals, as the HUD shows them`);
}

// The HUD layout audit (dev/hud.html, hud-sweep) measures sample lines. They had fallen behind the game: middle
// dots where the game writes commas, notices in capitals, CONNECTION LOST · RECONNECTING, and no line at all for a
// host who is away (the longest line in that spot). A line it measures has to be one the game writes.
{
  const page = readFileSync(new URL('../dev/hud.ts', import.meta.url), 'utf8');
  const sweep = readFileSync(new URL('../dev/hud-sweep.cjs', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const lines = [
    'SOMEONE ELSE GOT TO THAT SKATEBOARD', 'HOP OFF THE SKATEBOARD', 'OUT OF AMMUNITION. USE YOUR ', 'HANDS ON THE BARS, ', 'PRY A BOARD OFF THE ',
    'STICK UP PUSHES, DOWN BRAKES, SIDEWAYS CARVES, JUMP OLLIES, USE HOPS OFF',
    'SHOOT FROM THE WINDOWS, SEAT MOVES OVER, USE GETS OUT',
    'STICK UP GAS, DOWN BRAKE AND REVERSE, SIDEWAYS STEERS, BRAKE BUTTON HANDBRAKE, HORN, USE GETS OUT',
    "'YOU ARE DOWN'", 'Once more and you are dead. Hold on.', ' IS GETTING YOU UP', ' FOR RESULTS`', ', RADIO',
    'Connection lost. Reconnecting…', 'The host is away. The night waits for them.',
  ];
  const stale = lines.filter((l) => !page.includes(l) || !game.includes(l));
  check(!stale.length && !page.includes('·') && /SLOW DOWN TO GET OUT\$\{seatHint\(device\)\}/.test(page) && /'--scenes', '[a-z,]*\baway\b/.test(sweep),
    stale.length ? `the HUD audit page and the game disagree on: ${stale.join(' | ')}` : `the HUD audit page measures ${lines.length} lines as the game writes them, the host away line among them, with no middle dots`);
}

// The connection lost and host away lines sat 18vh down on a desktop, a notice 12vh down with about 2.6em of
// letters (a title and one line, never wrapped). In a window under about 560 px tall at UI scale 1.3 or more the
// line ran through the notice's second line. It now keeps below the notice whatever the window and the scale.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const line = /\n\.spectate\.net-lost \{[^}]*\btop: max\(18vh, (\d+)vh \+ ([\d.]+)em[ )]/.exec(css);
  const notice = /\n\.notice \{[^}]*\btop: (\d+)vh;[^}]*white-space: nowrap;/.exec(css);
  check(!!line && !!notice && line[1] === notice[1] && Number(line[2]) >= 2.8,
    line && notice ? `the connection line keeps ${line[2]}em below where a notice starts (${notice[1]}vh), never above 18vh` : 'the connection line is not tied to where a notice ends');
}

// The goal card (top left of a desktop HUD) was 19em wide whatever the window, and the line under a notice runs
// unwrapped through the middle: the driving keys are 26.5em of the HUD's letters. At UI scale 1.4 in a 1280 px
// window the card covered the line's first word. The card now narrows to keep out of that column, and the HUD
// audit page draws the card so the sweep sees it.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../dev/hud.ts', import.meta.url), 'utf8');
  const m = /\n\.goals \{[^}]*\bleft: (\d+)vw;[^}]*\bwidth: min\((\d+)em, (\d+)vw, max\((\d+)em, (\d+)vw - ([\d.]+)em\)\);/.exec(css);
  const half = 26.5 / 2;
  const crossed: string[] = [];
  if (m) {
    const [left, wide, share, least, room, kept] = m.slice(1).map(Number);
    // Windows and UI scales a desktop is played at: 1100 px and up at any scale, 960 at 1.2, 800 at 1.
    for (const [w, scales] of [[800, [0.8, 1]], [960, [0.8, 1, 1.2]], [1100, [1, 1.2, 1.4]], [1280, [1, 1.4]], [1366, [1.4]], [1920, [1, 1.4]], [2560, [1.4]]] as [number, number[]][]) {
      for (const ui of scales) {
        const em = 14 * ui;
        const right = (left * w) / 100 + Math.min(wide * em, (share * w) / 100, Math.max(least * em, (room * w) / 100 - kept * em));
        if (right + 0.5 * em > w / 2 - half * em) crossed.push(`${w} px at ${ui}`);
      }
    }
  }
  check(!!m && !crossed.length && /hud\.setCard\('TONIGHT'/.test(page) && /add\('goals', 'goal card', box\(card\)\)/.test(page),
    !m ? 'the goal card does not keep out of the notice column' : crossed.length ? `the goal card reaches the line under a notice at ${crossed.join(', ')}`
      : 'the goal card keeps clear of the longest line under a notice (26.5em) from 800 px windows up, and the HUD audit draws it');
}

// The desktop health panel was 260 px wide at any UI scale, the one panel that did not follow it: at 1.4 the bars
// stayed short under bigger letters and five boost chips wrapped to three rows, lifting the chat a row. Its width
// is in the HUD's letters now (260 px at a scale of 1), and never more than 30vw.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const m = /\n\.vitals \{[^}]*\bwidth: min\(calc\((\d+)em \/ (\d+)\), (\d+)vw\);/.exec(css);
  const root = /#ui-root \{[^}]*font-size: calc\((\d+)px \* var\(--ui-scale\)\)/.exec(css);
  check(!!m && !!root && m[2] === root[1] && Number(m[1]) === 260 && Number(m[3]) <= 30 && /\nbody\.touch-play \.vitals \{[^}]*\bwidth: min\(/.test(css),
    m && root ? `the health panel is ${m[1]} px wide at a UI scale of 1 and follows the scale, ${m[3]}vw at most; a phone keeps its own width` : 'the health panel width does not follow the UI scale');
}

// Every button in the menus clicks when pressed, but five were silent: Public / Private and The game server / This
// device on HOST A GAME, and Reset controls in the settings. A press handler written in a menu file has to play an
// interface sound, apart from the few that are quiet on purpose.
{
  const quiet = [
    'this.preview.turn(', // the creator's turn arrows are held to spin the survivor
    'this.link.chat.say(', // SEND: the chat line appearing is the answer
    'cb.onPick(id)', 'cb.onGunsmith?.()', // the weapon table in a night: the session plays its own sounds
  ];
  const silent: string[] = [];
  let seen = 0;
  for (const name of readdirSync(new URL('../src/ui/', import.meta.url)).filter((f) => f.endsWith('.ts')).sort()) {
    const src = readFileSync(new URL(`../src/ui/${name}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/onclick:\s*/g)) {
      // The handler runs to the comma or bracket that closes it.
      let depth = 0, j = m.index + m[0].length;
      for (; j < src.length; j++) {
        const c = src[j];
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) { if (!depth) break; depth--; } else if (c === ',' && !depth) break;
      }
      const body = src.slice(m.index + m[0].length, j);
      seen++;
      if (!body.includes('audio.') && !quiet.some((q) => body.includes(q))) silent.push(`${name}: ${body.replace(/\s+/g, ' ').slice(0, 60)}`);
    }
  }
  check(seen >= 40 && !silent.length, silent.length ? `menu buttons that make no sound when pressed: ${silent.join(' | ')}` : `all ${seen} press handlers in the menus play an interface sound (or are quiet on purpose)`);
}

// The credits panel's close button read "Close ✕" beside "CLOSE ✕" on every other panel: its text is typed in
// sentence case (docs/style.md) and the class set no case. The class makes them capitals now, however they are typed.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  check(/\n\.panel-close \{[^}]*\btext-transform: uppercase;/.test(css),
    'a panel\'s close button is in capitals by its class, so the credits\' "Close ✕" reads like the others');
}

// The label beside a settings control was not tied to it: a screen reader read each of the 40 tick boxes and
// sliders as a bare "button" or "slider, 1", and a row of choices gave no clue what it chose. A row now names what
// has no name of its own, or is a named group, and a slider reads out the value shown beside it.
{
  const panel = readFileSync(new URL('../src/ui/SettingsPanel.ts', import.meta.url), 'utf8');
  const row = /\nfunction row\(label: string, control: HTMLElement, hint\?: string\): HTMLElement \{([\s\S]*?)\n\}/.exec(panel)?.[1] ?? '';
  const slider = /\nfunction slider\([\s\S]*?\n\}/.exec(panel)?.[0] ?? '';
  check(/c\.setAttribute\('aria-label', label\)/.test(row) && /named \? \{\} : \{ role: 'group', 'aria-label': label \}/.test(row)
    && /'aria-valuetext': fmt\(get\(\)\)/.test(slider) && /input\.setAttribute\('aria-valuetext', fmt\(v\)\)/.test(slider),
    'a settings row names its tick box or slider for a screen reader, or is a named group; a slider reads out the value shown');
}

// Closing a screen with Escape (or a controller's B, which PadMenus sends as Escape) was silent, while the close
// button of the same screen plays the back sound. The key plays what its button plays now: back for the menu's
// panels, the creator, the armory, the lobby, the gunsmith, the weapon table and the pause menu's settings, and
// the click RESUME plays when it resumes the night.
{
  const menu = readFileSync(new URL('../src/ui/MainMenu.ts', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const onKey = /\n {2}private onKey = [\s\S]*?\n {2}\};/.exec(menu)?.[0] ?? '';
  const onKeyDown = /\n {2}private onKeyDown = [\s\S]*?\n {2}\};/.exec(game)?.[0] ?? '';
  check(/if \(this\.creator \|\| this\.armory \|\| this\.online \|\| this\.panel\) audio\.ui\('back'\);/.test(onKey)
    && /audio\.ui\('back'\);\s*this\.closeGunsmith\(\);/.test(onKeyDown) && /audio\.ui\('back'\);\s*this\.closeTable\(\);/.test(onKeyDown)
    && /audio\.ui\(this\.pause\.settingsOpen \? 'back' : 'click'\);/.test(onKeyDown),
    'Escape plays the sound of the button it stands in for: back when it closes a screen, the click when it resumes the night');
}

// A button that goes back plays the back sound, once. BACK on HOST A GAME played the click (the CLOSE beside it
// and the armory's BACK play back), and the creator's DONE played the click and the back sound on top of each other.
{
  const online = readFileSync(new URL('../src/ui/OnlineMenu.ts', import.meta.url), 'utf8');
  const creator = readFileSync(new URL('../src/ui/CharacterCreator.ts', import.meta.url), 'utf8');
  const hostBack = /this\.button\('BACK', [^\n]*/.exec(online)?.[0] ?? '';
  const done = /btn\('DONE', [^\n]*/.exec(creator)?.[0] ?? '';
  check(/onclick: \(\) => \{ audio\.ui\(sound\); fn\(\); \}/.test(online) && /, 'btn', 'back'\),$/.test(hostBack)
    && /onclick: \(\) => \{ audio\.ui\(sound\); onClick\(\); \}/.test(creator) && /, 'primary', 'back'\),$/.test(done) && !done.includes('audio.ui('),
    'BACK on HOST A GAME and the creator\'s DONE play the back sound, and nothing with it');
}

// The controller's on-screen keyboard: one press, one sound. A key pressed with the box full played the click and
// the back sound (the refusal) on top of each other, and X (delete) and Y (space) made no sound while the keys they
// stand in for click. A key clicks only when its press was taken, and X and Y click as their keys do.
{
  const osk = readFileSync(new URL('../src/ui/PadKeyboard.ts', import.meta.url), 'utf8');
  const write = /\n {2}private write\(value: string\): boolean \{[\s\S]*?\n {2}\}/.exec(osk)?.[0] ?? '';
  check(/onclick: \(\) => \{ if \(onPress\(\) !== false\) audio\.ui\('click'\); \}/.test(osk)
    && /audio\.ui\('back'\);\s*return false;/.test(write) && /return true;\s*\}$/.test(write)
    && /\n {2}space\(\): void \{\s*if \(this\.addSpace\(\)\) audio\.ui\('click'\);/.test(osk)
    && /\n {2}backspace\(\): void \{\s*if \(this\.erase\(\)\) audio\.ui\('click'\);/.test(osk),
    'the on-screen keyboard plays one sound a press: a refused key only the back sound, and X and Y the click of their keys');
}

// The on-screen keyboard's shift key lights up when it is on, and a screen reader was told nothing: it read "Shift"
// either way. The key says whether it is pressed, set in the same place as its light.
{
  const osk = readFileSync(new URL('../src/ui/PadKeyboard.ts', import.meta.url), 'utf8');
  const refresh = /\n {2}private refresh\(\): void \{[\s\S]*?\n {2}\}/.exec(osk)?.[0] ?? '';
  check(/this\.shiftKey\.classList\.toggle\('on', this\.shift\);/.test(refresh)
    && /this\.shiftKey\.setAttribute\('aria-pressed', String\(this\.shift\)\);/.test(refresh),
    'the on-screen keyboard\'s shift key says whether it is on (aria-pressed), not only by its light');
}

// Which choice is on was shown by a highlight only: a screen reader read a row of choices ("Off, Low, Med, High")
// and a row of tabs without saying which one is chosen, in 28 places (settings, the boards, host a game, the armory).
// A button that carries the `on` class says so with aria-pressed, and a tab is a tab that says whether it is selected.
{
  const loose: string[] = [];
  for (const name of ['SettingsPanel', 'LeaderboardPanel', 'GunsmithPanel', 'OnlineMenu']) {
    const lines = readFileSync(new URL(`../src/ui/${name}.ts`, import.meta.url), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/class: [^,]*\? 'on' : ''|class: [^,]*\? '' : 'on'/.test(line) && !line.includes("'aria-pressed': String(")) loose.push(`${name}:${i + 1} (choice)`);
      if (/class: `tab \$\{/.test(line) && !/role: 'tab', 'aria-selected': String\(/.test(line)) loose.push(`${name}:${i + 1} (tab)`);
      if (/class: 'tabs[ ']/.test(line) && !line.includes("role: 'tablist'")) loose.push(`${name}:${i + 1} (tab row)`);
    });
  }
  check(!loose.length, loose.length ? `chosen buttons that do not tell a screen reader they are chosen: ${loose.join(', ')}` : 'a chosen choice or tab tells a screen reader it is chosen (aria-pressed, aria-selected)');
}

// The driver's panel. Its status line (OUT OF GAS, ENGINE OFF: why the car is not moving) was the smallest and
// faintest text on the HUD, 8.4 px, and on a phone, where the panel is 0.8 of the HUD's letter, its name, gas and
// status lines came to 6.7 to 7.2 px, under every other line there. The status line is as large as the on-foot one
// now and as bright as the gauges, and a phone's three lines are 0.8 of 0.8 of 14 px, just under 9 px.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const rule = (sel: string) => css.split('\n').find((l) => l.startsWith(`${sel} {`)) ?? '';
  const em = (line: string) => Number(/font-size: ([\d.]+)em/.exec(line)?.[1] ?? 0);
  const state = rule('.car-state'), stance = rule('.stance');
  const phonePanel = /body\.touch-play \.car-panel \{[^}]*font-size: ([\d.]+)em/.exec(css);
  // (The MPH beside the speed was left at 6.9 px by the first fix: it is one of the small lines too.)
  const phone = rule('body.touch-play :is(.car-name, .car-speed small, .car-gas, .car-state)');
  check(em(state) >= em(stance) && em(stance) > 0 && state.includes('color: var(--fg-dim)')
    && !!phonePanel && em(phone) * Number(phonePanel[1]) * 14 >= 8.9,
    `the driver's status line is as large as the on-foot one (${em(state)}em) and as bright as the gauges; on a phone the panel's small lines are ${(em(phone) * Number(phonePanel?.[1] ?? 0) * 14).toFixed(2)} px`);
}

// The name tag over a teammate adds their state from the stylesheet, and those three lines still chained it with
// middle dots ("MARA · DOWN · HELP THEM") where docs/style.md asks for a comma. No text the stylesheet writes
// holds a middle dot now.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const written = [...css.matchAll(/content: '([^']*)'/g)].map((m) => m[1]);
  const after = (cls: string) => new RegExp(`\\n\\.name-tag\\.${cls} span::after \\{ content: '([^']*)'`).exec(css)?.[1];
  check(written.length >= 4 && !written.some((t) => t.includes('·')) && after('down') === ', DEAD' && after('downed') === ', DOWN, HELP THEM' && after('reviving') === ', REVIVING',
    'a teammate\'s name tag adds their state after a comma (MARA, DOWN, HELP THEM), and no text in the stylesheet has a middle dot');
}

// The note beside a menu item ("on your own", "by code, or an open game") is sized from its item, half its letter.
// The items under PLAY are smaller, so their notes came to 7.7 px, and in a short window (a phone on its side),
// where every item is smaller, to 6.7 px with the other notes at 8.4 px. They are sized to about 10 px or more now.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const em = (re: RegExp, from = css) => Number(re.exec(from)?.[1] ?? 0);
  // (The short-window block that sizes the menu's items; there are others for the HUD.)
  const short = [...css.matchAll(/@media \(max-height: 500px\) \{[\s\S]*?\n\}/g)].map((m) => m[0]).find((b) => b.includes('\n  .menu-item {')) ?? '';
  const sizes = [
    14 * em(/\n\.menu-item \{[^}]*font-size: ([\d.]+)em/) * em(/\n\.menu-item \.tag \{[^}]*font-size: ([\d.]+)em/),
    14 * em(/\n\.menu-sub \.menu-item \{[^}]*font-size: ([\d.]+)em/) * em(/\n\.menu-sub \.menu-item \.tag \{ font-size: ([\d.]+)em/),
    14 * em(/\n {2}\.menu-item \{ font-size: ([\d.]+)em/, short) * em(/\n {2}\.menu-item \.tag \{ font-size: ([\d.]+)em/, short),
    14 * em(/\n {2}\.menu-sub \.menu-item \{ font-size: ([\d.]+)em/, short) * em(/\n {2}\.menu-sub \.menu-item \.tag \{ font-size: ([\d.]+)em/, short),
  ];
  check(sizes.every((px) => px >= 9.9), `the notes beside menu items are ${sizes.map((px) => px.toFixed(1)).join(', ')} px (items, items under PLAY, and both in a short window)`);
}

// A player's place on the boards, under their name on the online results ("#4 LONGEST SURVIVAL"), is sized from
// the name: it came to 8.1 px, and to 6.1 px in windows under 861 px wide (a phone), where the name is smaller.
// The same line on the solo results is 11.8 px. It is at least as large as the table's own labels in both now.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const em = (re: RegExp, from = css) => Number(re.exec(from)?.[1] ?? 0);
  const narrow = [...css.matchAll(/@media \(max-width: 860px\) \{[\s\S]*?\n\}/g)].map((m) => m[0]).find((b) => b.includes('\n  .team-row {')) ?? '';
  const labels = 14 * em(/\n\.team-row \{[^}]*font-size: ([\d.]+)em/);
  const wide = labels * em(/\n\.team-row \.team-name \{ font-size: ([\d.]+)em/) * em(/\n\.team-row \.team-name small \{[^}]*font-size: ([\d.]+)em/);
  const phone = labels * em(/\n {2}\.team-row \.team-name \{ font-size: ([\d.]+)em/, narrow) * em(/\n {2}\.team-row \.team-name small \{ font-size: ([\d.]+)em/, narrow);
  check(labels > 9 && wide >= labels && phone >= labels,
    `a player's place on the online results is ${wide.toFixed(1)} px, and ${phone.toFixed(1)} px in a narrow window (the table's labels are ${labels.toFixed(1)} px)`);
}

// Legs come off too (crawlers), and the sim counts them in the same stat as arms: the bag, the results, the team
// results and the board still called it ARMS TORN OFF, so five legs blown off read as five arms.
{
  const wrong: string[] = [];
  for (const name of ['Inventory', 'ResultsScreen', 'LeaderboardPanel', 'LoadoutPanel']) {
    readFileSync(new URL(`../src/ui/${name}.ts`, import.meta.url), 'utf8').split('\n').forEach((line, i) => {
      if ((line.includes('limbsSevered') && /'[^']*\bARMS?\b[^']*'/.test(line)) || /\barms torn off\b/i.test(line)) wrong.push(`${name}:${i + 1}`);
    });
  }
  check(!wrong.length, wrong.length ? `the limbs torn off stat (arms and legs) is still called arms at: ${wrong.join(', ')}` : 'the stat that counts arms and legs torn off is called limbs wherever it is shown');
}

// A solo run was sent to the server once: a connection that dropped for a moment, or the server restarting, lost the
// night's XP ("NO XP SAVED FOR THIS RUN"), and every later night of that visit was not even sent.
{
  const { RUN_RETRY, RUN_WITHIN, unreachable, withRetry } = await import('../src/network/retry');
  // A clock the test moves: each failed try takes `takes` seconds to fail.
  const trial = (fails: number, status: number, takes = 0) => {
    let n = 0, t = 0;
    const starts: number[] = [];
    const clock = { sleep: async (s: number) => { t += s; }, now: () => t };
    const send = async () => { starts.push(t); if (++n <= fails) { t += takes; throw Object.assign(new Error('x'), { status }); } return n; };
    return { run: () => withRetry(send, unreachable, RUN_RETRY, RUN_WITHIN, clock).then((v) => v, () => null), starts };
  };
  const once = trial(1, 0);
  check((await once.run()) === 2 && once.starts.join() === `0,${RUN_RETRY[0]}`, `a run that could not reach the server is sent again (after ${RUN_RETRY[0]} s)`);
  const down = trial(99, 502);
  check((await down.run()) === null && down.starts.length === RUN_RETRY.length + 1, `with the server still away it is given up after ${down.starts.length} tries (at ${down.starts.join(', ')} s)`);
  const refused = trial(99, 422), busy = trial(99, 429);
  check((await refused.run()) === null && (await busy.run()) === null && refused.starts.length === 1 && busy.starts.length === 1, 'a run the server refused is not sent again');
  // If a try arrived and only its answer was lost, the copies after it must land inside the gap the server keeps
  // between one player's runs (they are refused there), however slowly each try fails.
  const api = readFileSync(new URL('../../server/src/net/api.ts', import.meta.url), 'utf8');
  const gap = Number(/lastRun\.get\(key\) \?\? 0\) < ([\d_]+)/.exec(api)?.[1].replace(/_/g, '') ?? 0) / 1000;
  const slow = [0, 1, 3, 5, 9, 30].map((takes) => { const x = trial(99, 0, takes); return x.run().then(() => Math.max(...x.starts)); });
  const latest = Math.max(...(await Promise.all(slow)));
  check(gap > 0 && RUN_WITHIN < gap && latest < RUN_WITHIN, `no try begins later than ${latest} s after the first, inside the ${gap} s the server keeps between a player's runs (no run counted twice)`);
  const account = readFileSync(new URL('../src/network/Account.ts', import.meta.url), 'utf8');
  const solo = account.slice(account.indexOf('async reportSolo('), account.indexOf('private setSession('));
  check(/withRetry\(\(\) => net\.api<[^]*?'\/api\/runs'[^]*?unreachable, RUN_RETRY, RUN_WITHIN\)/.test(solo) && solo.includes("net.check(net.status !== 'online')"),
    'a solo run is saved through it, and the server is asked again after a request that failed');
  const netSrc = readFileSync(new URL('../src/network/Net.ts', import.meta.url), 'utf8');
  check(/if \(!r\.ok\) throw new ApiError[^\n]*\n[^\n]*\n\s*status = 'online';/.test(netSrc), 'an answer from the server marks it as there again');
}

// Leaving a night online records the run (the server does it when a survivor goes). QUIT TO MENU in a solo night
// sent nothing: twelve minutes and sixty kills, no XP and no place on the boards.
{
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const body = (name: string) => new RegExp(`\\n {2}private ${name}\\(\\): \\w+ \\{\\n([^]*?)\\n {2}\\}`).exec(game)?.[1] ?? '';
  const quit = body('quit'), left = body('reportLeft');
  check(quit.includes('this.reportLeft();') && quit.indexOf('this.reportLeft();') < quit.indexOf('this.onQuit();'), 'quitting from the pause menu reports the night before it is torn down');
  check(/if \(this\.link\) return;/.test(left) && /const survived = this\.survivedNow\(\);/.test(left) && /if \(runCounts\(survived, stats\)\) void account\.reportSolo\(survived, stats\);/.test(left),
    'a solo night that is left is saved like one that ends in death (not online, where the server records it; not before the outbreak with no kills)');
  check(/this\.survivedAtDeath = this\.survivedNow\(\);/.test(game) && (game.match(/this\.sim\.phaseTime - \(this\.joinedAt \|\| 0\) - this\.deadFor/g) ?? []).length === 1, 'the time survived is counted in one place for both');
  // A solo death before the outbreak with nothing done was still sent: a night on the profile for no night, the
  // gap the server keeps between runs spent, and NO XP SAVED FOR THIS RUN on the results. Leaving such a night
  // and a room's record already kept it off; one rule (runCounts) now stands for all of them.
  const { runCounts } = await import('@dead-hours/shared');
  const none = { kills: 0 };
  check(!runCounts(0, none) && runCounts(0.5, none) && runCounts(0, { kills: 1 }), 'a run counts with time survived after the outbreak or a kill, and not otherwise');
  const shown = body('showResults');
  const guard = shown.indexOf('if (!runCounts(run.survived, run.stats)) return;'), sent = shown.indexOf('account.reportSolo(run.survived, run.stats)');
  check(guard > 0 && sent > guard && shown.indexOf('this.results.show(this.ui);') < guard, 'a solo death that does not count shows its results and is not sent as a run');
  const room = readFileSync(new URL('../../server/src/rooms/SurvivalRoom.ts', import.meta.url), 'utf8');
  const runsApi = readFileSync(new URL('../../server/src/net/api.ts', import.meta.url), 'utf8');
  check(/const counts = runCounts\(survived, stats\);/.test(room) && runsApi.indexOf('if (!runCounts(run.survived, run.stats))') > 0 && runsApi.indexOf('if (!runCounts(run.survived, run.stats))') < runsApi.indexOf('if (!allowRun('),
    'rooms and the solo run route hold to the same rule (before the gap between runs is spent)');
  const resultsSrc = readFileSync(new URL('../src/ui/ResultsScreen.ts', import.meta.url), 'utf8');
  check(/offline \|\| runXp\(run\.survived, run\.stats\)\.total <= 0 \? '' : 'NO XP SAVED FOR THIS RUN'/.test(resultsSrc), 'the results only say no XP was saved of a run that earned some');
}

// Alone, nothing moves while the pause menu is open, but under PAUSED it said "The night does not wait."
// (online, where the night does go on, the menu has its own line saying so).
{
  const pause = readFileSync(new URL('../src/ui/PauseMenu.ts', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const lines = /class: 'subtitle' \}, online \? '([^']*)' : '([^']*)'\)/.exec(pause);
  const stops = /const running = this\.phase !== 'paused' \|\| !!this\.link;\n\s*if \(running\) this\.accumulator \+= dt;/.test(game);
  const moving = /does not wait|goes on|keeps going|still be hit/i;
  check(!!lines && stops && moving.test(lines[1]) && !moving.test(lines[2]), `the pause menu says the night goes on only online, where it does (alone: "${lines?.[2]}")`);
}

// "Particle quality" also picks how detailed the trees are (treeTier) and the zombies' skin (setZombieDetail), the
// biggest things it changes, and the row said nothing: its note names them for as long as the setting drives them.
{
  const panel = readFileSync(new URL('../src/ui/SettingsPanel.ts', import.meta.url), 'utf8');
  const hood = readFileSync(new URL('../src/environment/Neighborhood.ts', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const note = /row\('Particle quality', seg\([^\n]*this\.setG\('particleQuality'\)\)(?:, '([^']*)')?\),/.exec(panel)?.[1] ?? '';
  const trees = /export function treeTier\(g: \{ particleQuality: Quality \}\): TreeTier \{\n\s*return g\.particleQuality;/.test(hood);
  const zombies = /setZombieDetail\(g\.particleQuality === 'low' \? 'lite' : 'full'\)/.test(game);
  check((!trees || /\btrees\b/.test(note)) && (!zombies || /\bzombies\b/.test(note)) && trees && zombies && note.length <= 64,
    `the Particle quality setting says what else it changes ("${note}")`);
}

// BOARD held at a window, one shot at what is climbing in, the key still down: the sim lets go of the hammer for a
// shot, a swing or a dressing, and nothing took the work up again. The prompt counted on to NAILING BOARD 1/3, 99%
// and stayed there with no board nailed until the key was let go and pressed again (online too).
{
  const view = await import('../src/gameplay/BarricadeView') as { heldWork?: (beat: number, dt: number, broken: boolean) => { beat: number; ask: boolean; restart: boolean }; WORK_BEAT?: number };
  const beatLen = view.WORK_BEAT ?? 0;
  // The sim's side as it matters here: a break drops the work, asking for it starts it (asking again changes nothing).
  let working = true, beat = beatLen, asked = 0, t = 0.8;
  const frame = (broken: boolean) => {
    if (broken) working = false;
    const r = view.heldWork?.(beat, 1 / 60, broken);
    if (!r) return;
    beat = r.beat;
    if (r.restart) t = 0;
    if (r.ask) { asked++; working = true; }
  };
  frame(true);
  const dropped = !working;
  frame(false);
  check(!!view.heldWork && dropped && working && t === 0 && asked === 1, 'work held on an opening is taken up again the frame after a shot, from the start of the board');
  asked = 0;
  for (let i = 0; i < 30; i++) frame(true);
  const during = asked;
  frame(false);
  check(!!view.heldWork && during === 0 && asked === 1 && working, 'not while the hands are still busy (a swing, a dressing), and at once when they are free');
  asked = 0;
  for (let i = 0; i < 180; i++) frame(false);
  check(beatLen > 0 && beatLen <= 1 && asked >= 3 / beatLen - 1 && asked <= 3 / beatLen + 1, `held with nothing breaking it, it is asked for again every ${beatLen} s (${asked} times in 3 s), not every frame`);
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const sim = readFileSync(new URL('../../shared/src/sim/Simulation.ts', import.meta.url), 'utf8');
  const breaks = /const busy = p\.arsenal\.action === 'melee' \|\| p\.arsenal\.action === 'bandage';\n\s*if \(!s \|\| busy \|\| !this\.workFor\(p, s, w\.kind\)\) \{\n\s*p\.work = null;/.test(sim)
    && /const def = a\.def;\n\s*if \(!def\.auto && !pressed\) return 'busy';\n\s*p\.work = null;/.test(sim);
  check(breaks && /const held = heldWork\(this\.workBeat, dt, shot \|\| hands === 'melee' \|\| hands === 'bandage'\);/.test(game)
    && /if \(held\.restart\) w\.t = 0;\s*if \(held\.ask\) this\.sendWork\(w\);/.test(game)
    && /if \(e\.player !== this\.myId\) \{[^}]*\}\s*this\.workShot = true;/.test(game),
    'the session counts as a break what makes the sim let go: a shot of ours, a swing, a dressing');
  check(/if \(p\.work && p\.work\.slot === slot && p\.work\.kind === kind\) return true;/.test(sim), 'asking for work that is going on leaves it as it is (the board in hand does not start over)');
}

// At a car's wheel HEAL, RELOAD, the weapon keys, a throw and (with a mouse) the trigger did nothing, and nothing
// said why. On a bike the same presses read HANDS ON THE BARS: the wheel has its line now, from the same list.
{
  const drv = await import('../src/gameplay/Driving') as { HAND_KEYS?: readonly string[]; wheelHandKeys?: (pad: boolean) => string[] };
  const mouse = drv.wheelHandKeys?.(false) ?? [], pad = drv.wheelHandKeys?.(true) ?? [];
  check(['heal', 'reload', 'weapon1', 'weapon2', 'weapon3', 'grenade', 'molotov', 'gunsmith', 'fire'].every((k) => mouse.includes(k)),
    'at the wheel a press of heal, reload, a weapon key, a throw, the gunsmith or the trigger is answered');
  check(pad.includes('heal') && !pad.includes('fire'), 'not the trigger of a controller, which is the gas there');
  const driving = readFileSync(new URL('../src/gameplay/Driving.ts', import.meta.url), 'utf8');
  const read = /\n {2}read\(input: Input\): void \{\n([^]*?)\n {2}\}/.exec(driving)?.[1] ?? '';
  const used = [...read.matchAll(/input\.(?:held|pressed)\('(\w+)'\)/g)].map((m) => m[1]);
  check(used.length >= 3 && used.every((k) => !mouse.includes(k) && !pad.includes(k)), `nor the keys the wheel has a use for (${used.join(', ')})`);
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  check(/this\.driving\.read\(input\);\n\s*this\.handsBusy\(input\.consumeWheel\(\), wheelHandKeys\(input\.device === 'pad'\), `HANDS ON THE WHEEL, \$\{actionLabel\('interact'\) \|\| 'USE'\} TO GET OUT`\);/.test(game)
    && /this\.handsBusy\(input\.consumeWheel\(\), HAND_KEYS, `HANDS ON THE BARS, /.test(game)
    && /private handsBusy\([^)]*\): void \{\n[^\n]*this\.netNow - this\.handsHintAt <= 1\.5\) return;/.test(game),
    'the driver reads HANDS ON THE WHEEL as the rider reads HANDS ON THE BARS, one line for a burst of presses');
}

// A phone's buttons were fitted to a car's wheel (no gun buttons, JUMP reads BRAKE, MELEE reads HORN) and not to a
// bike's bars: the bell's button read FIRE, AIM lit up under a tap with nothing aimed, and RELOAD, SWAP, HEAL, MELEE
// and CROUCH stayed on the screen with nothing to do in the saddle but raise HANDS ON THE BARS.
{
  type Seat = 'driver' | 'passenger' | 'rider' | null;
  const tcm = await import('../src/ui/TouchControls') as unknown as {
    TouchControls: { prototype: { setSeat: (seat: Seat) => void } };
    seatLabel?: (action: string, seat: Seat) => string | null; seatHides?: (action: string, seat: Seat) => boolean;
  };
  const { HAND_KEYS } = await import('../src/gameplay/Driving') as { HAND_KEYS: readonly string[] };
  const src = readFileSync(new URL('../src/ui/TouchControls.ts', import.meta.url), 'utf8');
  const defs = [...src.matchAll(/\{ action: '(\w+)', label: '([^']+)', cls/g)].map((m) => ({ action: m[1], label: m[2] }));
  const shown = (seat: Seat) => defs.filter((d) => !(tcm.seatHides?.(d.action, seat) ?? false)).map((d) => d.action);
  const reads = (seat: Seat) => defs.map((d) => tcm.seatLabel?.(d.action, seat) ?? d.label).join(' ');
  const rider = shown('rider');
  check(defs.length >= 13 && !!tcm.seatHides && rider.every((k) => !HAND_KEYS.includes(k) && !['aim', 'swap', 'crouch'].includes(k)),
    `touch: in the saddle no button is left that the bars leave nothing to do with (${rider.join(', ')})`);
  check(['fire', 'jump', 'interact', 'inventory', 'flashlight', 'pause'].every((k) => rider.includes(k)) && tcm.seatLabel?.('fire', 'rider') === 'BELL'
    && tcm.seatLabel?.('jump', 'rider') === null, 'touch: the rider keeps the hop, the light, the bag and the way off, and the trigger reads BELL');
  check(shown(null).length === defs.length && reads(null) === defs.map((d) => d.label).join(' ')
    && shown('driver').join(' ') === defs.map((d) => d.action).filter((k) => !['fire', 'aim', 'reload', 'swap', 'heal', 'crouch'].includes(k)).join(' ')
    && shown('passenger').join(' ') === defs.map((d) => d.action).filter((k) => !['jump', 'crouch', 'melee'].includes(k)).join(' ')
    && /BRAKE/.test(reads('driver')) && /HORN/.test(reads('driver')) && /SEAT/.test(reads('driver')) && !/BOARD|JUMP|MELEE/.test(reads('driver'))
    && /SEAT/.test(reads('passenger')) && !/BRAKE|HORN|BELL/.test(reads('passenger')),
    'touch: on foot, at the wheel and in a passenger seat the buttons are what they were');
  // On the pegs behind a rider the hands are free and every button works but JUMP (the feet stay on the pegs): it
  // stayed on the screen and did nothing (rose 0.000 m, in a headless night on a phone).
  const sessionSrc = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const pegs = (tcm.seatHides ? defs.filter((d) => tcm.seatHides!(d.action, 'pegs' as Seat)) : defs).map((d) => d.action);
  check(pegs.join(' ') === 'jump' && reads('pegs' as Seat) === reads(null) && /this\.touch\.setSeat\(me\.downed \? 'down' : p\.cycle \? 'rider' : p\.pillion \? 'pegs' : /.test(sessionSrc),
    `touch: on a bike's pegs only JUMP is taken off the screen, and nothing is renamed (taken off: ${pegs.join(', ') || 'nothing'})`);
  // Down on the ground a survivor can look about, drag along and switch the light. All thirteen buttons stayed on a
  // phone's screen there: ten did nothing under a tap, AIM lit up with nothing aimed and CROUCH glowed (a headless
  // night on a phone). Only the pause button, LIGHT and TALK stay, and nothing is renamed.
  const down = defs.filter((d) => !(tcm.seatHides?.(d.action, 'down' as Seat) ?? false)).map((d) => d.action);
  check(down.join(' ') === 'flashlight talk pause' && reads('down' as Seat) === reads(null) && /this\.touch\.setSeat\(me\.downed \? 'down' : /.test(sessionSrc),
    `touch: down on the ground only the light, the voice and the pause button stay on the screen (left: ${down.join(', ')})`);
  // The control itself: getting on with AIM latched lets go of it, takes the gun buttons away and brings them back.
  const { Input: In } = await import('../src/core/Input');
  const noop = (): void => {};
  const held = new In({ requestPointerLock: noop } as unknown as HTMLElement);
  held.enabled = true;
  held.uiNav = false;
  const btn = (text: string) => {
    const cls = new Set<string>();
    return { cls, textContent: text, classList: { toggle: (c: string, v: boolean) => { if (v) cls.add(c); else cls.delete(c); }, remove: (c: string) => cls.delete(c) }, setAttribute: noop };
  };
  const buttons = new Map(defs.map((d) => [d.action, btn(d.label)]));
  buttons.get('aim')!.cls.add('on');
  const touch = { seat: null as Seat, input: held, latched: new Set(['aim']), buttons, el: { classList: { toggle: noop } } };
  held.virtual('Touch', 'aim', true);
  const seat = (to: Seat) => { try { tcm.TouchControls.prototype.setSeat.call(touch, to); } catch { /* the old one */ } };
  seat('rider');
  const away = [...buttons].filter(([, b]) => b.cls.has('away')).map(([k]) => k).join(' ');
  const on = `${buttons.get('fire')!.textContent}, ${held.held('aim') || buttons.get('aim')!.cls.has('on') ? 'aim held' : 'aim let go'}, away: ${away}`;
  seat(null);
  const off = `${buttons.get('fire')!.textContent}, away: ${[...buttons].filter(([, b]) => b.cls.has('away')).length}`;
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  check(on === 'BELL, aim let go, away: aim reload crouch melee swap heal' && off === 'FIRE, away: 0'
    && /private updateHud\(dt: number\): void \{[^]*?this\.touch\.setSeat\(me\.downed \? 'down' : p\.cycle \? 'rider' : p\.pillion \? 'pegs' : p\.seated \? \(p\.seated\.driver \? 'driver' : 'passenger'\) : null\);/.test(game)
    && /\n\.tc-btn\.away \{ display: none; \}/.test(readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8')),
    `touch: the buttons follow the saddle every frame (on a bike: ${on}; off it: ${off})`);
}

// The first night's card lists three things to try before the dead come; the third is "Hold Tab to check your gear".
// The bag is shown from three places (on foot, in a car, in a bike's saddle) and only the car's ticked the row off:
// on foot, where a first night is spent, the row stayed open however long the bag was held.
{
  const store = new Map<string, string>();
  const g = globalThis as { localStorage?: unknown };
  const had = g.localStorage;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const { FirstNight } = await import('../src/gameplay/FirstNight');
  const first = new FirstNight(true);
  const ticks = () => first.rows((a) => a).map((r) => (r.done ? 'x' : '-')).join('');
  const before = ticks();
  first.mark('gear');
  const gear = ticks();
  first.mark('board');
  first.mark('stock');
  const seen = first.active && before === '---' && gear === '--x' && ticks() === 'xxx' && !new FirstNight(true).active;
  g.localStorage = had;
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const shows = [...game.matchAll(/this\.inventory\.show\([^\n]*\n([^\n]*)/g)].map((m) => m[1].trim());
  const asks = game.match(/\n\s*this\.bagInput\(\);/g)?.length ?? 0;
  check(seen && shows.length >= 1 && shows.every((next) => next === "this.firstNight.mark('gear');") && asks === 3,
    `first night: looking into the bag ticks "check your gear" wherever the bag is opened (shown in ${shows.length} place${shows.length === 1 ? '' : 's'}, ${shows.filter((n) => n !== "this.firstNight.mark('gear');").length} without the tick; asked from ${asks})`);
}

// A trigger held while sitting down at a car's wheel stayed held for the whole drive: the driver's branch of the input
// code returns before the trigger is read, and unlike the saddle's it never let go of what was asked on foot. Online
// the player's own screen went on firing (7 shots in the 8 s after the trigger was let go, in a headless night).
{
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const off = /\n {2}private handsOff\(\): void \{\n([^]*?)\n {2}\}/.exec(game)?.[1] ?? '';
  const lets = ['this.fireHeld = false;', 'this.fireBuffer = 0;', 'this.wantReload = this.wantMelee = this.wantHeal = false;', 'this.wantSlot = null;', 'this.wantThrow = null;'].filter((l) => !off.includes(l));
  const wheel = /if \(this\.driving\) \{\n[^\n]*\n\s*this\.handsOff\(\);\n\s*this\.driving\.read\(input\);/.test(game);
  const saddle = /private saddleInput\(dt: number\): void \{\n[^\n]*\n\s*this\.handsOff\(\);/.test(game);
  check(!!off && !lets.length && wheel && saddle,
    `at a wheel, as in the saddle, the trigger and the keys held on foot are let go every frame (${!off ? 'no one place lets go' : lets.length ? `kept: ${lets.join(' ')}` : `wheel ${wheel ? 'lets go' : 'keeps them'}, saddle ${saddle ? 'lets go' : 'keeps them'}`})`);
}

// On a controller or a touch screen crouch is a toggle. Getting into a car switches it off; getting on a bike only
// stood the survivor up for the ride, and getting off they dropped back into the crouch with nothing pressed.
{
  const pc = readFileSync(new URL('../src/gameplay/PlayerController.ts', import.meta.url), 'utf8');
  const body = (name: string) => new RegExp(`\\n {2}${name}\\([^)]*\\): void \\{\\n([^]*?)\\n {2}\\}`).exec(pc)?.[1] ?? '';
  const off = 'this.crouchLatch = this.pendingUncrouch = false;';
  const car = body('sitIn'), bike = body('mountBike');
  check(car.includes(off) && bike.includes(off) && bike.indexOf(off) < bike.indexOf('this.setCrouch(false)') && bike.includes('this.setCrouch(false)'),
    `a toggled crouch ends in the saddle as it does in a car's seat (car ${car.includes(off) ? 'lets it go' : 'keeps it'}, bike ${bike.includes(off) ? 'lets it go' : 'keeps it'})`);
  // The pegs behind a rider: the ride starts standing, but the toggle was kept and came back on stepping down
  // (crouched again with nothing pressed, in a headless night on a phone).
  const pegs = body('boardPegs');
  check(pegs.includes(off) && pegs.indexOf(off) > pegs.indexOf('this.pillion = {'),
    `a toggled crouch ends on a bike's pegs too (pegs ${pegs.includes(off) ? 'let it go' : 'keep it'})`);
}

// Online, the chat box opened before anyone had said anything showed its empty log as a framed strip over the input.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const chat = readFileSync(new URL('../src/ui/ChatBox.ts', import.meta.url), 'utf8');
  const open = /\n\.chat-game\.open \.chat-log \{([^}]*)\}/.exec(css)?.[1] ?? '';
  const empty = /\n\.chat-game\.open \.chat-log:empty \{([^}]*)\}/.exec(css)?.[1] ?? '';
  check(/background: rgba/.test(open) && /border-color: var\(--line\)/.test(open)
    && /background: transparent/.test(empty) && /border-color: transparent/.test(empty) && !/display/.test(empty)
    && /this\.log = h\('div', \{ class: 'chat-log', role: 'log',[^}]* 'aria-live': 'polite' \}\);/.test(chat),
    `chat: the open log has no frame while it is empty, and stays on the page for screen readers (${empty.trim() || 'no rule'})`);
}

// Reviving a teammate takes both hands: the sim refuses the trigger, a reload, a swing and a bandage from a reviver.
// The input code only let go of the trigger, so online the reviver's own screen swung the blade and sent the reload
// and the bandage to a server that did none of them (1 swing shown, 3 actions sent, in a headless night).
{
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const sim = readFileSync(new URL('../../shared/src/sim/Simulation.ts', import.meta.url), 'utf8');
  const body = (src: string, name: string) => new RegExp(`\\n {2}(?:private )?${name}\\([^)]*\\): [^{]*\\{\\n([^]*?)\\n {2}\\}`).exec(src)?.[1] ?? '';
  const refused = ['fire', 'reload', 'melee', 'bandage'].filter((n) => !/this\.revivingOf\(id\)/.test(body(sim, n)));
  const hands = body(game, 'handsOnMate');
  const kept = ['this.fireHeld = false;', 'this.fireBuffer = 0;', 'this.wantReload = this.wantMelee = this.wantHeal = false;'].filter((l) => !hands.includes(l));
  const start = body(game, 'startReviving').includes('this.handsOnMate();'), keep = /this\.player\.clearInput\(\);\n\s*this\.handsOnMate\(\);/.test(body(game, 'keepReviving'));
  check(!refused.length && !!hands && !kept.length && start && keep,
    `reviving: what the sim refuses from a reviver is not asked for on their own screen (${refused.length ? `the sim allows ${refused.join(', ')}` : !hands ? 'no one place lets go' : kept.length ? `kept: ${kept.join(' ')}` : `on starting ${start ? 'let go' : 'kept'}, while holding ${keep ? 'let go' : 'kept'}`})`);
}

// The in-game chat box's faint line named the keys (Enter sends, Esc closes) for everyone. A phone has no Esc and its
// chat column is narrow, so the line was cut off at "Enter se"; a controller types on the on-screen keyboard.
{
  const { chatHint } = await import('../src/ui/ChatBox');
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const box = readFileSync(new URL('../src/ui/ChatBox.ts', import.meta.url), 'utf8');
  const keys = chatHint('game', 'mouse'), phone = chatHint('game', 'touch'), pad = chatHint('game', 'pad');
  check(/Enter sends, Esc closes/.test(keys) && phone === 'Say something…' && pad === phone && chatHint('lobby', 'mouse') === phone,
    `chat: only a keyboard is told its keys (keyboard "${keys}", phone "${phone}", controller "${pad}")`);
  check(/this\.chatBox\?\.open\(this\.input\.device\)/.test(game) && /this\.input\.placeholder = chatHint\(this\.mode, device\);/.test(box),
    'chat: opened from the menu, the box takes its line from the device in use');
}

// In a car's seat there is no room to swing: the sim refuses the melee weapon held out there, the wheel scroll skips
// it and the melee and throw keys wait. The melee weapon key alone still asked, so online a passenger's own screen
// drew the blade and sent the switch (1 draw, 1 switch sent from a passenger seat, in a headless night).
{
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const sim = readFileSync(new URL('../../shared/src/sim/Simulation.ts', import.meta.url), 'utf8');
  const refuses = /if \(slot === 'melee'\) \{\n(?:\s*\/\/[^\n]*\n)*\s*if \(p\.arsenal\.limb \|\| this\.vehicles\.seatOf\(id\)\) return false;/.test(sim);
  const asks = game.split('\n').filter((l) => /this\.wantSlot = 'melee';/.test(l));
  const scroll = /const n = p\.seated \? 2 : 3;/.test(game);
  check(refuses && scroll && asks.length === 1 && /input\.pressed\('weapon3'\) && !p\.seated/.test(asks[0]),
    `in a seat the melee weapon key does not ask for the blade (the sim ${refuses ? 'refuses it there' : 'allows it there'}, the key ${asks.length === 1 && /!p\.seated/.test(asks[0]) ? 'waits' : 'still asks'})`);
}

// On a skateboard a crouch is a tuck (less drag, a low stance): a held key gives it. A toggle's press (controller,
// touch screen) was swallowed on the board, so no tuck there, and a survivor who hopped on crouched stayed crouched
// through every tap of CROUCH (a headless night on a phone).
{
  const { crouchToggles } = await import('../src/gameplay/PlayerController');
  const pc = readFileSync(new URL('../src/gameplay/PlayerController.ts', import.meta.url), 'utf8');
  check(crouchToggles(true, false) && crouchToggles(false, true) && !crouchToggles(false, false), 'crouch: a press is taken up on foot and on a ride (a skateboard, a bike\'s pegs), not in a seat, a saddle or on the ground');
  const tuck = /S\.drag \* r\.speed \* r\.speed \* \(this\.crouching \? 0\.6 : 1\)/.test(pc);
  const press = /if \(!crouchToggles\(able, \(!!this\.ride \|\| !!this\.pillion\) && !this\.dead && !this\.downed && !this\.vault\)\) \{[^\n]*\}\n\s*else if \(!able\) \{\n[^\n]*\n\s*if \(toggle\) \{\n\s*if \(this\.crouchLatch\) this\.pendingUncrouch = true;\n\s*else this\.crouchLatch = true;/.test(pc);
  check(tuck && press, `crouch: on a board the toggle's press tucks and stands, as the held key does (${!tuck ? 'no tuck in the ride step' : press ? 'taken up' : 'swallowed'})`);
}

// A controller's A stands a crouched survivor up instead of jumping. On a bike's pegs it did nothing: crouched there
// with B, two presses of A left the survivor crouched in a headless night (the pegs make no jump). A stands them up
// on the pegs too; on a skateboard it is still the ollie.
{
  const { jumpStands } = await import('../src/gameplay/PlayerController');
  const pc = readFileSync(new URL('../src/gameplay/PlayerController.ts', import.meta.url), 'utf8');
  const rule = jumpStands(true, false, true, true) && jumpStands(false, true, true, true) && !jumpStands(false, false, true, true)
    && !jumpStands(true, false, false, true) && !jumpStands(false, true, true, false);
  const used = /if \(input\.pressed\('jump'\)\) \{[^]*?\} else if \(jumpStands\(able, !!this\.pillion && !this\.dead && !this\.downed, toggle, this\.crouchLatch\)\) \{\n\s*this\.crouchLatch = this\.pendingUncrouch = false;\n\s*\} else this\.jumpBuffered = /.test(pc);
  check(rule && used, `jump: a controller's A stands a crouched survivor up on a bike's pegs as on foot, and still jumps a skateboard (the press is ${used ? 'taken' : 'not taken'} there)`);
}

// On a bike's pegs the crouch followed the held key alone. A phone's CROUCH button and a controller's B are a toggle
// (a tap crouches or stands), so there a tap did nothing: three taps on the pegs left the survivor standing in a
// headless night on a phone, while one tap on foot crouched. The pegs follow the toggle as the feet do.
{
  const pc = readFileSync(new URL('../src/gameplay/PlayerController.ts', import.meta.url), 'utf8');
  const step = /\n {2}private pegStep\([^)]*\): void \{\n([^]*?)\n {2}\}/.exec(pc)?.[1] ?? '';
  const follows = /const wantCrouch = \(this\.toggleCrouch \? this\.crouchLatch : this\.crouchHeld\) && !this\.downed;/.test(step);
  const taken = /if \(!crouchToggles\(able, \(!!this\.ride \|\| !!this\.pillion\) && !this\.dead && !this\.downed && !this\.vault\)\)/.test(pc);
  check(follows && taken, `crouch: on a bike's pegs a toggle's tap crouches and stands (the press is ${taken ? 'taken up' : 'swallowed'}, the pegs follow ${follows ? 'the toggle' : 'the held key alone'})`);
}

// A phone's chat box in a night was as wide as the left column: 107 px for letters on an 844x390 screen, 21 letters of
// a message at a time while typing (a headless online night). Open, it reaches across to the thumb buttons, and is
// never narrower than the column.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const rule = /\nbody\.touch-play \.chat-game\.open \.chat-input \{ width: max\(100%, calc\(100vw - var\(--cluster-w\) - 28px - env\(safe-area-inset-left\)\)\); \}/.test(css);
  const column = /\nbody\.touch-play \.comms-hud \{ left: calc\(16px \+ env\(safe-area-inset-left\)\);/.test(css) && /--cluster-w: calc\(304px \* var\(--t\) \+ env\(safe-area-inset-right\)\);/.test(css);
  check(rule && column, `phone chat: the open box reaches from the left column to the thumb buttons (${rule ? 'wide' : 'as narrow as the column'})`);
}

// The results screens fill in two lines late, when the server answers: the leaderboard place and the XP earned. They
// were plain boxes, so a screen reader that had already read the screen never said them, and the XP line ran its
// first two parts together ("+1,493 XPLEVEL 6", Chrome's accessibility snapshot). Each is a status, there from the
// start and read when it is filled, and the level is a word of its own.
{
  const res = readFileSync(new URL('../src/ui/ResultsScreen.ts', import.meta.url), 'utf8');
  const ranks = (res.match(/h\('div', \{ class: 'results-ranks'[^}]*\}\)/g) ?? []);
  const xp = (res.match(/h\('div', \{ class: 'results-xp'[^}]*\}\)/g) ?? []);
  const live = (list: string[]) => list.every((x) => /role: 'status'/.test(x));
  check(ranks.length === 1 && xp.length === 2 && live(ranks) && live(xp) && /h\('span', \{\}, ` LEVEL \$\{to\}`\)/.test(res),
    `results: the place and the XP that arrive late are read out when they do (place ${live(ranks) ? 'a status' : 'a plain box'}, XP ${live(xp) ? 'a status' : 'a plain box'} on ${xp.length} screens)`);
}

// A weapon's Damage, Fire rate, Handling and Range bars were a drawn width and nothing else: Chrome's tree for a
// screen reader held the four labels in a row and no numbers (the bag in a solo night). Each bar is a meter with
// its label and its number, in the bag and on the weapon table, and the number moves with the fill.
{
  const { statBar } = await import('../src/ui/dom');
  const page = (globalThis as unknown as { document: { createElement: unknown } }).document;
  const made = page.createElement;
  type Stand = { tag: string; style: Record<string, string>; attrs: Record<string, string>; kids: unknown[] };
  const all: Stand[] = [];
  page.createElement = (tag: string) => {
    const el = { tag, style: {} as Record<string, string>, attrs: {} as Record<string, string>, className: '', kids: [] as unknown[],
      append(...c: unknown[]) { this.kids.push(...c); }, setAttribute(k: string, v: string) { this.attrs[k] = v; }, addEventListener() {} };
    all.push(el);
    return el;
  };
  const b = statBar('Damage', 0.6);
  const bar = all.find((e) => e.attrs.role === 'meter');
  const read = () => `${bar?.attrs['aria-label']} ${bar?.attrs['aria-valuenow']} of ${bar?.attrs['aria-valuemin']} to ${bar?.attrs['aria-valuemax']}, drawn ${b.fill.style.width}`;
  const first = read();
  b.set(0.724);
  const moved = read();
  b.set(1.2);
  const over = bar?.attrs['aria-valuenow'];
  page.createElement = made;
  const bag = readFileSync(new URL('../src/ui/Inventory.ts', import.meta.url), 'utf8');
  const table = readFileSync(new URL('../src/ui/WeaponTablePanel.ts', import.meta.url), 'utf8');
  const bare = [bag, table].filter((x) => /class: 'bar'/.test(x)).length;
  const used = (bag.match(/statBar\('(Damage|Fire rate|Handling|Range|Condition)', [^)]*\)\.el/g) ?? []).length === 5
    && /BARS\.map\(\(\[label\]\) => statBar\(label, 0\)\)/.test(table) && /f\.bars\[i\]\.set\(w\.stats\[key\]\)/.test(table);
  check(first === 'Damage 60 of 0 to 100, drawn 60%' && moved === 'Damage 72 of 0 to 100, drawn 72%' && over === '100' && used && bare === 0,
    `stat bars: a weapon's bars carry their numbers for a screen reader ("${first}", then "${moved}"; bag and table ${used ? 'use them' : 'DO NOT'}, ${bare} files still draw a bare bar)`);
}

// Two pieces of text side by side in their own elements, held apart by a margin alone, run together for a screen
// reader: the weapon table's cards read "ASSAULT RIFLEM4A1" and the bag "30 / 150MAX 240" (Chrome's tree in a solo
// night). A real space that does not break the line sits between them, and the margin is only the rest of the gap.
{
  const bag = readFileSync(new URL('../src/ui/Inventory.ts', import.meta.url), 'utf8');
  const table = readFileSync(new URL('../src/ui/WeaponTablePanel.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const tails = bag.split('\n').filter((l) => /class: 'ammo'/.test(l));
  const spaced = tails.filter((l) => /, GAP, h\('small'/.test(l)).length;
  const gap = /\nconst GAP = '\\u00a0';/.test(bag);
  const model = /h\('span', \{ class: 'wname' \}, w\.name\.toUpperCase\(\)\), '\\u00a0', h\('span', \{ class: 'wmodel' \}, w\.model\)/.test(table);
  const margins = /\n\.weapon \.wmodel \{[^}]*margin-left: 0\.33em; \}/.test(css) && /\n\.inv-card \.ammo small \{[^}]*margin-left: 0\.08em; \}/.test(css);
  check(tails.length === 3 && spaced === 3 && gap && model && margins,
    `joined words: a space sits between a count and its tail in the bag (${spaced} of ${tails.length} lines) and between a gun's name and model on the weapon table (${model ? 'yes' : 'NO'}), with the margins cut to match (${margins ? 'yes' : 'NO'})`);
}

// The same on the HUD: a car's speed read "48MPH" and a trick in a row "VARIAL HEELFLIP×3" (Chrome's tree over
// dev/hud.html). A space that does not break the line sits between the two pieces, and the margins are the rest of
// each gap (a phone's MPH is a larger letter, so its margin is its own).
{
  const hud = readFileSync(new URL('../src/ui/HUD.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const speed = /h\('div', \{ class: 'car-speed' \}, this\.carSpeed, '\\u00a0', h\('small', \{\}, 'MPH'\)\)/.test(hud);
  const trick = /streak > 1 \? h\('div', \{\}, name, '\\u00a0', h\('small', \{\}, `×\$\{streak\}`\)\) : h\('div', \{\}, name\)/.test(hud);
  const margins = /\n\.car-speed small \{[^}]*margin-left: 0\.16em; \}/.test(css) && /\nbody\.touch-play \.car-speed small \{ margin-left: 0\.237em; \}/.test(css)
    && /\n\.trick-call small \{[^}]*margin-left: 0\.113em; \}/.test(css);
  check(speed && trick && margins, `joined words on the HUD: a space sits between a car's speed and MPH (${speed ? 'yes' : 'NO'}) and between a trick and its count (${trick ? 'yes' : 'NO'}), with the margins cut to match (${margins ? 'yes' : 'NO'})`);
}

// With a mouse and keyboard the line under a notice never wrapped, and the goal card stops narrowing at 12em: in a
// window under 56em of the HUD's letters the line ran under the card (37 px into the first goal at 800x600 and a
// UI scale of 1.2, the HUD audit page). There it wraps to the room between the card and its mirror image, less the
// 1.25em the card leaves it on each side; from 56em up the room is the 26.5em it always had, so nothing wraps. The
// connection line, which sits under a notice, goes two lines lower in those narrow windows.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const card = /\n\.goals \{[^}]*\bleft: (\d+)vw;[^}]*\bwidth: min\((\d+)em, (\d+)vw, max\((\d+)em, (\d+)vw - ([\d.]+)em\)\);/.exec(css)?.slice(1).map(Number);
  const room = /\nbody:not\(\.touch-play\) \.notice small \{ white-space: normal; text-wrap: balance;\s*max-width: calc\((\d+)vw - 2 \* min\((\d+) \* var\(--hud-em\), (\d+)vw, max\((\d+) \* var\(--hud-em\), (\d+)vw - ([\d.]+) \* var\(--hud-em\)\)\) - ([\d.]+) \* var\(--hud-em\)\); \}/.exec(css)?.slice(1).map(Number);
  const letter = /\n#ui-root \{ --hud-em: calc\(14px \* var\(--ui-scale\)\); \}/.test(css) && /\n#ui-root \{[^}]*font-size: calc\(14px \* var\(--ui-scale\)\); \}/.test(css);
  const lower = /\n\.spectate\.net-lost \{[^}]*\btop: max\(18vh, 12vh \+ 2\.9em \+ min\(1\.9em, max\(0px, \(26\.5 \* var\(--hud-em\) - 47vw\) \* 999\)\)\);/.test(css);
  let clear = !!card && !!room, wide = clear, worst = '';
  if (card && room) {
    const [left, cap, capVw, floor, vw, less] = card;
    const [span, rCap, rCapVw, rFloor, rVw, rLess, gap] = room;
    clear = span === 100 - 2 * left && rCap === cap && rCapVw === capVw && rFloor === floor && rVw === vw && rLess === less && gap === 2.5;
    for (const w of [800, 1024, 1100, 1280, 1366, 1600, 1920]) for (const ui of [0.8, 1, 1.2, 1.4]) {
      const e = 14 * ui, v = w / 100;
      const cardW = Math.min(cap * e, capVw * v, Math.max(floor * e, vw * v - less * e));
      const max = span * v - 2 * Math.min(rCap * e, rCapVw * v, Math.max(rFloor * e, rVw * v - rLess * e)) - gap * e;
      // The line is centred: its left end is at least 1.25em clear of the card, and a wide window gives it 26.5em.
      if (w / 2 - max / 2 < left * v + cardW + 1.25 * e - 0.01) { clear = false; worst = `${w} px at ${ui}`; }
      if (w >= 56.4 * e && max < 26.5 * e - 0.01) { wide = false; worst = `${w} px at ${ui}`; }
    }
  }
  check(clear && wide && letter && lower, `notice: the line under it wraps clear of the goal card in a narrow window (${clear ? 'clear at every size' : `NOT clear${worst ? `, ${worst}` : ''}`}), keeps its 26.5em in a wide one (${wide ? 'yes' : 'NO'}), and the connection line goes lower there (${lower ? 'yes' : 'NO'})`);
}

// The column of who is talking and the chat grows up from over the health panel, and the goal card down from the
// top: at a UI scale of 1.4 in an 800x600 or 960x540 window the names and the chat's first line were printed over
// the card's goals (the HUD audit page with a mouse, 57 findings in four window sizes). The HUD hands the card's
// height to the stylesheet beside the health panel's, and with a mouse and keyboard the column stops under the card:
// the chat log gives way, the names do not. Open for typing it stops there as well (the cap used to be lifted then,
// and in an online night at 960x540 and 1.4 the names and the log stood 97 px up over the card): the open log scrolls,
// and the box with one line of the log over it is the least the chat keeps.
{
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const hud = readFileSync(new URL('../src/ui/HUD.ts', import.meta.url), 'utf8');
  const card = /\n\.goals \{ position: absolute; left: 3vw; top: calc\(3vh \+ ([\d.]+)em\);/.exec(css);
  const column = /\n\.comms-hud \{ position: absolute; left: 3vw; bottom: calc\((\d+)vh \+ (max\([\d.]+em, var\(--vitals-h, 0px\) \+ [\d.]+em\))\);/.exec(css);
  const cap = /\nbody:not\(\.touch-play\) \.comms-hud \{ max-height: calc\((\d+)vh - (max\([\d.]+em, var\(--vitals-h, 0px\) \+ [\d.]+em\)) - ([\d.]+)em - var\(--goals-h, 0px\) - [\d.]+em\); justify-content: flex-end; \}/.exec(css);
  // 100vh, less the column's own foot and the card's top: the same lengths as the two rules they come from.
  const tied = !!card && !!column && !!cap && Number(cap[1]) === 100 - Number(column[1]) - 3 && cap[2] === column[2] && cap[3] === card[1];
  const gives = /\nbody:not\(\.touch-play\) \.comms-hud > \.vox-list \{ flex: none; \}/.test(css)
    && /\nbody:not\(\.touch-play\) \.comms-hud > \.chat-game \{ display: flex; flex-direction: column; min-height: 0; \}/.test(css)
    && /\nbody:not\(\.touch-play\) \.comms-hud \.chat-log \{ min-height: 0; \}/.test(css);
  const floor = /\nbody:not\(\.touch-play\) \.comms-hud > \.chat-game\.open \{ min-height: ([\d.]+)em; \}/.exec(css);
  const box = /\n\.chat-input \{[^}]*font-size: ([\d.]+)em; padding: ([\d.]+)em /.exec(css);
  const lift = /\n\.chat-game \.chat-input \{[^}]*margin-top: ([\d.]+)em;/.exec(css);
  const pad = /\n\.chat-log \{[^}]*padding: ([\d.]+)em /.exec(css);
  // The box (its letters at a line of 1.2, its padding), the space over it, and a log of one line (1.3) with its padding.
  const least = box && lift && pad ? Number(box[1]) * (1.2 + 2 * Number(box[2])) + Number(lift[1]) + 1.3 + 2 * Number(pad[1]) : NaN;
  const typing = !!floor && Number(floor[1]) >= least && Number(floor[1]) < least + 1.3
    && /\nbody:not\(\.touch-play\) \.comms-hud \.chat-input \{ flex: none; \}/.test(css)
    && !/\.comms-hud[^{\n]*\{[^}]*max-height: none/.test(css);
  const told = /root\?\.setProperty\('--goals-h', `\$\{this\.card\.offsetHeight\}px`\);/.test(hud) && /this\.sized\.observe\(this\.card\);/.test(hud)
    && /removeProperty\('--goals-h'\)/.test(hud);
  check(tied && gives && typing && told, `chat column: it stops under the goal card with a mouse and keyboard (${tied ? 'capped' : 'NOT capped'}, the chat log ${gives ? 'gives way' : 'does NOT give way'}, the HUD ${told ? 'hands over' : 'does NOT hand over'} the card's height), and open for typing it stops there too, down to the box and a line of the log (${typing ? `yes, ${floor?.[1]}em for ${least.toFixed(2)}em` : 'NO'})`);
}

// The chat log is a live log for a screen reader, but it had no name: over a night Chrome's tree gave a bare "log"
// among the HUD's loose text (in the lobby a "Chat" heading stands before it). The box to type in was named already.
{
  const box = readFileSync(new URL('../src/ui/ChatBox.ts', import.meta.url), 'utf8');
  const log = /this\.log = h\('div', \{([^}]*)\}\);/.exec(box)?.[1] ?? '';
  const named = /role: 'log'/.test(log) && /'aria-label': 'Chat'/.test(log) && /'aria-live': 'polite'/.test(log);
  check(named && /'aria-label': 'Chat message'/.test(box), `chat: the log of lines has a name for a screen reader (${named ? 'Chat' : 'NONE'}), as the box to type in has`);
}

// The feed's lines (a pickup, a teammate revived, RAIDER DOWN) were loose text to a screen reader: nothing said that
// one had come, and some are the only answer to a key press (NO BANDAGES, HEALTH FULL). The feed is a log with a
// name, as the chat is, and each line is still its own element added to it.
{
  const hud = readFileSync(new URL('../src/ui/HUD.ts', import.meta.url), 'utf8');
  const log = /this\.feed = h\('div', \{ class: 'feed', role: 'log', 'aria-label': 'Events', 'aria-live': 'polite' \}\);/.test(hud);
  const lines = /const line = h\('div', \{\}, \.\.\.richNodes\(text\)\);\s*this\.feed\.append\(line\);/.test(hud);
  check(log && lines, `feed: its lines are announced to a screen reader (${log ? 'a log named Events' : 'NOT a log'}${lines ? '' : ', lines NOT added one by one'})`);
}

// Tonight's goals: a finished one is struck through and its box filled, and a screen reader was told nothing (the row
// only lost its count, so "Kill 40 with head shots" read the same done or not). A finished row carries the word, drawn
// nowhere, and the list takes its name from the head over it ("TONIGHT").
{
  const hud = readFileSync(new URL('../src/ui/HUD.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const said = /r\.done \? h\('i', \{ class: 'goal-said' \}, 'done'\) : null/.test(hud);
  const rule = /\n\.goals-list li \.goal-said \{([^}]*)\}/.exec(css)?.[1] ?? '';
  const unseen = /position: absolute;/.test(rule) && /width: 1px; height: 1px;/.test(rule) && /clip-path: inset\(50%\);/.test(rule) && !/display: none|visibility: hidden/.test(rule);
  const named = /h\('div', \{ class: 'goals-head', id: 'goals-head' \}\)/.test(hud) && /h\('ol', \{ class: 'goals-list', 'aria-labelledby': 'goals-head' \}\)/.test(hud);
  check(said && unseen && named,
    `goals: a finished goal says so to a screen reader (${said ? 'done' : 'NOTHING'}, ${unseen ? 'drawn nowhere' : 'NOT kept from the eye alone'}), and the list is named by its head (${named ? 'yes' : 'NO'})`);
}

// A horde is announced a tick into it, with the time it will last. `clock` cuts a time down to whole seconds, so the
// first wave's 40 s read "Hold out for 00:39." under a timer that read HOLD OUT FOR 00:40 (it counts a second that
// has begun). The line is to the nearest second, as the siren's "25 seconds" and the quiet's time are.
{
  const { clock } = await import('../src/ui/clock');
  const { hordeAt } = await import('@dead-hours/shared');
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const first = hordeAt(0);
  const length = first.end - first.start, late = length - 1 / 60;
  const line = /`Hold out for \$\{clock\(([^`]*)\)\}\.`/.exec(game)?.[1] ?? '';
  const rounded = /^Math\.round\(at - this\.sim\.phaseTime\)$/.test(line);
  // No time in a notice or the feed is handed to `clock` as it comes off the night's clock.
  const raw = [...game.matchAll(/(?:notify|feedLine)\([^\n]*clock\((?!Math\.(?:round|ceil)\()[^\n]*/g)].length;
  check(rounded && raw === 0 && clock(late) !== clock(Math.ceil(late)) && clock(Math.round(late)) === clock(Math.ceil(late)),
    `horde: the notice's "Hold out for" agrees with the timer over it (${rounded ? `${clock(Math.round(late))} for a wave of ${length} s, a tick in` : `NOT rounded: ${clock(late)} against ${clock(Math.ceil(late))}`}; ${raw} time(s) in a notice not rounded)`);
}

// A wave outlasted brings a supply drop 12 s on at the latest: one that was due sooner still comes when it was due
// (3 s after the first wave in one seeded night, 10 s in another). The notice promised it "in 12 seconds".
{
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const night = readFileSync(new URL('../../shared/src/sim/Simulation.ts', import.meta.url), 'utf8');
  const line = /`HORDE \$\{wave\} SURVIVED`, `([^`]*)`/.exec(game)?.[1] ?? '';
  const atTheLatest = /this\.nextDropAt = Math\.min\(this\.nextDropAt, this\.phaseTime \+ HORDES\.dropAfter\);/.test(night);
  check(atTheLatest && /^A supply drop is coming within \$\{HORDES\.dropAfter\} seconds\.$/.test(line),
    `horde: the notice of a wave survived promises the drop within its 12 seconds, not at them (${line.replace('${HORDES.dropAfter}', '12') || 'NO LINE'})`);
}

// The feed's hint counts the boost syringes lying about when a survivor starts playing. A night begins with four or
// five, but someone who joins one under way (or comes back to it) can find a single one left: "1 BOOST SYRINGES ARE
// HIDDEN IN THE HOUSES".
{
  const { syringesLine } = await import('../src/ui/HUD') as { syringesLine?: (n: number) => string };
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const one = syringesLine?.(1) ?? '', five = syringesLine?.(5) ?? '';
  const used = /this\.hud\.feedLine\(syringesLine\(n\)\);/.test(game) && !/\} BOOST SYRINGES ARE/.test(game);
  check(used && one === '1 BOOST SYRINGE IS HIDDEN IN THE HOUSES' && five === '5 BOOST SYRINGES ARE HIDDEN IN THE HOUSES' && /^2 BOOST SYRINGES ARE /.test(syringesLine?.(2) ?? ''),
    `boost hint: one syringe left is not "1 SYRINGES" (${one || 'no line for one'}; ${five || 'no line for five'}; the night ${used ? 'uses' : 'does NOT use'} it)`);
}

// A finished goal goes up as a notice, GOAL DONE. Two goals are finished in the very step another notice takes its
// place: "Hold off 2 hordes" with the second wave (the first quiet begins with it: QUIET FOR 01:00) and "Take out the
// raiders" with the last one (RAIDERS ELIMINATED). Their GOAL DONE was never seen (watched every 15 ms in a solo
// night), and a phone has no goal card to tick. The feed says it too.
{
  const { goalDoneLine } = await import('../src/ui/HUD') as { goalDoneLine?: (sub: string) => string };
  const { GOALS, GOAL_KINDS } = await import('@dead-hours/shared');
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const fed = /else if \(e\.text === 'GOAL DONE'\) \{\s*this\.hud\.notify\(e\.text, e\.sub \?\? '', 3\.6, 'rare'\);[^}]*this\.hud\.feedLine\(goalDoneLine\(e\.sub \?\? ''\)\);\s*\}/.test(game);
  // Every goal's notice, as Contracts words it, with goals left and as the last one.
  const lines = GOAL_KINDS.flatMap((k) => {
    const text = GOALS[k].text(GOALS[k].target);
    return [`${text}. 2 to go tonight.`, `${text}. That was the last one tonight.`].map((sub) => [goalDoneLine?.(sub) ?? '', `GOAL DONE, ${text.toUpperCase()}`]);
  });
  const right = lines.every(([got, want]) => got === want);
  check(fed && right && goalDoneLine?.('') === 'GOAL DONE',
    `goals: a finished goal is in the feed too, where no other notice takes its place (${fed ? 'fed' : 'NOT fed'}; ${right ? `${lines[10]?.[0]}` : `WRONG: ${lines.find(([g, w]) => g !== w)?.join(' for ')}`})`);
}

// Whoever killed a raider read it twice: "RAIDER KILLED", then the night's line for everyone, "RAIDER DOWN, 3 LEFT"
// (Raid.kill emits both in one step). Two quick kills took all four lines of the feed. The killer's line carries the
// count, and the night's line for that death is not fed again; everyone else's feed is as it was.
{
  const { raiderKilledLine } = await import('../src/ui/HUD') as { raiderKilledLine?: (left: number) => string };
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const raid = readFileSync(new URL('../../shared/src/sim/Raid.ts', import.meta.url), 'utf8');
  const some = raiderKilledLine?.(3) ?? '', last = raiderKilledLine?.(0) ?? '';
  const told = /if \(e\.by === this\.myId\) \{\s*this\.hud\.feedLine\(raiderKilledLine\(e\.left\)\);\s*this\.raiderToldLeft = e\.left;\s*\}/.test(game);
  // The line left out is the very one the night words, and only the one for the death just read.
  const once = /else if \(this\.raiderToldLeft > 0 && e\.text === `RAIDER DOWN, \$\{this\.raiderToldLeft\} LEFT`\) this\.raiderToldLeft = 0;[^}]*?else this\.hud\.feedLine\(e\.text\);/.test(game)
    && /if \(left > 0\) this\.sim\.emit\(\{ type: 'notice', player: null, text: `RAIDER DOWN, \$\{left\} LEFT` \}\);/.test(raid);
  check(told && once && some === 'RAIDER KILLED, 3 LEFT' && last === 'RAIDER KILLED',
    `raid: the one who kills a raider reads it once, with the count (${some || 'no line'}; the last: ${last || 'no line'}; ${told ? 'fed' : 'NOT fed'}; the night's line ${once ? 'is left out once' : 'is NOT left out'})`);
}

// The health panel was the name and a bare number to a screen reader ("ALEXANDRA MORGAN 64"), beside a bar that is
// only a drawn width. The bar is a meter named Health that carries the number as it changes, and the bare number is
// left out of the tree (it would be said twice).
{
  const hud = readFileSync(new URL('../src/ui/HUD.ts', import.meta.url), 'utf8');
  const meter = /this\.hbar = h\('div', \{ class: 'hbar', role: 'meter', 'aria-label': 'Health', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 100 \}, this\.lag, this\.fill\);/.test(hud);
  const set = /setHealth\(v: number, max: number\): void \{[^}]*this\.hbar\.setAttribute\('aria-valuemax', String\(max\)\);\s*this\.hbar\.setAttribute\('aria-valuenow', String\(Math\.max\(0, Math\.ceil\(v\)\)\)\);/.test(hud);
  const once = /this\.hp = h\('span', \{ 'aria-hidden': 'true' \}, '100'\);/.test(hud);
  check(meter && set && once, `health: the bar is a meter named Health for a screen reader (${meter ? 'a meter' : 'NOT a meter'}; its number ${set ? 'follows the health' : 'does NOT follow the health'}; the bare number ${once ? 'is not said twice' : 'is still read'})`);
}

// A leg shot off at the knee lies on the ground as a SEVERED SHIN (LIMB_NAME), and when it killed the feed said
// SHIN BLOWN OFF. When the zombie lived the feed said "LEG BLOWN OFF, STILL CRAWLING" all the same, and that is how
// most legs go (79 of 102 in a headless run). The feed's line and the hints' heads name the limb by its cut.
{
  const { limbLine } = await import('../src/ui/HUD') as { limbLine?: (cut: 'shoulder' | 'elbow' | 'hip' | 'knee', killed: boolean) => string };
  const { LIMB_NAME } = await import('@dead-hours/shared');
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const cuts = ['shoulder', 'elbow', 'hip', 'knee'] as const;
  // Each line starts with the limb's own name (SEVERED SHIN: SHIN ...), killed or not.
  const named = cuts.every((c) => [true, false].every((k) => (limbLine?.(c, k) ?? '').startsWith(`${LIMB_NAME[c].replace('SEVERED ', '')} `)));
  const crawl = limbLine?.('knee', false) ?? '';
  const right = crawl === 'SHIN BLOWN OFF, STILL CRAWLING' && limbLine?.('hip', false) === 'LEG BLOWN OFF, STILL CRAWLING' && limbLine?.('knee', true) === 'SHIN BLOWN OFF'
    && limbLine?.('hip', true) === 'LEG BLOWN OFF' && limbLine?.('shoulder', false) === 'ARM TORN OFF' && limbLine?.('elbow', true) === 'FOREARM TORN OFF';
  const used = /this\.hud\.feedLine\(limbLine\(cut, killed\)\);/.test(game) && (game.match(/this\.hud\.notify\(limbLine\(cut, true\), /g) ?? []).length === 2 && !/'LEG BLOWN OFF/.test(game);
  check(named && right && used, `limbs: the feed names a severed limb by where it was cut (${crawl || 'no line'}; ${named ? 'as the limb on the ground is named' : 'NOT as the limb on the ground is named'}; the night ${used ? 'uses' : 'does NOT use'} it)`);
}

// Whoever takes a rare gun or the serum has their own notice (AT4 EQUIPPED), and also got the night's line for
// everyone in their feed: "SURVIVOR TOOK THE AT4", in a solo night too, with nobody there to tell. The taker's feed
// leaves that one line out; everyone else's is as it was.
{
  const { tookLine } = await import('../src/ui/HUD') as { tookLine?: (name: string, what: string) => string };
  const { WEAPONS, SERUM } = await import('@dead-hours/shared');
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const sim = readFileSync(new URL('../../shared/src/sim/Simulation.ts', import.meta.url), 'utf8');
  // The line is the night's own, letter for letter, for the serum and for every rare gun.
  const worded = /text: `\$\{p\.name\.toUpperCase\(\)\} TOOK THE \$\{SERUM\.name\.toUpperCase\(\)\}` \}/.test(sim) && /text: `\$\{p\.name\.toUpperCase\(\)\} TOOK THE \$\{WEAPONS\[it\.weapon\]\.model\}` \}/.test(sim);
  const rare = Object.values(WEAPONS).filter((w) => w.exclusive);
  const same = rare.length > 0 && rare.every((w) => tookLine?.('Rivera', w.model) === `RIVERA TOOK THE ${w.model}`) && tookLine?.('Rivera', SERUM.name) === `RIVERA TOOK THE ${SERUM.name.toUpperCase()}`;
  const set = /this\.tookTold = tookLine\(this\.me\.name, SERUM\.name\);/.test(game) && /this\.tookTold = tookLine\(this\.me\.name, WEAPONS\[e\.weapon\]\.model\);/.test(game);
  const once = /else if \(this\.tookTold && e\.text === this\.tookTold\) this\.tookTold = '';\s*else this\.hud\.feedLine\(e\.text\);/.test(game);
  check(worded && same && set && once, `pickups: the one who takes a rare gun or the serum is not also told so by name (${tookLine?.('Rivera', 'AT4') || 'no line'}; ${worded && same ? 'the night\'s own words' : 'NOT the night\'s words'}; ${set ? 'kept at the pickup' : 'NOT kept'}; ${once ? 'left out once' : 'NOT left out'})`);
}

// The first night's second step reads "Take ammo or bandages: there are crates and first aid boxes in the house". It
// was ticked by any pickup: the rifle swapped for the SMG at the weapon table ticked it with no supplies taken (seen
// in a solo night), and so did a bat picked up. Only ammunition and bandages tick it.
{
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const marks = game.match(/^.*this\.firstNight\.mark\('stock'\);.*$/gm) ?? [];
  const only = marks.length === 1 && /^\s*if \(e\.item === 'ammo' \|\| e\.item === 'supply' \|\| e\.item === 'bandage'\) this\.firstNight\.mark\('stock'\);$/.test(marks[0]);
  const { FirstNight } = await import('../src/gameplay/FirstNight');
  const row = new FirstNight(true).rows(() => 'G')[1]?.text ?? '';
  check(only && /^Take ammo or bandages/.test(row), `first night: only ammunition and bandages tick "${row.split(':')[0]}" (${only ? 'a swapped or found weapon does not' : `ticked by: ${marks.map((m) => m.trim()).join(' / ') || 'NOTHING'}`})`);
}

// Stepping into another named area put its name up as a notice over whatever notice was showing: "GAS STATION" took
// the place of the raid van's VEHICLE APPROACHING and its second line (seen in a solo night), and so of a horde's
// warning. The name waits for a notice that is up and goes up when it has gone; one area's name still follows another's.
{
  const { areaNameDue, HUD } = await import('../src/ui/HUD') as { areaNameDue?: (noticeUp: string, lastArea: string) => boolean; HUD: typeof import('../src/ui/HUD').HUD };
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const asked = /if \(area !== this\.area && this\.areaCooldown <= 0 && this\.phase === 'playing' && areaNameDue\(this\.hud\.noticeTitle, this\.area\)\) \{\s*this\.area = area;/.test(game);
  const rule = !!areaNameDue && areaNameDue('', 'THE SAFEHOUSE') && areaNameDue('THE SAFEHOUSE', 'THE SAFEHOUSE')
    && !areaNameDue('VEHICLE APPROACHING', 'THE SAFEHOUSE') && !areaNameDue('HORDE 2 INCOMING', 'HALE STREET');
  // The HUD says which notice is up, and that none is once it has faded.
  const gsap = (await import('gsap')).default;
  const noop = (): void => {};
  const notice = { classList: { toggle: noop, add: noop, remove: noop }, replaceChildren: noop, style: {} };
  const hud = Object.create(HUD.prototype) as { notice: unknown; noticeTitle: string };
  hud.notice = notice;
  const doc = (globalThis as unknown as { document: { createElement: unknown } }).document;
  const made = doc.createElement;
  doc.createElement = () => ({ style: {}, className: '', append: noop, setAttribute: noop });
  let up = '', still = '', gone = 'never';
  try {
    (HUD.prototype.notify as (this: unknown, title: string, sub?: string, hold?: number, tone?: string) => void).call(hud, 'VEHICLE APPROACHING', 'Engine noise from Pell Lane south.', 4, 'danger');
    up = hud.noticeTitle;
    gsap.killTweensOf(notice);
    // It is on the screen 0.9 s coming up, its 4 s, and 1.2 s fading: still up at 6 s, gone at 6.2 s.
    const now = performance.now.bind(performance);
    performance.now = () => now() + 6000;
    still = hud.noticeTitle;
    performance.now = () => now() + 6200;
    gone = hud.noticeTitle;
    performance.now = now;
  } catch (e) {
    up = `threw ${String(e).slice(0, 60)}`;
  }
  doc.createElement = made;
  check(asked && rule && up === 'VEHICLE APPROACHING' && still === up && gone === '',
    `notices: an area's name waits for the notice that is up (${asked ? 'asked before it goes up' : 'NOT asked'}; ${rule ? 'held under a warning, free after its own kind' : 'RULE WRONG'}; the HUD says "${up}" is up, "${still}" 6 s on and "${gone}" once it has faded)`);
}

// A syringe going in washes the screen's edges with its colour: up to 0.85 in 0.12 s, whatever Reduced flashing said
// (lightning, muzzle flashes, fire and the flare all soften with it). With the setting on it comes up slowly and far
// less; with it off it is as it was.
{
  const { boostFlashShape, HUD } = await import('../src/ui/HUD') as { boostFlashShape?: (reduced: boolean) => { peak: number; rise: number }; HUD: typeof import('../src/ui/HUD').HUD };
  const gsap = (await import('gsap')).default;
  const { settings } = await import('../src/core/Settings');
  const was = settings.value.accessibility.reducedFlashing;
  const flashed = (reduced: boolean): { peak: number; rise: number; colour: string } => {
    settings.update((s) => { s.accessibility.reducedFlashing = reduced; });
    let colour = '';
    const flash = { opacity: 0, style: { setProperty: (_k: string, v: string): void => { colour = v; } } };
    const hud = Object.create(HUD.prototype) as { flash: unknown };
    hud.flash = flash;
    (HUD.prototype.boostFlash as (this: unknown, color: number) => void).call(hud, 0xd8443a);
    const tweens = gsap.getTweensOf(flash);
    const shape = { peak: Math.max(0, ...tweens.map((t) => Number(t.vars.opacity) || 0)), rise: tweens[0]?.duration() ?? 0, colour };
    gsap.killTweensOf(flash);
    return shape;
  };
  const off = flashed(false), on = flashed(true);
  settings.update((s) => { s.accessibility.reducedFlashing = was; });
  const rule = boostFlashShape ? boostFlashShape(true) : null;
  check(off.peak === 0.85 && off.rise === 0.12 && off.colour === '#d8443a' && on.peak <= 0.35 && on.rise >= 0.5 && on.colour === '#d8443a'
    && !!rule && rule.peak === on.peak && rule.rise === on.rise,
    `reduced flashing: a syringe's colour over the screen comes up to ${on.peak} in ${on.rise} s with it on (${off.peak} in ${off.rise} s with it off)`);
}

// A raider standing in this survivor's fire: the night reports the flames five times a second, and each report drew
// blood, played a flesh thud and put up a hit marker (14 of each in 3 s, seen in a solo night), where the dead who
// burn get none. The reports are marked as fire and the game stays quiet for them; the one that kills still shows.
{
  const game = readFileSync(new URL('../src/gameplay/GameSession.ts', import.meta.url), 'utf8');
  const events = readFileSync(new URL('../../shared/src/sim/events.ts', import.meta.url), 'utf8');
  const fires = readFileSync(new URL('../../shared/src/sim/Explosives.ts', import.meta.url), 'utf8');
  const at = game.indexOf("case 'raiderHit': {");
  const body = at < 0 ? '' : game.slice(at, game.indexOf("case 'raiderDied':", at));
  const quiet = body.indexOf('if (e.fire && !e.killed) break;');
  const shown = ['this.effects.blood(', 'audio.flesh(', 'this.hud.hitMarker('].map((s) => body.indexOf(s));
  const marked = /type: 'raiderHit';[^}]*fire\?: boolean/.test(events) && /sim\.raid\.hit\(owner, r, FIRE\.playerDps[^;]*, false, true\);/.test(fires);
  check(quiet >= 0 && shown.every((i) => i > quiet) && marked,
    `raid: a raider burning draws no blood, thud or hit marker for each report of the flames (${quiet < 0 ? 'NOT SKIPPED' : shown.every((i) => i > quiet) ? 'skipped before any of them' : 'SKIPPED TOO LATE'}; ${marked ? 'the fire marks its hits' : 'THE FIRE DOES NOT MARK ITS HITS'})`);
}

console.log(failures ? `\n${failures} FAILED` : '\nALL CONTROL CHECKS PASSED');
process.exit(failures ? 1 : 0);
