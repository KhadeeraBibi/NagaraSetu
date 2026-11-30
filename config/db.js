// config/db.js
const mysql = require('mysql2/promise');

// Guard: TiDB's default connection snippet uses "sys", which is restricted.
// If DB_NAME is missing, empty, or "sys", fall back to "test".
let dbName = (process.env.DB_NAME || '').trim();
if (!dbName || dbName.toLowerCase() === 'sys') {
  if (dbName.toLowerCase() === 'sys') {
    console.warn('DB_NAME is "sys" (restricted). Using "test" instead.');
  }
  dbName = 'test';
}

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 4000,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: dbName,
  ssl: {
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
  },
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// Startup check: shows in Render logs which DB is actually in use.
pool
  .query('SELECT DATABASE() AS db')
  .then(([rows]) => console.log('Connected to database:', rows[0].db))
  .catch((err) => console.error('Database connection failed:', err.message));

module.exports = pool;