-- Demo seed: services, his two existing patients and their bookings.
-- Used only by the local PGlite demo (no DATABASE_URL). On a real database run
-- `node migrate.mjs --seed` instead, which seeds the same rows.

insert into service (name, price) values
    ('كشف وتشخيص', 150),
    ('ازالة جير', 400),
    ('حشو', 350),
    ('خلع', 300),
    ('علاج عصب', 900),
    ('تقويم', 6000),
    ('طقم متحرك', 3500),
    ('زراعة أسنان', 9000)
on conflict (name) do nothing;

insert into patient (id, name, address, phone, age, notes) values
    ('11111111-1111-4111-8111-111111111111', 'احمد محمد محمد', 'مدينة نصر - القاهرة', '1234567890', '30', 'مريض سكر (متابعة)'),
    ('22222222-2222-4222-8222-222222222222', 'محمد احمد محمد', 'عين شمس - القاهرة', '201234567890', '57', 'مريض سيولة + سكر')
on conflict (id) do nothing;

insert into booking (id, patient_id, service, date, day, time, status, plan, price, paid, source) values
    ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'ازالة جير', '2024-10-23', 'الاحد', '15:00', 'confirmed', 'خلع + تقويم', 400, 0, 'staff'),
    ('44444444-4444-4444-8444-444444444444', '22222222-2222-4222-8222-222222222222', 'طقم متحرك', '2024-10-24', 'الاثنين', '17:00', 'confirmed', '', 3500, 0, 'staff')
on conflict (id) do nothing;
