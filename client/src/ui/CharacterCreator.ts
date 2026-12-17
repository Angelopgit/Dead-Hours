import gsap from 'gsap';
import {
  APPEARANCE_ITEMS, DEFAULT_APPEARANCE, DEFAULT_FEMALE_APPEARANCE, OUTFIT_KITS, PALETTES, PALETTE_LABELS, SHAPE_LABELS, SHAPE_STEPS, appearanceItem,
  randomAppearance, sanitizeAppearance, type Appearance, type AppearanceItem, type AppearanceSlot, type BodyType, type OutfitKit, type PaletteName, type ShapeKey,
} from '@dead-hours/shared';
import { h, keepFocus, wheelScrollsSideways } from './dom';
import { padTurner } from './PadMenus';
import { settings } from '../core/Settings';
import { audio } from '../audio/AudioEngine';
import { CharacterPreview, type PreviewFocus } from '../characters/CharacterPreview';
import { nameField, type NameField } from './NameField';

type ColorKey = { [K in keyof Appearance]: Appearance[K] extends number ? K : never }[keyof Appearance];

type Section =
  | { kind: 'items'; title: string; slot: AppearanceSlot; groups?: boolean }
  | { kind: 'colors'; title: string; key: ColorKey; palette: PaletteName; when?: (a: Appearance) => string | false }
  | { kind: 'shape'; title: string; key: ShapeKey; when: (a: Appearance) => boolean }
  | { kind: 'kits'; title: string };

interface Tab {
  id: string;
  label: string;
  focus: PreviewFocus;
  sections: Section[];
}

/** The color each slot's tint is stored in. */
const SLOT_COLOR: Partial<Record<AppearanceSlot, ColorKey>> = {
  headwear: 'headwearColor', top: 'topColor', pants: 'pantsColor', shoes: 'shoesColor', gloves: 'glovesColor',
  face: 'faceColor', neck: 'neckColor', back: 'backColor', gear: 'gearColor', makeup: 'makeupColor', mask: 'maskColor',
};

/** Each body type's starting look (reset), and the hair a switch to it falls back on. */
const BODY_DEFAULTS: Record<BodyType, Appearance> = { male: DEFAULT_APPEARANCE, female: DEFAULT_FEMALE_APPEARANCE };

/** Bottoms that go under a dress; anything else switches to a plain skirt (bare legs) when one is put on. */
const UNDER_DRESS = new Set(['skirt', 'plaidskirt', 'shorts', 'denimshorts', 'leggings']);
/** Bottoms a one-piece swimsuit can be worn with; anything else switches to its own bottom half. */
const WITH_SWIMSUIT = new Set(['bikinibottom', 'skirt', 'shorts', 'denimshorts', 'swimtrunks', 'boardshorts']);

const isFemale = (a: Appearance) => a.body === 'female';

/** A slot's color row is shown while the chosen item takes a color, named by what it colors. */
const tinted = (slot: AppearanceSlot, title = 'Color') => (a: Appearance): string | false => {
  const it = appearanceItem(slot, a[slot] as string);
  return it?.tint ? title : false;
};

const TABS: Tab[] = [
  { id: 'kits', label: 'Outfits', focus: 'body', sections: [
    { kind: 'kits', title: 'Whole outfits' },
  ] },
  { id: 'body', label: 'Body', focus: 'body', sections: [
    { kind: 'items', title: 'Body type', slot: 'body' },
    { kind: 'colors', title: 'Skin tone', key: 'skin', palette: 'skin' },
    { kind: 'items', title: 'Build', slot: 'build' },
    { kind: 'shape', title: 'Bust', key: 'bust', when: isFemale },
    { kind: 'shape', title: 'Hips', key: 'hips', when: isFemale },
    { kind: 'shape', title: 'Glutes', key: 'glutes', when: isFemale },
  ] },
  { id: 'face', label: 'Face', focus: 'head', sections: [
    { kind: 'items', title: 'Eye shape', slot: 'eyes' },
    { kind: 'colors', title: 'Eye color', key: 'eyeColor', palette: 'eye' },
    { kind: 'items', title: 'Makeup', slot: 'makeup' },
    { kind: 'colors', title: 'Makeup color', key: 'makeupColor', palette: 'makeup', when: tinted('makeup') },
    { kind: 'items', title: 'Facial hair', slot: 'facialHair' },
  ] },
  { id: 'hair', label: 'Hair', focus: 'head', sections: [
    { kind: 'items', title: 'Style', slot: 'hair' },
    { kind: 'colors', title: 'Hair color', key: 'hairColor', palette: 'hair' },
  ] },
  { id: 'headwear', label: 'Headwear', focus: 'hat', sections: [
    { kind: 'items', title: 'Headwear', slot: 'headwear', groups: true },
    { kind: 'colors', title: 'Color', key: 'headwearColor', palette: 'cloth', when: tinted('headwear') },
  ] },
  { id: 'top', label: 'Tops', focus: 'torso', sections: [
    { kind: 'items', title: 'Shirts & jackets', slot: 'top' },
    { kind: 'colors', title: 'Color', key: 'topColor', palette: 'cloth' },
    { kind: 'colors', title: 'Accent', key: 'topAccent', palette: 'cloth', when: (a) => appearanceItem('top', a.top)?.accent ?? false },
  ] },
  { id: 'pants', label: 'Bottoms', focus: 'legs', sections: [
    { kind: 'items', title: 'Pants', slot: 'pants' },
    { kind: 'colors', title: 'Color', key: 'pantsColor', palette: 'cloth' },
  ] },
  { id: 'shoes', label: 'Shoes', focus: 'feet', sections: [
    { kind: 'items', title: 'Footwear', slot: 'shoes' },
    { kind: 'colors', title: 'Color', key: 'shoesColor', palette: 'cloth' },
  ] },
  { id: 'gloves', label: 'Gloves', focus: 'hands', sections: [
    { kind: 'items', title: 'Gloves', slot: 'gloves' },
    { kind: 'colors', title: 'Color', key: 'glovesColor', palette: 'cloth', when: tinted('gloves') },
  ] },
  { id: 'eyewear', label: 'Eyewear & masks', focus: 'head', sections: [
    { kind: 'items', title: 'Face', slot: 'face' },
    { kind: 'colors', title: 'Color', key: 'faceColor', palette: 'cloth', when: tinted('face') },
    { kind: 'items', title: 'Balaclavas & wraps', slot: 'mask' },
    { kind: 'colors', title: 'Color', key: 'maskColor', palette: 'cloth', when: tinted('mask', 'Balaclava') },
  ] },
  { id: 'ears', label: 'Earrings', focus: 'head', sections: [
    { kind: 'items', title: 'Earrings', slot: 'ears' },
  ] },
  { id: 'neck', label: 'Neck', focus: 'torso', sections: [
    { kind: 'items', title: 'Neck', slot: 'neck' },
    { kind: 'colors', title: 'Color', key: 'neckColor', palette: 'cloth', when: tinted('neck') },
  ] },
  { id: 'back', label: 'Back', focus: 'back', sections: [
    { kind: 'items', title: 'Carried on the back', slot: 'back' },
    { kind: 'colors', title: 'Color', key: 'backColor', palette: 'cloth', when: tinted('back') },
  ] },
  { id: 'gear', label: 'Gear', focus: 'body', sections: [
    { kind: 'items', title: 'Vests & belts', slot: 'gear' },
    { kind: 'colors', title: 'Color', key: 'gearColor', palette: 'cloth', when: tinted('gear') },
  ] },
  { id: 'smoke', label: 'Smokes', focus: 'smoke', sections: [
    { kind: 'items', title: 'Lit, in the mouth', slot: 'smoke' },
  ] },
];

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/**
 * Survivor customization: categories on the left, a live 3D preview in the middle, options and
 * colors on the right. Every change is saved to the profile at once; it is what the survivor
 * wears in game and what other players will see.
 */
export class CharacterCreator {
  readonly el: HTMLElement;
  private readonly preview = new CharacterPreview();
  /** The right stick turns the survivor round. */
  private readonly offTurn = padTurner({ el: () => this.el, turn: (dx) => { this.preview.turn(dx * 3); return false; } });
  private readonly tabsEl = h('nav', { class: 'creator-tabs', role: 'tablist', 'aria-label': 'Customization categories' });
  private readonly optionsEl = h('div', { class: 'creator-options' });
  /** The same name box as the main menu's: both show and save the profile's name. */
  private readonly name: NameField = nameField('creator-name');
  private tab = TABS.find((t) => t.id === 'body') ?? TABS[0];
  private a: Appearance;
  private pending = 0;

  constructor(private readonly onClose: () => void) {
    this.a = sanitizeAppearance(settings.value.profile.appearance);
    // One press, one sound: a button that goes back plays the back sound in place of the click.
    const btn = (label: string, onClick: () => void, cls = '', sound: 'click' | 'back' = 'click') => h('button', {
      class: `creator-btn ${cls}`,
      onmouseenter: () => audio.ui('hover'),
      onclick: () => { audio.ui(sound); onClick(); },
    }, label);

    for (const t of TABS) {
      this.tabsEl.append(h('button', {
        class: 'creator-tab', role: 'tab', 'data-tab': t.id,
        onmouseenter: () => audio.ui('hover'),
        onclick: () => { audio.ui('click'); this.select(t); },
      }, t.label));
    }
    // On narrow windows the strip runs sideways past the window edge: the mouse wheel moves it too.
    wheelScrollsSideways(this.tabsEl);

    const stage = h('div', { class: 'creator-stage' },
      this.preview.canvas,
      h('div', { class: 'creator-turn' },
        h('button', { class: 'creator-btn round', 'aria-label': 'Turn left', onclick: () => this.preview.turn(-Math.PI / 4) }, '⟲'),
        // Touch has no zoom and a controller can only use the two buttons, so they see less of the hint.
        h('span', { class: 'creator-hint' }, 'DRAG TO TURN', h('span', { class: 'creator-zoom' }, ', SCROLL TO ZOOM')),
        h('button', { class: 'creator-btn round', 'aria-label': 'Turn right', onclick: () => this.preview.turn(Math.PI / 4) }, '⟳'),
      ),
    );

    this.el = h('div', { class: 'creator', role: 'dialog', 'aria-label': 'Customize your survivor' },
      h('header', { class: 'creator-head' },
        h('h2', {}, 'SURVIVOR'),
        h('label', { class: 'creator-name-wrap' }, h('span', {}, 'NAME'), this.name.el),
        h('div', { class: 'creator-actions' },
          // Both keep the body type picked: a new random survivor, or that body's starting look.
          btn('RANDOMIZE', () => this.apply(randomAppearance(Math.random, this.a.body))),
          btn('RESET', () => this.apply({ ...BODY_DEFAULTS[this.a.body] })),
          btn('DONE', () => this.onClose(), 'primary', 'back'),
        ),
      ),
      this.tabsEl,
      stage,
      this.optionsEl,
    );
    this.preview.setAppearance(this.a);
    this.select(this.tab);
  }

  show(parent: HTMLElement): void {
    parent.append(this.el);
    this.preview.start();
    gsap.fromTo(this.el, { opacity: 0 }, { opacity: 1, duration: 0.45, ease: 'power2.out' });
    gsap.fromTo(this.el.querySelectorAll('.creator-tab'), { opacity: 0, x: -10 }, { opacity: 1, x: 0, duration: 0.4, stagger: 0.025, ease: 'power2.out' });
  }

  private select(t: Tab): void {
    this.tab = t;
    for (const b of this.tabsEl.children) {
      const on = (b as HTMLElement).dataset.tab === t.id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    this.preview.focus(t.focus);
    this.renderOptions();
  }

  private renderOptions(): void {
    const scroll = this.optionsEl.scrollTop;
    const out: HTMLElement[] = [h('h3', { class: 'creator-tab-title' }, this.tab.label)];
    for (const s of this.tab.sections) {
      if (s.kind === 'items') out.push(...this.itemSection(s.slot, s.title, !!s.groups));
      else if (s.kind === 'kits') out.push(...this.kitSection(s.title));
      else if (s.kind === 'shape') {
        if (s.when(this.a)) out.push(this.shapeSection(s.key, s.title));
      } else {
        const title = s.when ? s.when(this.a) : s.title;
        if (title === false) continue;
        out.push(this.colorSection(s.key, s.palette, s.when && title !== 'Color' ? `${s.title}: ${title}` : s.title));
      }
    }
    // Every chip and swatch is built again on a pick: focus stays on the one picked, in its own section (sections
    // come and go above it). It fell back to the page, so a controller's highlight vanished after every pick.
    keepFocus(this.optionsEl, () => this.optionsEl.replaceChildren(...out));
    this.optionsEl.scrollTop = scroll;
  }

  private itemSection(slot: AppearanceSlot, title: string, groups: boolean): HTMLElement[] {
    // Items for one body type only (no shirt: men) are left out for the other.
    const items = (APPEARANCE_ITEMS[slot] as readonly AppearanceItem[]).filter((it) => !it.only || it.only === this.a.body);
    const chip = (it: AppearanceItem) => h('button', {
      class: `creator-chip ${this.a[slot] === it.id ? 'on' : ''}`,
      'aria-pressed': String(this.a[slot] === it.id),
      onmouseenter: () => audio.ui('hover'),
      onclick: () => { audio.ui('click'); this.pick(slot, it); },
    }, it.label);
    if (!groups) return [h('h4', {}, title), h('div', { class: 'creator-chips', 'data-focus': slot }, ...items.map(chip))];
    const out: HTMLElement[] = [];
    const order: (string | undefined)[] = [];
    for (const it of items) if (!order.includes(it.group)) order.push(it.group);
    for (const g of order) {
      out.push(h('h4', {}, g ?? title), h('div', { class: 'creator-chips', 'data-focus': `${slot}:${g ?? ''}` }, ...items.filter((it) => it.group === g).map(chip)));
    }
    return out;
  }

  /** Whole outfits: one press dresses the survivor, the face, hair and body under it kept. */
  private kitSection(title: string): HTMLElement[] {
    const wears = (k: OutfitKit) => (Object.keys(k.look) as (keyof Appearance)[]).every((key) => this.a[key] === k.look[key]);
    return [
      h('h4', {}, title),
      h('div', { class: 'creator-chips', 'data-focus': 'kits' }, ...OUTFIT_KITS.map((k) => h('button', {
        class: `creator-chip ${wears(k) ? 'on' : ''}`,
        'aria-pressed': String(wears(k)),
        onmouseenter: () => audio.ui('hover'),
        onclick: () => { audio.ui('click'); this.apply({ ...this.a, ...k.look }); },
      }, k.label))),
      h('p', { class: 'creator-note' }, 'Each puts on clothes and gear only. Change any piece after in its own tab.'),
    ];
  }

  private colorSection(key: ColorKey, palette: PaletteName, title: string): HTMLElement {
    const colors = PALETTES[palette], labels = PALETTE_LABELS[palette];
    return h('div', { class: 'creator-colors' },
      h('h4', {}, title, h('span', { class: 'creator-color-name' }, labels[this.a[key]] ?? '')),
      h('div', { class: 'creator-swatches', role: 'radiogroup', 'aria-label': title, 'data-focus': `color:${key}` },
        ...colors.map((c, i) => h('button', {
          class: `creator-swatch ${this.a[key] === i ? 'on' : ''}`,
          role: 'radio', 'aria-checked': String(this.a[key] === i), 'aria-label': labels[i], title: labels[i],
          style: `--c:${hex(c)}`,
          onmouseenter: () => audio.ui('hover'),
          onclick: () => { audio.ui('click'); this.set(key, i); },
        })),
      ),
    );
  }

  /**
   * A body shape slider (bust, hips, glutes): steps either side of average. Dragging updates the
   * survivor live without rebuilding the panel, so the slider keeps hold of the pointer.
   */
  private shapeSection(key: ShapeKey, title: string): HTMLElement {
    const name = h('span', { class: 'creator-color-name' }, SHAPE_LABELS[this.a[key]] ?? '');
    const input = h('input', {
      type: 'range', min: 0, max: SHAPE_STEPS - 1, step: 1, value: this.a[key], 'aria-label': title,
      'aria-valuetext': SHAPE_LABELS[this.a[key]] ?? '',
    }) as HTMLInputElement;
    input.addEventListener('input', () => {
      const v = Number(input.value);
      if (v === this.a[key]) return;
      name.textContent = SHAPE_LABELS[v] ?? '';
      input.setAttribute('aria-valuetext', SHAPE_LABELS[v] ?? '');
      audio.ui('hover');
      this.apply({ ...this.a, [key]: v }, false);
    });
    return h('div', { class: 'creator-shape' }, h('h4', {}, title, name), h('div', { class: 'slider' }, input));
  }

  private pick(slot: AppearanceSlot, it: AppearanceItem): void {
    const next = { ...this.a, [slot]: it.id } as Appearance;
    const ck = SLOT_COLOR[slot];
    // Some items come in their usual color first (a yellow hard hat); it can still be changed.
    if (ck && it.color !== undefined && this.a[slot] !== it.id) (next[ck] as number) = it.color;
    if (slot === 'body' && this.a.body !== it.id) this.switchBody(next, it.id as BodyType);
    // A dress goes over bare legs (or tights, shorts, leggings), not jeans.
    if (slot === 'top' && it.id === 'sundress' && !UNDER_DRESS.has(next.pants)) next.pants = 'skirt';
    // A one-piece comes with its own bottom half unless it's worn under shorts or a skirt.
    if (slot === 'top' && it.id === 'swimsuit' && !WITH_SWIMSUIT.has(next.pants)) next.pants = 'bikinibottom';
    this.apply(next);
  }

  /**
   * Switching body type keeps the clothes and colors but drops what plainly belonged to the other
   * one: a beard, makeup, and a hairstyle that leans the other way (to that body's default style).
   */
  private switchBody(next: Appearance, body: BodyType): void {
    const hair = appearanceItem('hair', next.hair);
    const other: BodyType = body === 'female' ? 'male' : 'female';
    if (hair?.lean === other || next.hair === BODY_DEFAULTS[other].hair) next.hair = BODY_DEFAULTS[body].hair;
    if (body === 'female') {
      next.facialHair = 'none';
      if (next.top === 'shirtless') next.top = 'bikini';
    } else next.makeup = 'none';
  }

  private set(key: ColorKey, v: number): void {
    this.apply({ ...this.a, [key]: v });
  }

  private apply(next: Appearance, rerender = true): void {
    this.a = sanitizeAppearance(next);
    const saved = { ...this.a };
    settings.update((s) => { s.profile.appearance = saved; });
    if (rerender) this.renderOptions();
    // Rebuild the preview once per frame however fast the clicks come.
    cancelAnimationFrame(this.pending);
    this.pending = requestAnimationFrame(() => this.preview.setAppearance(this.a));
  }

  dispose(): void {
    cancelAnimationFrame(this.pending);
    this.offTurn();
    this.name.dispose();
    this.preview.dispose();
    this.el.remove();
  }
}
