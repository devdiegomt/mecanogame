import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  INITIAL_RATING,
  type GameMode,
  type LeaderboardEntry,
  type ModeStats,
  type ProfileCredentials,
  type RatingChange,
} from '../shared/protocol.ts';
import { eloUpdate } from './rating.ts';

export interface Standing {
  profileId: string;
  wpm: number;
  /** Puesto (1 = primero). Iguales = empate (p. ej. compañeros de equipo). Por defecto, el orden. */
  rank?: number;
}

function hashSecret(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

/** Perfiles anónimos, puntuaciones y partidas en SQLite. */
export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        secret_hash BLOB NOT NULL,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ratings (
        profile_id TEXT NOT NULL REFERENCES profiles(id),
        mode TEXT NOT NULL,
        rating INTEGER NOT NULL,
        games INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0,
        best_wpm INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (profile_id, mode)
      );
      CREATE INDEX IF NOT EXISTS ratings_by_mode ON ratings (mode, rating DESC);
      CREATE TABLE IF NOT EXISTS matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mode TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS match_players (
        match_id INTEGER NOT NULL REFERENCES matches(id),
        profile_id TEXT NOT NULL,
        place INTEGER NOT NULL,
        wpm INTEGER NOT NULL,
        rating_before INTEGER NOT NULL,
        rating_after INTEGER NOT NULL
      );
    `);
  }

  /**
   * Devuelve el perfil si las credenciales son válidas; si no, crea uno nuevo.
   * `created` indica que hay que mandar las credenciales nuevas al cliente.
   */
  profile(creds: ProfileCredentials | undefined, name: string): { creds: ProfileCredentials; created: boolean } {
    const now = Date.now();
    if (creds && typeof creds.id === 'string' && typeof creds.secret === 'string') {
      const row = this.db.prepare('SELECT secret_hash FROM profiles WHERE id = ?').get(creds.id) as
        | { secret_hash: Uint8Array }
        | undefined;
      if (row && timingSafeEqual(Buffer.from(row.secret_hash), hashSecret(creds.secret))) {
        this.db.prepare('UPDATE profiles SET name = ?, last_seen = ? WHERE id = ?').run(name, now, creds.id);
        return { creds, created: false };
      }
    }
    const fresh = { id: randomBytes(9).toString('base64url'), secret: randomBytes(24).toString('base64url') };
    this.db
      .prepare('INSERT INTO profiles (id, secret_hash, name, created_at, last_seen) VALUES (?, ?, ?, ?, ?)')
      .run(fresh.id, hashSecret(fresh.secret), name, now, now);
    return { creds: fresh, created: true };
  }

  stats(profileId: string, mode: GameMode): ModeStats {
    const row = this.db
      .prepare('SELECT rating, games, wins, best_wpm AS bestWpm FROM ratings WHERE profile_id = ? AND mode = ?')
      .get(profileId, mode) as ModeStats | undefined;
    return row ? { ...row } : { rating: INITIAL_RATING, games: 0, wins: 0, bestWpm: 0 };
  }

  profileSummary(profileId: string): { name: string; modes: Partial<Record<GameMode, ModeStats>> } | null {
    const p = this.db.prepare('SELECT name FROM profiles WHERE id = ?').get(profileId) as { name: string } | undefined;
    if (!p) return null;
    const rows = this.db
      .prepare('SELECT mode, rating, games, wins, best_wpm AS bestWpm FROM ratings WHERE profile_id = ?')
      .all(profileId) as unknown as (ModeStats & { mode: GameMode })[];
    const modes: Partial<Record<GameMode, ModeStats>> = {};
    for (const { mode, ...s } of rows) modes[mode] = s;
    return { name: p.name, modes };
  }

  /**
   * Registra una partida clasificatoria y actualiza las puntuaciones.
   * @param standings jugadores en orden de clasificación (0 = ganador)
   */
  recordMatch(mode: GameMode, standings: Standing[]): Map<string, RatingChange> {
    const changes = new Map<string, RatingChange>();
    if (standings.length < 2) return changes;

    const before = standings.map((s) => this.stats(s.profileId, mode));
    const ranks = standings.map((s, i) => s.rank ?? i + 1);
    const after = eloUpdate(
      before.map((b) => b.rating),
      ranks,
    );
    const now = Date.now();

    this.db.exec('BEGIN');
    try {
      const match = this.db.prepare('INSERT INTO matches (mode, created_at) VALUES (?, ?)').run(mode, now);
      const matchId = Number(match.lastInsertRowid);
      const upsert = this.db.prepare(`
        INSERT INTO ratings (profile_id, mode, rating, games, wins, best_wpm) VALUES (?, ?, ?, 1, ?, ?)
        ON CONFLICT (profile_id, mode) DO UPDATE SET
          rating = excluded.rating,
          games = games + 1,
          wins = wins + excluded.wins,
          best_wpm = MAX(best_wpm, excluded.best_wpm)`);
      const insertPlayer = this.db.prepare(
        'INSERT INTO match_players (match_id, profile_id, place, wpm, rating_before, rating_after) VALUES (?, ?, ?, ?, ?, ?)',
      );
      standings.forEach((s, i) => {
        const wpm = Math.round(s.wpm);
        upsert.run(s.profileId, mode, after[i]!, ranks[i] === 1 ? 1 : 0, wpm);
        insertPlayer.run(matchId, s.profileId, ranks[i]!, wpm, before[i]!.rating, after[i]!);
        changes.set(s.profileId, { before: before[i]!.rating, after: after[i]! });
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return changes;
  }

  /**
   * Récord en un modo cooperativo: en `rating` se guarda la mejor marca
   * (p. ej. la oleada alcanzada) y no puntos Elo.
   */
  recordBest(mode: GameMode, profileId: string, value: number, wpm: number): void {
    this.db
      .prepare(
        `INSERT INTO ratings (profile_id, mode, rating, games, wins, best_wpm) VALUES (?, ?, ?, 1, 0, ?)
         ON CONFLICT (profile_id, mode) DO UPDATE SET
           rating = MAX(rating, excluded.rating),
           games = games + 1,
           best_wpm = MAX(best_wpm, excluded.best_wpm)`,
      )
      .run(profileId, mode, value, Math.round(wpm));
  }

  leaderboard(mode: GameMode, limit = 50): LeaderboardEntry[] {
    return this.db
      .prepare(
        `SELECT p.id, p.name, r.rating, r.games, r.wins, r.best_wpm AS bestWpm
         FROM ratings r JOIN profiles p ON p.id = r.profile_id
         WHERE r.mode = ?
         ORDER BY r.rating DESC, r.games DESC
         LIMIT ?`,
      )
      .all(mode, limit)
      .map((row) => ({ ...(row as unknown as LeaderboardEntry) }));
  }

  close(): void {
    this.db.close();
  }
}
