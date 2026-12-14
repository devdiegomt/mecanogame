import { COOP_MODES, GAME_MODES, type GameMode, type LeaderboardEntry } from '../shared/protocol.ts';
import type { AppContext, View } from './main.ts';
import { $, MODE_INFO, esc, html, storage } from './ui.ts';

const MEDALS = ['🥇', '🥈', '🥉'];

/** Clasificación por modo. */
export function rankingView(ctx: AppContext): View {
  const modes = GAME_MODES;
  const saved = storage.get('mecano:rankmode') as GameMode | null;
  let mode: GameMode = saved && modes.includes(saved) ? saved : 'race';
  const myId = ctx.profile?.id ?? null;

  const el = html(`
    <section class="screen ranking">
      <header class="ranking-head">
        <a href="/" class="btn ghost small back">← Volver</a>
        <h2>🏆 Ranking</h2>
      </header>
      <div class="tabs" role="tablist">
        ${modes.map((m) => `<button class="tab" role="tab" data-mode="${m}">${MODE_INFO[m].icon} ${MODE_INFO[m].name}</button>`).join('')}
      </div>
      <div class="card table-card"><div class="table-body"><p class="muted center-text">Cargando…</p></div></div>
      <p class="hint muted">Puntuación Elo: empiezas con 1000 y sube o baja según contra quién ganes o pierdas.
        Cuentan las partidas con 2 o más jugadores. Tu perfil se guarda en este navegador.
        En este servidor gratuito el ranking se reinicia cuando el servidor se duerme.</p>
    </section>`);

  $(el, '.back').addEventListener('click', (e) => {
    e.preventDefault();
    ctx.navigate('/');
  });

  const load = async () => {
    el.querySelectorAll<HTMLButtonElement>('.tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.mode === mode);
      t.setAttribute('aria-selected', String(t.dataset.mode === mode));
    });
    const body = $(el, '.table-body');
    try {
      const res = await fetch(`/api/leaderboard?mode=${mode}`);
      const { entries } = (await res.json()) as { entries: LeaderboardEntry[] };
      const coop = COOP_MODES.includes(mode);
      if (entries.length === 0) {
        body.innerHTML = '<p class="muted center-text">Todavía no hay nadie. ¡Juega una partida online y estrena el ranking!</p>';
        return;
      }
      body.innerHTML = `
        <table class="board">
          <thead><tr><th>#</th><th>Jugador</th><th>${coop ? 'Mejor oleada' : 'Puntos'}</th><th>Partidas</th><th>${coop ? '' : 'Victorias'}</th><th>Mejor PPM</th></tr></thead>
          <tbody>
            ${entries
              .map(
                (e, i) => `<tr class="${e.id === myId ? 'me' : ''}">
                  <td class="pos">${MEDALS[i] ?? i + 1}</td>
                  <td class="name">${esc(e.name)}${e.id === myId ? ' <small>(tú)</small>' : ''}</td>
                  <td class="num"><b>${e.rating}</b></td>
                  <td class="num">${e.games}</td>
                  <td class="num">${coop ? '' : e.wins}</td>
                  <td class="num">${e.bestWpm}</td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>`;
    } catch {
      body.innerHTML = '<p class="error center-text">No se pudo cargar el ranking.</p>';
    }
  };

  el.querySelectorAll<HTMLButtonElement>('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      mode = t.dataset.mode as GameMode;
      storage.set('mecano:rankmode', mode);
      void load();
    }),
  );
  void load();
  return { el };
}
