const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const app = document.getElementById('app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => (n < 10 ? '0' + n : '' + n);
const money = (n) => Number(n || 0).toLocaleString('en-US') + ' ج.م';
// Every time on the site is shown in 12-hour form: 15:00 -> 3:00 pm.
const fmtTime = (v) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? '').trim());
    if (!m) return String(v ?? '');
    const hour = Number(m[1]);
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    return h12 + ':' + m[2] + ' ' + (hour < 12 ? 'am' : 'pm');
};
const isoOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const dateLabel = (iso) => { const p = String(iso).slice(0, 10).split('-'); return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : iso; };
const shortDate = (iso) => { const p = String(iso).slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] : iso; };
const dayName = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); const dt = new Date(y, m - 1, d); return isNaN(dt) ? '' : DAYS[dt.getDay()]; };

let config = { services: [], slots: [] };
let form = { name: '', phone: '', age: '', address: '', service: '', date: '', time: '' };
let taken = new Set();
let booked = null;
let error = '';

function days() {
    const out = [];
    const base = new Date();
    base.setHours(12, 0, 0, 0);
    for (let i = 0; i < 14; i += 1) {
        const d = new Date(base.getTime() + i * 86400000);
        out.push(isoOf(d));
    }
    return out;
}

function priceOf(name) {
    const found = config.services.find((s) => s.name === name);
    return found ? found.price : 0;
}

async function loadTaken() {
    const res = await fetch('/api/public/slots?date=' + encodeURIComponent(form.date));
    const payload = await res.json().catch(() => ({ taken: [] }));
    taken = new Set(payload.taken || []);
}

function render() {
    document.title = 'حجز كشف - ' + (((config.clinic || {}).name) || 'العيادة');
    if (booked) {
        app.innerHTML = '<section class="panel success">' +
            '<span class="check">✓</span><h2 class="panel-title">تم تسجيل حجزك</h2>' +
            '<p class="lead">طلبك وصل لسجل العيادة، والاستقبال هيكلمك على <bdi>' + esc(booked.phone) + '</bdi> يأكد الميعاد.</p>' +
            '<dl class="receipt">' +
            '<div><dt>الاسم</dt><dd>' + esc(booked.name) + '</dd></div>' +
            '<div><dt>الخدمة</dt><dd>' + esc(booked.service) + '</dd></div>' +
            '<div><dt>يوم الكشف</dt><dd>' + dayName(booked.date) + ' <bdi>' + dateLabel(booked.date) + '</bdi></dd></div>' +
            '<div><dt>التوقيت</dt><dd><bdi>' + esc(fmtTime(booked.time)) + '</bdi></dd></div>' +
            '<div><dt>سعر الخدمة</dt><dd>' + money(booked.price) + '</dd></div>' +
            '</dl><p class="hint">الدفع في العيادة يوم الكشف.</p>' +
            '<button class="btn gold wide" id="again">احجز مريض تاني</button></section>';
        document.getElementById('again').addEventListener('click', () => { booked = null; form.time = ''; render(); });
        return;
    }

    app.innerHTML = '<header class="hero"><div class="brand"><span class="mark">' +
        '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5.5c-1.6-1.4-3.4-1.9-5-1.2C5 5.2 4.2 7.4 4.7 9.9c.4 2.2.9 3.2 1.2 5.2.3 1.9.5 3.4 1.5 3.6 1.1.2 1.3-1.6 1.7-3.1.3-1.2.7-1.9 1.5-1.9.9 0 1.2.7 1.5 1.9.4 1.5.6 3.3 1.7 3.1 1-.2 1.2-1.7 1.5-3.6.3-2 .8-3 1.2-5.2.5-2.5-.3-4.7-2.3-5.6-1.6-.7-3.4-.2-5 1.2Z"/></svg>' +
        '</span><div>' + (((config.clinic || {}).doctor) ? '<p class="eyebrow">' + esc((config.clinic || {}).name || '') + '</p>' : '') + '<h1 class="clinic">' + esc((config.clinic || {}).doctor || (config.clinic || {}).name || 'العيادة') + '</h1></div></div>' +
        '<p class="tag">' + (((config.clinic || {}).address) ? esc(config.clinic.address) + ((config.clinic || {}).phone ? ' · ' + esc(config.clinic.phone) : '') : 'احجز كشف في دقيقة') + '</p></header>' +
        '<section class="panel" style="margin-top:16px">' +
        '<h2 class="panel-title">احجز كشف</h2>' +
        '<p class="lead">اكتب بياناتك واختار الميعاد، والحجز يظهر في سجل العيادة على طول.</p>' +
        '<form class="form" id="book-form">' +
        '<label class="field"><span>اسم المريض</span><input class="inp" name="name" value="' + esc(form.name) + '" placeholder="الاسم بالكامل" required></label>' +
        '<label class="field"><span>رقم الهاتف</span><input class="inp" name="phone" inputmode="tel" value="' + esc(form.phone) + '" placeholder="01xxxxxxxxx" required></label>' +
        '<div class="two"><label class="field"><span>العمر</span><input class="inp" name="age" inputmode="numeric" value="' + esc(form.age) + '" placeholder="مثال 30"></label>' +
        '<label class="field"><span>العنوان</span><input class="inp" name="address" value="' + esc(form.address) + '" placeholder="الحي - المدينة"></label></div>' +
        '<div class="chips-group"><span class="label">الخدمة المطلوبة</span><div class="chips">' +
        config.services.map((s) => '<button type="button" class="chip' + (form.service === s.name ? ' on' : '') + '" data-service="' + esc(s.name) + '">' + esc(s.name) + '</button>').join('') +
        '</div></div>' +
        '<p class="hint">سعر الخدمة: <b>' + money(priceOf(form.service)) + '</b>، الدفع في العيادة.</p>' +
        '<div class="chips-group"><span class="label">يوم الكشف</span><div class="days">' +
        days().map((iso) => '<button type="button" class="day' + (form.date === iso ? ' on' : '') + '" data-day="' + iso + '"><span>' + dayName(iso) + '</span><b>' + shortDate(iso) + '</b></button>').join('') +
        '</div></div>' +
        '<div class="chips-group"><span class="label">توقيت الكشف</span><div class="slots">' +
        config.slots.map((slot) => '<button type="button" class="slot' + (form.time === slot ? ' on' : '') + '" data-slot="' + slot + '"' + (taken.has(slot) ? ' disabled' : '') + '>' + fmtTime(slot) + '</button>').join('') +
        '</div><p class="hint">المواعيد المشطوبة محجوزة قبل كده.</p></div>' +
        (error ? '<p class="error" role="alert">' + esc(error) + '</p>' : '') +
        '<button class="btn gold wide" type="submit">تأكيد الحجز</button>' +
        '</form></section>';
}

app.addEventListener('input', (event) => {
    const el = event.target;
    if (el && el.name) form[el.name] = el.value;
});

app.addEventListener('click', async (event) => {
    const service = event.target.closest('[data-service]');
    if (service) { form.service = service.dataset.service; render(); return; }
    const day = event.target.closest('[data-day]');
    if (day) {
        form.date = day.dataset.day;
        await loadTaken();
        if (taken.has(form.time)) form.time = '';
        render();
        return;
    }
    const slot = event.target.closest('[data-slot]');
    if (slot) { form.time = slot.dataset.slot; render(); }
});

app.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.target).entries());
    form = { ...form, ...values };
    error = '';
    if (!form.service) { error = 'اختار الخدمة الأول.'; render(); return; }
    if (!form.time) { error = 'اختار ميعاد الكشف من المواعيد الفاضية.'; render(); return; }
    const res = await fetch('/api/public/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, service: form.service, date: form.date }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) { error = payload.error || 'مش قادر أسجل الحجز.'; render(); return; }
    booked = { ...form, price: payload.booking.price };
    await loadTaken();
    render();
});

(async () => {
    const res = await fetch('/api/public/config');
    config = await res.json();
    form.service = config.services[0] ? config.services[0].name : '';
    form.date = isoOf(new Date());
    await loadTaken();
    render();
})();
