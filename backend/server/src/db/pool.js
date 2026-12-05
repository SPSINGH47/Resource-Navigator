import pg from 'pg';
import { config } from '../config.js';

/**
 * Creates a PostgreSQL connection pool.
 * @param {string} [connectionString] Defaults to DATABASE_URL.
 * @returns {pg.Pool}
 */
export function createPool(connectionString = config.databaseUrl) {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  const pool = new pg.Pool({
    connectionString,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
    max: 10,
  });
  // The database can close an idle connection at any time (Supabase's pooler does this
  // routinely; so does a restart or a PC waking from sleep). pg reports it as an 'error'
  // event, and without a listener Node treats that as fatal and stops the server. The
  // pool drops the dead connection and opens a new one for the next query.
  pool.on('error', (err) => {
    console.warn(`Database connection closed while idle (${err.code ?? err.message}); it will be replaced.`);
  });
  return pool;
}
