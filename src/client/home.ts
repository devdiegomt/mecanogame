import {
  GAME_MODES,
  MAX_NAME_LENGTH,
  QUEUES,
  ROOM_CODE_LENGTH,
  normalizeRoomCode,
  type GameMode,
  type ModeStats,
  type QueueId,
} from '../shared/protocol.ts';
import type { AppContext, View } from './main.ts';
import { $, MODE_INFO, QUEUE_INFO, esc, html } from './ui.ts';

/** Pantalla de inicio: apodo, jugar online, salas privadas y ranking. */
export function homeView(ctx: AppContext): View {
  const hashCode = normalizeRoomCode(location.hash.slice(1));

  const el = html(`
    <section class="screen home">
      <div class="hero">
        <h1>Meca<span>no</span>game</h1>
        <p class="tagline">Mecanografía multijugador en tiempo real</p>
      </div>
      <form class="card join-form" autocomplete="off">
        <label class="field">
          <span>Tu apodo</span>
          <input name="name" maxlength="${MAX_NAME_LENGTH}" placeholder="Por ejemplo, Teclitas" value="${esc(ctx.name)}" required />
        </label>
        ${
          hashCode
            ? `<button class="btn primary big" type="submit" data-action="join">Entrar en la sala ${esc(hashCode)}</button>
               <button class="btn ghost" type="button" data-action="create">o crear una sala nueva</button>`
            : `<div class="section-label">🌐 Jugar online con quien esté conectado</div>
               <div class="quick-row">
                 ${QUEUES.map(
                   (q) => `<button class="btn primary quick" type="button" data-action="quick" data-mode="${q}"
                       ${q === 'mix' ? 'title="Cada partida, un modo distinto"' : ''}>
                        <span>${QUEUE_INFO[q].icon} ${QUEUE_INFO[q].name}</span>
                        <small class="waiting" data-waiting="${q}"></small>
                      </button>`,
                 ).join('')}
               </div>
               <div class="divider"><span>o con tus amigos</span></div>
               <button class="btn" type="button" data-action="create">Crear sala privada</button>
               <div class="code-row">
                 <input name="code" class="code-input" maxlength="${ROOM_CODE_LENGTH}" placeholder="ABCD" aria-label="Código de sala" />
                 <button class="btn" type="button" data-action="join">Unirse</button>
               </div>`
        }
        <p class="error" role="alert">${ctx.error ? esc(ctx.error) : ''}</p>
      </form>
      <div class="home-footer">
        <a href="/ranking" class="btn ghost ranking-link">🏆 Ver ranking</a>
        <p class="my-level muted"></p>
      </div>
    </section>`);

  const form = $<HTMLFormElement>(el, 'form');
  const nameInput = $<HTMLInputElement>(el, 'input[name=name]');
  const codeInput = el.querySelector<HTMLInputElement>('input[name=code]');
  nameInput.addEventListener('input', () => ctx.setName(nameInput.value));
  codeInput?.addEventListener('input', () => (codeInput.value = normalizeRoomCode(codeInput.value)));

  const act = (action: string | undefined, mode?: string) => {
    if (action === 'quick') return ctx.quick(mode as QueueId);
    if (action === 'create') return ctx.join(null);
    const code = hashCode || normalizeRoomCode(codeInput?.value ?? '');
    if (code.length !== ROOM_CODE_LENGTH) return ctx.fail(`El código tiene ${ROOM_CODE_LENGTH} letras`);
    ctx.join(code);
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = e.submitter as HTMLElement | null;
    act(btn?.dataset.action ?? (hashCode ? 'join' : 'create'), btn?.dataset.mode);
  });
  el.querySelectorAll<HTMLButtonElement>('button[type=button]').forEach((b) =>
    b.addEventListener('click', () => act(b.dataset.action, b.dataset.mode)),
  );
  codeInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      act('join');
    }
  });
  $(el, '.ranking-link').addEventListener('click', (e) => {
    e.preventDefault();
    ctx.navigate('/ranking');
  });

  // Cuánta gente está esperando partida, y mi nivel
  const loadWaiting = async () => {
    try {
      const res = await fetch('/api/lobby');
      const { waiting } = (await res.json()) as { waiting: Record<QueueId, number> };
      for (const m of QUEUES) {
        const tag = el.querySelector(`[data-waiting=${m}]`);
        if (tag) tag.textContent = waiting[m] > 0 ? `${waiting[m]} esperando` : '';
      }
    } catch {
      /* sin datos: no pasa nada */
    }
  };
  void loadWaiting();
  const waitingTimer = window.setInterval(loadWaiting, 5000);

  const profile = ctx.profile;
  if (profile) {
    fetch(`/api/profile/${encodeURIComponent(profile.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((p: { modes: Partial<Record<GameMode, ModeStats>> } | null) => {
        if (!p) return;
        const parts = GAME_MODES.filter((m) => p.modes[m]).map((m) => `${MODE_INFO[m].icon} ${p.modes[m]!.rating}`);
        if (parts.length) $(el, '.my-level').textContent = `Tu nivel: ${parts.join(' · ')}`;
      })
      .catch(() => {});
  }

  queueMicrotask(() => (ctx.name ? (codeInput ?? nameInput) : nameInput).focus());
  return { el, destroy: () => clearInterval(waitingTimer) };
}
