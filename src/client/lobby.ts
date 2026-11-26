import { GAME_MODES, MAX_PLAYERS, type GameMode, type RoomSnapshot } from '../shared/protocol.ts';
import type { AppContext, View } from './main.ts';
import { $, MODE_INFO, colorOf, esc, html } from './ui.ts';

function playersHtml(room: RoomSnapshot, you: string | null, showReady: boolean): string {
  return room.players
    .map(
      (p) => `
      <li class="player ${showReady && p.ready ? 'ready' : ''} ${p.connected ? '' : 'offline'}" style="--c:${colorOf(p.color)}">
        <i class="dot"></i>
        <span class="pname">${esc(p.name)}${p.id === you ? ' <small>(tú)</small>' : ''}</span>
        <span class="pstate">${!p.connected ? 'desconectado' : showReady ? (p.ready ? '✓ Listo' : 'esperando') : ''}</span>
      </li>`,
    )
    .join('');
}

export function lobbyView(room: RoomSnapshot, ctx: AppContext): View {
  return room.public ? publicLobby(room, ctx) : privateLobby(room, ctx);
}

/** Sala pública: sin "listo", la partida empieza sola cuando hay gente. */
function publicLobby(room: RoomSnapshot, ctx: AppContext): View {
  const el = html(`
    <section class="screen lobby">
      <div class="card public-card">
        <span class="label">🌐 Partida pública${room.queue === 'mix' ? ' · 🎲 Variado' : ''}</span>
        <h2 class="public-mode"></h2>
        <p class="muted public-desc"></p>
        <div class="public-status"></div>
      </div>
      <div class="card">
        <h2 class="players-title">Jugadores <span class="count"></span></h2>
        <ul class="players"></ul>
      </div>
      <p class="hint muted">Las partidas cuentan para el ranking.</p>
      <button class="btn ghost leave">Salir</button>
    </section>`);
  $(el, '.leave').addEventListener('click', ctx.leave);

  const status = $(el, '.public-status');
  let startAt: number | null = null;
  let waitingAlone = true;
  const paint = () => {
    if (waitingAlone || startAt === null) {
      status.innerHTML = '<span class="searching">Buscando rivales<span class="dots"></span></span>';
      return;
    }
    const s = Math.max(0, Math.ceil((startAt - performance.now()) / 1000));
    status.innerHTML = `Empieza en <b>${s}</b> s`;
  };
  const timer = window.setInterval(paint, 250);

  const update = (r: RoomSnapshot) => {
    const info = MODE_INFO[r.mode];
    $(el, '.public-mode').textContent = `${info.icon} ${info.name}`;
    $(el, '.public-desc').textContent = info.desc;
    $(el, '.count').textContent = `${r.players.length}/${MAX_PLAYERS}`;
    $(el, '.players').innerHTML = playersHtml(r, ctx.you, false);
    waitingAlone = r.players.filter((p) => p.connected).length < 2;
    startAt = r.autoStartMs !== undefined ? performance.now() + r.autoStartMs : null;
    paint();
  };
  update(room);
  return { el, update, destroy: () => clearInterval(timer) };
}

function privateLobby(room: RoomSnapshot, ctx: AppContext): View {
  const link = `${location.origin}/#${room.code}`;
  const el = html(`
    <section class="screen lobby">
      <div class="card code-card">
        <span class="label">Código de sala</span>
        <div class="code">${esc(room.code)}</div>
        <button class="btn small copy">Copiar enlace de invitación</button>
      </div>
      <div class="modes" role="radiogroup" aria-label="Modo de juego">
        ${GAME_MODES.map(
          (m) => `<button class="mode-card" role="radio" data-mode="${m}">
              <span class="mode-icon" aria-hidden="true">${MODE_INFO[m].icon}</span>
              <b>${MODE_INFO[m].name}${MODE_INFO[m].hint ? ` <small>· ${MODE_INFO[m].hint}</small>` : ''}</b>
              <span>${MODE_INFO[m].desc}</span>
            </button>`,
        ).join('')}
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
  readyBtn.addEventListener('click', () => ctx.setReady(readyBtn.dataset.ready !== 'true'));
  $(el, '.leave').addEventListener('click', ctx.leave);
  el.querySelectorAll<HTMLButtonElement>('.mode-card').forEach((b) =>
    b.addEventListener('click', () => ctx.setMode(b.dataset.mode as GameMode)),
  );

  const update = (r: RoomSnapshot) => {
    el.querySelectorAll<HTMLButtonElement>('.mode-card').forEach((b) => {
      const selected = b.dataset.mode === r.mode;
      b.classList.toggle('selected', selected);
      b.setAttribute('aria-checked', String(selected));
    });
    const me = r.players.find((p) => p.id === ctx.you);
    const alone = r.players.filter((p) => p.connected).length <= 1;
    $(el, '.count').textContent = `${r.players.length}/${MAX_PLAYERS}`;
    $(el, '.players').innerHTML = playersHtml(r, ctx.you, true);
    readyBtn.dataset.ready = String(!!me?.ready);
    readyBtn.textContent = alone ? 'Practicar solo' : me?.ready ? 'Cancelar' : '¡Estoy listo!';
    readyBtn.classList.toggle('waiting', !!me?.ready);
    $(el, '.hint').textContent = alone
      ? 'Comparte el enlace con tus amigos, o practica mientras llegan.'
      : `${MODE_INFO[r.mode].icon} ${MODE_INFO[r.mode].name}: empieza cuando todos estén listos.`;
  };
  update(room);
  return { el, update };
}
