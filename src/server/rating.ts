/**
 * Elo multijugador: cada partida se trata como enfrentamientos uno contra uno
 * entre todos los pares de jugadores. Quien queda por delante "gana" al de atrás.
 */
export const ELO_K = 32;

/**
 * @param ratings puntuaciones en orden de clasificación (índice 0 = ganador)
 * @param ranks puesto de cada jugador (1 = primero); iguales = empate. Por defecto, el orden.
 * @returns nuevas puntuaciones en el mismo orden
 */
export function eloUpdate(ratings: number[], ranks?: number[], k = ELO_K): number[] {
  const n = ratings.length;
  if (n < 2) return [...ratings];
  const rank = ranks ?? ratings.map((_, i) => i + 1);
  return ratings.map((ri, i) => {
    let sum = 0;
    ratings.forEach((rj, j) => {
      if (i === j) return;
      const expected = 1 / (1 + 10 ** ((rj - ri) / 400));
      const score = rank[i]! < rank[j]! ? 1 : rank[i] === rank[j] ? 0.5 : 0;
      sum += score - expected;
    });
    return Math.round(ri + (k * sum) / (n - 1));
  });
}
