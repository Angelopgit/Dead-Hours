import gsap from 'gsap';
import { COMBAT, LIMB_NAME, MELEE, isMelee, type SimPlayer, type WeaponDef, type WeaponId } from '@dead-hours/shared';
import { h, statBar } from './dom';
import { codeLabel, inputDevice } from '../core/Input';
import { PAD_ROWS, glyph, padLabel, physicalOf } from '../core/PadLayout';
import { richNodes } from './Glyphs';
import { settings, ACTION_LABELS, type Action } from '../core/Settings';

const KEYS: Action[] = ['fire', 'aim', 'reload', 'interact', 'melee', 'weapon1', 'weapon2', 'weapon3', 'heal', 'flashlight', 'sprint', 'crouch', 'prone', 'jump', 'shoulder'];

/**
 * The line under a card's name: the model and how it fires ("M4A1, AUTO"). A blade or a club has no model of its
 * own (its entry repeats the name), so its card said "MACHETE" and under it "MACHETE, MELEE": those say MELEE alone.
 */
export function modelLine(w: Pick<WeaponDef, 'name' | 'model' | 'mode'>): string {
  return w.model.toUpperCase() === w.name.toUpperCase() ? w.mode : `${w.model}, ${w.mode}`;
}

/**
 * Hold-to-view inventory: carried weapons with their ammunition, bandages, this run's numbers
 * and the current key bindings. Read-only; it never pauses the game.
 */
/**
 * Between a count and its small tail ("30 / 150" and "MAX 240"): a space that does not break the line. Side by side in
 * two elements with nothing between them, a screen reader got "150MAX".
 */
const GAP = '\u00a0';

export class Inventory {
  readonly el: HTMLElement;
  private readonly title: HTMLElement;
  private readonly cards: HTMLElement;
  private readonly supplies: HTMLElement;
  private readonly stats: HTMLElement;
  private readonly keys: HTMLElement;
  private shown = false;
  private last = '';

  constructor() {
    this.title = h('small');
    this.cards = h('div', { class: 'inv-grid' });
    this.supplies = h('div', { class: 'inv-card' });
    this.stats = h('div', { class: 'inv-card inv-stats' });
    this.keys = h('div', { class: 'inv-keys' });
    this.el = h('div', { class: 'inventory', style: 'opacity:0' },
      h('div', { class: 'inv-box' },
        h('h2', {}, 'INVENTORY', this.title),
        this.cards,
        h('div', { class: 'inv-row' }, this.supplies, this.stats),
        this.keys,
      ),
    );
  }

  get visible(): boolean {
    return this.shown;
  }

  show(parent: HTMLElement, p: SimPlayer, survived: string): void {
    if (!this.shown) {
      this.shown = true;
      this.last = '';
      this.renderKeys();
      parent.append(this.el);
      gsap.killTweensOf(this.el);
      gsap.to(this.el, { opacity: 1, duration: 0.15 });
    }
    this.update(p, survived);
  }

  hide(): void {
    if (!this.shown) return;
    this.shown = false;
    gsap.killTweensOf(this.el);
    gsap.to(this.el, { opacity: 0, duration: 0.15, onComplete: () => this.el.remove() });
  }

  private update(p: SimPlayer, survived: string): void {
    const a = p.arsenal;
    const s = p.stats;
    const limb = a.limb && !a.limb.broken ? a.limb : null;
    const pad = inputDevice() === 'pad';
    const key = JSON.stringify([a.primary, a.secondary, a.out, a.builds[a.primary.id], a.builds[a.secondary.id], p.bandages, p.health, s, survived, limb && [limb.id, limb.wear], pad]);
    if (key === this.last) return;
    this.last = key;
    this.title.textContent = survived;
    const k = (action: Action) => {
      const code = settings.value.controls.bindings[action][0];
      return code ? codeLabel(code) : '—';
    };
    // The key after a slot name is its own span: phones have no keyboard, so they hide it; a controller shows its button
    // (the weapons all share the switch button, so only the bandage's is worth showing).
    const slot = (name: string, action: Action) => h('div', { class: 'slot' }, name,
      pad ? (action === 'heal' ? h('span', { class: 'inv-k' }, ' ', ...richNodes(padLabel(action))) : null) : h('span', { class: 'inv-k' }, ` ${k(action)}`));
    const card = (slotEl: HTMLElement, id: WeaponId, ammo: { mag: number; reserve: number } | null, active: boolean) => {
      // The gun as fitted: a suppressor, a grip or a choke moves its bars, as they move the numbers behind them.
      const w = a.defOf(id);
      return h('div', { class: `inv-card ${active ? 'active' : ''}` },
        slotEl,
        h('span', { class: 'wname' }, w.name.toUpperCase()),
        h('span', { class: 'wmodel' }, modelLine(w)),
        h('div', { class: 'ammo' }, ammo ? `${ammo.mag} / ${ammo.reserve}` : '—', GAP, h('small', {}, ammo ? `MAX ${w.maxReserve}` : isMelee(id) && MELEE[id].sever > 0 ? 'BLADE' : 'BLUNT')),
        statBar('Damage', w.stats.damage).el, statBar('Fire rate', w.stats.fireRate).el, statBar('Handling', w.stats.handling).el, statBar('Range', w.stats.range).el,
      );
    };
    this.cards.replaceChildren(
      // The card of what is in the hands is marked: none of them on a mounted gun (their own guns stay slung).
      card(slot('PRIMARY', 'weapon1'), a.primary.id, a.primary, a.out === 'primary' && !limb),
      card(slot('SECONDARY', 'weapon2'), a.secondary.id, a.secondary, a.out === 'secondary' && !limb),
      limb
        ? h('div', { class: 'inv-card active' },
          slot('MELEE', 'melee'),
          h('span', { class: 'wname' }, LIMB_NAME[limb.cut]),
          h('span', { class: 'wmodel' }, `${limb.kind.toUpperCase()}, TORN OFF`),
          h('div', { class: 'ammo' }, `${limb.wear} / ${limb.maxWear}`, GAP, h('small', {}, 'HITS LEFT')),
          statBar('Condition', limb.wear / limb.maxWear).el,
        )
        : card(slot('MELEE', 'weapon3'), a.meleeId, null, a.out === 'melee'),
    );
    this.supplies.replaceChildren(
      slot('MEDICAL', 'heal'),
      h('span', { class: 'wname' }, 'BANDAGES'),
      h('div', { class: 'ammo' }, `${p.bandages} / ${COMBAT.maxBandages}`, GAP, h('small', {}, `+${COMBAT.bandageHeal} HP EACH`)),
      h('span', { class: 'wmodel' }, `HEALTH ${Math.ceil(p.health)}`),
    );
    const acc = s.shotsFired > 0 ? `${Math.round((s.shotsHit / s.shotsFired) * 100)}%` : '—';
    const cell = (label: string, v: string) => h('div', {}, label, h('b', {}, v));
    this.stats.replaceChildren(
      cell('KILLS', String(s.kills)),
      cell('HEADSHOTS', String(s.headshots)),
      cell('ACCURACY', acc),
      cell('DAMAGE DEALT', String(Math.round(s.damageDealt))),
      cell('SUPPLIES', String(s.suppliesCollected)),
      cell('DAMAGE TAKEN', String(Math.round(s.damageTaken))),
      cell('LIMBS TORN OFF', String(s.limbsSevered)),
      cell('LIMB KILLS', String(s.limbKills)),
      ...(s.revives ? [cell('REVIVES', String(s.revives))] : []),
      cell('SHOTS FIRED', String(s.shotsFired)),
    );
  }

  private renderKeys(): void {
    const b = settings.value.controls.bindings;
    // With a controller, its layout (as moved about in Settings), its buttons drawn as buttons.
    if (inputDevice() === 'pad') {
      this.keys.classList.add('pad');
      this.keys.replaceChildren(...PAD_ROWS.map((r) => h('div', {}, h('span', { class: 'pad' }, ...richNodes(glyph(physicalOf(r.button)))),
        r.hold ? `${r.press}. Hold: ${r.hold.charAt(0).toLowerCase()}${r.hold.slice(1)}` : r.press)));
      return;
    }
    this.keys.classList.remove('pad');
    this.keys.replaceChildren(...KEYS.map((a) => h('div', {}, h('span', {}, b[a][0] ? codeLabel(b[a][0]) : '—'), ACTION_LABELS[a])));
  }

  dispose(): void {
    gsap.killTweensOf(this.el);
    this.el.remove();
  }
}
