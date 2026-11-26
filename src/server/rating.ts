/**
 * Elo multijugador: cada partida se trata como enfrentamientos uno contra uno
 * entre todos los pares de jugadores. Quien queda por delante "gana" al de atrás.
 */
export const ELO_K = 32;

/**
 * @param ratings puntuaciones en orden de clasificación (índice 0 = ganador)
 * @returns nuevas puntuaciones en el mismo orden
 */
export function eloUpdate(ratings: number[], k = ELO_K): number[] {
  const n = ratings.length;
  if (n < 2) return [...ratings];
  return ratings.map((ri, i) => {
    let sum = 0;
    ratings.forEach((rj, j) => {
      if (i === j) return;
      const expected = 1 / (1 + 10 ** ((rj - ri) / 400));
      const score = i < j ? 1 : 0;
      sum += score - expected;
    });
    return Math.round(ri + (k * sum) / (n - 1));
  });
}
