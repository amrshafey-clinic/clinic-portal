// Data layer: one PostgreSQL database for both the clinic app and the public booking page.
// - Production: set DATABASE_URL (managed Postgres, or the compose file's Postgres).
// - Local demo: with no DATABASE_URL it runs PGlite (Postgres in-process) and applies
//   schema.sql + seed.sql at boot, so `node server.mjs` works with zero setup.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.dirname(new URL(import.meta.url).pathname);

let query;
let execSql;

if (process.env.DATABASE_URL) {
    const pg = (await import('pg')).default;
    const ssl = process.env.PGSSL === 'false' ? false : { rejectUnauthorized: false };
    const pool = new pg.Pool({
        connectionString: process.env.DATABASE_URL,
        ssl,
        max: 3,
        // Close idle connections quickly so a free Neon database can scale to zero.
        idleTimeoutMillis: 10000,
        connectionTimeoutMillis: 20000,
    });
    // A free Neon database that has just woken up (or a stale idle socket) can
    // fail the first statement. Reads are safe to repeat, so they get one retry
    // instead of showing the staff an error on the first screen of the morning.
    const isRead = (text) => /^\s*(select|with)\b/i.test(String(text));
    const run = async (text, params) => {
        try {
            return await pool.query(text, params);
        } catch (error) {
            if (!isRead(text)) throw error;
            const message = String((error && error.message) || '');
            if (!/terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|timeout|server closed|starting up/i.test(message)) throw error;
            await new Promise((resolve) => setTimeout(resolve, 500));
            try {
                return await pool.query(text, params);
            } catch (again) {
                const text2 = String((again && again.message) || '');
                if (!/terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|timeout|server closed|starting up/i.test(text2)) throw again;
                await new Promise((resolve) => setTimeout(resolve, 1500));
                return pool.query(text, params);
            }
        }
    };
    query = run;
    execSql = (text) => run(text);
} else {
    const { PGlite } = await import('@electric-sql/pglite');
    // PGLITE_DIR keeps the demo database on disk, so a local restart keeps its data.
    const mem = await PGlite.create(process.env.PGLITE_DIR || undefined);
    query = (text, params) => mem.query(text, params);
    execSql = (text) => mem.exec(text);
    const schema = fs.readFileSync(path.join(ROOT, 'schema.sql'), 'utf8');
    await mem.exec(schema);
    const seedFile = path.join(ROOT, 'seed.sql');
    if (fs.existsSync(seedFile)) await mem.exec(fs.readFileSync(seedFile, 'utf8'));
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = salt + ':' + crypto.scryptSync(process.env.DEMO_PASSWORD || 'clinic1234', salt, 64).toString('hex');
    await mem.query('insert into clinic_user (email, password_hash) values ($1,$2) on conflict (email) do nothing', [process.env.DEMO_EMAIL || 'clinic@demo.local', hash]);
    console.warn('[db] no DATABASE_URL: in-memory PGlite with seed data (demo only)');
    console.warn('[db] demo login: ' + (process.env.DEMO_EMAIL || 'clinic@demo.local') + ' / ' + (process.env.DEMO_PASSWORD || 'clinic1234'));
}

const services = [
    ['كشف وتشخيص', 150], ['ازالة جير', 400], ['حشو', 350], ['خلع', 300],
    ['علاج عصب', 900], ['تقويم', 6000], ['طقم متحرك', 3500], ['زراعة أسنان', 9000],
];

export const db = {
    // Idempotent: safe to call on every boot, so a fresh free-tier database is
    // usable without anyone running a migration command.
    ensureSchema: async () => {
        await execSql(fs.readFileSync(path.join(ROOT, 'schema.sql'), 'utf8'));
        for (const [name, price] of services) {
            await query('insert into service (name, price) values ($1,$2) on conflict (name) do nothing', [name, price]);
        }
    },
    query: (text, params) => query(text, params),
    all: async (text, params) => (await query(text, params)).rows,
    one: async (text, params) => (await query(text, params)).rows[0] ?? null,
};
