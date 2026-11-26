import { correctPrefix } from '../shared/typing.ts';
import { attachTypingInput } from './input.ts';
import { $, carSvg, colorOf, esc, html } from './ui.ts';

/** Palabras por tramo en el modo A ciegas. */
export const BLIND_CHUNK_WORDS = 3;

/** Tramos de `BLIND_CHUNK_WORDS` palabras: [inicio, fin) con el espacio final incluido. */
export function blindChunks(text: string): [number, number][] {
  const chunks: [number, number][] = [];
  let start = 0;
  let words = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ' ' && ++words === BLIND_CHUNK_WORDS) {
      chunks.push([start, i + 1]);
      start = i + 1;
      words = 0;
    }
  }
  if (start < text.length) chunks.push([start, text.length]);
  return chunks;
}

export interface TextRenderOptions {
  /** A ciegas: ocultar el resto del tramo que se está escribiendo. */
  blind?: [number, number][];
  /** Sin cursor (para mirar a otros). */
  noCaret?: boolean;
}

/**
 * HTML del texto con lo escrito resaltado: correcto, errores, cursor,
 * palabra actual y resto.
 */
export function renderTypingHtml(text: string, typed: string, opts: TextRenderOptions = {}): string {
  const cp = correctPrefix(text, typed);
  const errEnd = typed.length;

  // A ciegas: el tramo que se está escribiendo se oculta en cuanto se empieza
  let hideTo = -1;
  if (opts.blind) {
    const chunk = opts.blind.find(([s, e]) => cp >= s && cp < e);
    if (chunk && errEnd > chunk[0]) hideTo = chunk[1];
  }

  const masked = (s: string) => esc(s).replace(/[^\s]/g, '·');
  const errChars = [...text.slice(cp, errEnd)]
    .map((c) => {
      const shown = hideTo > 0 ? '•' : esc(c);
      return `<span class="err${c === ' ' ? ' sp' : ''}">${shown}</span>`;
    })
    .join('');
  const caret = cp === text.length || opts.noCaret ? '' : '<span class="caret"></span>';

  if (hideTo > 0) {
    return (
      `<span class="done">${esc(text.slice(0, cp))}</span>` +
      errChars +
      caret +
      `<span class="hidden-chunk">${masked(text.slice(errEnd, hideTo))}</span>` +
      `<span class="rest">${esc(text.slice(hideTo))}</span>`
    );
  }

  let wordEnd = text.indexOf(' ', errEnd);
  if (wordEnd === -1) wordEnd = text.length;
  return (
    `<span class="done">${esc(text.slice(0, cp))}</span>` +
    errChars +
    caret +
    `<span class="word">${esc(text.slice(errEnd, wordEnd))}</span>` +
    `<span class="rest">${esc(text.slice(wordEnd))}</span>`
  );
}

export interface LaneEls {
  el: HTMLElement;
  car: HTMLElement;
  info: HTMLElement;
  badge: HTMLElement;
}

/** Un carril con su coche (para Carrera, Eliminatoria y Relevos). */
export function createLane(opts: { name: string; color: string; me?: boolean; note?: string }): LaneEls {
  const el = html(`
    <div class="lane ${opts.me ? 'me' : ''}" style="--c:${opts.color}">
      <span class="lane-name">${esc(opts.name)}${opts.me ? ' <small>(tú)</small>' : ''}${opts.note ? ` <small>${esc(opts.note)}</small>` : ''}</span>
      <div class="lane-road">
        <div class="lane-rail"><div class="car">${carSvg(opts.color)}</div></div>
        <div class="flag" aria-hidden="true"></div>
      </div>
      <span class="lane-badge"></span>
      <span class="lane-wpm"></span>
    </div>`);
  return { el, car: $(el, '.car'), info: $(el, '.lane-wpm'), badge: $(el, '.lane-badge') };
}

export function placeCar(lane: LaneEls, fraction: number): void {
  lane.car.style.setProperty('--p', String(Math.max(0, Math.min(1, fraction))));
}

export { colorOf };

/**
 * Caja de escritura: texto + textarea oculto + avisos de cuenta atrás y foco.
 * Las pantallas deciden qué hacer con las teclas y cuándo se puede escribir.
 */
export class TypingBox {
  readonly el: HTMLElement;
  readonly textEl: HTMLElement;
  readonly input: HTMLTextAreaElement;
  readonly countdownEl: HTMLElement;
  private readonly focusHint: HTMLElement;
  private readonly detach: () => void;

  constructor(
    private readonly canType: () => boolean,
    onKeys: (keys: string) => void,
    extraClass = '',
  ) {
    this.el = html(`
      <div class="typing-box ${extraClass}">
        <div class="text"></div>
        <textarea class="typing-input" aria-label="Escribe aquí el texto" autocomplete="off" autocorrect="off"
          autocapitalize="off" spellcheck="false" rows="1"></textarea>
        <div class="overlay countdown" hidden></div>
        <div class="overlay focus-hint" hidden>Haz clic aquí para seguir escribiendo</div>
      </div>`);
    this.textEl = $(this.el, '.text');
    this.input = $(this.el, '.typing-input');
    this.countdownEl = $(this.el, '.countdown');
    this.focusHint = $(this.el, '.focus-hint');
    this.el.addEventListener('mousedown', (e) => {
      if (e.target !== this.input) {
        e.preventDefault();
        this.input.focus();
      }
    });
    this.input.addEventListener('focus', () => this.updateHint());
    this.input.addEventListener('blur', () => this.updateHint());
    this.detach = attachTypingInput(this.input, (k) => {
      if (this.canType()) onKeys(k);
    });
  }

  /** Muestra un aviso grande sobre el texto (cuenta atrás, "¡Ya!", fin de ronda…). */
  overlay(markup: string | null): void {
    this.countdownEl.hidden = markup === null;
    if (markup !== null && this.countdownEl.innerHTML !== markup) this.countdownEl.innerHTML = markup;
    this.updateHint();
  }

  updateHint(): void {
    this.focusHint.hidden = !this.canType() || document.activeElement === this.input || !this.countdownEl.hidden;
  }

  focus(): void {
    this.input.focus();
  }

  destroy(): void {
    this.detach();
  }
}
