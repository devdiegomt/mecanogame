import type { RaceResult, RoomSnapshot } from '../shared/protocol.ts';
import { $, colorOf, esc, formatPct, formatTime, html } from './ui.ts';

const MEDALS = ['🥇', '🥈', '🥉'];

/** Pantalla de resultados con podio y gráfica de velocidad. */
export class ResultsView {
  readonly el: HTMLElement;

  constructor(
    room: RoomSnapshot,
    private readonly you: string,
    onReady: (ready: boolean) => void,
    onLeave: () => void,
  ) {
    const results = room.results ?? [];
    const textLen = room.text?.text.length ?? 1;
    const mine = results.find((r) => r.id === you);

    this.el = html(`
      <section class="screen results">
        <header class="results-head">
          <h2>${mine?.place === 1 ? '¡Has ganado!' : 'Resultados'}</h2>
          <span class="room-tag">Sala <b>${esc(room.code)}</b></span>
        </header>
        <ol class="podium">
          ${results.map((r, i) => row(r, i, r.id === you, textLen)).join('')}
        </ol>
        ${results.some((r) => r.samples.length > 1) ? `<figure class="chart">${chart(results)}<figcaption>Velocidad (ppm) a lo largo de la carrera</figcaption></figure>` : ''}
        ${room.text?.source ? `<p class="source">Texto: <cite>${esc(room.text.source)}</cite></p>` : ''}
        <div class="actions">
          <button class="btn primary big ready-btn"></button>
          <button class="btn ghost leave">Salir de la sala</button>
        </div>
        <p class="ready-status"></p>
      </section>`);

    const readyBtn = $<HTMLButtonElement>(this.el, '.ready-btn');
    readyBtn.addEventListener('click', () => onReady(readyBtn.dataset.ready !== 'true'));
    $(this.el, '.leave').addEventListener('click', onLeave);
    this.update(room);
  }

  update(room: RoomSnapshot): void {
    const me = room.players.find((p) => p.id === this.you);
    const connected = room.players.filter((p) => p.connected);
    const readyCount = connected.filter((p) => p.ready).length;
    const btn = $<HTMLButtonElement>(this.el, '.ready-btn');
    btn.dataset.ready = String(!!me?.ready);
    btn.textContent = me?.ready ? 'Esperando a los demás… (cancelar)' : connected.length > 1 ? 'Otra carrera' : 'Otra vez';
    btn.classList.toggle('waiting', !!me?.ready);
    $(this.el, '.ready-status').textContent =
      connected.length > 1 ? `${readyCount} de ${connected.length} listos para la siguiente` : '';
  }
}

function row(r: RaceResult, i: number, isMe: boolean, textLen: number): string {
  const placeLabel = r.place !== null ? (MEDALS[r.place - 1] ?? `${r.place}º`) : '—';
  const detail = r.timeMs !== null ? formatTime(r.timeMs) : `${formatPct(r.pos / textLen)} del texto`;
  return `
    <li class="podium-row ${isMe ? 'me' : ''}" style="--c:${colorOf(r.color)}; --i:${i}">
      <span class="place">${placeLabel}</span>
      <span class="who"><i class="dot"></i>${esc(r.name)}${isMe ? ' <small>(tú)</small>' : ''}</span>
      <span class="metric"><b>${r.wpm}</b> ppm</span>
      <span class="metric"><b>${formatPct(r.acc)}</b> precisión</span>
      <span class="metric time">${detail}</span>
    </li>`;
}

function chart(results: RaceResult[]): string {
  const W = 600;
  const H = 200;
  const pad = { l: 34, r: 10, t: 10, b: 22 };
  const maxLen = Math.max(2, ...results.map((r) => r.samples.length));
  const maxWpm = Math.max(20, ...results.flatMap((r) => r.samples));
  const yMax = Math.ceil(maxWpm / 20) * 20;
  const x = (i: number) => pad.l + (i / (maxLen - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - (v / yMax) * (H - pad.t - pad.b);

  const grid: string[] = [];
  for (let v = 0; v <= yMax; v += yMax / 4) {
    grid.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/>`);
    grid.push(`<text x="${pad.l - 6}" y="${y(v) + 4}" class="axis" text-anchor="end">${Math.round(v)}</text>`);
  }
  grid.push(`<text x="${W - pad.r}" y="${H - 4}" class="axis" text-anchor="end">${maxLen}s</text>`);
  grid.push(`<text x="${pad.l}" y="${H - 4}" class="axis">0s</text>`);

  const lines = results
    .filter((r) => r.samples.length > 1)
    .map((r) => {
      const pts = r.samples.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      return `<polyline points="${pts}" fill="none" stroke="${colorOf(r.color)}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    });

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfica de velocidad">${grid.join('')}${lines.join('')}</svg>`;
}
