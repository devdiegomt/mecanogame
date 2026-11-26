import { STACK_CAPACITY } from '../shared/battle.ts';
import {
  RACE_LIKE,
  TEAM_NAMES,
  type BattleResult,
  type KnockoutResult,
  type RaceResult,
  type RatingChange,
  type RelayResult,
  type RoomSnapshot,
  type ScoreResult,
} from '../shared/protocol.ts';
import type { AppContext } from './main.ts';
import { TEAM_COLORS } from './relay.ts';
import { $, MODE_INFO, colorOf, esc, formatPct, formatTime, html } from './ui.ts';

const MEDALS = ['🥇', '🥈', '🥉'];

interface Series {
  color: number;
  samples: number[];
}

/** Pantalla de resultados de cualquier modo, con podio y gráfica. */
export class ResultsView {
  readonly el: HTMLElement;
  private lobbyAt: number | null = null;
  private timer = 0;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    ctx: AppContext,
  ) {
    const mode = room.mode;
    const battle = mode === 'battle';
    const ratings = room.ratings ?? {};
    const myRating = ratings[you];

    let title = 'Resultados';
    let body = '';
    let series: Series[] = [];
    let chartSvg = '';
    let caption = '';

    if (battle) {
      const rows = room.battleResults ?? [];
      const mine = rows.find((r) => r.id === you);
      if (rows.length === 1 && mine) title = `Has aguantado ${formatTime(mine.survivedMs)}`;
      else if (mine?.place === 1) title = '¡Has ganado!';
      body = rows.map((r, i) => battleRow(r, i, r.id === you, ratings[r.id])).join('');
      series = rows.map((r) => ({ color: r.color, samples: r.samples }));
      if (series.some((x) => x.samples.length > 1)) chartSvg = chart(series, { yMax: STACK_CAPACITY + 1, limit: STACK_CAPACITY });
      caption = `Palabras en la columna de cada jugador (límite ${STACK_CAPACITY})`;
    } else if (mode === 'knockout') {
      const rows = room.knockoutResults ?? [];
      const mine = rows.find((r) => r.id === you);
      if (rows.length === 1 && mine) title = `Has superado ${mine.rounds} ronda${mine.rounds === 1 ? '' : 's'}`;
      else if (mine?.place === 1) title = '¡Has ganado!';
      body = rows.map((r, i) => knockoutRow(r, i, r.id === you, ratings[r.id])).join('');
      series = rows.map((r) => ({ color: r.color, samples: r.samples }));
      if (series.some((x) => x.samples.length > 1)) chartSvg = chart(series, { xLabel: (n) => `ronda ${n}`, from1: true });
      caption = 'PPM en cada ronda superada';
    } else if (room.scoreResults) {
      // Juegos nuevos: resultados genéricos con puntuación
      const rows = room.scoreResults;
      const mine = rows.find((r) => r.id === you);
      const firsts = rows.filter((r) => r.place === 1).length;
      if (room.resultTitle) title = room.resultTitle;
      else if (mine?.place === 1 && firsts > 1) title = '¡Empate!';
      else if (mine?.place === 1 && rows.length > 1) title = '¡Has ganado!';
      body = rows.map((r, i) => scoreRow(r, i, r.id === you, ratings[r.id])).join('');
    } else if (mode === 'relay') {
      const rows = room.relayResults ?? [];
      const mine = rows.find((r) => r.id === you);
      if (mine?.rank === 1 && new Set(rows.map((r) => r.team)).size > 1) title = '¡Tu equipo gana!';
      body = relayRows(rows, you, ratings);
    } else {
      const rows = room.results ?? [];
      const mine = rows.find((r) => r.id === you);
      if (mine?.place === 1 && rows.length > 1) title = '¡Has ganado!';
      else if (mode === 'sudden' && mine?.dead) title = '💀 Eliminado';
      body = rows.map((r, i) => raceRow(r, i, r.id === you, room.text?.text.length ?? 1, ratings[r.id])).join('');
      series = rows.map((r) => ({ color: r.color, samples: r.samples }));
      if (series.some((x) => x.samples.length > 1)) chartSvg = chart(series, {});
      caption = 'Velocidad (ppm) a lo largo de la partida';
    }

    this.el = html(`
      <section class="screen results">
        <header class="results-head">
          <h2>${title}</h2>
          <span class="room-tag">${MODE_INFO[room.mode].icon} ${MODE_INFO[room.mode].name} · Sala <b>${esc(room.code)}</b></span>
        </header>
        ${myRating ? ratingBanner(myRating) : ''}
        <ol class="podium ${battle ? 'battle' : ''} ${Object.keys(ratings).length ? 'rated' : ''}">${body}</ol>
        ${chartSvg ? `<figure class="chart">${chartSvg}<figcaption>${caption}</figcaption></figure>` : ''}
        ${(RACE_LIKE.includes(mode) || mode === 'relay') && room.text?.source ? `<p class="source">Texto: <cite>${esc(room.text.source)}</cite></p>` : ''}
        ${
          room.public
            ? `<div class="actions">
                 <button class="btn primary big search-again">Buscar otra partida</button>
                 <button class="btn ghost leave">Salir</button>
               </div>
               <p class="ready-status next-in"></p>`
            : `<div class="actions">
                 <button class="btn primary big ready-btn"></button>
                 <button class="btn other-mode">Elegir otro modo</button>
                 <button class="btn ghost leave">Salir de la sala</button>
               </div>
               <p class="ready-status"></p>`
        }
      </section>`);

    $(this.el, '.leave').addEventListener('click', ctx.leave);
    if (room.public) {
      // Sala pública: se vuelve sola a la sala; o puedes buscar otra
      $(this.el, '.search-again').addEventListener('click', () => ctx.quick(room.queue ?? 'race'));
      this.timer = window.setInterval(() => this.paintNext(), 250);
    } else {
      const readyBtn = $<HTMLButtonElement>(this.el, '.ready-btn');
      readyBtn.addEventListener('click', () => ctx.setReady(readyBtn.dataset.ready !== 'true'));
      // Volver al lobby (con el mismo modo) para elegir otro
      $(this.el, '.other-mode').addEventListener('click', () => ctx.setMode(room.mode));
    }
    this.update(room);
  }

  destroy(): void {
    clearInterval(this.timer);
  }

  private paintNext(): void {
    const el = this.el.querySelector('.next-in');
    if (!el || this.lobbyAt === null) return;
    const s = Math.max(0, Math.ceil((this.lobbyAt - performance.now()) / 1000));
    el.textContent = `Siguiente partida con esta sala en ${s} s`;
  }

  update(room: RoomSnapshot): void {
    if (room.public) {
      if (room.backToLobbyMs !== undefined) this.lobbyAt = performance.now() + room.backToLobbyMs;
      this.paintNext();
      return;
    }
    const me = room.players.find((p) => p.id === this.you);
    const connected = room.players.filter((p) => p.connected);
    const readyCount = connected.filter((p) => p.ready).length;
    const btn = $<HTMLButtonElement>(this.el, '.ready-btn');
    const again = 'Otra partida';
    btn.dataset.ready = String(!!me?.ready);
    btn.textContent = me?.ready ? 'Esperando a los demás… (cancelar)' : connected.length > 1 ? again : 'Otra vez';
    btn.classList.toggle('waiting', !!me?.ready);
    $(this.el, '.ready-status').textContent =
      connected.length > 1 ? `${readyCount} de ${connected.length} listos para la siguiente` : '';
  }
}

function placeLabel(place: number | null): string {
  return place !== null ? (MEDALS[place - 1] ?? `${place}º`) : '—';
}

function ratingBanner(c: RatingChange): string {
  const d = c.after - c.before;
  return `<p class="rating-banner ${d >= 0 ? 'up' : 'down'}">Ranking: <b>${c.after}</b> puntos (${d >= 0 ? '+' : ''}${d})</p>`;
}

function ratingCell(c: RatingChange | undefined): string {
  if (!c) return '';
  const d = c.after - c.before;
  return `<span class="metric rating ${d >= 0 ? 'up' : 'down'}" title="Puntos de ranking">${c.after} <small>${d >= 0 ? '+' : ''}${d}</small></span>`;
}

function raceRow(r: RaceResult, i: number, isMe: boolean, textLen: number, rating?: RatingChange): string {
  const detail =
    r.timeMs !== null
      ? formatTime(r.timeMs)
      : r.dead
        ? `💀 al ${formatPct(r.pos / textLen)}`
        : `${formatPct(r.pos / textLen)} del texto`;
  return `
    <li class="podium-row ${isMe ? 'me' : ''}" style="--c:${colorOf(r.color)}; --i:${i}">
      <span class="place">${placeLabel(r.place)}</span>
      <span class="who"><i class="dot"></i>${esc(r.name)}${isMe ? ' <small>(tú)</small>' : ''}</span>
      <span class="metric"><b>${r.wpm}</b> ppm</span>
      <span class="metric"><b>${formatPct(r.acc)}</b> precisión</span>
      <span class="metric time">${detail}</span>
      ${ratingCell(rating)}
    </li>`;
}

function battleRow(r: BattleResult, i: number, isMe: boolean, rating?: RatingChange): string {
  return `
    <li class="podium-row ${isMe ? 'me' : ''}" style="--c:${colorOf(r.color)}; --i:${i}">
      <span class="place">${placeLabel(r.place)}</span>
      <span class="who"><i class="dot"></i>${esc(r.name)}${isMe ? ' <small>(tú)</small>' : ''}</span>
      <span class="metric"><b>${r.words}</b> palabras</span>
      <span class="metric"><b>${r.wpm}</b> ppm</span>
      <span class="metric"><b>${formatPct(r.acc)}</b> precisión</span>
      <span class="metric" title="Palabras basura enviadas a rivales"><b>${r.attacks}</b> ⚔️</span>
      <span class="metric" title="Mejor combo"><b>×${r.maxCombo}</b> combo</span>
      <span class="metric time">${formatTime(r.survivedMs)}</span>
      ${ratingCell(rating)}
    </li>`;
}

function scoreRow(r: ScoreResult, i: number, isMe: boolean, rating?: RatingChange): string {
  return `
    <li class="podium-row ${isMe ? 'me' : ''}" style="--c:${colorOf(r.color)}; --i:${i}">
      <span class="place">${placeLabel(r.place)}</span>
      <span class="who"><i class="dot"></i>${esc(r.name)}${isMe ? ' <small>(tú)</small>' : ''}${r.extra ? ` <small class="extra">${esc(r.extra)}</small>` : ''}</span>
      <span class="metric"><b>${r.score}</b> ${esc(r.scoreLabel)}</span>
      <span class="metric"><b>${r.wpm}</b> ppm</span>
      <span class="metric"><b>${formatPct(r.acc)}</b> precisión</span>
      ${ratingCell(rating)}
    </li>`;
}

function knockoutRow(r: KnockoutResult, i: number, isMe: boolean, rating?: RatingChange): string {
  return `
    <li class="podium-row ${isMe ? 'me' : ''}" style="--c:${colorOf(r.color)}; --i:${i}">
      <span class="place">${placeLabel(r.place)}</span>
      <span class="who"><i class="dot"></i>${esc(r.name)}${isMe ? ' <small>(tú)</small>' : ''}</span>
      <span class="metric"><b>${r.rounds}</b> ronda${r.rounds === 1 ? '' : 's'}</span>
      <span class="metric"><b>${r.wpm}</b> ppm</span>
      <span class="metric"><b>${formatPct(r.acc)}</b> precisión</span>
      ${ratingCell(rating)}
    </li>`;
}

function relayRows(rows: RelayResult[], you: string, ratings: Record<string, RatingChange>): string {
  const teams = [...new Set(rows.map((r) => r.team))].sort(
    (a, b) => rows.find((r) => r.team === a)!.rank - rows.find((r) => r.team === b)!.rank,
  );
  let i = 0;
  return teams
    .map((team) => {
      const members = rows.filter((r) => r.team === team);
      const head = members[0]!;
      const time = head.teamTimeMs !== null ? formatTime(head.teamTimeMs) : 'sin terminar';
      return (
        `<li class="team-head" style="--c:${TEAM_COLORS[team]}">
           <span class="place">${placeLabel(teams.length > 1 ? head.rank : null)}</span>
           <b>Equipo ${TEAM_NAMES[team]}</b><span class="muted">${time}</span>
         </li>` +
        members
          .map(
            (r) => `
          <li class="podium-row member-row ${r.id === you ? 'me' : ''}" style="--c:${TEAM_COLORS[team]}; --i:${i++}">
            <span class="place"></span>
            <span class="who"><i class="dot" style="background:${colorOf(r.color)}"></i>${esc(r.name)}${r.id === you ? ' <small>(tú)</small>' : ''}</span>
            <span class="metric"><b>${r.chars}</b> letras</span>
            <span class="metric"><b>${r.wpm}</b> ppm</span>
            <span class="metric"><b>${formatPct(r.acc)}</b> precisión</span>
            ${ratingCell(ratings[r.id])}
          </li>`,
          )
          .join('')
      );
    })
    .join('');
}

function chart(
  series: Series[],
  opts: { yMax?: number; limit?: number; xLabel?: (n: number) => string; from1?: boolean },
): string {
  const W = 600;
  const H = 200;
  const pad = { l: 34, r: 10, t: 10, b: 22 };
  const maxLen = Math.max(2, ...series.map((s) => s.samples.length));
  const yMax = opts.yMax ?? Math.ceil(Math.max(20, ...series.flatMap((s) => s.samples)) / 20) * 20;
  const x = (i: number) => pad.l + (i / (maxLen - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - (v / yMax) * (H - pad.t - pad.b);

  const parts: string[] = [];
  const steps = 4;
  for (let k = 0; k <= steps; k++) {
    const v = (yMax / steps) * k;
    parts.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/>`);
    parts.push(`<text x="${pad.l - 6}" y="${y(v) + 4}" class="axis" text-anchor="end">${Math.round(v)}</text>`);
  }
  if (opts.limit !== undefined) {
    parts.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(opts.limit)}" y2="${y(opts.limit)}" class="limit"/>`);
  }
  const lastLabel = opts.xLabel ? opts.xLabel(maxLen) : `${maxLen}s`;
  parts.push(`<text x="${W - pad.r}" y="${H - 4}" class="axis" text-anchor="end">${lastLabel}</text>`);
  if (opts.from1) parts.push(`<text x="${pad.l}" y="${H - 4}" class="axis">${opts.xLabel ? opts.xLabel(1) : '1'}</text>`);

  for (const s of series) {
    if (s.samples.length < 2) continue;
    const pts = s.samples.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    parts.push(
      `<polyline points="${pts}" fill="none" stroke="${colorOf(s.color)}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`,
    );
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfica de la partida">${parts.join('')}</svg>`;
}
