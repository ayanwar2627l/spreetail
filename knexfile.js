require('dotenv').config();
const path = require('path');

module.exports = {
  // ── Local development: SQLite (no PostgreSQL setup needed) ─────────────────
  development: {
    client: 'better-sqlite3',
    connection: {
      filename: path.join(__dirname, 'spreetail.db'),
    },
    useNullAsDefault: true, // SQLite requires this for DEFAULT values
    migrations: {
      directory: './migrations',
    },
    seeds: {
      directory: './seeds',
    },
  },

  // ── Production: PostgreSQL via DATABASE_URL (Railway, Render, etc.) ────────
  production: {
    client: 'pg',
    connection: {
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
    },
    migrations: {
      directory: './migrations',
    },
  },
};
