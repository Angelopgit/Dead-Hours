import { h } from './dom';
import { settings, type Action } from '../core/Settings';
import { PRONE_HOLD, type Input } from '../core/Input';

/** Thumb travel (px) for a full push of the move stick. */
const STICK_RADIUS = 56;
/** Past this push forward the survivor sprints. */
const SPRINT_PUSH = 0.92;
/** Radians per pixel of thumb drag at sensitivity 1. */
const DRAG_TURN = 0.0058;

type Mode = 'hold' | 'latch' | 'tap';

interface ButtonDef {
  action: Action | 'swap' | 'pause';
  label: string;
  cls: string;
  mode: Mode;
}

const BUTTONS: ButtonDef[] = [
  { action: 'fire', label: 'FIRE', cls: 'fire', mode: 'hold' },
  { action: 'aim', label: 'AIM', cls: 'aim', mode: 'latch' },
  { action: 'reload', label: 'RELOAD', cls: 'reload', mode: 'tap' },
  { action: 'jump', label: 'JUMP', cls: 'jump', mode: 'tap' },
  { action: 'crouch', label: 'CROUCH', cls: 'crouch', mode: 'hold' },
  { action: 'melee', label: 'MELEE', cls: 'melee', mode: 'tap' },
  { action: 'interact', label: 'USE', cls: 'use', mode: 'hold' },
  { action: 'barricade', label: 'BOARD', cls: 'board', mode: 'hold' },
  { action: 'swap', label: 'SWAP', cls: 'swap', mode: 'tap' },
  { action: 'heal', label: 'HEAL', cls: 'heal', mode: 'tap' },
  { action: 'inventory', label: 'BAG', cls: 'bag', mode: 'hold' },
  { action: 'flashlight', label: 'LIGHT', cls: 'light', mode: 'tap' },
  { action: 'talk', label: 'TALK', cls: 'talk', mode: 'hold' },
  { action: 'pause', label: 'II', cls: 'pause', mode: 'tap' },
];

/**
 * On-screen thumb controls for phones and tablets: a floating move stick on the left half
 * (pushed to the edge it sprints), drag anywhere on the right half to look, and buttons on the
 * right. The fire button can be dragged to keep turning while shooting. Aim latches on and off
 * with a tap. CROUCH works like a controller's B: a tap crouches or stands, held a moment it goes
 * prone, and while sprinting it dives. Multi-touch throughout; each finger is tracked by its pointer id.
 */
/**
 * What the LIGHT button's glow shows. On foot and in a passenger seat it is the chest lamp. At the wheel the button
 * switches the headlights instead (`headlights`: shining or not, null when not at the wheel), and the glow stayed
 * with the chest lamp: it glowed on with the headlights switched off, or stayed dark with them on.
 */
export function lightShown(headlights: boolean | null, lamp: boolean): boolean {
  return headlights ?? lamp;
}

/**
 * Where the survivor is when not on foot (null): at a car's wheel, in a passenger seat, in a bike's saddle, standing
 * on the pegs behind a rider, or down on the ground waiting for a teammate.
 */
export type TouchSeat = 'driver' | 'passenger' | 'rider' | 'pegs' | 'down' | null;

/**
 * What a button reads where it does another job (null: its own label). At the wheel JUMP is the handbrake and MELEE
 * the horn, in any seat of a car BOARD changes seat, and on a bike the trigger rings the bell: there the button still
 * read FIRE.
 */
export function seatLabel(action: string, seat: TouchSeat): string | null {
  if (seat === 'rider') return action === 'fire' ? 'BELL' : null;
  if (!seat || seat === 'pegs' || seat === 'down') return null;
  if (action === 'barricade') return 'SEAT';
  if (seat !== 'driver') return null;
  return action === 'jump' ? 'BRAKE' : action === 'melee' ? 'HORN' : null;
}

/** With the hands on a wheel or on bars the gun buttons have nothing to do; nobody crouches in a seat or a saddle. */
const HANDS_AWAY = ['aim', 'reload', 'swap', 'heal', 'crouch'];
const AWAY: Record<Exclude<TouchSeat, null>, readonly string[]> = {
  driver: ['fire', ...HANDS_AWAY],
  passenger: ['jump', 'crouch', 'melee'],
  rider: ['melee', ...HANDS_AWAY],
  // The hands are free on the pegs (shoot, swing, bandage, duck with CROUCH), but the feet stay on them.
  pegs: ['jump'],
  // Down, a survivor looks about, drags along and works the light. Everything else stayed on the screen and did
  // nothing, AIM lit up under a tap with nothing aimed, and CROUCH glowed as if it had been pressed.
  down: ['fire', 'aim', 'reload', 'jump', 'crouch', 'melee', 'interact', 'barricade', 'swap', 'heal', 'inventory'],
};

/**
 * Whether a button is taken off the screen there. The driver's gun buttons always were. A bike's rider kept them all:
 * AIM lit up under a tap with nothing aimed, and RELOAD, SWAP, HEAL, MELEE and CROUCH did nothing in the saddle.
 * The passenger on the pegs kept JUMP, which does nothing there. A downed survivor kept every button.
 */
export function seatHides(action: string, seat: TouchSeat): boolean {
  return !!seat && AWAY[seat].includes(action);
}

export class TouchControls {
  readonly el: HTMLElement;
  private readonly base = h('div', { class: 'tc-stick' }, h('div', { class: 'tc-knob' }));
  private readonly knob: HTMLElement;
  private readonly buttons = new Map<string, HTMLElement>();
  private stickId = -1;
  private stickX = 0;
  private stickY = 0;
  /** Fingers turning the view: pointer id → last position. */
  private readonly lookers = new Map<number, { x: number; y: number }>();
  private readonly latched = new Set<Action>();
  private readonly abort = new AbortController();
  private shown = false;
  private readonly unsub: () => void;
  /** In a vehicle (at the wheel JUMP is the handbrake, MELEE the horn) or on a bike's saddle. */
  private seat: TouchSeat = null;
  /** The button size in use (see applyScale). */
  private scale = 1;

  constructor(private readonly input: Input, online: boolean) {
    this.knob = this.base.firstElementChild as HTMLElement;
    const lookZone = h('div', { class: 'tc-look' });
    const moveZone = h('div', { class: 'tc-move' });
    const pad = h('div', { class: 'tc-buttons' });
    for (const def of BUTTONS) {
      if (def.action === 'talk' && !online) continue;
      const b = h('div', { class: `tc-btn ${def.cls}`, role: 'button', 'aria-label': def.label }, def.label);
      this.buttons.set(def.action, b);
      this.bindButton(b, def);
      if (def.action === 'pause') moveZone.append(b);
      else pad.append(b);
    }
    this.el = h('div', { class: 'touch-controls hidden' }, moveZone, lookZone, this.base, pad);
    const sig = { signal: this.abort.signal };
    moveZone.addEventListener('pointerdown', (e) => this.stickStart(e), sig);
    lookZone.addEventListener('pointerdown', (e) => this.lookStart(e), sig);
    window.addEventListener('pointermove', (e) => this.onMove(e), sig);
    window.addEventListener('pointerup', (e) => this.onUp(e), sig);
    window.addEventListener('pointercancel', (e) => this.onUp(e), sig);
    this.el.addEventListener('contextmenu', (e) => e.preventDefault(), sig);
    this.applyScale();
    this.unsub = settings.subscribe(() => this.applyScale());
    window.addEventListener('resize', () => this.applyScale(), sig);
  }

  /**
   * The button size in use: the setting, or smaller where the buttons would not fit the screen. They grow until the
   * thumb cluster would reach the middle of the screen (BOARD sat on the crosshair of a 568 px wide phone at the
   * default size) or leave no room above it for the timer and a notice (at the largest size the cluster ran into
   * the top row of buttons on most phones).
   */
  private applyScale(): void {
    const safe = safeArea();
    const fit = Math.min((innerWidth - safe.left - safe.right) / 640, (innerHeight - safe.top - 82) / 272);
    this.scale = Math.max(0.6, Math.min(settings.value.controls.touchScale, fit));
    const s = this.scale.toFixed(3);
    this.el.style.setProperty('--tc-scale', s);
    // The HUD reads it too: on a phone it lays itself out round the buttons.
    document.body.style.setProperty('--tc-scale', s);
  }

  private bindButton(b: HTMLElement, def: ButtonDef): void {
    const sig = { signal: this.abort.signal };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      b.setPointerCapture?.(e.pointerId);
      goFullscreen();
      if (def.action === 'pause') {
        this.input.requestPause();
        return;
      }
      if (def.action === 'swap') {
        this.input.swapWeapon();
        b.classList.add('on');
        setTimeout(() => b.classList.remove('on'), 120);
        return;
      }
      const action = def.action;
      // At the wheel the handbrake and the horn are held, not tapped.
      const mode: Mode = this.seat === 'driver' && (action === 'jump' || action === 'melee') ? 'hold' : def.mode;
      // Aim follows the player's hold/toggle choice; in hold mode a tap latches it on screens.
      const latch = def.mode === 'latch' && !(action === 'aim' && settings.value.controls.aimMode === 'toggle');
      if (latch) {
        const on = !this.latched.has(action);
        if (on) this.latched.add(action);
        else this.latched.delete(action);
        this.input.virtual('Touch', action, on);
        b.classList.toggle('on', on);
        return;
      }
      this.input.virtual('Touch', action, true);
      b.classList.add('on');
      if (action === 'fire') this.lookers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // Holding CROUCH a moment goes prone.
      const prone = action === 'crouch' ? setTimeout(() => this.input.tap('Touch', 'prone'), PRONE_HOLD * 1000) : 0;
      const up = () => {
        clearTimeout(prone);
        this.input.virtual('Touch', action, false);
        b.classList.remove('on');
        this.lookers.delete(e.pointerId);
      };
      if (mode === 'tap') {
        // Held for at least one frame so the game sees the press.
        setTimeout(up, 60);
        return;
      }
      const end = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        up();
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
      };
      window.addEventListener('pointerup', end, sig);
      window.addEventListener('pointercancel', end, sig);
    }, sig);
  }

  private stickStart(e: PointerEvent): void {
    if (this.stickId !== -1) return;
    e.preventDefault();
    goFullscreen();
    this.stickId = e.pointerId;
    this.stickX = e.clientX;
    this.stickY = e.clientY;
    this.base.style.left = `${e.clientX}px`;
    this.base.style.top = `${e.clientY}px`;
    this.base.classList.add('active');
    this.knob.style.transform = '';
  }

  private lookStart(e: PointerEvent): void {
    e.preventDefault();
    goFullscreen();
    this.lookers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      const r = STICK_RADIUS * this.scale;
      let dx = e.clientX - this.stickX, dy = e.clientY - this.stickY;
      const m = Math.hypot(dx, dy);
      if (m > r) {
        // The base follows a thumb that slides past the rim.
        this.stickX += dx * (1 - r / m);
        this.stickY += dy * (1 - r / m);
        this.base.style.left = `${this.stickX}px`;
        this.base.style.top = `${this.stickY}px`;
        dx *= r / m;
        dy *= r / m;
      }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const x = dx / r, y = -dy / r;
      this.input.setTouchMove(x, y);
      const sprint = y > SPRINT_PUSH * 0.85 && Math.hypot(x, y) > SPRINT_PUSH;
      this.input.virtual('Touch', 'sprint', sprint);
      this.base.classList.toggle('sprint', sprint);
      return;
    }
    const last = this.lookers.get(e.pointerId);
    if (!last) return;
    const k = DRAG_TURN * settings.value.controls.touchSensitivity;
    this.input.addTurn((e.clientX - last.x) * k, (e.clientY - last.y) * k);
    last.x = e.clientX;
    last.y = e.clientY;
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      this.stickId = -1;
      this.input.setTouchMove(0, 0);
      this.input.virtual('Touch', 'sprint', false);
      this.base.classList.remove('active', 'sprint');
    }
    this.lookers.delete(e.pointerId);
  }

  /** Shown only while playing; hiding lets go of every finger. */
  setVisible(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    this.el.classList.toggle('hidden', !on);
    if (!on) this.reset();
  }

  /** Relabels the buttons for a seat in a vehicle or a bike's saddle, and takes away those with no use there (null: back on foot). */
  setSeat(seat: TouchSeat): void {
    if (seat === this.seat) return;
    // Aim latched on foot is let go (the stick stays under the thumb).
    for (const a of this.latched) {
      this.input.virtual('Touch', a, false);
      this.buttons.get(a)?.classList.remove('on');
    }
    this.latched.clear();
    this.seat = seat;
    this.el.classList.toggle('seated', seat === 'driver' || seat === 'passenger');
    for (const def of BUTTONS) {
      const b = this.buttons.get(def.action);
      if (!b) continue;
      b.classList.toggle('away', seatHides(def.action, seat));
      // (CROUCH and USE write their own words: setStance, setUse.)
      if (def.action === 'crouch' || def.action === 'interact') continue;
      const text = seatLabel(def.action, seat) ?? def.label;
      if (b.textContent !== text) b.textContent = text;
      b.setAttribute('aria-label', text);
    }
  }

  /**
   * Every frame: a latched button the game no longer holds goes dark. Everything held is let go when the window
   * loses focus (another app, a notification) and when the chat opens, but the latch was kept here: AIM stayed lit
   * with the survivor no longer aiming, and the next tap only switched the light off.
   */
  sync(): void {
    for (const a of this.latched) {
      if (this.input.touchHolds(a)) continue;
      this.latched.delete(a);
      this.buttons.get(a)?.classList.remove('on');
    }
  }

  /** Shows how the survivor stands: CROUCH glows while crouched, and says PRONE lying down. */
  setStance(stance: 'stand' | 'crouch' | 'prone'): void {
    const b = this.buttons.get('crouch');
    if (!b) return;
    b.classList.toggle('lit', stance !== 'stand');
    const label = stance === 'prone' ? 'PRONE' : 'CROUCH';
    if (b.textContent !== label) b.textContent = label;
  }

  /**
   * Shows whether the survivor is aiming (AIM glows). With Aim behavior on Toggle a tap is not latched here, the game
   * keeps the aim itself: the button went dark as the finger left it, with the survivor still aiming.
   */
  setAim(on: boolean): void {
    this.buttons.get('aim')?.classList.toggle('lit', on);
  }

  /** Shows whether the light the button switches is on (the button glows): see lightShown. */
  setLight(on: boolean): void {
    this.buttons.get('flashlight')?.classList.toggle('lit', on);
  }

  /** Lights the USE or BOARD button when there is something to do, with what it does. */
  setUse(action: Action | null, text: string): void {
    const use = this.buttons.get('interact');
    const board = this.buttons.get('barricade');
    if (use) {
      use.classList.toggle('ready', action === 'interact');
      use.textContent = action === 'interact' ? shortUse(text) : 'USE';
    }
    board?.classList.toggle('ready', action === 'barricade' || (action === 'interact' && /BOARD/.test(text)));
  }

  private reset(): void {
    this.stickId = -1;
    this.lookers.clear();
    this.latched.clear();
    this.base.classList.remove('active', 'sprint');
    for (const b of this.buttons.values()) b.classList.remove('on');
    this.input.releaseTouch();
  }

  dispose(): void {
    this.reset();
    this.unsub();
    this.abort.abort();
    this.el.remove();
  }
}

/**
 * What the USE button says for a prompt: its first two words ("OPEN DOOR", "TAKE AMMUNITION, 3 LEFT" →
 * "TAKE AMMUNITION"), never cut at "THE" or "A" ("DRIVE THE HUMVEE" → "DRIVE", not "DRIVE THE"), and the deed
 * itself where the prompt opens with "HOLD TO" ("HOLD TO REVIVE DANA" → "REVIVE DANA"). Where the thing taken,
 * injected or revived has a name of several words the verb stands alone, not with half the name:
 * "INJECT RAPID RELOAD SHOT" → "INJECT" (it read "INJECT RAPID"), "TAKE UNIVERSAL AMMO + GRENADES" → "TAKE",
 * and while the button is held "REVIVING DANA LEE, 42%" → "REVIVING" (it read "REVIVING DANA").
 */
export function shortUse(text: string): string {
  const words = text.split(/[·,.:]/)[0].trim().replace(/^HOLD TO /, '').split(' ');
  const alone = /^(THE|A|AN)$/.test(words[1] ?? '') || (words.length > 2 && /^(TAKE|INJECT|REVIVE|REVIVING)$/.test(words[0]));
  return words.slice(0, alone ? 1 : 2).join(' ');
}

/** The screen's safe-area insets (a notch, the home bar) in px. */
function safeArea(): { left: number; right: number; top: number; bottom: number } {
  const probe = h('div', { style: 'position:fixed;visibility:hidden;pointer-events:none;'
    + 'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)' });
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const px = (v: string) => parseFloat(v) || 0;
  const out = { left: px(cs.paddingLeft), right: px(cs.paddingRight), top: px(cs.paddingTop), bottom: px(cs.paddingBottom) };
  probe.remove();
  return out;
}

let askedFullscreen = false;
/** Phones play best full screen and sideways; asked once, from a touch (browsers require one). */
function goFullscreen(): void {
  if (askedFullscreen) return;
  askedFullscreen = true;
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    const p = el.requestFullscreen?.({ navigationUI: 'hide' }) ?? el.webkitRequestFullscreen?.();
    void Promise.resolve(p).then(() => {
      const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
      return o?.lock?.('landscape');
    }).catch(() => { /* not allowed here (iOS Safari); the rotate hint covers it */ });
  } catch {
    /* ignore */
  }
}
