import { migrate, pool } from '../src/db.js';
await migrate(); console.log('Database is up to date and separated per company.'); await pool.end();
