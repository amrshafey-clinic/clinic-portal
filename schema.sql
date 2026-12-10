-- Clinic portal schema (PostgreSQL 14+)
-- One database shared by the clinic app and the public booking page.

-- gen_random_uuid() is built into PostgreSQL 13+, so no extension is needed.

create table if not exists clinic_user (
    id            uuid primary key default gen_random_uuid(),
    email         text unique not null,
    phone         text,
    password_hash text not null,
    created_at    timestamptz not null default now()
);

create table if not exists session (
    id         text primary key,
    user_id    uuid not null references clinic_user (id) on delete cascade,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null
);

create table if not exists patient (
    id         uuid primary key default gen_random_uuid(),
    name       text not null,
    address    text not null default '',
    phone      text not null default '',
    age        text not null default '',
    notes      text not null default '',
    created_at timestamptz not null default now()
);

create table if not exists clinic_settings (
    id         integer primary key default 1 check (id = 1),
    name       text not null default 'عيادة أسنان',
    doctor     text not null default '',
    phone      text not null default '',
    address    text not null default '',
    updated_at timestamptz not null default now()
);

insert into clinic_settings (id) values (1) on conflict (id) do nothing;

create table if not exists service (
    name  text primary key,
    price integer not null default 0
);

create table if not exists booking (
    id         uuid primary key default gen_random_uuid(),
    patient_id uuid not null references patient (id) on delete cascade,
    service    text not null,
    date       date not null,
    day        text not null default '',
    time       text not null,
    status     text not null default 'new'
               check (status in ('new', 'confirmed', 'arrived', 'done', 'noshow', 'cancelled')),
    plan       text not null default '',
    price      integer not null default 0,
    paid       integer not null default 0,
    source     text not null default 'staff' check (source in ('staff', 'patient')),
    created_at timestamptz not null default now()
);

create index if not exists booking_date_idx on booking (date);
create index if not exists booking_patient_idx on booking (patient_id);

-- One live booking per slot: prevents two patients taking the same time,
-- including a patient racing the receptionist.
create unique index if not exists booking_slot_live_idx
    on booking (date, time)
    where status in ('new', 'confirmed', 'arrived', 'done');

-- Optional: keep sessions tidy.
create index if not exists session_expiry_idx on session (expires_at);

-- Patient follow-up: one row per visit session, so the clinic keeps a running
-- log for each patient across visits instead of one free-text note.
create table if not exists visit_session (
    id         uuid primary key default gen_random_uuid(),
    patient_id uuid not null references patient (id) on delete cascade,
    date       date not null,
    done       text not null default '',
    plan       text not null default '',
    next_plan  text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists visit_session_patient_idx on visit_session (patient_id, date desc);

-- Clinical charting for a session: the standard steps picked in English, and
-- whether the course of treatment is finished or the patient comes back.
alter table visit_session add column if not exists steps text[] not null default '{}';
alter table visit_session add column if not exists course_done boolean not null default false;

-- Patient X-rays: the bytes live in the database, so they are only reachable
-- through an authenticated request, never a public file URL.
create table if not exists xray_image (
    id         uuid primary key default gen_random_uuid(),
    patient_id uuid not null references patient (id) on delete cascade,
    filename   text not null default '',
    mime       text not null default 'image/jpeg',
    byte_size  integer not null default 0,
    data       bytea not null,
    note       text not null default '',
    created_at timestamptz not null default now()
);

create index if not exists xray_patient_idx on xray_image (patient_id, created_at desc);

-- Per-clinic token the bridge program on the clinic PC posts new X-rays with.
alter table clinic_settings add column if not exists ingest_token text;

-- X-rays can arrive from the bridge before anyone picked the patient:
-- they wait in an unassigned queue instead of being attached to the wrong file.
alter table xray_image alter column patient_id drop not null;
create index if not exists xray_open_idx on xray_image (created_at desc) where patient_id is null;

-- The patient whose file the staff member has open, so the bridge knows where a
-- new X-ray belongs. Expires after a short idle window.
alter table clinic_settings add column if not exists current_patient_id uuid references patient (id) on delete set null;
alter table clinic_settings add column if not exists current_patient_at timestamptz;

-- The bridge on the clinic PC gets its own upload-only credential, separate from
-- anything a staff session or the old clinic token could do. It can post an image
-- and ask which patient is open; it can never read a stored image or a record.
alter table clinic_settings add column if not exists bridge_token text;
alter table clinic_settings add column if not exists bridge_token_prev text;
alter table clinic_settings add column if not exists bridge_token_prev_until timestamptz;
alter table clinic_settings add column if not exists bridge_last_seen timestamptz;

-- How the bridge files a new image: 'queue' (safe default: every image waits for a
-- staff tap) or 'auto' (attach to the file that was open at capture). The portal
-- owns this so the switch on the settings page reaches every installed bridge.
alter table clinic_settings add column if not exists bridge_bind_mode text not null default 'queue';

-- One-time short code the staff member reads off الإعدادات and types once into the
-- bridge, so the long credential never travels through chat.
create table if not exists bridge_pair_code (
    code       text primary key,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    used_at    timestamptz
);

-- Every time a staff member opens a patient file we keep a line here, so the
-- bridge can ask "who was open at the instant this image was written" instead
-- of "who is open now" - that is what makes a late upload land correctly.
create table if not exists current_patient_log (
    id         bigserial primary key,
    patient_id uuid not null references patient (id) on delete cascade,
    marked_at  timestamptz not null default now()
);
create index if not exists current_patient_log_idx on current_patient_log (marked_at desc);
