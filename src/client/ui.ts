import type { GameMode, QueueId } from '../shared/protocol.ts';

/** Pequeñas utilidades de interfaz. */

export const PLAYER_COLORS = ['#f43f5e', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'];

export const MODE_INFO: Record<GameMode, { icon: string; name: string; desc: string; hint?: string }> = {
  race: { icon: '🏁', name: 'Carrera', desc: 'Todos escriben el mismo texto. Gana quien termine primero.' },
  battle: { icon: '⚔️', name: 'Batalla', desc: 'Vacía tu columna y ataca con combos. Gana el último en pie.' },
  knockout: { icon: '💀', name: 'Eliminatoria', desc: 'Rondas de frases cortas. El más lento de cada ronda queda fuera.' },
  sudden: { icon: '🎯', name: 'Muerte súbita', desc: 'Una carrera en la que un solo error te elimina.' },
  relay: {
    icon: '🤝',
    name: 'Relevos',
    desc: 'Dos equipos. Os turnáis los tramos del texto: gana el primer equipo en terminar.',
    hint: 'Mejor con 4 o más',
  },
  blind: { icon: '👻', name: 'A ciegas', desc: 'El tramo que escribes se oculta al empezarlo: léelo antes y escríbelo de memoria.' },
  conquest: { icon: '🏴', name: 'Conquista', desc: 'Escribe palabras del tablero para quedarte sus casillas. Gana quien más territorio tenga.' },
  anagram: { icon: '🔀', name: 'Anagramas', desc: 'Ordena las letras y escribe la palabra antes que nadie. Gana quien llegue a 7.' },
  potato: { icon: '💣', name: 'Patata caliente', desc: 'Escribe la frase para pasar la bomba antes de que explote. El último con vidas gana.' },
  defense: {
    icon: '🛡️',
    name: 'Defensa',
    desc: 'Cooperativo: destruid juntos las palabras antes de que lleguen a la base. ¿Hasta qué oleada llegáis?',
  },
  boss: {
    icon: '👑',
    name: 'Uno contra todos',
    desc: 'Uno es el jefe con mucha vida; el resto, el equipo. Cada palabra golpea al bando contrario.',
    hint: 'El jefe rota',
  },
  reflex: { icon: '⚡', name: 'Reflejos', desc: 'Una palabra aparece de repente: el primero que la escribe gana el punto. Llega a 5.' },
  memory: { icon: '🧠', name: 'Memoria', desc: 'Mira las palabras, desaparecen… y escríbelas de memoria y en orden.' },
  dictation: {
    icon: '🎧',
    name: 'Dictado',
    desc: 'Escucha la frase y escríbela sin verla. Las tildes cuentan.',
    hint: 'Con sonido',
  },
  obstacle: { icon: '🚧', name: 'Obstáculos', desc: 'Carrera con trampas: MAYÚSCULAS, números, (paréntesis), ¡signos!…' },
};

export const QUEUE_INFO: Record<QueueId, { icon: string; name: string }> = {
  race: { icon: '🏁', name: 'Carrera' },
  battle: { icon: '⚔️', name: 'Batalla' },
  mix: { icon: '🎲', name: 'Variado' },
};

export function colorOf(index: number): string {
  return PLAYER_COLORS[index % PLAYER_COLORS.length]!;
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Crea un elemento a partir de HTML. */
export function html<T extends HTMLElement = HTMLElement>(markup: string): T {
  const tpl = document.createElement('template');
  tpl.innerHTML = markup.trim();
  return tpl.content.firstElementChild as T;
}

/**
 * Cambia el HTML de un elemento sólo si es distinto. Así no se reinician las
 * animaciones de entrada cuando el estado llega varias veces por segundo.
 */
export function setHtml(el: HTMLElement, markup: string): void {
  if (el.dataset.html !== markup) {
    el.innerHTML = markup;
    el.dataset.html = markup;
  }
}

export function $<T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`No encontrado: ${sel}`);
  return el;
}

/** Coche visto de lado, del color del jugador. */
export function carSvg(color: string): string {
  return `<svg class="car-svg" viewBox="0 0 48 22" aria-hidden="true">
    <path d="M4 15 L6 9 Q7 7 10 7 L18 7 L24 2 Q25 1 27 1 L35 1 Q37 1 38 3 L41 8 Q46 9 46 13 L46 15 Z" fill="${color}"/>
    <path d="M25 3 L28 3 L28 7 L21 7 Z M30 3 L35 3 Q36 3 36.5 4 L38 7 L30 7 Z" fill="var(--car-window)"/>
    <circle cx="13" cy="16" r="4.5" fill="var(--car-wheel)"/><circle cx="13" cy="16" r="1.8" fill="var(--car-hub)"/>
    <circle cx="37" cy="16" r="4.5" fill="var(--car-wheel)"/><circle cx="37" cy="16" r="1.8" fill="var(--car-hub)"/>
  </svg>`;
}

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function formatPct(x: number): string {
  return `${Math.floor(x * 100 + 1e-9)}%`;
}

export const storage = {
  get(key: string, session = false): string | null {
    try {
      return (session ? sessionStorage : localStorage).getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string, session = false): void {
    try {
      (session ? sessionStorage : localStorage).setItem(key, value);
    } catch {
      /* almacenamiento no disponible: no pasa nada */
    }
  },
};
