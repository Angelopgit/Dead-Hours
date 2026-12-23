type Attrs = Record<string, string | number | boolean | EventListener | undefined>;

/** Minimal element builder. Keys starting with "on" become listeners. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'html') el.innerHTML = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** A stat's row: `el` goes on the page, `fill` is the drawn part, `set` moves it to a new 0..1. */
export interface StatBar { el: HTMLElement; fill: HTMLElement; set(v: number): void }

/**
 * A gun's stat as a label and a bar (`v` is 0..1). The fill is only a drawn width, so the bar is a meter that carries
 * the number: a screen reader got "Damage Fire rate Handling Range" and nothing else from a weapon's card.
 */
export function statBar(label: string, v: number): StatBar {
  const fill = h('i');
  const bar = h('div', { class: 'bar', role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100 }, fill);
  const set = (to: number) => {
    const pct = Math.round(to * 100);
    bar.setAttribute('aria-valuenow', String(Math.min(100, Math.max(0, pct))));
    fill.style.width = `${pct}%`;
  };
  set(v);
  return { el: h('div', { class: 'stat' }, label, bar), fill, set };
}

/**
 * Does `panel` overlap any visible menu text in `menu` (its title, subtitle, name box and items)? A menu dimmed beside a
 * panel reads fine; one the panel slices through (phones, narrow windows) does not, so callers hide it then.
 * `skip` leaves out items that are collapsed away.
 */
export function panelCoversMenu(panel: HTMLElement, menu: HTMLElement, skip?: (e: Element) => boolean): boolean {
  const p = panel.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  const range = document.createRange();
  for (const e of menu.querySelectorAll('.title, .subtitle, .menu-name, .menu-item')) {
    if (skip?.(e)) continue;
    range.selectNodeContents(e);
    for (const r of range.getClientRects()) {
      if (!r.width || r.bottom < m.top || r.top > m.bottom) continue;
      if (r.right > p.left && r.left < p.right && r.bottom > p.top && r.top < p.bottom) return true;
    }
  }
  return false;
}

/** Does `panel`'s box cross a line of `el`'s text (a line it hides some of, or all)? */
export function panelCrossesText(panel: HTMLElement, el: Element): boolean {
  const p = panel.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(el);
  for (const r of range.getClientRects()) {
    if (r.width && r.right > p.left && r.left < p.right && r.bottom > p.top && r.top < p.bottom) return true;
  }
  return false;
}

/**
 * A row that scrolls sideways (the creator's category strip on a narrow window) moves with an ordinary mouse wheel
 * too: the browser scrolls such a row only for a sideways wheel or Shift, so with a mouse its last tabs were out of
 * reach. A sideways swipe, a pinch (ctrl) and a row that fits pass through untouched, and so does the wheel once
 * the row is at its end.
 */
export function wheelScrollsSideways(row: HTMLElement): void {
  row.addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    const max = row.scrollWidth - row.clientWidth;
    if (max <= 0) return;
    const step = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? row.clientWidth : 1);
    const to = Math.min(max, Math.max(0, row.scrollLeft + step));
    if (to === row.scrollLeft) return;
    row.scrollLeft = to;
    e.preventDefault();
  }, { passive: false });
}

const CONTROLS = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/**
 * Which of the controls drawn again takes over the focus of one that was replaced: the control at the same place in
 * its own group (a row marked `data-focus`: a player, a game, the buttons under a list), so rows coming and going
 * above it don't move the focus to somebody else's button. With no group, or the group gone, the same place in the
 * whole list. -1 when nothing is left to focus.
 */
export function focusHeir(was: { group: string | null; inGroup: number; inAll: number }, now: readonly (string | null)[]): number {
  if (was.group !== null) {
    const own = now.flatMap((g, i) => (g === was.group ? [i] : []));
    if (own.length) return own[Math.min(Math.max(0, was.inGroup), own.length - 1)];
  }
  return now.length ? Math.min(Math.max(0, was.inAll), now.length - 1) : -1;
}

/**
 * Runs a redraw that replaces the controls under `root`, keeping keyboard and controller focus. A list that builds
 * its buttons again (the lobby on every change in the room, the open games every 3 s, a pressed Public or Private)
 * took the focused button off the page, so focus fell back to the page: a controller's highlight vanished, its next
 * A only picked the first control again, and Tab started over from the top.
 */
export function keepFocus(root: HTMLElement, redraw: () => void): void {
  const held = document.activeElement as HTMLElement | null;
  if (!held || held === document.body || !root.contains(held)) {
    redraw();
    return;
  }
  const groupOf = (el: Element) => el.closest<HTMLElement>('[data-focus]')?.dataset.focus ?? null;
  const group = groupOf(held);
  const before = [...root.querySelectorAll<HTMLElement>(CONTROLS)];
  const was = { group, inGroup: before.filter((el) => groupOf(el) === group).indexOf(held), inAll: before.indexOf(held) };
  redraw();
  if (held.isConnected) {
    // Moved, not replaced (the chat box): moving a focused box drops its focus too.
    if (document.activeElement !== held) held.focus({ preventScroll: true });
    return;
  }
  const after = [...root.querySelectorAll<HTMLElement>(CONTROLS)];
  after[focusHeir(was, after.map(groupOf))]?.focus({ preventScroll: true });
}

/**
 * Call as a screen opens from `menu`: notes the control that opened it (the focused menu item) and returns what to
 * call as the screen closes, which hands the focus back to that control. A closed screen took the focus off the
 * page with it, so a controller's highlight was gone and its next step started from the menu's first item, not from
 * the one just left. Focus that has gone somewhere else by then (another item was clicked) is left where it is.
 * Null when the screen was not opened from a focused control of the menu.
 */
export function focusBackTo(menu: HTMLElement): ((closing: HTMLElement) => void) | null {
  const opener = document.activeElement as HTMLElement | null;
  if (!opener || opener === document.body || !menu.contains(opener)) return null;
  return (closing) => {
    const now = document.activeElement;
    if (opener.isConnected && (!now || now === document.body || closing.contains(now))) opener.focus({ preventScroll: true });
  };
}

/**
 * Puts `text` on the clipboard and says whether it got there. False where the browser has no clipboard for this
 * page (a plain http address, an old browser: `navigator.clipboard` is undefined there) or refuses it. A COPY
 * button that reached for the clipboard through an optional chain said nothing at all in the first case.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
