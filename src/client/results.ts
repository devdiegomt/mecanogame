import { STACK_CAPACITY } from '../shared/battle.ts';
import type { BattleResult, GameMode, RaceResult, RoomSnapshot } from '../shared/protocol.ts';
import { $, MODE_INFO, colorOf, esc, formatPct, formatTime, html } from './ui.ts';

const MEDALS = ['🥇', '🥈', '🥉'];

interface Series {
  color: number;
  samples: number[];
}

/** Pantalla de resultados (Carrera o Batalla) con podio y gráfica. */
export class ResultsView {
  readonly el: HTMLElement;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    onReady: (ready: boolean) => void,
    onMode: (mode: GameMode) => void,
    onLeave: () => void,
  ) {
    const battle = room.mode === 'battle';
    const rows = battle ? (room.battleResults ?? []) : (room.results ?? []);
    const solo = rows.length === 1;
    const mine = rows.find((r) => r.id === you);
    const otherMode: GameMode = battle ? 'race' : 'battle';

    let title = 'Resultados';
    if (battle && solo && mine) title = `Has aguantado ${formatTime((mine as BattleResult).survivedMs)}`;
    else if (mine?.place === 1 && !solo) title = '¡Has ganado!';

    const body = battle
      ? (rows as BattleResult[]).map((r, i) => battleRow(r, i, r.id === you)).join('')
      : (rows as RaceResult[]).map((r, i) => raceRow(r, i, r.id === you, room.text?.text.length ?? 1)).join('');

    const series: Series[] = rows.map((r) => ({ color: r.color, samples: r.samples }));
    const chartSvg = series.some((s) => s.samples.length > 1)
      ? battle
        ? chart(series, { yMax: STACK_CAPACITY + 1, limit: STACK_CAPACITY })
        : chart(series, {})
      : '';
    const caption = battle
      ? `Palabras en la columna de cada jugador (límite ${STACK_CAPACITY})`
      : 'Velocidad (ppm) a lo largo de la carrera';

    this.el = html(`
      <section class="screen results">
        <header class="results-head">
          <h2>${title}</h2>
          <span class="room-tag">${MODE_INFO[room.mode].icon} ${MODE_INFO[room.mode].name} · Sala <b>${esc(room.code)}</b></span>
        </header>
        <ol class="podium ${battle ? 'battle' : ''}">${body}</ol>
        ${chartSvg ? `<figure class="chart">${chartSvg}<figcaption>${caption}</figcaption></figure>` : ''}
        ${!battle && room.text?.source ? `<p class="source">Texto: <cite>${esc(room.text.source)}</cite></p>` : ''}
        <div class="actions">
          <button class="btn primary big ready-btn"></button>
          <button class="btn other-mode">Cambiar a ${MODE_INFO[otherMode].icon} ${MODE_INFO[otherMode].name}</button>
          <button class="btn ghost leave">Salir de la sala</button>
        </div>
        <p class="ready-status"></p>
      </section>`);

    const readyBtn = $<HTMLButtonElement>(this.el, '.ready-btn');
    readyBtn.addEventListener('click', () => onReady(readyBtn.dataset.ready !== 'true'));
    $(this.el, '.other-mode').addEventListener('click', () => onMode(otherMode));
    $(this.el, '.leave').addEventListener('click', onLeave);
    this.update(room);
  }

  update(room: RoomSnapshot): void {
    const me = room.players.find((p) => p.id === this.you);
    const connected = room.players.filter((p) => p.connected);
    const readyCount = connected.filter((p) => p.ready).length;
    const btn = $<HTMLButtonElement>(this.el, '.ready-btn');
    const again = room.mode === 'battle' ? 'Otra batalla' : 'Otra carrera';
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

function raceRow(r: RaceResult, i: number, isMe: boolean, textLen: number): string {
  const detail = r.timeMs !== null ? formatTime(r.timeMs) : `${formatPct(r.pos / textLen)} del texto`;
  return `
    <li class="podium-row ${isMe ? 'me' : ''}" style="--c:${colorOf(r.color)}; --i:${i}">
      <span class="place">${placeLabel(r.place)}</span>
      <span class="who"><i class="dot"></i>${esc(r.name)}${isMe ? ' <small>(tú)</small>' : ''}</span>
      <span class="metric"><b>${r.wpm}</b> ppm</span>
      <span class="metric"><b>${formatPct(r.acc)}</b> precisión</span>
      <span class="metric time">${detail}</span>
    </li>`;
}

function battleRow(r: BattleResult, i: number, isMe: boolean): string {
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
    </li>`;
}

function chart(series: Series[], opts: { yMax?: number; limit?: number }): string {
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
  parts.push(`<text x="${W - pad.r}" y="${H - 4}" class="axis" text-anchor="end">${maxLen}s</text>`);

  for (const s of series) {
    if (s.samples.length < 2) continue;
    const pts = s.samples.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    parts.push(
      `<polyline points="${pts}" fill="none" stroke="${colorOf(s.color)}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`,
    );
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfica de la partida">${parts.join('')}</svg>`;
}
