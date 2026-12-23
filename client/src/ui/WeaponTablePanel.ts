import { h, statBar, type StatBar } from './dom';
import { WEAPONS, PRIMARY_WEAPONS, type WeaponDef, type WeaponId } from '@dead-hours/shared';
import { audio } from '../audio/AudioEngine';
import { actionLabel, inputDevice } from '../core/Input';
import { glyph, menuButtons } from '../core/PadLayout';
import { richNodes } from './Glyphs';

/** How to pick a gun and step away, in the words of the device in hand (a phone or a pad has no [E] or [Esc]). */
function tableHint(): string {
  const d = inputDevice();
  if (d === 'touch') return 'Tap a card to equip it. CLOSE to step away.';
  if (d === 'pad') return `${glyph(menuButtons().ok)} on a card equips it. ${glyph(menuButtons().back)} to step away.`;
  const use = actionLabel('interact');
  return `Click a weapon on the bench or a card to equip it. ${use ? `[${use}] or ` : ''}[Esc] to step away.`;
}

/**
 * What the table leaves alone, by name: the sidearm the survivor carries (a pistol, or the pair chosen in the
 * loadout) and the blade or club (the machete, or one found in a house).
 */
export function keptLine(secondary: WeaponId, melee: WeaponId): string {
  return `Your ${WEAPONS[secondary].name.toLowerCase()} and ${WEAPONS[melee].name.toLowerCase()} stay with you.`;
}

/** A card's line of numbers, for the gun as it would come off the table (an extended magazine holds more). */
export function specLine(w: WeaponDef): string {
  return `${w.magazine} rounds, ${w.mode.toLowerCase()}, ${w.fireRate} rounds a minute`;
}

const BARS = [['Damage', 'damage'], ['Fire rate', 'fireRate'], ['Handling', 'handling'], ['Range', 'range']] as const;

/**
 * Side panel of the in-world weapon table: the four primaries with their stats. Hovering a
 * card (or a model on the bench) highlights it; clicking equips it. The secondary and the
 * melee weapon stay with the survivor.
 */
export class WeaponTablePanel {
  readonly el: HTMLElement;
  private readonly cards = new Map<WeaponId, HTMLElement>();
  /** Each card's numbers, filled in by `refresh`. */
  private readonly figures = new Map<WeaponId, { spec: HTMLElement; bars: StatBar[] }>();
  private carried: WeaponId;

  /**
   * `defOf`: a gun's numbers with this survivor's fittings on it (the arsenal's own). A card printed the stock
   * gun: "30 rounds" for a rifle that comes off the table with 45 in an extended magazine, and stock bars.
   */
  constructor(carried: WeaponId, kept: { secondary: WeaponId; melee: WeaponId }, private readonly defOf: (id: WeaponId) => WeaponDef, cb: { onHover: (id: WeaponId | null) => void; onPick: (id: WeaponId) => void; onClose: () => void; onGunsmith?: () => void }) {
    this.carried = carried;
    const grid = h('div', { class: 'weapons table-weapons' });
    for (const id of PRIMARY_WEAPONS) {
      const w = WEAPONS[id];
      const spec = h('div', { class: 'wspec' });
      const bars = BARS.map(([label]) => statBar(label, 0));
      // The space between the name and the model is a real one (it does not break the line): drawn apart by a margin
      // alone, a screen reader got "ASSAULT RIFLEM4A1".
      const card = h('button', {
        class: 'weapon',
        onclick: () => cb.onPick(id),
        onmouseenter: () => { cb.onHover(id); this.mark(id); audio.ui('hover'); },
        onmouseleave: () => { cb.onHover(null); this.mark(null); },
      },
        h('div', {}, h('span', { class: 'wname' }, w.name.toUpperCase()), '\u00a0', h('span', { class: 'wmodel' }, w.model), h('span', { class: 'carried' }, 'CARRIED')),
        h('div', { class: 'wdesc' }, w.description),
        spec,
        ...bars.map((b) => b.el),
      );
      this.cards.set(id, card);
      this.figures.set(id, { spec, bars });
      grid.append(card);
    }
    this.el = h('div', { class: 'panel weapon-table', role: 'dialog', 'aria-label': 'Weapon table' },
      h('button', { class: 'panel-close', onclick: () => { audio.ui('back'); cb.onClose(); } }, 'CLOSE ✕'),
      h('h2', {}, 'WEAPON TABLE'),
      h('p', {}, `Swap your primary. Ammunition carries over in proportion. ${keptLine(kept.secondary, kept.melee)}`),
      grid,
      cb.onGunsmith ? h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: () => cb.onGunsmith?.(), onmouseenter: () => audio.ui('hover') }, 'GUNSMITH ▸'),
      ) : null,
      h('p', { class: 'table-hint' }, ...richNodes(tableHint())),
    );
    this.refresh();
    this.setCarried(carried);
  }

  /** Fills in every card's numbers from the guns as fitted (again after the workbench changed a fitting). */
  refresh(): void {
    for (const [id, f] of this.figures) {
      const w = this.defOf(id);
      f.spec.textContent = specLine(w);
      BARS.forEach(([, key], i) => f.bars[i].set(w.stats[key]));
    }
  }

  setCarried(id: WeaponId): void {
    this.carried = id;
    for (const [wid, card] of this.cards) card.classList.toggle('selected', wid === id);
  }

  /** Hover from the 3D bench. */
  mark(id: WeaponId | null): void {
    for (const [wid, card] of this.cards) card.classList.toggle('hover', wid === id);
  }

  get current(): WeaponId {
    return this.carried;
  }
}
