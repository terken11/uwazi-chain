const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  host:     process.env.Hostname     || 'dpg-d8ufe9vavr4c73a1dub0-a',
  port:     process.env.Port     || 5432,
  database: process.env.Database     || 'uwazi_chain_db',
  user:     process.env.Username     || 'uwazi_chain_db_user',
  password: process.env.Password || 'RgTtj9tb1OgQfwa4ZaLmFfFCWZXjk4Uw',
  max:      20,       // max connections in pool
  idleTimeoutMillis:    30000,
  connectionTimeoutMillis: 2000,
});

// Test connection on startup
pool.connect((err, client, release) => {
  if (err) {
    console.error('❌ Database connection failed:', err.message);
    return;
  }
  release();
  console.log('✅ Database connected successfully');
});

module.exports = pool;
