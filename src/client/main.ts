import './style.css';
import {
  ROOM_CODE_LENGTH,
  normalizeRoomCode,
  sanitizeName,
  type GameMode,
  type ProfileCredentials,
  type QueueId,
  type RoomSnapshot,
  type ServerMessage,
} from '../shared/protocol.ts';
import { AnagramView } from './anagram.ts';
import { BattleView } from './battle.ts';
import { BossView } from './boss.ts';
import { ConquestView } from './conquest.ts';
import { DefenseView } from './defense.ts';
import { DictationView } from './dictation.ts';
import { MemoryView } from './memory.ts';
import { ReflexView } from './reflex.ts';
import { homeView } from './home.ts';
import { KnockoutView } from './knockout.ts';
import { lobbyView } from './lobby.ts';
import { Net } from './net.ts';
import { PotatoView } from './potato.ts';
import { RaceView } from './race.ts';
import { rankingView } from './ranking.ts';
import { RelayView } from './relay.ts';
import { ResultsView } from './results.ts';
import { html, storage } from './ui.ts';

export interface View {
  el: HTMLElement;
  update?(room: RoomSnapshot): void;
  destroy?(): void;
}

/** Lo que las pantallas pueden consultar y hacer. */
export interface AppContext {
  readonly name: string;
  readonly you: string | null;
  readonly error: string | null;
  readonly profile: ProfileCredentials | null;
  setName(name: string): void;
  /** Entrar en una sala privada (`null` = crear una nueva). */
  join(code: string | null): void;
  /** Buscar partida pública. */
  quick(queue: QueueId): void;
  leave(): void;
  setReady(ready: boolean): void;
  setMode(mode: GameMode): void;
  navigate(path: string): void;
  fail(error: string): void;
}

const app = document.getElementById('app')!;
const banner = document.getElementById('banner')!;

const state = {
  name: storage.get('mecano:name') ?? '',
  /** Sala en la que estamos (o a la que intentamos entrar). */
  code: null as string | null,
  /** Cola de partidas públicas en la que estamos buscando. */
  quick: null as QueueId | null,
  you: null as string | null,
  room: null as RoomSnapshot | null,
  error: null as string | null,
  view: null as View | null,
  viewKey: '',
};

function loadProfile(): ProfileCredentials | null {
  try {
    const p = JSON.parse(storage.get('mecano:profile') ?? 'null');
    return p && typeof p.id === 'string' && typeof p.secret === 'string' ? p : null;
  } catch {
    return null;
  }
}

const net = new Net(onMessage, onOpen, (status) => {
  banner.hidden = !(status === 'reconnecting' && state.you);
  banner.textContent = 'Conexión perdida. Reconectando…';
});

function onOpen(): void {
  const playerId = state.code ? (storage.get(`mecano:pid:${state.code}`, true) ?? undefined) : undefined;
  net.send({
    t: 'hello',
    name: state.name,
    room: state.code ?? undefined,
    playerId,
    quick: state.code ? undefined : (state.quick ?? undefined),
    profile: loadProfile() ?? undefined,
  });
}

function onMessage(msg: ServerMessage): void {
  switch (msg.t) {
    case 'joined':
      state.you = msg.you;
      state.code = msg.code;
      state.quick = null;
      state.error = null;
      storage.set(`mecano:pid:${msg.code}`, msg.you, true);
      if (location.hash !== `#${msg.code}` || location.pathname !== '/') history.replaceState(null, '', `/#${msg.code}`);
      return;
    case 'profile':
      storage.set('mecano:profile', JSON.stringify(msg.profile));
      return;
    case 'room':
      state.room = msg.room;
      render();
      return;
    case 'progress':
      if (state.view instanceof RaceView) state.view.setProgress(msg.progress);
      return;
    case 'resync':
      if (state.view instanceof RaceView) state.view.resync(msg.typing);
      return;
    case 'battle':
      if (state.view instanceof BattleView) state.view.setState(msg.state);
      return;
    case 'attack':
      if (state.view instanceof BattleView) state.view.onAttack(msg.from, msg.to, msg.count, msg.canceled);
      return;
    case 'knockout':
      if (state.view instanceof KnockoutView) state.view.setState(msg.state);
      return;
    case 'relay':
      if (state.view instanceof RelayView) state.view.setState(msg.state);
      return;
    case 'conquest':
      if (state.view instanceof ConquestView) state.view.setState(msg.state);
      return;
    case 'anagram':
      if (state.view instanceof AnagramView) state.view.setState(msg.state);
      return;
    case 'potato':
      if (state.view instanceof PotatoView) state.view.setState(msg.state);
      return;
    case 'defense':
      if (state.view instanceof DefenseView) state.view.setState(msg.state);
      return;
    case 'boss':
      if (state.view instanceof BossView) state.view.setState(msg.state);
      return;
    case 'reflex':
      if (state.view instanceof ReflexView) state.view.setState(msg.state);
      return;
    case 'memory':
      if (state.view instanceof MemoryView) state.view.setState(msg.state);
      return;
    case 'dictation':
      if (state.view instanceof DictationView) state.view.setState(msg.state);
      return;
    case 'error': {
      // Si estábamos dentro y la sala ya no existe, el servidor se ha reiniciado
      const lost = msg.code === 'room_not_found' && state.you !== null;
      net.close();
      resetRoom();
      state.error = lost
        ? 'El servidor se ha reiniciado y la partida se ha perdido. Crea otra sala o busca partida.'
        : msg.msg;
      render();
      return;
    }
  }
}

function resetRoom(): void {
  state.you = null;
  state.room = null;
  state.code = null;
  state.quick = null;
  history.replaceState(null, '', '/');
}

// ---------------------------------------------------------------- acciones

function validName(): boolean {
  const name = sanitizeName(state.name);
  if (!name) {
    state.error = 'Escribe un apodo para jugar';
    render();
    return false;
  }
  state.name = name;
  storage.set('mecano:name', name);
  return true;
}

function connectTo(code: string | null, quick: QueueId | null): void {
  if (!validName()) return;
  state.code = code;
  state.quick = quick;
  state.error = null;
  net.connect();
  render();
}

function leave(): void {
  net.send({ t: 'leave' });
  net.close();
  resetRoom();
  render();
}

const ctx: AppContext = {
  get name() {
    return state.name;
  },
  get you() {
    return state.you;
  },
  get error() {
    return state.error;
  },
  get profile() {
    return loadProfile();
  },
  setName: (name) => (state.name = name),
  join: (code) => connectTo(code, null),
  quick: (mode) => {
    if (state.you) leave();
    connectTo(null, mode);
  },
  leave,
  setReady: (ready) => net.send({ t: 'ready', ready }),
  setMode: (mode) => net.send({ t: 'mode', mode }),
  navigate: (path) => {
    history.pushState(null, '', path);
    render();
  },
  fail: (error) => {
    state.error = error;
    render();
  },
};

// ---------------------------------------------------------------- vistas

function render(): void {
  const room = state.room;
  let key: string;
  if (!room || !state.you) {
    if (state.code !== null || state.quick !== null || net.status === 'connecting') key = 'connecting';
    else key = location.pathname === '/ranking' ? 'ranking' : 'home';
  } else if (room.phase === 'lobby') key = room.public ? 'lobby-public' : 'lobby';
  else if (room.phase === 'results') key = 'results';
  else key = room.mode;

  if (key !== state.viewKey || !state.view) {
    state.view?.destroy?.();
    state.viewKey = key;
    state.view = createView(key, room);
    app.replaceChildren(state.view.el);
  } else if (room) {
    state.view.update?.(room);
  }
}

function createView(key: string, room: RoomSnapshot | null): View {
  switch (key) {
    case 'lobby':
    case 'lobby-public':
      return lobbyView(room!, ctx);
    case 'race':
    case 'sudden':
    case 'blind':
    case 'obstacle':
      return new RaceView(room!, state.you!, (k) => net.send({ t: 'keys', k }), leave);
    case 'battle':
      return new BattleView(room!, state.you!, (k, s) => net.send({ t: 'keys', k, s }), leave);
    case 'knockout':
      return new KnockoutView(room!, state.you!, (k, r) => net.send({ t: 'keys', k, r }), leave);
    case 'relay':
      return new RelayView(room!, state.you!, (k, r) => net.send({ t: 'keys', k, r }), leave);
    case 'conquest':
      return new ConquestView(room!, state.you!, (k, s) => net.send({ t: 'keys', k, s }), leave);
    case 'anagram':
      return new AnagramView(room!, state.you!, (k, s) => net.send({ t: 'keys', k, s }), leave);
    case 'potato':
      return new PotatoView(room!, state.you!, (k, r) => net.send({ t: 'keys', k, r }), leave);
    case 'defense':
      return new DefenseView(room!, state.you!, (k, s) => net.send({ t: 'keys', k, s }), leave);
    case 'boss':
      return new BossView(room!, state.you!, (k, s) => net.send({ t: 'keys', k, s }), leave);
    case 'reflex':
      return new ReflexView(room!, state.you!, (k, s) => net.send({ t: 'keys', k, s }), leave);
    case 'memory':
      return new MemoryView(room!, state.you!, (k) => net.send({ t: 'keys', k }), leave);
    case 'dictation':
      return new DictationView(room!, state.you!, (k) => net.send({ t: 'keys', k }), leave);
    case 'results':
      return new ResultsView(room!, state.you!, ctx);
    case 'ranking':
      return rankingView(ctx);
    case 'connecting':
      return {
        el: html(
          `<section class="screen center"><p class="muted">${state.quick ? 'Buscando partida…' : 'Conectando…'}</p></section>`,
        ),
      };
    default:
      return homeView(ctx);
  }
}

render();

// Si se abre un enlace de invitación y ya conocemos el apodo, entrar directamente
const initialCode = normalizeRoomCode(location.hash.slice(1));
if (initialCode.length === ROOM_CODE_LENGTH && sanitizeName(state.name)) ctx.join(initialCode);

window.addEventListener('hashchange', () => {
  if (!state.you) render();
});
window.addEventListener('popstate', () => {
  if (!state.you) render();
});
