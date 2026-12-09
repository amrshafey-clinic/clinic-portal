// Migration + clinic account setup. Run against a real Postgres:
//   DATABASE_URL=postgres://... node migrate.mjs --seed --email you@clinic.com --password '...'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const args = process.argv.slice(2);
const flag = (name) => args.includes('--' + name);
const value = (name) => {
    const i = args.indexOf('--' + name);
    return i >= 0 ? args[i + 1] : undefined;
};

if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is required (managed Postgres connection string).');
    process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'false' ? false : { rejectUnauthorized: false } });

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    return salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex');
}

const services = [
    ['كشف وتشخيص', 150], ['ازالة جير', 400], ['حشو', 350], ['خلع', 300],
    ['علاج عصب', 900], ['تقويم', 6000], ['طقم متحرك', 3500], ['زراعة أسنان', 9000],
];

await pool.query(fs.readFileSync(path.join(ROOT, 'schema.sql'), 'utf8'));
console.log('schema applied');

for (const [name, price] of services) {
    await pool.query('insert into service (name, price) values ($1,$2) on conflict (name) do nothing', [name, price]);
}
console.log('services seeded');

if (flag('seed')) {
    await pool.query(fs.readFileSync(path.join(ROOT, 'seed.sql'), 'utf8'));
    console.log('demo patients and bookings seeded');
}

const email = value('email') || process.env.CLINIC_EMAIL;
const password = value('password') || process.env.CLINIC_PASSWORD;
if (email && password) {
    if (password.length < 10) { console.error('password must be at least 10 characters'); process.exit(1); }
    const existing = await pool.query('select id from clinic_user where lower(email) = lower($1)', [email]);
    if (existing.rowCount) {
        await pool.query('update clinic_user set password_hash = $2 where id = $1', [existing.rows[0].id, hashPassword(password)]);
        console.log('clinic account password updated for', email);
    } else {
        await pool.query('insert into clinic_user (email, password_hash) values ($1,$2)', [email, hashPassword(password)]);
        console.log('clinic account created for', email);
    }
}

await pool.end();
