import { GAME, ROOMS, SERVERS_FULL, VERSION_MISMATCH, WEAPONS, encodeAppearance, encodeLoadout, sanitizeAppearance, type BeginMsg, type LobbyMsg, type RoomListing, type WeaponId } from '@dead-hours/shared';
import { h, keepFocus } from './dom';
import { clock } from './HUD';
import { settings } from '../core/Settings';
import { audio } from '../audio/AudioEngine';
import { net } from '../network/Net';
import { NetLink } from '../network/NetLink';
import { BUILD } from '../network/host/build';
import { DeviceHost } from '../network/host/DeviceHost';
import { account } from '../network/Account';
import { ChatBox } from './ChatBox';
import { playerComms } from './PlayerComms';

export interface OnlineCallbacks {
  /** The host started the night. */
  onBegin: (link: NetLink, begin: BeginMsg) => void;
  onClose: () => void;
  /** Play alone instead (offered when the servers are full). */
  onSolo: () => void;
}

type View = 'browse' | 'host' | 'lobby' | 'full';

function joinOptions() {
  const p = settings.value.profile;
  return {
    name: p.name, primary: p.primary, secondary: p.secondary, appearance: encodeAppearance(sanitizeAppearance(p.appearance)), token: account.key, session: account.session ?? undefined, builds: encodeLoadout(account.loadout),
    // A player-hosted game takes only the host's build of the game; the host's place can pass to a browser that can run a night.
    v: BUILD, canHost: DeviceHost.available,
  };
}

/** What a failed join or create means for the player. */
function reason(e: unknown): string {
  if ((e as { code?: unknown } | null)?.code === VERSION_MISMATCH) return 'THAT GAME RUNS ANOTHER BUILD OF DEAD HOURS. REFRESH THIS PAGE AND JOIN AGAIN. IF IT STILL SAYS SO, ITS HOST NEEDS TO REFRESH';
  const m = (e instanceof Error ? e.message : String(e ?? '')).toLowerCase();
  if (m.includes('locked') || m.includes('full')) return 'THAT GAME IS FULL (4 OF 4)';
  if (m.includes('not found') || m.includes('no rooms') || m.includes('invalid') || m.includes('no game')) return 'NO GAME WITH THAT CODE (IT MAY HAVE CLOSED)';
  if (m.includes('expired')) return 'THE GAME TOOK TOO LONG TO LET YOU IN. TRY AGAIN';
  return 'COULD NOT REACH THE GAME SERVER';
}

/**
 * Online play from the main menu: the open games list and join-by-code, hosting a game
 * (public, or private for code only), and the room's lobby where the host starts the night.
 */
export class OnlineMenu {
  readonly el: HTMLElement;
  private readonly body = h('div', { class: 'online' });
  /** What just happened (CONNECTING…, a refused code, CODE COPIED): a status, so a screen reader says it. */
  private readonly status = h('p', { class: 'online-status', role: 'status' });
  private readonly close: HTMLButtonElement;
  private view: View;
  private link: NetLink | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private disposed = false;
  /** Hosting: the night runs on this device, not on the game server (beta). */
  private onDevice = false;
  /** LEAVE pressed once while this browser runs a night for others: the next press within a few seconds leaves. */
  private leaveArmed = 0;
  /** The room's chat panel (kept across lobby redraws) and the speaking lights' refresh. */
  private chatBox: ChatBox | null = null;
  private comms: (() => void)[] = [];
  private commsTimer: ReturnType<typeof setInterval> | null = null;
  /** A voice volume slider is held with the pointer, and the room changed meanwhile (the lobby is owed a redraw). */
  private sliding = false;
  private lobbyDue = false;

  constructor(start: 'browse' | 'host', private readonly cb: OnlineCallbacks, link?: NetLink) {
    this.close = h('button', { class: 'panel-close', onclick: () => { audio.ui('back'); this.back(); } }, 'CLOSE ✕');
    this.el = h('div', { class: 'panel online-panel', role: 'dialog', 'aria-label': 'Online' }, this.close, this.body, this.status);
    this.view = start;
    // The lobby is drawn again on every change in the room, which replaces each control. A change that came while a
    // voice slider was being dragged left the hand on a slider that was gone: the volume stopped following it. The
    // redraw waits for the slider to be let go (or for the pointer to be lost: released elsewhere, the window left).
    this.body.addEventListener('pointerdown', (e) => {
      if (this.sliding || !(e.target instanceof HTMLElement) || !e.target.matches('.vox-vol')) return;
      this.sliding = true;
      const letGo = () => {
        for (const type of ['pointerup', 'pointercancel', 'blur', 'change']) removeEventListener(type, letGo);
        this.sliding = false;
        if (this.lobbyDue && this.view === 'lobby') this.renderLobby();
        this.lobbyDue = false;
      };
      // (On the window: its own blur only, since a control's blur does not bubble up to it.)
      for (const type of ['pointerup', 'pointercancel', 'blur', 'change']) addEventListener(type, letGo);
    });
    if (link) this.attach(link);
    else this.render();
  }

  /** ESC / CLOSE: out of the lobby means out of the room. */
  back(): void {
    if (this.link) {
      // The night runs in this browser: leaving ends it for the others still out there.
      if (this.link.carriesOthers && performance.now() - this.leaveArmed > 6000) {
        this.leaveArmed = performance.now();
        this.say('THE NIGHT RUNS ON THIS DEVICE. LEAVING ENDS IT FOR THE OTHERS. PRESS LEAVE AGAIN TO GO', 'bad');
        return;
      }
      this.dropComms();
      this.link.leave();
      this.link = null;
      this.view = 'browse';
      this.render();
      return;
    }
    this.cb.onClose();
  }

  /** The room link is handed to the game when the night begins (not closed with the menu). */
  release(): NetLink | null {
    const l = this.link;
    this.link = null;
    return l;
  }

  private say(text: string, tone: '' | 'bad' = ''): void {
    this.status.textContent = text;
    this.status.className = `online-status ${tone}`;
  }

  private button(label: string, fn: () => void, cls = 'btn', sound: 'click' | 'back' = 'click'): HTMLButtonElement {
    return h('button', {
      class: cls,
      onmouseenter: () => audio.ui('hover'),
      onclick: () => { audio.ui(sound); fn(); },
    }, label);
  }

  private render(): void {
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    this.close.textContent = this.view === 'lobby' ? 'LEAVE ✕' : 'CLOSE ✕';
    if (this.view === 'browse') this.renderBrowse();
    else if (this.view === 'host') this.renderHost();
    else if (this.view === 'full') this.renderFull();
    else this.renderLobby();
  }

  // ------------------------------------------------------------------ open games and codes

  private renderBrowse(): void {
    const code = h('input', {
      class: 'code-input', type: 'text', maxlength: 6, spellcheck: 'false', placeholder: 'CODE', 'aria-label': 'Join code',
      onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') void this.joinCode(code.value); },
    }) as HTMLInputElement;
    const list = h('div', { class: 'room-list' }, h('p', {}, 'Looking for games…'));
    this.body.replaceChildren(
      h('h2', {}, 'JOIN A GAME'),
      h('h3', {}, 'With a code'),
      h('div', { class: 'code-row' }, code, this.button('JOIN', () => void this.joinCode(code.value), 'btn primary')),
      h('h3', {}, 'Open games'),
      list,
      h('div', { class: 'actions' }, this.button('HOST A GAME INSTEAD', () => { this.view = 'host'; this.say(''); this.render(); })),
    );
    const refresh = async () => {
      try {
        const rooms = await net.api<RoomListing[]>('/api/rooms');
        if (this.disposed || this.view !== 'browse') return;
        // The list is built again every 3 s: focus stays on the same game's button.
        keepFocus(list, () => list.replaceChildren(...(rooms.length ? rooms.map((r) => this.roomRow(r)) : [h('p', {}, 'No open games right now. Host one and send your friends the code.')])));
      } catch {
        if (!this.disposed) list.replaceChildren(h('p', {}, 'The game server can\'t be reached right now.'));
      }
    };
    void refresh();
    this.poll = setInterval(() => void refresh(), 3000);
  }

  private roomRow(r: RoomListing): HTMLElement {
    // A night under way can be joined too: the newcomer drops in at the safehouse.
    const open = r.status !== 'over' && r.players < r.maxPlayers;
    const playing = r.status === 'playing';
    const state = playing ? `PLAYING${r.survived ? `, ${clock(r.survived)}` : ''}` : r.players >= r.maxPlayers ? 'FULL' : 'IN THE LOBBY';
    return h('div', { class: 'room-row', 'data-focus': r.roomId },
      h('div', {}, h('b', {}, r.name.toUpperCase()), h('small', {}, `HOST ${r.host.toUpperCase()}, ${r.players}/${r.maxPlayers}, ${state}${r.hosting === 'player' ? ', HOSTED BY PLAYER' : ''}`)),
      // Only rooms that can be joined get a button.
      open ? this.button(playing ? 'DROP IN' : 'JOIN', () => void this.join(async () => (await net.client()).joinById(r.roomId, joinOptions()))) : h('span', { class: 'room-state' }, r.players >= r.maxPlayers ? 'FULL' : state),
    );
  }

  private async joinCode(raw: string): Promise<void> {
    const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 5) {
      this.say('A JOIN CODE IS 5 LETTERS AND NUMBERS', 'bad');
      return;
    }
    await this.join(async () => {
      // A wrong code is "not found"; a server that can't be reached says so instead.
      const { roomId } = await net.api<{ roomId: string }>(`/api/code/${code}`).catch((e: unknown) => {
        throw (e as { status?: number })?.status === 404 ? new Error('not found') : e;
      });
      return (await net.client()).joinById(roomId, joinOptions());
    });
  }

  // ------------------------------------------------------------------ hosting

  private renderHost(): void {
    const name = settings.value.profile.name;
    const title = h('input', { class: 'code-input wide', type: 'text', maxlength: 32, spellcheck: 'false', value: `${name}'s safehouse`, 'aria-label': 'Game name' }) as HTMLInputElement;
    let hidden = false;
    const seg = h('div', { class: 'seg' });
    const draw = () => keepFocus(seg, () => seg.replaceChildren(
      h('button', { class: hidden ? '' : 'on', 'aria-pressed': String(!hidden), onclick: () => { hidden = false; audio.ui('click'); draw(); } }, 'Public'),
      h('button', { class: hidden ? 'on' : '', 'aria-pressed': String(hidden), onclick: () => { hidden = true; audio.ui('click'); draw(); } }, 'Private'),
    ));
    draw();
    // Where the night runs: on the game server, or (desktop browsers) in this one.
    const can = DeviceHost.available;
    if (!can) this.onDevice = false;
    const where = h('div', { class: 'seg' });
    const about = h('p', {});
    const drawWhere = () => {
      keepFocus(where, () => where.replaceChildren(
        h('button', { class: this.onDevice ? '' : 'on', 'aria-pressed': String(!this.onDevice), onclick: () => { this.onDevice = false; audio.ui('click'); drawWhere(); } }, 'The game server'),
        h('button', { class: this.onDevice ? 'on' : '', 'aria-pressed': String(this.onDevice), onclick: () => { this.onDevice = true; audio.ui('click'); drawWhere(); } }, 'This device (beta)'),
      ));
      about.textContent = this.onDevice
        ? `Up to ${GAME.maxPlayers} survivors. You start the night when everyone is in. The zombies are run by this device, so everyone sees the same night: keep this tab open and in front. If you leave, the night ends for everyone, and what each survivor reached is kept. Runs go on the boards marked HOSTED.`
        : `Up to ${GAME.maxPlayers} survivors. You start the night when everyone is in; the zombies are run by the server, so everyone sees the same night.`;
    };
    drawWhere();
    this.body.replaceChildren(
      h('h2', {}, 'HOST A GAME'),
      h('div', { class: 'row' }, h('label', {}, 'Name'), title),
      h('div', { class: 'row' }, h('label', {}, 'Who can join', h('span', { class: 'hint' }, 'Private games are joined with the code only')), seg),
      ...(can ? [h('div', { class: 'row' }, h('label', {}, 'Where the night runs', h('span', { class: 'hint' }, 'On this device, a game never waits for a free server')), where)] : []),
      about,
      h('div', { class: 'actions' },
        this.button('BACK', () => { this.view = 'browse'; this.say(''); this.render(); }, 'btn', 'back'),
        this.button('CREATE GAME', () => void this.join(async () => (await net.client()).create(this.onDevice ? ROOMS.hosted : ROOMS.survival, { ...joinOptions(), lobbyName: title.value, private: hidden })), 'btn primary'),
      ),
    );
  }

  /** Hosting refused because every game server is at its limit. */
  private renderFull(): void {
    this.body.replaceChildren(
      h('h2', {}, 'SERVERS ARE FULL'),
      h('p', {}, DeviceHost.available
        ? 'Every game server is running as many nights as it can, so a new game can\'t start there right now. You can host the night on this device instead: your friends join with the code as usual.'
        : 'Every game server is running as many nights as it can, so a new game can\'t start right now. Games already running can still be joined with their code, and one opens up as soon as a night ends.'),
      h('div', { class: 'actions' },
        this.button('TRY AGAIN', () => { this.onDevice = false; this.view = 'host'; this.render(); }),
        this.button('JOIN A GAME', () => { this.view = 'browse'; this.render(); }),
        ...(DeviceHost.available
          ? [this.button('PLAY SOLO', () => this.cb.onSolo()), this.button('HOST ON THIS DEVICE', () => { this.onDevice = true; this.view = 'host'; this.render(); }, 'btn primary')]
          : [this.button('PLAY SOLO', () => this.cb.onSolo(), 'btn primary')]),
      ),
    );
  }

  private async join(open: () => Promise<import('colyseus.js').Room>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.say('CONNECTING…');
    try {
      const room = await open();
      if (this.disposed) {
        void room.leave(true);
        return;
      }
      this.say('');
      this.attach(new NetLink(room));
    } catch (e) {
      // The real reason stays in the console for whoever is helping (the line below is the short version).
      console.warn('[dead-hours] could not join the game:', e);
      if ((e as { code?: unknown } | null)?.code === SERVERS_FULL) {
        this.view = 'full';
        this.say('');
        this.render();
      } else this.say(reason(e), 'bad');
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------------ the room's lobby

  private attach(link: NetLink): void {
    this.link = link;
    this.view = 'lobby';
    this.dropComms();
    this.chatBox = new ChatBox(link, 'lobby');
    this.commsTimer = setInterval(() => {
      for (const f of this.comms) f();
    }, 150);
    link.handlers = {
      lobby: () => this.view === 'lobby' && this.renderLobby(),
      begin: (b) => {
        this.dropComms();
        this.link = null;
        this.cb.onBegin(link, b);
      },
      notice: (t) => this.say(t, 'bad'),
      closed: () => {
        if (this.link !== link) return;
        this.dropComms();
        this.link = null;
        this.view = 'browse';
        this.render();
        this.say('DISCONNECTED FROM THE GAME', 'bad');
      },
    };
    this.render();
  }

  private renderLobby(): void {
    const link = this.link;
    if (!link) return;
    if (this.sliding) {
      this.lobbyDue = true;
      return;
    }
    const m: LobbyMsg | null = link.lobby;
    if (!m) {
      this.body.replaceChildren(h('h2', {}, 'JOINING…'));
      return;
    }
    const me = m.players.find((p) => p.id === link.id);
    const codeEl = h('b', { class: 'room-code' }, m.code);
    const copy = this.button('COPY', () => {
      void navigator.clipboard?.writeText(m.code).then(() => this.say('CODE COPIED'), () => this.say('SELECT THE CODE TO COPY IT'));
    });
    this.comms = [];
    const players = m.players.map((p) => {
      const c = playerComms(link, p, () => this.renderLobby());
      this.comms.push(c.refresh);
      return h('div', { class: 'lobby-entry', 'data-focus': p.id },
        h('div', { class: 'lobby-player' },
          h('span', {}, p.name.toUpperCase()),
          h('small', {}, WEAPONS[p.primary as WeaponId]?.model ?? ''),
          p.id === m.host ? h('em', {}, 'HOST') : p.ready ? h('em', { class: 'ok' }, 'READY') : h('em', { class: 'dim' }, 'NOT READY'),
          p.id === link.id ? h('em', { class: 'dim' }, 'YOU') : null,
        ),
        c.el,
      );
    });
    const waiting = m.players.filter((p) => p.id !== m.host && !p.ready).length;
    // A player-hosted game: whose device runs the night, and what that asks of them.
    const hosted = m.hosting === 'player';
    const hostName = m.players.find((p) => p.id === m.host)?.name ?? 'the host';
    const cantHost = hosted && link.isHost && !link.hostingHere;
    // Hosting here: how the night's clock is keeping up on this device, and how it did while the tab was hidden.
    const device = link.hostDevice;
    const clock = device && !cantHost ? h('p', { class: 'lobby-hint host-clock' }, device.clock) : null;
    if (device && clock) device.onTicks = () => { clock.textContent = device.clock; };
    // Back here after falling while the others play on: the next night starts when they are done.
    const underWay = m.status !== 'lobby';
    const draw = () => this.body.replaceChildren(
      h('h2', {}, m.name.toUpperCase()),
      h('div', { class: 'code-box', 'data-focus': 'code' }, h('span', {}, m.private ? 'PRIVATE JOIN CODE' : 'JOIN CODE'), codeEl, copy),
      ...(hosted ? [h('p', { class: 'lobby-hint hosted-by' }, h('b', {}, 'HOSTED BY PLAYER'), link.isHost
        ? cantHost ? ' This device can\'t run a night itself. Leave and host a game on the server instead.' : ' The night runs on this device (beta). Keep this tab open and in front while it plays.'
        : ` The night runs on ${hostName}'s device (beta). If they leave, it ends for everyone.`)] : []),
      ...(clock ? [clock] : []),
      h('h3', {}, `Survivors ${m.players.length}/${GAME.maxPlayers}`),
      h('div', { class: 'lobby-list' }, ...players),
      ...(underWay ? [] : [h('div', { class: 'actions', 'data-focus': 'actions' },
        link.isHost
          ? cantHost ? h('span', { class: 'room-state' }, 'CAN\'T HOST HERE') : this.button(waiting ? `START ANYWAY (${waiting} NOT READY)` : 'START THE NIGHT', () => link.start(), 'btn primary')
          : this.button(me?.ready ? 'NOT READY' : 'READY', () => link.setReady(!me?.ready), 'btn primary'),
      )]),
      h('p', { class: 'lobby-hint' }, underWay
        ? 'The night is still going for the others. The next one starts from here when it ends.'
        : link.isHost ? 'Send your friends the code: they can join now or drop in after the night starts. Everyone plays the survivor and weapons they joined with.' : 'Waiting for the host to start the night.'),
      h('h3', {}, 'Chat'),
      ...(this.chatBox ? [this.chatBox.el] : []),
    );
    // Drawn again on every change in the room (someone joins, readies, a chip is pressed): focus stays on the same
    // player's control, or on the button under the list.
    const chat = this.chatBox;
    keepFocus(this.body, () => (chat ? chat.preserve(draw) : draw()));
  }

  private dropComms(): void {
    this.chatBox?.dispose();
    this.chatBox = null;
    this.comms = [];
    if (this.commsTimer) clearInterval(this.commsTimer);
    this.commsTimer = null;
  }

  dispose(): void {
    this.disposed = true;
    this.dropComms();
    if (this.poll) clearInterval(this.poll);
    this.link?.leave();
    this.link = null;
    this.el.remove();
  }
}
