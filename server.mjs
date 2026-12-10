// Clinic portal server: clinic login + staff app + public patient booking page,
// both reading and writing one PostgreSQL database.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db } from './db.mjs';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const SECRET = process.env.SESSION_SECRET || 'dev-only-secret-change-me';
const COOKIE = 'clinic_sid';
const SESSION_DAYS = 30;

const SERVICES = ['كشف وتشخيص', 'ازالة جير', 'حشو', 'خلع', 'علاج عصب', 'تقويم', 'طقم متحرك', 'زراعة أسنان'];
const SLOTS = ['15:00', '15:30', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00'];
const STATUSES = ['new', 'confirmed', 'arrived', 'done', 'noshow', 'cancelled'];
const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/* ---------- helpers ---------- */

const sign = (value) => crypto.createHmac('sha256', SECRET).update(value).digest('hex');

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    return salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password, stored) {
    const [salt, hash] = String(stored).split(':');
    if (!salt || !hash) return false;
    const calc = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(calc, 'hex'));
}

function parseCookies(req) {
    const out = {};
    (req.headers.cookie || '').split(';').forEach((part) => {
        const i = part.indexOf('=');
        if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    });
    return out;
}

function setCookie(res, value, maxAgeSeconds) {
    const bits = [COOKIE + '=' + value, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
    if (maxAgeSeconds) bits.push('Max-Age=' + maxAgeSeconds);
    if (process.env.NODE_ENV === 'production') bits.push('Secure');
    res.setHeader('Set-Cookie', bits.join('; '));
}

function send(res, code, body, headers = {}) {
    const payload = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(code, { 'Content-Type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(payload);
}

const json = (res, code, obj) => send(res, code, obj);
const bad = (res, code, message) => json(res, code, { error: message });

function readBody(req, limit = 200_000) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > limit) { reject(new Error('too large')); req.destroy(); return; }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (!chunks.length) return resolve({});
            try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('bad json')); }
        });
        req.on('error', reject);
    });
}

/* ---------- auth ---------- */

async function currentUser(req) {
    const sid = parseCookies(req)[COOKIE];
    if (!sid) return null;
    const [id, mac] = sid.split('.');
    if (!id || !mac || sign(id) !== mac) return null;
    return db.one(
        `select u.id, u.email, u.phone from session s join clinic_user u on u.id = s.user_id
         where s.id = $1 and s.expires_at > now()`,
        [id],
    );
}

const attempts = new Map();

async function login(req, res) {
    const body = await readBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const ip = req.socket.remoteAddress || '?';
    const record = attempts.get(ip) || { count: 0, at: Date.now() };
    if (record.count >= 8 && Date.now() - record.at < 15 * 60_000) return bad(res, 429, 'محاولات كتير. جرب بعد ربع ساعة.');
    const user = await db.one('select * from clinic_user where lower(email) = $1', [email]);
    if (!user || !verifyPassword(password, user.password_hash)) {
        attempts.set(ip, { count: record.count + 1, at: record.count ? record.at : Date.now() });
        return bad(res, 401, 'الإيميل أو كلمة السر غلط.');
    }
    attempts.delete(ip);
    const id = crypto.randomBytes(24).toString('hex');
    await db.query('insert into session (id, user_id, expires_at) values ($1, $2, now() + interval \'' + SESSION_DAYS + ' days\')', [id, user.id]);
    await db.query('delete from session where expires_at < now()');
    setCookie(res, id + '.' + sign(id), SESSION_DAYS * 86400);
    return json(res, 200, { ok: true });
}

/* ---------- data ---------- */

async function clinicSettings() {
    const row = await db.one('select name, doctor, phone, address from clinic_settings where id = 1');
    return row || { name: '', doctor: '', phone: '', address: '' };
}

// 'queue' means every image waits for a staff tap; 'auto' attaches it to the file
// that was open at capture. Anything unexpected falls back to the safe one.
async function bridgeBindMode() {
    const row = await db.one('select bridge_bind_mode as mode from clinic_settings where id = 1');
    return row && row.mode === 'auto' ? 'auto' : 'queue';
}

async function state(res) {
    const patients = await db.all('select id, name, address, phone, age, notes from patient order by created_at');
    const bookings = await db.all(
        `select b.id, b.patient_id as "patientId", b.service, to_char(b.date, 'YYYY-MM-DD') as date,
                b.day, b.time, b.status, b.plan, b.price, b.paid, b.source
         from booking b order by b.date desc, b.time desc`,
    );
    const visits = await db.all(
        `select id, patient_id as "patientId", to_char(date, 'YYYY-MM-DD') as date,
                done, plan, next_plan as "nextPlan", steps, course_done as "courseDone"
         from visit_session order by date asc, created_at asc`,
    );
    const xrays = await db.all(
        `select id, patient_id as "patientId", filename, mime, byte_size as "byteSize",
                note, to_char(created_at, 'YYYY-MM-DD') as date, created_at as "createdAt"
         from xray_image order by created_at desc`,
    );
    const prices = {};
    (await db.all('select name, price from service')).forEach((row) => { prices[row.name] = row.price; });
    const settings = await clinicSettings();
    const current = await currentPatientId();
    const bridge = await db.one(
        `select bridge_token is not null as paired,
                to_char(bridge_last_seen, 'YYYY-MM-DD HH24:MI') as "lastSeen",
                bridge_token_prev_until > now() as "previousActive",
                to_char(bridge_token_prev_until, 'YYYY-MM-DD HH24:MI') as "previousUntil",
                bridge_bind_mode as "bindMode"
         from clinic_settings where id = 1`,
    );
    return json(res, 200, {
        patients, bookings, visits, xrays, prices, settings, currentPatientId: current,
        bridge: bridge || { paired: false, lastSeen: null, previousActive: false, previousUntil: null, bindMode: 'queue' },
    });
}

const dayOf = (iso) => {
    const [y, m, d] = String(iso).split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return DAY_NAMES[date.getUTCDay()];
};

async function createBooking(req, res, publicBooking) {
    const body = await readBody(req);
    const name = String(body.name || '').trim();
    const phone = String(body.phone || '').trim();
    const service = String(body.service || '').trim();
    const date = String(body.date || '').trim();
    const time = String(body.time || '').trim();
    const age = String(body.age || '').trim();
    const address = String(body.address || '').trim();
    const notes = String(body.notes || '').trim();

    if (name.length < 3) return bad(res, 400, 'اكتب اسم المريض.');
    if (phone.replace(/\D/g, '').length < 8) return bad(res, 400, 'اكتب رقم موبايل صحيح.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return bad(res, 400, 'اختار تاريخ الحجز.');
    if (!SLOTS.includes(time) && !/^\d{2}:\d{2}$/.test(time)) return bad(res, 400, 'اختار توقيت الحجز.');
    if (!SERVICES.includes(service)) return bad(res, 400, 'اختار الخدمة.');

    const priceRow = await db.one('select price from service where name = $1', [service]);
    const price = publicBooking ? (priceRow?.price ?? 0) : Number(body.price ?? priceRow?.price ?? 0);
    const status = publicBooking ? 'new' : (STATUSES.includes(body.status) ? body.status : 'confirmed');

    let patientId = body.patientId || null;
    let createdPatient = false;
    if (patientId) {
        const exists = await db.one('select id from patient where id = $1', [patientId]);
        if (!exists) return bad(res, 404, 'المريض مش موجود.');
        await db.query('update patient set name=$2, address=$3, phone=$4, age=$5, notes=$6 where id=$1', [patientId, name, address, phone, age, notes]);
    } else {
        const row = await db.one(
            'insert into patient (name, address, phone, age, notes) values ($1,$2,$3,$4,$5) returning id',
            [name, address, phone, age, notes],
        );
        patientId = row.id;
        createdPatient = true;
    }

    try {
        const booking = await db.one(
            `insert into booking (patient_id, service, date, day, time, status, plan, price, paid, source)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             returning id, to_char(date,'YYYY-MM-DD') as date, time, status, price`,
            [patientId, service, date, dayOf(date), time, status, String(body.plan || ''), price, publicBooking ? 0 : Number(body.paid || 0), publicBooking ? 'patient' : 'staff'],
        );
        return json(res, 201, { booking, patientId });
    } catch (error) {
        if (String(error.message).includes('booking_slot_live_idx')) {
            // A brand new patient is rolled back with the booking that failed,
            // so a taken slot never leaves an empty patient in the register.
            if (createdPatient) await db.query('delete from patient where id = $1', [patientId]);
            return bad(res, 409, 'الميعاد ده اتحجز. اختار ميعاد تاني.');
        }
        throw error;
    }
}

async function updateBooking(req, res, id) {
    const body = await readBody(req);
    // Read the date as text: node-postgres returns a real Date object for a date
    // column, and String(date).slice(0,10) gives "Sun Dec 20", not "2026-12-20".
    const current = await db.one(
        `select id, service, to_char(date, 'YYYY-MM-DD') as date, time, status, plan, price, paid
         from booking where id = $1`,
        [id],
    );
    if (!current) return bad(res, 404, 'الحجز مش موجود.');
    const date = String(body.date || current.date).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return bad(res, 400, 'تاريخ الحجز غير صحيح.');
    const time = String(body.time || current.time);
    const status = STATUSES.includes(body.status) ? body.status : current.status;
    const service = SERVICES.includes(body.service) ? body.service : current.service;
    try {
        const row = await db.one(
            `update booking set service=$2, date=$3, day=$4, time=$5, status=$6, plan=$7, price=$8, paid=$9
             where id=$1 returning id, to_char(date,'YYYY-MM-DD') as date, time, status, price, paid`,
            [id, service, date, dayOf(date), time, status, String(body.plan ?? current.plan), Number(body.price ?? current.price), Number(body.paid ?? current.paid)],
        );
        return json(res, 200, { booking: row });
    } catch (error) {
        if (String(error.message).includes('booking_slot_live_idx')) return bad(res, 409, 'الميعاد ده محجوز لحجز تاني.');
        throw error;
    }
}

/* ---------- patient follow-up (visit sessions) ---------- */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const VISIT_FIELDS = 'id, patient_id as "patientId", to_char(date, \'YYYY-MM-DD\') as date, done, plan, next_plan as "nextPlan", steps, course_done as "courseDone"';

// The steps the dentist taps in English, plus anything he types himself.
function visitSteps(body) {
    const picked = String(body.steps || '').split(',').map((s) => s.trim()).filter(Boolean);
    const typed = String(body.stepsText || '').trim();
    if (typed) picked.push(typed);
    return Array.from(new Set(picked));
}

const visitDone = (body) => body.courseDone === 'on' || body.courseDone === true || body.courseDone === 'true';

async function createVisit(req, res) {
    const body = await readBody(req);
    const patientId = String(body.patientId || '').trim();
    const date = String(body.date || '').trim();
    const done = String(body.done || '').trim();
    const plan = String(body.plan || '').trim();
    const nextPlan = String(body.nextPlan || '').trim();
    const steps = visitSteps(body);
    const courseDone = visitDone(body);
    if (!patientId) return bad(res, 400, 'اختار المريض الأول.');
    if (!ISO_DATE.test(date)) return bad(res, 400, 'اختار تاريخ الجلسة.');
    if (!done && !plan && !nextPlan && !steps.length) return bad(res, 400, 'اختار خطوات الجلسة أو اكتب اللي اتعمل.');
    const patient = await db.one('select id from patient where id = $1', [patientId]);
    if (!patient) return bad(res, 404, 'المريض مش موجود.');
    const row = await db.one(
        `insert into visit_session (patient_id, date, done, plan, next_plan, steps, course_done)
         values ($1,$2,$3,$4,$5,$6,$7) returning ` + VISIT_FIELDS,
        [patientId, date, done, plan, nextPlan, steps, courseDone],
    );
    return json(res, 201, { visit: row });
}

async function updateVisit(req, res, id) {
    const body = await readBody(req);
    // Same rule as bookings: read the date as text, never as a JS Date.
    const current = await db.one('select ' + VISIT_FIELDS + ' from visit_session where id = $1', [id]);
    if (!current) return bad(res, 404, 'الجلسة مش موجودة.');
    const date = String(body.date || current.date).slice(0, 10);
    if (!ISO_DATE.test(date)) return bad(res, 400, 'تاريخ الجلسة غير صحيح.');
    const row = await db.one(
        `update visit_session set date=$2, done=$3, plan=$4, next_plan=$5, steps=$6, course_done=$7, updated_at=now()
         where id=$1 returning ` + VISIT_FIELDS,
        [id, date, String(body.done ?? current.done), String(body.plan ?? current.plan), String(body.nextPlan ?? current.nextPlan),
            body.steps === undefined && body.stepsText === undefined ? current.steps : visitSteps(body),
            body.courseDone === undefined ? current.courseDone : visitDone(body)],
    );
    return json(res, 200, { visit: row });
}

/* ---------- patient X-rays ---------- */

const XRAY_MAX = 12 * 1024 * 1024;

function decodeImage(body) {
    const raw = String(body.dataBase64 || '').replace(/^data:[^,]*,/, '').replace(/\s/g, '');
    if (!raw) return null;
    const buffer = Buffer.from(raw, 'base64');
    return buffer.length ? buffer : null;
}

async function saveXray(res, patientId, body) {
    const buffer = decodeImage(body);
    if (!buffer) return bad(res, 400, 'مفيش صورة في الطلب.');
    if (buffer.length > XRAY_MAX) return bad(res, 413, 'الصورة أكبر من 12 ميجا.');
    const patient = patientId ? await db.one('select id, name from patient where id = $1', [patientId]) : null;
    if (patientId && !patient) return bad(res, 404, 'المريض مش موجود.');
    const mime = String(body.mime || 'image/jpeg').toLowerCase();
    const row = await db.one(
        `insert into xray_image (patient_id, filename, mime, byte_size, data, note)
         values ($1,$2,$3,$4,$5,$6)
         returning id, patient_id as "patientId", filename, mime, byte_size as "byteSize", note,
                   to_char(created_at, 'YYYY-MM-DD') as date`,
        [patientId, String(body.filename || 'xray').slice(0, 200), mime, buffer.length, buffer, String(body.note || '').slice(0, 300)],
    );
    return json(res, 201, { xray: row, patient: patient ? patient.name : null, queued: !patientId });
}

async function addXray(req, res, patientId) {
    const body = await readBody(req, 20_000_000);
    return await saveXray(res, patientId, body);
}

// Images are streamed only to a logged-in staff session (or the clinic token),
// so an X-ray has no public URL that works on its own.
async function sendXray(res, id) {
    const row = await db.one('select mime, data from xray_image where id = $1', [id]);
    if (!row) return bad(res, 404, 'الصورة مش موجودة.');
    res.writeHead(200, {
        'Content-Type': row.mime || 'application/octet-stream',
        'Content-Length': row.data.length,
        // Never let a patient image sit in any cache: not the browser, not a proxy.
        'Cache-Control': 'no-store, private',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline; filename="xray-' + id + '"',
    });
    res.end(row.data);
}

const same = (a, b) => {
    const x = Buffer.from(String(a || ''));
    const y = Buffer.from(String(b || ''));
    return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

// The bridge credential: upload-only. It authenticates exactly two endpoints and
// nothing else, so a copy of it can never read a patient's X-rays or records.
async function bridgeOk(req) {
    const given = String(req.headers['x-bridge-token'] || '').trim();
    if (!given) return false;
    const row = await db.one(
        `select bridge_token, bridge_token_prev,
                bridge_token_prev_until is not null and bridge_token_prev_until > now() as prev_live
         from clinic_settings where id = 1`,
    );
    if (!row) return false;
    const ok = same(given, row.bridge_token) || (row.prev_live && same(given, row.bridge_token_prev));
    if (ok) await db.query('update clinic_settings set bridge_last_seen = now() where id = 1');
    return ok;
}

function newBridgeToken() {
    return 'br_' + crypto.randomBytes(24).toString('hex');
}

const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newPairCode() {
    let code = '';
    for (const byte of crypto.randomBytes(8)) code += PAIR_ALPHABET[byte % PAIR_ALPHABET.length];
    return code;
}

// The patient whose file was opened most recently in the portal. It goes stale
// on purpose so a forgotten tab can never bind an X-ray to the wrong person.
const CURRENT_TTL_MINUTES = 45;

async function currentPatientId() {
    const row = await db.one(
        `select current_patient_id as id,
                current_patient_at is not null
                and current_patient_at > now() - ($1 || ' minutes')::interval as fresh
         from clinic_settings where id = 1`,
        [String(CURRENT_TTL_MINUTES)],
    );
    return row && row.fresh && row.id ? row.id : null;
}

async function markCurrentPatient(req, res, patientId) {
    const patient = await db.one('select id from patient where id = $1', [patientId]);
    if (!patient) return bad(res, 404, 'المريض مش موجود.');
    await db.query('update clinic_settings set current_patient_id = $1, current_patient_at = now() where id = 1', [patientId]);
    await db.query('insert into current_patient_log (patient_id) values ($1)', [patientId]);
    return json(res, 200, { currentPatientId: patientId, minutes: CURRENT_TTL_MINUTES });
}

// Entry point for the bridge on the clinic PC. The patient is decided when the
// image appears in the watched folder, not when the upload finally lands, so a
// late retry can never file an X-ray on the patient who happens to be open later.
// No patient id means the image waits in the unassigned queue.
async function bridgeIngest(req, res) {
    if (!(await bridgeOk(req))) return bad(res, 401, 'كود الربط غلط أو اتغير.');
    const body = await readBody(req, 20_000_000);
    let patientId = String(body.patientId || '').trim();
    if (patientId) {
        const known = await db.one('select id from patient where id = $1', [patientId]);
        if (!known) patientId = '';
    }
    return await saveXray(res, patientId || null, body);
}

// "Which patient was open at this instant?" - the bridge sends the moment the
// image was written, so a slow scan, a retry or a reconnect all resolve to the
// patient who was really open then. A clean single answer, or nothing at all.
async function bridgeCurrent(res, url) {
    const at = String(url.searchParams.get('at') || '').trim();
    const bindMode = await bridgeBindMode();
    if (!at) return json(res, 200, { patientId: (await currentPatientId()) || null, bindMode });
    const stamp = new Date(at);
    if (Number.isNaN(stamp.getTime())) return bad(res, 400, 'وقت غير صحيح.');
    // A clock far ahead of ours cannot be trusted to say who was open: queue it.
    if (stamp.getTime() > Date.now() + 120000) return json(res, 200, { patientId: null, at: stamp.toISOString(), reason: 'clock', bindMode });
    const row = await db.one(
        `select l.patient_id as id
         from current_patient_log l
         join patient p on p.id = l.patient_id
         where l.marked_at <= $1::timestamptz
           and l.marked_at > $1::timestamptz - ($2 || ' minutes')::interval
         order by l.marked_at desc
         limit 1`,
        [stamp.toISOString(), String(CURRENT_TTL_MINUTES)],
    );
    return json(res, 200, { patientId: (row && row.id) || null, at: stamp.toISOString(), bindMode });
}

async function bridgePair(req, res) {
    const body = await readBody(req);
    const code = String(body.code || '').trim().toUpperCase();
    if (!code) return bad(res, 400, 'اكتب كود الربط.');
    const row = await db.one(
        `select code from bridge_pair_code
         where code = $1 and used_at is null and expires_at > now()`,
        [code],
    );
    if (!row) return bad(res, 401, 'الكود غلط أو انتهت صلاحيته. اعمل كود جديد من الإعدادات.');
    await db.query('update bridge_pair_code set used_at = now() where code = $1', [code]);
    let token = (await db.one('select bridge_token from clinic_settings where id = 1'))?.bridge_token;
    if (!token) {
        token = newBridgeToken();
        await db.query('update clinic_settings set bridge_token = $1 where id = 1', [token]);
    }
    return json(res, 200, { token });
}

// Rotating issues a new credential and keeps the old one working for a day, so a
// bridge that is already installed on the clinic PC does not stop silently.
async function rotateBridge(res) {
    const token = newBridgeToken();
    await db.query(
        `update clinic_settings
         set bridge_token_prev = bridge_token,
             bridge_token_prev_until = now() + interval '24 hours',
             bridge_token = $1
         where id = 1`,
        [token],
    );
    return json(res, 200, { ok: true });
}

async function makePairCode(res) {
    const code = newPairCode();
    await db.query('delete from bridge_pair_code where used_at is null or expires_at < now()');
    await db.query(
        "insert into bridge_pair_code (code, expires_at) values ($1, now() + interval '20 minutes')",
        [code],
    );
    const row = await db.one("select code, to_char(expires_at, 'HH24:MI') as until from bridge_pair_code where code = $1", [code]);
    return json(res, 200, { code: row.code, until: row.until });
}

async function publicConfig(res) {
    const services = await db.all('select name, price from service order by name');
    return json(res, 200, { services, slots: SLOTS, clinic: await clinicSettings() });
}

async function publicSlots(req, res, url) {
    const date = url.searchParams.get('date') || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return bad(res, 400, 'تاريخ غير صحيح.');
    const rows = await db.all(
        `select time from booking where date = $1 and status in ('new','confirmed','arrived','done')`,
        [date],
    );
    return json(res, 200, { taken: rows.map((r) => r.time) });
}

/* ---------- static ---------- */

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function serveFile(res, file) {
    const full = path.join(PUBLIC, path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
    if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) return false;
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(full).pipe(res);
    return true;
}

/* ---------- router ---------- */

// Keep the free database awake while the app itself is awake. Render sleeps the
// app after 15 idle minutes anyway, so this only runs during working hours and it
// stops the "first request of the morning" slow resume.
setInterval(() => {
    db.query('select 1').catch(() => {});
}, 4 * 60 * 1000);

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    try {
        // public API
        if (req.method === 'GET' && p === '/api/health') {
            try {
                await db.query('select 1');
                return json(res, 200, { ok: true, db: 'ok', time: new Date().toISOString() });
            } catch (error) {
                return json(res, 503, { ok: false, db: 'down' });
            }
        }
        if (req.method === 'GET' && p === '/api/public/config') return await publicConfig(res);
        if (req.method === 'GET' && p === '/api/public/slots') return await publicSlots(req, res, url);
        if (req.method === 'POST' && p === '/api/public/book') return await createBooking(req, res, true);
        if (req.method === 'POST' && p === '/api/bridge/pair') return await bridgePair(req, res);
        if (req.method === 'POST' && p === '/api/bridge/ingest') return await bridgeIngest(req, res);
        if (req.method === 'GET' && p === '/api/bridge/current') {
            if (!(await bridgeOk(req))) return bad(res, 401, 'كود الربط غلط أو اتغير.');
            return await bridgeCurrent(res, url);
        }
        if (req.method === 'GET' && /^\/api\/xrays\/[\w-]+$/.test(p)) {
            const user = await currentUser(req);
            if (!user) return bad(res, 401, 'مش مسجل دخول.');
            return await sendXray(res, p.split('/')[3]);
        }
        if (req.method === 'POST' && p === '/api/login') return await login(req, res);
        if (req.method === 'GET' && p === '/api/me') {
            const user = await currentUser(req);
            return user ? json(res, 200, { user }) : bad(res, 401, 'مش مسجل دخول.');
        }

        // pages and static assets are public; only /api/* needs a session
        if (req.method === 'GET' && (p === '/login' || p === '/book')) {
            return serveFile(res, p === '/login' ? 'login.html' : 'book.html') || bad(res, 404, 'not found');
        }
        if (req.method === 'GET' && /^\/(?:icons\/)?[\w.-]+\.(css|js|png|svg|ico|json|webmanifest)$/.test(p) && serveFile(res, p.slice(1))) return;

        const user = await currentUser(req);
        if (!user) {
            if (p.startsWith('/api/')) return bad(res, 401, 'مش مسجل دخول.');
            return send(res, 302, '', { Location: '/login' });
        }

        if (req.method === 'POST' && p === '/api/logout') {
            const sid = (parseCookies(req)[COOKIE] || '').split('.')[0];
            if (sid) await db.query('delete from session where id = $1', [sid]);
            setCookie(res, '', 0);
            return json(res, 200, { ok: true });
        }
        if (req.method === 'GET' && p === '/api/state') return await state(res);
        if (req.method === 'POST' && p === '/api/bookings') return await createBooking(req, res, false);

        const bookingMatch = p.match(/^\/api\/bookings\/([\w-]+)$/);
        if (bookingMatch && req.method === 'PATCH') return await updateBooking(req, res, bookingMatch[1]);
        if (bookingMatch && req.method === 'DELETE') {
            await db.query('delete from booking where id = $1', [bookingMatch[1]]);
            return json(res, 200, { ok: true });
        }
        const patientXrayMatch = p.match(/^\/api\/patients\/([\w-]+)\/xrays$/);
        if (patientXrayMatch && req.method === 'POST') return await addXray(req, res, patientXrayMatch[1]);
        const patientCurrentMatch = p.match(/^\/api\/patients\/([\w-]+)\/current$/);
        if (patientCurrentMatch && req.method === 'POST') return await markCurrentPatient(req, res, patientCurrentMatch[1]);
        const xrayAssignMatch = p.match(/^\/api\/xrays\/([\w-]+)\/assign$/);
        if (xrayAssignMatch && req.method === 'POST') {
            const body = await readBody(req);
            const target = String(body.patientId || '').trim();
            const patient = await db.one('select id from patient where id = $1', [target]);
            if (!patient) return bad(res, 404, 'المريض مش موجود.');
            const row = await db.one('update xray_image set patient_id = $1 where id = $2 returning id, patient_id as "patientId"', [target, xrayAssignMatch[1]]);
            if (!row) return bad(res, 404, 'الصورة مش موجودة.');
            return json(res, 200, { xray: row });
        }
        const xrayMatch = p.match(/^\/api\/xrays\/([\w-]+)$/);
        if (xrayMatch && req.method === 'DELETE') {
            await db.query('delete from xray_image where id = $1', [xrayMatch[1]]);
            return json(res, 200, { ok: true });
        }
        if (req.method === 'POST' && p === '/api/settings/rotate-bridge') return await rotateBridge(res);
        if (req.method === 'POST' && p === '/api/settings/bridge-code') return await makePairCode(res);
        if (req.method === 'POST' && p === '/api/settings/bridge-bind-mode') {
            const body = await readBody(req);
            const mode = String(body.mode || '').trim();
            if (mode !== 'auto' && mode !== 'queue') return bad(res, 400, 'وضع غير معروف.');
            await db.query('update clinic_settings set bridge_bind_mode = $1, updated_at = now() where id = 1', [mode]);
            return json(res, 200, { bindMode: mode });
        }
        if (req.method === 'POST' && p === '/api/visits') return await createVisit(req, res);
        const visitMatch = p.match(/^\/api\/visits\/([\w-]+)$/);
        if (visitMatch && req.method === 'PATCH') return await updateVisit(req, res, visitMatch[1]);
        if (visitMatch && req.method === 'DELETE') {
            await db.query('delete from visit_session where id = $1', [visitMatch[1]]);
            return json(res, 200, { ok: true });
        }
        const payMatch = p.match(/^\/api\/bookings\/([\w-]+)\/pay$/);
        if (payMatch && req.method === 'POST') {
            await db.query('update booking set paid = price where id = $1', [payMatch[1]]);
            return json(res, 200, { ok: true });
        }
        const patientMatch = p.match(/^\/api\/patients\/([\w-]+)$/);
        if (patientMatch && req.method === 'PATCH') {
            const body = await readBody(req);
            await db.query('update patient set name=$2, address=$3, phone=$4, age=$5, notes=$6 where id=$1', [
                patientMatch[1], String(body.name || '').trim(), String(body.address || ''), String(body.phone || ''), String(body.age || ''), String(body.notes || ''),
            ]);
            return json(res, 200, { ok: true });
        }
        if (p === '/api/settings' && req.method === 'PUT') {
            const body = await readBody(req);
            const name = String(body.name || '').trim();
            const doctor = String(body.doctor || '').trim();
            if (!name) return bad(res, 400, 'اكتب اسم العيادة.');
            await db.query('update clinic_settings set name=$1, doctor=$2, phone=$3, address=$4, updated_at=now() where id = 1', [
                name, doctor, String(body.phone || '').trim(), String(body.address || '').trim(),
            ]);
            return json(res, 200, { settings: await clinicSettings() });
        }
        if (p === '/api/prices' && req.method === 'PUT') {
            const body = await readBody(req);
            if (!SERVICES.includes(body.service)) return bad(res, 400, 'خدمة غير معروفة.');
            await db.query('insert into service (name, price) values ($1,$2) on conflict (name) do update set price = excluded.price', [body.service, Number(body.price) || 0]);
            return json(res, 200, { ok: true });
        }

        if (req.method === 'GET') {
            if (p === '/' && serveFile(res, 'index.html')) return;
            if (serveFile(res, p)) return;
        }
        return bad(res, 404, 'not found');
    } catch (error) {
        console.error(error);
        return bad(res, 500, 'حصل خطأ في السيرفر.');
    }
});

/* ---------- boot ---------- */

async function boot() {
    // A free-tier database starts empty: create the tables and the clinic account
    // on first boot so deploying needs no shell access.
    for (let attempt = 1; attempt <= 5; attempt += 1) {
        try {
            await db.ensureSchema();
            break;
        } catch (error) {
            if (attempt === 5) throw error;
            console.warn('[boot] database not ready yet, retrying (' + attempt + '/5)');
            await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
        }
    }
    const email = String(process.env.CLINIC_EMAIL || '').trim();
    const password = String(process.env.CLINIC_PASSWORD || '');
    if (email && password.length >= 10) {
        const existing = await db.one('select id from clinic_user where lower(email) = lower($1)', [email]);
        if (existing) {
            await db.query('update clinic_user set password_hash = $2 where id = $1', [existing.id, hashPassword(password)]);
            console.log('[boot] clinic account password synced for ' + email);
        } else {
            await db.query('insert into clinic_user (email, password_hash) values ($1,$2)', [email, hashPassword(password)]);
            console.log('[boot] clinic account created for ' + email);
        }
    }
}

boot().then(() => {
    server.listen(PORT, () => console.log('clinic portal on http://localhost:' + PORT));
}).catch((error) => {
    console.error('[boot] failed:', error);
    process.exit(1);
});
