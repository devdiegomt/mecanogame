import './style.css';
import {
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  ROOM_CODE_LENGTH,
  normalizeRoomCode,
  sanitizeName,
  type GameMode,
  type RoomSnapshot,
  type ServerMessage,
} from '../shared/protocol.ts';
import { BattleView } from './battle.ts';
import { Net } from './net.ts';
import { RaceView } from './race.ts';
import { ResultsView } from './results.ts';
import { $, MODE_INFO, colorOf, esc, html, storage } from './ui.ts';

interface View {
  el: HTMLElement;
  update?(room: RoomSnapshot): void;
  destroy?(): void;
}

const app = document.getElementById('app')!;
const banner = document.getElementById('banner')!;

const state = {
  name: storage.get('mecano:name') ?? '',
  /** Sala en la que estamos (o a la que intentamos entrar). */
  code: null as string | null,
  you: null as string | null,
  room: null as RoomSnapshot | null,
  error: null as string | null,
  view: null as View | null,
  viewKey: '',
};

const net = new Net(onMessage, onOpen, (status) => {
  banner.hidden = !(status === 'reconnecting' && state.you);
  banner.textContent = 'Conexión perdida. Reconectando…';
});

function onOpen(): void {
  const playerId = state.code ? storage.get(`mecano:pid:${state.code}`, true) ?? undefined : undefined;
  net.send({ t: 'hello', name: state.name, room: state.code ?? undefined, playerId });
}

function onMessage(msg: ServerMessage): void {
  switch (msg.t) {
    case 'joined':
      state.you = msg.you;
      state.code = msg.code;
      state.error = null;
      storage.set(`mecano:pid:${msg.code}`, msg.you, true);
      if (location.hash !== `#${msg.code}`) history.replaceState(null, '', `#${msg.code}`);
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
    case 'error':
      net.close();
      state.error = msg.msg;
      state.you = null;
      state.room = null;
      state.code = null;
      history.replaceState(null, '', location.pathname);
      render();
      return;
  }
}

// ---------------------------------------------------------------- acciones

function join(code: string | null): void {
  const name = sanitizeName(state.name);
  if (!name) {
    state.error = 'Escribe un apodo para jugar';
    render();
    return;
  }
  state.name = name;
  storage.set('mecano:name', name);
  state.code = code;
  state.error = null;
  net.connect();
  render();
}

function leave(): void {
  net.send({ t: 'leave' });
  net.close();
  state.you = null;
  state.room = null;
  state.code = null;
  history.replaceState(null, '', location.pathname);
  render();
}

function setReady(ready: boolean): void {
  net.send({ t: 'ready', ready });
}

function setMode(mode: GameMode): void {
  net.send({ t: 'mode', mode });
}

// ---------------------------------------------------------------- vistas

function render(): void {
  const room = state.room;
  let key: string;
  if (!room || !state.you) key = state.code !== null || net.status === 'connecting' ? 'connecting' : 'home';
  else if (room.phase === 'lobby') key = 'lobby';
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
      return lobbyView(room!);
    case 'race':
      return new RaceView(room!, state.you!, (k) => net.send({ t: 'keys', k }), leave);
    case 'battle':
      return new BattleView(room!, state.you!, (k, s) => net.send({ t: 'keys', k, s }), leave);
    case 'results':
      return new ResultsView(room!, state.you!, setReady, setMode, leave);
    case 'connecting':
      return { el: html(`<section class="screen center"><p class="muted">Conectando…</p></section>`) };
    default:
      return homeView();
  }
}

function homeView(): View {
  const hashCode = normalizeRoomCode(location.hash.slice(1));
  const el = html(`
    <section class="screen home">
      <div class="hero">
        <h1>Meca<span>no</span>game</h1>
        <p class="tagline">Carreras de mecanografía en tiempo real con tus amigos</p>
      </div>
      <form class="card join-form" autocomplete="off">
        <label class="field">
          <span>Tu apodo</span>
          <input name="name" maxlength="${MAX_NAME_LENGTH}" placeholder="Por ejemplo, Teclitas" value="${esc(state.name)}" required />
        </label>
        ${
          hashCode
            ? `<button class="btn primary big" type="submit" data-action="join">Entrar en la sala ${esc(hashCode)}</button>
               <button class="btn ghost" type="button" data-action="create">o crear una sala nueva</button>`
            : `<button class="btn primary big" type="submit" data-action="create">Crear sala</button>
               <div class="divider"><span>o únete con un código</span></div>
               <div class="code-row">
                 <input name="code" class="code-input" maxlength="${ROOM_CODE_LENGTH}" placeholder="ABCD" aria-label="Código de sala" />
                 <button class="btn" type="button" data-action="join">Unirse</button>
               </div>`
        }
        <p class="error" role="alert">${state.error ? esc(state.error) : ''}</p>
      </form>
      <ul class="how">
        <li><b>1.</b> Crea una sala y comparte el enlace</li>
        <li><b>2.</b> Cuando todos estén listos, ¡a escribir!</li>
        <li><b>3.</b> Gana quien termine primero el texto</li>
      </ul>
    </section>`);

  const form = $<HTMLFormElement>(el, 'form');
  const nameInput = $<HTMLInputElement>(el, 'input[name=name]');
  const codeInput = el.querySelector<HTMLInputElement>('input[name=code]');
  nameInput.addEventListener('input', () => (state.name = nameInput.value));
  codeInput?.addEventListener('input', () => (codeInput.value = normalizeRoomCode(codeInput.value)));

  const act = (action: string | undefined) => {
    if (action === 'create') return join(null);
    const code = hashCode || normalizeRoomCode(codeInput?.value ?? '');
    if (code.length !== ROOM_CODE_LENGTH) {
      state.error = `El código tiene ${ROOM_CODE_LENGTH} letras`;
      render();
      return;
    }
    join(code);
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    act((e.submitter as HTMLElement | null)?.dataset.action ?? (hashCode ? 'join' : 'create'));
  });
  el.querySelectorAll<HTMLButtonElement>('button[type=button]').forEach((b) =>
    b.addEventListener('click', () => act(b.dataset.action)),
  );
  codeInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      act('join');
    }
  });

  queueMicrotask(() => (state.name ? (codeInput ?? nameInput) : nameInput).focus());
  return { el };
}

function lobbyView(room: RoomSnapshot): View {
  const link = `${location.origin}${location.pathname}#${room.code}`;
  const el = html(`
    <section class="screen lobby">
      <div class="card code-card">
        <span class="label">Código de sala</span>
        <div class="code">${esc(room.code)}</div>
        <button class="btn small copy">Copiar enlace de invitación</button>
      </div>
      <div class="modes" role="radiogroup" aria-label="Modo de juego">
        ${(['race', 'battle'] as GameMode[])
          .map(
            (m) => `<button class="mode-card" role="radio" data-mode="${m}">
              <span class="mode-icon" aria-hidden="true">${MODE_INFO[m].icon}</span>
              <b>${MODE_INFO[m].name}</b>
              <span>${MODE_INFO[m].desc}</span>
            </button>`,
          )
          .join('')}
      </div>
      <div class="card">
        <h2 class="players-title">Jugadores <span class="count"></span></h2>
        <ul class="players"></ul>
      </div>
      <button class="btn primary big ready-btn"></button>
      <p class="hint muted"></p>
      <button class="btn ghost leave">Salir de la sala</button>
    </section>`);

  const copyBtn = $<HTMLButtonElement>(el, '.copy');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link);
      copyBtn.textContent = '¡Enlace copiado!';
    } catch {
      prompt('Copia este enlace:', link);
    }
    setTimeout(() => (copyBtn.textContent = 'Copiar enlace de invitación'), 2000);
  });
  const readyBtn = $<HTMLButtonElement>(el, '.ready-btn');
  readyBtn.addEventListener('click', () => setReady(readyBtn.dataset.ready !== 'true'));
  $(el, '.leave').addEventListener('click', leave);
  el.querySelectorAll<HTMLButtonElement>('.mode-card').forEach((b) =>
    b.addEventListener('click', () => setMode(b.dataset.mode as GameMode)),
  );

  const update = (r: RoomSnapshot) => {
    el.querySelectorAll<HTMLButtonElement>('.mode-card').forEach((b) => {
      const selected = b.dataset.mode === r.mode;
      b.classList.toggle('selected', selected);
      b.setAttribute('aria-checked', String(selected));
    });
    const me = r.players.find((p) => p.id === state.you);
    const connected = r.players.filter((p) => p.connected);
    const alone = connected.length <= 1;
    $(el, '.count').textContent = `${r.players.length}/${MAX_PLAYERS}`;
    $(el, '.players').innerHTML = r.players
      .map(
        (p) => `
        <li class="player ${p.ready ? 'ready' : ''} ${p.connected ? '' : 'offline'}" style="--c:${colorOf(p.color)}">
          <i class="dot"></i>
          <span class="pname">${esc(p.name)}${p.id === state.you ? ' <small>(tú)</small>' : ''}</span>
          <span class="pstate">${!p.connected ? 'desconectado' : p.ready ? '✓ Listo' : 'esperando'}</span>
        </li>`,
      )
      .join('');
    readyBtn.dataset.ready = String(!!me?.ready);
    readyBtn.textContent = alone ? 'Practicar solo' : me?.ready ? 'Cancelar' : '¡Estoy listo!';
    readyBtn.classList.toggle('waiting', !!me?.ready);
    $(el, '.hint').textContent = alone
      ? 'Comparte el enlace con tus amigos, o practica mientras llegan.'
      : `La ${r.mode === 'battle' ? 'batalla' : 'carrera'} empieza cuando todos estén listos.`;
  };
  update(room);
  return { el, update };
}

render();

// Si se abre un enlace de invitación y ya conocemos el apodo, entrar directamente
const initialCode = normalizeRoomCode(location.hash.slice(1));
if (initialCode.length === ROOM_CODE_LENGTH && sanitizeName(state.name)) join(initialCode);

window.addEventListener('hashchange', () => {
  if (!state.you) render();
});
