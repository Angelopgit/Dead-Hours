import gsap from 'gsap';
import { h } from './dom';
import { pad } from './clock';
import { actionLabel, inputDevice, throwLabels } from '../core/Input';
import { GLYPH } from '../core/PadLayout';
import { richNodes, richText } from './Glyphs';
import { settings, type Action } from '../core/Settings';

export interface WeaponReadout {
  model: string;
  mag: number;
  magazine: number;
  reserve: number;
  mode: string;
  /** 0..1 while reloading, otherwise null. */
  reload: number | null;
  /** Which of the survivor's own weapons is out (none while they man a mounted gun). */
  slot: 'primary' | 'secondary' | 'melee' | null;
  primaryModel: string;
  secondaryModel: string;
  /** The melee weapon (its own quick slot). */
  meleeModel?: string;
  bandages: number;
  /** 0..1 while bandaging. */
  healing: number | null;
  /** Severed arm in hand: hits left, and that as a share of what it started with. */
  hits?: number | null;
  wear?: number | null;
  /** Grenades and Molotovs carried. */
  frags?: number;
  molotovs?: number;
  /** Which of the two a controller's held button readies (the other is one more button from there). */
  throwFirst?: 'grenade' | 'molotov';
  /** The flashlight's switch. */
  light?: boolean;
}

/** A boost syringe running, for the chips over the health bar. */
export interface BoostReadout {
  id: string;
  label: string;
  /** The dose's colour (0xrrggbb). */
  color: number;
  /** Seconds left, and how long it lasts in all. */
  left: number;
  total: number;
}

interface BoostChip {
  el: HTMLElement;
  time: HTMLElement;
  bar: HTMLElement;
  shown: string;
}

export { clock } from './clock';

/**
 * The feed's word on the boost syringes lying about. Most nights begin with four or five, but someone who joins a
 * night under way can find one left, and that read "1 BOOST SYRINGES ARE HIDDEN".
 */
export function syringesLine(n: number): string {
  return n === 1 ? '1 BOOST SYRINGE IS HIDDEN IN THE HOUSES' : `${n} BOOST SYRINGES ARE HIDDEN IN THE HOUSES`;
}

/**
 * The night's line for everyone when a survivor takes a rare gun or the serum ("RIVERA TOOK THE AT4"), as Simulation.use
 * words it. The one who took it has their own notice (AT4 EQUIPPED), so their feed leaves this one out: it read as
 * someone else's doing, and in a solo night as "SURVIVOR TOOK THE AT4" with nobody there to tell.
 */
export function tookLine(name: string, what: string): string {
  return `${name.toUpperCase()} TOOK THE ${what.toUpperCase()}`;
}

/**
 * The feed's line for a limb this survivor took off a zombie, named by where it was cut, as the limb on the ground is
 * (SEVERED LEG from the hip, SEVERED SHIN from the knee). A knee cut that left a crawler read "LEG BLOWN OFF, STILL
 * CRAWLING" over a limb the prompt calls a shin, and most legs shot off go at the knee.
 */
export function limbLine(cut: 'shoulder' | 'elbow' | 'hip' | 'knee', killed: boolean): string {
  if (cut === 'shoulder') return 'ARM TORN OFF';
  if (cut === 'elbow') return 'FOREARM TORN OFF';
  const what = cut === 'hip' ? 'LEG BLOWN OFF' : 'SHIN BLOWN OFF';
  return killed ? what : `${what}, STILL CRAWLING`;
}

/**
 * The feed's line for the one who killed a raider. It carries the count too: the night's line for everyone ("RAIDER
 * DOWN, 3 LEFT") came right behind "RAIDER KILLED", so the killer read each death twice and two quick kills took all
 * four lines of the feed.
 */
export function raiderKilledLine(left: number): string {
  return left > 0 ? `RAIDER KILLED, ${left} LEFT` : 'RAIDER KILLED';
}

/**
 * Whether an area's name may go up as a notice: when none is showing, or the one showing is the name of the area
 * just left. It took the place of whatever was up as a survivor crossed a line on the map: a horde's warning with
 * its seconds, the raid van's, what a supply drop carries. Held back, it goes up once that notice has gone.
 */
export function areaNameDue(noticeUp: string, lastArea: string): boolean {
  return !noticeUp || noticeUp === lastArea;
}

/**
 * How far a dose's colour comes up over the screen's edges and in how many seconds. With Reduced flashing on it
 * rises slowly and a third as far: it was the one flash over the whole screen the setting left as it was.
 */
export function boostFlashShape(reduced: boolean): { peak: number; rise: number } {
  return reduced ? { peak: 0.3, rise: 0.6 } : { peak: 0.85, rise: 0.12 };
}

/** Seconds a notice takes to come up and to fade (its hold between them is each notice's own). */
const NOTICE_IN = 0.9;
const NOTICE_OUT = 1.2;

/**
 * The feed's line for a finished goal, from its notice's second line ("Hold off 2 hordes. 2 to go tonight."). The
 * notice alone was not enough: two goals are finished in the very step another notice goes up in its place (the
 * second horde survived brings the first quiet, the last raider RAIDERS ELIMINATED), and their GOAL DONE was never seen.
 */
export function goalDoneLine(sub: string): string {
  const goal = sub.split('. ')[0].replace(/\.$/, '');
  return goal ? `GOAL DONE, ${goal.toUpperCase()}` : 'GOAL DONE';
}

/**
 * In-game HUD: vitals, weapon panel (model, magazine / reserve, fire mode, reload progress),
 * dynamic crosshair with hit confirmation, damage direction arcs, phase timer, warnings,
 * interaction prompt, contextual notices and FPS.
 */
export class HUD {
  readonly el: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly lag: HTMLElement;
  private readonly prompt: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly stance: HTMLElement;
  private readonly fps: HTMLElement;
  private readonly crosshair: HTMLElement;
  /** Rifle scope: black surround and a duplex reticle over the zoomed view. */
  private readonly scope: HTMLElement;
  private scopeShown = 0;
  private readonly marker: HTMLElement;
  private readonly hp: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly warning: HTMLElement;
  private readonly arcs: HTMLElement;
  private readonly wModel: HTMLElement;
  private readonly wMag: HTMLElement;
  private readonly wReserve: HTMLElement;
  private readonly wSep: HTMLElement;
  private readonly wMode: HTMLElement;
  private readonly wBar: HTMLElement;
  private readonly wBarFill: HTMLElement;
  private readonly slot1: HTMLElement;
  private readonly slot2: HTMLElement;
  private readonly slot3: HTMLElement;
  private readonly bandages: HTMLElement;
  private readonly fragLine: HTMLElement;
  private readonly molotovLine: HTMLElement;
  private readonly lightLine: HTMLElement;
  private readonly feed: HTMLElement;
  private readonly trick: HTMLElement;
  private readonly waypoint: HTMLElement;
  private readonly waypointText: HTMLElement;
  private waypointShown = false;
  private promptKey = '';
  private health = 100;
  /** Halberg serum armor: a teal bar under the health bar while it lasts. */
  private readonly hbar: HTMLElement;
  private readonly armorRow: HTMLElement;
  private readonly armorFill: HTMLElement;
  private readonly armorText: HTMLElement;
  private armor = -1;
  /** Boost syringes running: a chip each over the name, with its time left. */
  private readonly boostRow: HTMLElement;
  private readonly chips = new Map<string, BoostChip>();
  /** A wash of the dose's colour round the screen edges as it goes in. */
  private readonly flash: HTMLElement;
  /**
   * Hands the health panel's height to the stylesheet (`--vitals-h` on the UI root): boost chips stack up over the
   * name, and the online chat column above lifts clear of them instead of printing its lines over the chips. The
   * goal card's height goes the same way (`--goals-h`): the column stops under the card, which it printed over in
   * a small window at a large UI scale.
   */
  private readonly sized: ResizeObserver;
  private timerText = '';
  private warningText = '';
  private lastReadout = '';
  private gap = -1;
  /** In a vehicle: its name and seat, speed, the gas left (bottom middle). */
  private readonly car: HTMLElement;
  private readonly carName: HTMLElement;
  private readonly carSpeed: HTMLElement;
  private readonly carGas: HTMLElement;
  private readonly carGasText: HTMLElement;
  private readonly carState: HTMLElement;
  private carKey = '';

  constructor(name: string) {
    this.fill = h('div', { class: 'fill', style: 'width:100%' });
    this.lag = h('div', { class: 'lag', style: 'width:100%' });
    // To a screen reader the panel was the name and a bare number ("ALEXANDRA MORGAN 64") beside a bar that is only a
    // drawn width. The bar is a meter named Health that carries the number, and the bare one is left out of its tree.
    this.hp = h('span', { 'aria-hidden': 'true' }, '100');
    this.hbar = h('div', { class: 'hbar', role: 'meter', 'aria-label': 'Health', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 100 }, this.lag, this.fill);
    this.prompt = h('div', { class: 'prompt' });
    // The night's own voice (THEY COME, a horde, the van, a supply drop): a status, so a screen reader says each one.
    this.notice = h('div', { class: 'notice', role: 'status', style: 'opacity:0' });
    this.stance = h('div', { class: 'stance' });
    this.fps = h('div', { class: 'fps' });
    this.crosshair = h('div', { class: 'crosshair' },
      h('i', { class: 'dot' }), h('i', { class: 'l' }), h('i', { class: 'r' }), h('i', { class: 't' }), h('i', { class: 'b' }));
    this.marker = h('div', { class: 'hitmarker' }, h('i'), h('i'), h('i'), h('i'));
    this.scope = h('div', { class: 'scope', style: 'display:none' },
      h('div', { class: 'lens' },
        h('i', { class: 'h' }), h('i', { class: 'v' }),
        h('i', { class: 'post l' }), h('i', { class: 'post r' }), h('i', { class: 'post b' }),
        h('b')));
    this.timer = h('div', { class: 'phase-timer' });
    this.warning = h('div', { class: 'warning' });
    this.arcs = h('div', { class: 'damage-arcs' });
    // A log, as the chat is: a screen reader says each line as it comes. They were loose text nothing announced, and
    // some are the only answer to a key press (NO BANDAGES, HEALTH FULL, AMMUNITION FULL).
    this.feed = h('div', { class: 'feed', role: 'log', 'aria-label': 'Events', 'aria-live': 'polite' });
    // The list takes its name from the head over it ("TONIGHT"): to a screen reader it was a list with no name.
    this.cardTitle = h('div', { class: 'goals-head', id: 'goals-head' });
    this.cardList = h('ol', { class: 'goals-list', 'aria-labelledby': 'goals-head' });
    this.card = h('div', { class: 'goals', style: 'display:none' }, this.cardTitle, this.cardList);
    this.trick = h('div', { class: 'trick-call' });
    this.waypointText = h('span', { class: 'wp-text' });
    this.waypoint = h('div', { class: 'waypoint' }, h('i', { class: 'wp-icon' }), this.waypointText);
    this.wModel = h('div', { class: 'w-model' });
    this.wMag = h('span', { class: 'w-mag' }, '0');
    this.wReserve = h('span', { class: 'w-reserve' }, '0');
    this.wSep = h('span', { class: 'w-sep' }, '/');
    this.wMode = h('div', { class: 'w-mode' });
    this.wBarFill = h('i');
    this.wBar = h('div', { class: 'w-bar' }, this.wBarFill);
    this.slot1 = h('div', { class: 'w-slot' });
    this.slot2 = h('div', { class: 'w-slot' });
    this.slot3 = h('div', { class: 'w-slot' });
    this.bandages = h('div', { class: 'w-heal' });
    this.armorFill = h('i');
    this.armorText = h('span', {}, '0');
    this.armorRow = h('div', { class: 'armor', style: 'display:none' },
      h('div', { class: 'armor-label' }, h('span', {}, 'HALBERG SERUM'), this.armorText),
      h('div', { class: 'abar' }, this.armorFill));
    this.boostRow = h('div', { class: 'boosts' });
    this.flash = h('div', { class: 'boost-flash' });
    this.fragLine = h('div', { class: 'w-heal w-throw' });
    this.molotovLine = h('div', { class: 'w-heal w-throw' });
    this.lightLine = h('div', { class: 'w-heal w-throw w-light' });
    this.carName = h('div', { class: 'car-name' });
    this.carSpeed = h('span', { class: 'car-mph' }, '0');
    this.carGas = h('i');
    this.carGasText = h('span', {}, '');
    this.carState = h('div', { class: 'car-state' });
    this.car = h('div', { class: 'car-panel', style: 'display:none' },
      this.carName,
      // A real space between the two (it does not break the line): held apart by a margin alone, a screen reader got "48MPH".
      h('div', { class: 'car-speed' }, this.carSpeed, '\u00a0', h('small', {}, 'MPH')),
      h('div', { class: 'car-gas' }, h('b', {}, 'GAS'), h('div', { class: 'gbar' }, this.carGas), this.carGasText),
      this.carState);
    this.el = h('div', { class: 'hud' },
      this.flash,
      this.scope,
      this.arcs,
      this.crosshair,
      this.marker,
      this.waypoint,
      this.prompt,
      // The timer, the warning and notices: placed one by one on a desktop, stacked in a column on a phone (fixed
      // rows there printed them over each other once the UI scale made the letters bigger).
      h('div', { class: 'hud-top' }, this.timer, this.warning, this.notice),
      this.trick,
      this.feed,
      this.card,
      h('div', { class: 'vitals' },
        this.boostRow,
        h('div', { class: 'name' }, h('span', {}, name.toUpperCase()), this.hp),
        this.hbar,
        this.armorRow,
        this.stance,
      ),
      h('div', { class: 'weapon-panel' },
        h('div', { class: 'w-slots' }, this.slot1, this.slot2, this.slot3),
        this.wModel,
        h('div', { class: 'w-ammo' }, this.wMag, this.wSep, this.wReserve),
        this.wMode,
        this.wBar,
        this.bandages,
        this.fragLine,
        this.molotovLine,
        this.lightLine,
      ),
      this.car,
      this.fps,
    );
    const vitals = this.boostRow.parentElement!;
    this.sized = new ResizeObserver(() => {
      const root = this.el.parentElement?.style;
      root?.setProperty('--vitals-h', `${vitals.offsetHeight}px`);
      root?.setProperty('--goals-h', `${this.card.offsetHeight}px`);
    });
    this.sized.observe(vitals);
    this.sized.observe(this.card);
    this.setSpread(0);
  }

  setHealth(v: number, max: number): void {
    if (v === this.health) return;
    const pct = Math.max(0, v / max) * 100;
    const dropped = v < this.health;
    this.health = v;
    this.hp.textContent = String(Math.ceil(v));
    this.hbar.setAttribute('aria-valuemax', String(max));
    this.hbar.setAttribute('aria-valuenow', String(Math.max(0, Math.ceil(v))));
    this.hp.classList.toggle('low', v / max < 0.3);
    gsap.to(this.fill, { width: `${pct}%`, duration: 0.2 });
    gsap.to(this.lag, { width: `${pct}%`, duration: 0.8, delay: dropped ? 0.35 : 0, ease: 'power2.out' });
  }

  /** Serum armor left out of `max` (0 hides the bar). */
  setArmor(v: number, max: number): void {
    const r = Math.ceil(v);
    if (r === this.armor) return;
    this.armor = r;
    this.armorRow.style.display = r > 0 ? '' : 'none';
    this.armorText.textContent = String(r);
    gsap.to(this.armorFill, { width: `${Math.max(0, v / max) * 100}%`, duration: 0.25 });
  }

  /** The boosts running (an empty list clears the chips). Cheap to call every frame. */
  setBoosts(list: BoostReadout[]): void {
    for (const [id, c] of this.chips) {
      if (list.some((b) => b.id === id)) continue;
      c.el.remove();
      this.chips.delete(id);
    }
    for (const b of list) {
      let c = this.chips.get(b.id);
      if (!c) {
        const hex = `#${b.color.toString(16).padStart(6, '0')}`;
        const time = h('span', { class: 't' });
        const bar = h('i', { class: 'bar' });
        const el = h('div', { class: 'boost-chip', style: `--c:${hex}` }, h('b', { class: 'ico' }), h('span', { class: 'l' }, b.label), time, bar);
        c = { el, time, bar, shown: '' };
        this.chips.set(b.id, c);
        this.boostRow.append(el);
        gsap.fromTo(el, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.3 });
      }
      const secs = Math.ceil(b.left);
      const text = `${Math.floor(secs / 60)}:${pad(secs % 60)}`;
      if (text !== c.shown) {
        c.shown = text;
        c.time.textContent = text;
        c.el.classList.toggle('ending', b.left <= 10);
      }
      c.bar.style.width = `${Math.max(0, Math.min(1, b.left / b.total)) * 100}%`;
    }
  }

  /** The screen edges wash with a dose's colour as it goes in. */
  boostFlash(color: number): void {
    this.flash.style.setProperty('--c', `#${color.toString(16).padStart(6, '0')}`);
    gsap.killTweensOf(this.flash);
    const { peak, rise } = boostFlashShape(settings.value.accessibility.reducedFlashing);
    gsap.timeline()
      .fromTo(this.flash, { opacity: 0 }, { opacity: peak, duration: rise, ease: 'power2.out' })
      .to(this.flash, { opacity: 0, duration: 1.4, ease: 'power2.in' });
  }

  /** Crosshair gap in pixels (from the weapon's current spread). */
  setSpread(px: number): void {
    const g = Math.round((4 + px) * 2) / 2;
    if (g === this.gap) return;
    this.gap = g;
    const [, l, r, t, b] = Array.from(this.crosshair.children) as HTMLElement[];
    l.style.transform = `translateX(${-g - 7}px)`;
    r.style.transform = `translateX(${g}px)`;
    t.style.transform = `translateY(${-g - 7}px)`;
    b.style.transform = `translateY(${g}px)`;
  }

  /** 0..1 how far the rifle scope is up to the eye. */
  setScope(v: number): void {
    const k = Math.round(v * 50) / 50;
    if (k === this.scopeShown) return;
    this.scopeShown = k;
    this.scope.style.display = k > 0 ? '' : 'none';
    this.scope.style.opacity = String(k);
  }

  setCrosshairVisible(v: boolean): void {
    this.crosshair.style.opacity = v ? '1' : '0';
  }

  /** Hit confirmation: white tick, red on a kill, larger for headshots. */
  hitMarker(kind: 'hit' | 'kill' | 'head'): void {
    const m = this.marker;
    m.className = `hitmarker ${kind}`;
    gsap.killTweensOf(m);
    gsap.fromTo(m, { opacity: 1, scale: kind === 'hit' ? 0.9 : 1.25 }, { opacity: 0, scale: 1, duration: kind === 'hit' ? 0.25 : 0.5, ease: 'power2.out' });
  }

  /** Arc around the crosshair pointing toward where damage came from (radians, 0 = ahead). */
  damageFrom(angle: number, amount: number): void {
    const a = h('div', { class: 'arc' });
    a.style.transform = `rotate(${angle}rad)`;
    a.style.setProperty('--w', String(Math.min(1, 0.4 + amount / 30)));
    this.arcs.append(a);
    gsap.fromTo(a, { opacity: 1 }, { opacity: 0, duration: 1.3, delay: 0.25, ease: 'power1.in', onComplete: () => a.remove() });
  }

  weapon(r: WeaponReadout): void {
    const key = JSON.stringify(r);
    if (key === this.lastReadout) return;
    this.lastReadout = key;
    this.wModel.textContent = r.model;
    const club = r.hits != null && r.wear != null;
    this.wMag.textContent = club ? String(r.hits) : r.mode === 'MELEE' ? '—' : String(r.mag);
    this.wReserve.textContent = club ? (r.hits === 1 ? 'HIT LEFT' : 'HITS LEFT') : r.mode === 'MELEE' ? '' : String(r.reserve);
    this.wSep.style.display = club || r.mode === 'MELEE' ? 'none' : '';
    this.wReserve.style.marginLeft = club ? '0.45em' : '';
    this.wMag.classList.toggle('low', club ? r.hits! <= 2 : r.magazine > 0 && r.mag <= Math.max(1, Math.floor(r.magazine * 0.25)));
    this.wReserve.classList.toggle('low', !club && r.reserve === 0);
    this.wMode.textContent = r.reload !== null ? 'RELOADING' : club ? 'MELEE, CLUB' : r.mode;
    // The bar: reload or bandage progress, or how much is left of the arm.
    const bar = r.reload ?? r.healing ?? (club && r.healing === null ? r.wear! : null);
    this.wBar.classList.toggle('show', bar !== null);
    this.wBarFill.style.width = `${Math.round((bar ?? 0) * 100)}%`;
    this.wBar.classList.toggle('heal', r.healing !== null);
    this.wBar.classList.toggle('wear', club && r.reload === null && r.healing === null);
    const keys = inputDevice() !== 'mouse';
    const key1 = keys ? '' : actionLabel('weapon1');
    const key2 = keys ? '' : actionLabel('weapon2');
    const key3 = keys ? '' : actionLabel('weapon3');
    const keyH = actionLabel('heal');
    this.slot1.textContent = key1 ? `${key1}  ${r.primaryModel}` : r.primaryModel;
    this.slot2.textContent = key2 ? `${key2}  ${r.secondaryModel}` : r.secondaryModel;
    this.slot1.classList.toggle('on', r.slot === 'primary');
    this.slot2.classList.toggle('on', r.slot === 'secondary');
    const m3 = r.meleeModel ?? '';
    this.slot3.textContent = key3 ? `${key3}  ${m3}` : m3;
    this.slot3.style.display = m3 ? '' : 'none';
    this.slot3.classList.toggle('on', r.slot === 'melee');
    richText(this.bandages, r.healing !== null ? 'APPLYING BANDAGE' : `${keyH ? `${keyH}  ` : ''}BANDAGE × ${r.bandages}`);
    this.bandages.classList.toggle('none', r.bandages === 0 && r.healing === null);
    const { grenade: keyG, molotov: keyM } = throwLabels(r.throwFirst ?? 'grenade', !!r.frags && !!r.molotovs);
    richText(this.fragLine, `${keyG ? `${keyG}  ` : ''}GRENADE × ${r.frags ?? 0}`);
    this.fragLine.classList.toggle('none', !r.frags);
    richText(this.molotovLine, `${keyM ? `${keyM}  ` : ''}MOLOTOV × ${r.molotovs ?? 0}`);
    this.molotovLine.classList.toggle('none', !r.molotovs);
    const keyL = actionLabel('flashlight');
    richText(this.lightLine, `${keyL ? `${keyL}  ` : ''}FLASHLIGHT ${r.light ? 'ON' : 'OFF'}`);
    this.lightLine.classList.toggle('none', !r.light);
  }

  /** "SURVIVED 18:42" or "THEY COME IN 00:45"; `calm` for downtime. */
  setTimer(text: string, urgent = false, calm = false): void {
    if (text === this.timerText) return;
    this.timerText = text;
    this.timer.textContent = text;
    this.timer.classList.toggle('urgent', urgent);
    this.timer.classList.toggle('calm', calm && !urgent);
  }

  /** Persistent top-center warning (AMMUNITION CRITICAL), empty to clear. */
  setWarning(text: string): void {
    if (text === this.warningText) return;
    this.warningText = text;
    this.warning.textContent = text;
    this.warning.classList.toggle('show', text !== '');
  }

  /**
   * The card at the top left: the first night's steps while getting ready, then tonight's goals.
   * Rows are ticked when done; an empty list hides it.
   */
  setCard(title: string, rows: { text: string; meta?: string; done: boolean }[]): void {
    const key = title + '|' + rows.map((r) => `${r.text}${r.meta ?? ''}${r.done ? '+' : ''}`).join('|');
    if (key === this.cardKey) return;
    const was = this.cardKey.split('|')[0] === title ? new Set(Array.from(this.cardList.children).filter((c) => c.classList.contains('done')).map((c) => c.firstChild?.textContent)) : null;
    this.cardKey = key;
    this.card.style.display = rows.length ? '' : 'none';
    this.cardTitle.textContent = title;
    this.cardList.replaceChildren(...rows.map((r) => {
      // A finished row is struck through and its box filled, which a screen reader does not say: it gets the word
      // (drawn nowhere, see `.goal-said`). Without it "Kill 40 with head shots" read the same done or not.
      const li = h('li', { class: r.done ? 'done' : '' }, h('span', {}, ...richNodes(r.text)), r.meta ? h('em', {}, ...richNodes(r.meta)) : null,
        r.done ? h('i', { class: 'goal-said' }, 'done') : null);
      if (r.done && was && !was.has(r.text)) gsap.fromTo(li, { backgroundColor: 'rgba(232, 145, 58, 0.35)' }, { backgroundColor: 'rgba(232, 145, 58, 0)', duration: 1.2 });
      return li;
    }));
  }
  private readonly card: HTMLElement;
  private readonly cardTitle: HTMLElement;
  private readonly cardList: HTMLElement;
  private cardKey = '';

  /** Small line in the pickup feed (bottom right, above the weapon panel). */
  feedLine(text: string): void {
    const line = h('div', {}, ...richNodes(text));
    this.feed.append(line);
    // Four lines at most, and (on a phone, where the feed ends above the thumb buttons) only as many as fit.
    while (this.feed.children.length > 4 || (this.feed.children.length > 1 && this.feed.scrollHeight > this.feed.clientHeight + 1)) {
      this.feed.firstElementChild?.remove();
    }
    gsap.fromTo(line, { opacity: 0, x: 12 }, { opacity: 1, x: 0, duration: 0.25 });
    gsap.to(line, { opacity: 0, duration: 0.6, delay: 3, onComplete: () => line.remove() });
  }

  setStance(text: string): void {
    richText(this.stance, text);
  }

  /** Told whenever the interaction prompt changes (the on-screen USE button follows it). */
  onPrompt: ((action: Action | null, text: string) => void) | null = null;

  /**
   * The line under the crosshair: what a button does to the thing in reach. With no action and a text it is
   * a status, for something in reach that no button does anything to (BOARDED UP FROM INSIDE): the words
   * alone, no key in front, and the phone's USE button stays dark.
   */
  setPrompt(action: Action | null, text = ''): void {
    const label = action ? actionLabel(action) : '';
    const key = action || text ? `${action ?? ''}:${text}:${label}` : '';
    if (key === this.promptKey) return;
    this.promptKey = key;
    this.onPrompt?.(action, text);
    if (!action && !text) {
      this.prompt.classList.remove('show');
      return;
    }
    // A controller's button is drawn as the button; a key as a key cap.
    this.prompt.replaceChildren(label ? h('span', { class: label.includes(GLYPH) ? 'k pad' : 'k' }, ...richNodes(label)) : '', ...richNodes(text));
    this.prompt.classList.add('show');
  }

  /** A skateboard trick landed: its name punched up over the crosshair (and how many in a row). */
  trickCall(name: string, streak = 1): void {
    // The same space before the count: "VARIAL HEELFLIP×3" was one word to a screen reader.
    const line = streak > 1 ? h('div', {}, name, '\u00a0', h('small', {}, `×${streak}`)) : h('div', {}, name);
    this.trick.replaceChildren(line);
    gsap.timeline()
      .fromTo(line, { opacity: 0, scale: 1.45, y: 6 }, { opacity: 1, scale: 1, y: 0, duration: 0.2, ease: 'back.out(2.2)' })
      .to(line, { opacity: 0, y: -16, duration: 0.5, delay: 0.85, ease: 'power1.in', onComplete: () => line.remove() });
  }

  /** Top-center contextual message, e.g. location titles or SUPPLY HELICOPTER INBOUND. */
  private noticeText = '';
  private noticeUntil = 0;

  /**
   * The title of the notice on the screen, '' once it has faded (an area's name waits for it: areaNameDue). By the
   * clock, as its fade is: a fade that is cut short (the HUD hidden, the night over) leaves nothing held up.
   */
  get noticeTitle(): string {
    return performance.now() < this.noticeUntil ? this.noticeText : '';
  }

  notify(title: string, sub = '', hold = 2.6, tone: '' | 'danger' | 'rare' | 'calm' = ''): void {
    this.noticeText = title;
    this.noticeUntil = performance.now() + (NOTICE_IN + hold + NOTICE_OUT) * 1000;
    this.notice.replaceChildren(...richNodes(title), sub ? h('small', {}, ...richNodes(sub)) : '');
    this.notice.classList.toggle('danger', tone === 'danger');
    this.notice.classList.toggle('rare', tone === 'rare');
    this.notice.classList.toggle('calm', tone === 'calm');
    gsap.killTweensOf(this.notice);
    // While it shows, a phone puts it in the warning's row (there is no room for both above the thumb buttons).
    this.notice.classList.add('showing');
    gsap.timeline()
      .fromTo(this.notice, { opacity: 0, '--ls': 1.5 }, { opacity: 1, '--ls': 1, duration: NOTICE_IN, ease: 'power2.out' })
      .to(this.notice, { opacity: 0, duration: NOTICE_OUT, delay: hold, onComplete: () => this.notice.classList.remove('showing') });
  }

  /**
   * World waypoint (supply drop): at its screen position, or pinned to the screen edge with an
   * arrow when it is off screen or behind. `x`/`y` are 0..1 across the viewport.
   */
  setWaypoint(show: boolean, x = 0, y = 0, offscreen = false, angle = 0, text = ''): void {
    if (!show) {
      if (this.waypointShown) this.waypoint.classList.remove('show');
      this.waypointShown = false;
      return;
    }
    if (!this.waypointShown) this.waypoint.classList.add('show');
    this.waypointShown = true;
    this.waypoint.style.left = `${(x * 100).toFixed(2)}%`;
    this.waypoint.style.top = `${(y * 100).toFixed(2)}%`;
    this.waypoint.classList.toggle('edge', offscreen);
    this.waypoint.style.setProperty('--wp-angle', `${angle.toFixed(3)}rad`);
    if (this.waypointText.textContent !== text) this.waypointText.textContent = text;
  }

  /**
   * The vehicle this survivor sits in (null on foot): what it is and where they sit, how fast it
   * goes, the gas gauge, and what the engine is doing.
   */
  setVehicle(v: { name: string; seat: string; mph: number; gas: number; state: string } | null): void {
    const key = v ? `${v.name}|${v.seat}|${Math.round(v.mph)}|${Math.round(v.gas * 100)}|${v.state}` : '';
    if (key === this.carKey) return;
    this.carKey = key;
    this.car.style.display = v ? '' : 'none';
    // On a phone the driver's gauges take the ammo panel's place (no gun in their hands); a passenger keeps the gun.
    this.el.classList.toggle('driving', v?.seat === 'DRIVING');
    this.el.classList.toggle('riding', !!v && v.seat !== 'DRIVING');
    if (!v) return;
    this.carName.textContent = `${v.name}, ${v.seat}`;
    this.carSpeed.textContent = String(Math.round(v.mph));
    const pct = Math.max(0, Math.min(100, Math.round(v.gas * 100)));
    this.carGas.style.width = `${pct}%`;
    this.carGas.parentElement!.classList.toggle('low', pct <= 10);
    this.carGasText.textContent = pct <= 0 ? 'EMPTY' : `${pct}%`;
    this.carState.textContent = v.state;
  }

  /** Frame rate (and the round trip to the server online), when the setting shows them. */
  setFps(fps: number, rtt: number | null = null): void {
    const show = settings.value.graphics.showFps;
    this.fps.textContent = show ? `${Math.round(fps)} FPS${rtt !== null ? `, ${Math.round(rtt * 1000)} MS` : ''}` : '';
  }

  setVisible(v: boolean): void {
    gsap.to(this.el, { opacity: v ? 1 : 0, duration: 0.4 });
  }

  dispose(): void {
    gsap.killTweensOf([this.notice, this.fill, this.lag, this.el, this.marker, this.flash]);
    for (const c of this.chips.values()) gsap.killTweensOf(c.el);
    for (const c of [...Array.from(this.arcs.children), ...Array.from(this.feed.children), ...Array.from(this.trick.children)]) gsap.killTweensOf(c);
    this.sized.disconnect();
    this.el.parentElement?.style.removeProperty('--vitals-h');
    this.el.parentElement?.style.removeProperty('--goals-h');
    this.el.remove();
  }
}
