import gsap from 'gsap';
import { focusBackTo, h, keepFocus, panelCoversMenu } from './dom';
import { SettingsPanel } from './SettingsPanel';
import { audio } from '../audio/AudioEngine';
import type { Input } from '../core/Input';
import type { NetLink } from '../network/NetLink';
import { playerComms } from './PlayerComms';

/**
 * What LEAVE GAME reads after its first press while this device runs the night for others (the next press
 * leaves). It names what the press does, on one line of the menu column, which holds about 40 of its letters
 * (it read "LEAVING ENDS THE NIGHT FOR EVERYONE. LEAVE?" on two lines, with "LEAVE?" alone on the second).
 */
export const LEAVE_ENDS_NIGHT = 'LEAVE AND END THE NIGHT FOR EVERYONE';

export class PauseMenu {
  readonly el: HTMLElement;
  private panel: HTMLElement | null = null;
  private readonly main: HTMLElement;
  private refresh: ReturnType<typeof setInterval> | null = null;
  /**
   * Hands the focus back to the item that opened the panel now showing. A controller's highlight is the focus: with
   * the panel gone it was on nothing, and the next step of the stick started again from RESUME.
   */
  private focusBack: ((closing: HTMLElement) => void) | null = null;
  /** Whether the open panel stands over the menu's words (the menu is hidden while it does). */
  private covered = false;
  private readonly sizes = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.coverMenu()) : null;

  /**
   * Online the night goes on behind the menu, quitting means leaving the room, PLAYERS has voice and chat controls,
   * and CHAT (`onChat`) opens the text chat (a controller has no chat key).
   */
  constructor(private readonly input: Input, onResume: () => void, onQuit: () => void, online = false, private readonly link: NetLink | null = null,
    onChat?: () => void) {
    const item = (label: string, fn: () => void) =>
      h('button', { class: 'menu-item', onmouseenter: () => audio.ui('hover'), onclick: () => { audio.ui('click'); fn(); } }, label);
    // Hosting the night on this device for others: leaving ends it for them, so it takes a second press.
    const leave = item(online ? 'LEAVE GAME' : 'QUIT TO MENU', () => {
      if (link?.carriesOthers && leave.dataset.armed !== '1') {
        leave.dataset.armed = '1';
        leave.textContent = LEAVE_ENDS_NIGHT;
        setTimeout(() => {
          leave.dataset.armed = '';
          leave.textContent = 'LEAVE GAME';
        }, 6000);
        return;
      }
      onQuit();
    });
    // The menu is a dialog with a name, like every panel it opens (they are added beside it, not inside it): a screen
    // reader was given its items as loose page content, with nothing to say a menu had come up over the night.
    this.main = h('div', { class: 'menu-main', role: 'dialog', 'aria-label': online ? 'Game menu' : 'Pause menu' },
      // Online nothing stops: the server runs the night for everyone, whoever has the menu open.
      // Alone the night stands still behind this menu (GameSession steps nothing while paused), and the line says so.
      h('h1', { class: 'title' }, online ? 'MENU' : 'PAUSED'),
      h('div', { class: 'subtitle' }, online ? 'The night goes on. You can still be hit.' : 'The night waits for you.'),
      h('nav', { class: 'menu-list' },
        item('RESUME', onResume),
        onChat ? item('CHAT', onChat) : null,
        link ? item('PLAYERS', () => this.openPlayers()) : null,
        item('SETTINGS', () => this.openSettings()),
        leave,
      ),
    );
    this.el = h('div', { class: online ? 'pause live' : 'pause' }, this.main);
  }

  /** Everyone in the room: speaking lights, voice mute and volume, hiding chat, blocking. */
  private openPlayers(): void {
    const link = this.link;
    if (!link) return;
    this.closeSettings();
    this.focusBack = focusBackTo(this.main);
    const list = h('div', { class: 'lobby-list' });
    const draw = () => {
      const rows = (link.lobby?.players ?? []).map((p) => {
        const c = playerComms(link, p, draw);
        return { el: h('div', { class: 'lobby-entry', 'data-focus': p.id }, h('div', { class: 'lobby-player' }, h('span', {}, p.name.toUpperCase()), p.id === link.id ? h('em', { class: 'dim' }, 'YOU') : null), c.el), refresh: c.refresh };
      });
      // A pressed chip (MUTE, HIDE CHAT, BLOCK) builds every row again: the chip in its place keeps the focus.
      keepFocus(list, () => list.replaceChildren(...rows.map((r) => r.el)));
      if (this.refresh) clearInterval(this.refresh);
      this.refresh = setInterval(() => rows.forEach((r) => r.refresh()), 150);
    };
    draw();
    this.panel = h('div', { class: 'panel', role: 'dialog', 'aria-label': 'Players' },
      h('button', { class: 'panel-close', onclick: () => { audio.ui('back'); this.closeSettings(); } }, 'CLOSE ✕'),
      h('h2', {}, 'PLAYERS'),
      list,
      h('p', { class: 'lobby-hint' }, 'Blocking keeps a player\'s chat and voice away from you, and yours from them, in every game. Unblock in Settings → Voice.'),
    );
    this.showPanel();
  }

  private openSettings(): void {
    this.closeSettings();
    this.focusBack = focusBackTo(this.main);
    this.panel = new SettingsPanel(this.input, () => this.closeSettings()).el;
    this.showPanel();
  }

  /** On a phone the panel lands on top of PAUSED and the items: the menu goes while it is open, instead of being sliced. */
  private showPanel(): void {
    const panel = this.panel;
    if (!panel) return;
    this.el.append(panel);
    this.coverMenu();
    // The stylesheet's centring back at the end (see MainMenu.openPanel). Its size is watched from then on.
    gsap.fromTo(panel, { opacity: 0, x: 24 }, { opacity: 1, x: 0, duration: 0.4, ease: 'power3.out', clearProps: 'transform',
      onComplete: () => { if (this.panel === panel) this.sizes?.observe(panel); } });
  }

  /**
   * Hides the menu while the panel would slice through its words, and brings it back when it no longer does. That
   * was decided only as the panel opened: with the settings open, a window that shrank (leaving fullscreen, a tablet
   * turned upright) had the panel printed over PAUSED and every item, and one that grew kept the menu hidden.
   */
  private coverMenu(): void {
    if (!this.panel) return;
    const covered = panelCoversMenu(this.panel, this.main);
    if (covered === this.covered) return;
    this.covered = covered;
    gsap.killTweensOf(this.main); // the fade back from a panel just closed
    gsap.to(this.main, { opacity: covered ? 0 : 1, duration: 0.3 });
    this.main.style.pointerEvents = covered ? 'none' : '';
  }

  get settingsOpen(): boolean {
    return this.panel !== null;
  }

  closeSettings(): void {
    if (this.refresh) clearInterval(this.refresh);
    this.refresh = null;
    if (this.panel) {
      this.sizes?.unobserve(this.panel);
      this.focusBack?.(this.panel);
      this.panel.remove();
    }
    this.focusBack = null;
    this.panel = null;
    this.covered = false;
    gsap.killTweensOf(this.main);
    gsap.to(this.main, { opacity: 1, duration: 0.3 });
    this.main.style.pointerEvents = '';
  }

  show(parent: HTMLElement): void {
    parent.append(this.el);
    this.sizes?.observe(this.el);
    gsap.fromTo(this.el, { opacity: 0 }, { opacity: 1, duration: 0.25 });
  }

  hide(): void {
    this.closeSettings();
    this.sizes?.disconnect();
    this.el.remove();
  }
}
