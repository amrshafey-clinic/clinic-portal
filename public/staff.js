const STATUS_LABEL = { new: 'جديد', confirmed: 'مؤكد', arrived: 'وصل', done: 'تم الكشف', noshow: 'لم يحضر', cancelled: 'ملغي' };
const STATUSES = ['new', 'confirmed', 'arrived', 'done', 'noshow', 'cancelled'];
const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const SLOTS = ['15:00', '15:30', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00'];

let data = { patients: [], bookings: [], visits: [], prices: {} };
let tab = 'home';
let q = '';
let dateFilter = 'all';
let statusFilter = 'all';
let weekOffset = 0;
let selectedDay = '';
let followPatientId = '';
let followQ = '';
let patientId = '';
let globalQ = '';
let sheet = null;
let notice = '';

const app = document.getElementById('app');
const dialog = document.getElementById('sheet');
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

function isoOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

// Times are picked from the clinic's slots and shown in 12-hour form.
function timeOptions(selected) {
    const set = new Set(SLOTS);
    if (selected && !set.has(selected)) set.add(selected);
    const pick = selected || SLOTS[0];
    return Array.from(set).sort().map((t) => '<option value="' + t + '"' + (t === pick ? ' selected' : '') + '>' + fmtTime(t) + '</option>').join('');
}
function todayIso() { return isoOf(new Date()); }
function addDays(iso, n) { const [y, m, d] = iso.split('-').map(Number); const dt = new Date(y, m - 1, d); dt.setDate(dt.getDate() + n); return isoOf(dt); }
function dayName(iso) { const [y, m, d] = String(iso).split('-').map(Number); const dt = new Date(y, m - 1, d); return isNaN(dt) ? '' : DAYS[dt.getDay()]; }
function dateLabel(iso) { const p = String(iso).slice(0, 10).split('-'); return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : iso; }
function shortDate(iso) { const p = String(iso).slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] : iso; }
selectedDay = todayIso();

async function api(path, method = 'GET', body) {
    const res = await fetch(path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { window.location.href = '/login'; throw new Error('auth'); }
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || 'حصل خطأ.');
    return payload;
}

const patientOf = (id) => data.patients.find((p) => p.id === id);
const bookingOf = (id) => data.bookings.find((b) => b.id === id);
const badge = (status) => '<span class="badge b-' + status + '">' + STATUS_LABEL[status] + '</span>';

function row(b, p) {
    const due = Math.max(0, b.price - b.paid);
    return '<li class="card">' +
        '<div class="card-head"><div><p class="card-name">' + esc(p.name) + '</p>' +
        '<p class="card-sub">' + esc(b.service) + ' · ' + (b.day || dayName(b.date)) + ' <bdi>' + dateLabel(b.date) + '</bdi> · <bdi>' + esc(fmtTime(b.time)) + '</bdi></p></div>' +
        badge(b.status) + '</div>' +
        '<dl class="fields">' +
        '<div><dt>العنوان</dt><dd>' + esc(p.address || '-') + '</dd></div>' +
        '<div><dt>رقم الهاتف</dt><dd><bdi>' + esc(p.phone || '-') + '</bdi></dd></div>' +
        '<div><dt>العمر</dt><dd>' + esc(p.age || '-') + '</dd></div>' +
        '<div><dt>الخدمة</dt><dd>' + esc(b.service) + '</dd></div>' +
        '<div><dt>تاريخ الحجز</dt><dd><bdi>' + dateLabel(b.date) + '</bdi></dd></div>' +
        '<div><dt>توقيت الحجز</dt><dd><bdi>' + esc(fmtTime(b.time)) + '</bdi></dd></div>' +
        '<div><dt>خطة العلاج (بعد الكشف)</dt><dd>' + esc(b.plan || '-') + '</dd></div>' +
        '<div><dt>الملاحظات</dt><dd>' + esc(p.notes || '-') + '</dd></div>' +
        '<div><dt>الحساب</dt><dd>' + (due > 0 ? 'متبقي ' + money(due) : 'مدفوع') + '</dd></div>' +
        '</dl>' +
        '<div class="row">' +
        (b.status === 'new' ? '<button class="btn sm gold" data-action="status" data-id="' + b.id + '" data-status="confirmed">تأكيد الحجز</button>' : '') +
        (b.status === 'confirmed' ? '<button class="btn sm" data-action="status" data-id="' + b.id + '" data-status="arrived">تسجيل وصول</button>' : '') +
        (b.status === 'arrived' ? '<button class="btn sm" data-action="status" data-id="' + b.id + '" data-status="done">تم الكشف</button>' : '') +
        '<button class="btn sm" data-action="open-file" data-patient="' + p.id + '" data-booking="' + b.id + '">الملف</button>' +
        '</div></li>';
}

function registerPanel() {
    const today = todayIso();
    const rows = data.bookings
        .map((b) => ({ b, p: patientOf(b.patientId) }))
        .filter((r) => r.p)
        .sort((x, y) => ((x.b.date + x.b.time) < (y.b.date + y.b.time) ? 1 : -1));

    const filtered = rows.filter(({ b, p }) => {
        if (q && !(p.name.includes(q) || (p.phone || '').includes(q))) return false;
        if (statusFilter !== 'all' && b.status !== statusFilter) return false;
        if (dateFilter === 'today' && b.date !== today) return false;
        if (dateFilter === 'upcoming' && b.date <= today) return false;
        if (dateFilter === 'past' && b.date >= today) return false;
        return true;
    });
    const pending = data.bookings.filter((b) => b.status === 'new').length;

    return '<section class="panel">' +
        '<div class="panel-head"><h2 class="panel-title">سجل المرضى</h2><div class="row">' +
        '<a class="btn sm" href="/book" target="_blank" rel="noopener">صفحة حجز المرضى</a>' +
        '<button class="btn sm gold" data-action="new-patient">مريض جديد</button></div></div>' +
        '<div class="tools">' +
        '<label class="field"><span>بحث بالاسم أو الموبايل</span><input class="inp" id="search" value="' + esc(q) + '" placeholder="اكتب حرفين وابحث"></label>' +
        '<div class="chips-group"><span class="label">التاريخ</span><div class="chips">' +
        [['all', 'الكل'], ['today', 'اليوم'], ['upcoming', 'قادم'], ['past', 'سابق']].map(([v, l]) =>
            '<button class="chip' + (dateFilter === v ? ' on' : '') + '" data-action="date-filter" data-value="' + v + '">' + l + '</button>').join('') +
        '</div></div>' +
        '<div class="chips-group"><span class="label">حالة الحجز</span><div class="chips">' +
        [['all', 'الكل']].concat(STATUSES.map((s) => [s, STATUS_LABEL[s]])).map(([v, l]) =>
            '<button class="chip' + (statusFilter === v ? ' on' : '') + '" data-action="status-filter" data-value="' + v + '">' + l + '</button>').join('') +
        '</div></div></div>' +
        '<p class="count">' + filtered.length + ' من ' + rows.length + ' حجز' + (pending ? ' · ' + pending + ' طلب جديد مستني تأكيد' : '') + '</p>' +
        (filtered.length
            ? '<ul class="cards">' + filtered.map(({ b, p }) => row(b, p)).join('') + '</ul>'
            : '<div class="empty"><p>مفيش حجوزات مطابقة للبحث أو الفلتر.</p><button class="btn sm" data-action="clear-filters">امسح البحث والفلتر</button></div>') +
        '</section>';
}

function schedulePanel() {
    const today = todayIso();
    const week = [];
    for (let i = 0; i < 7; i += 1) {
        const iso = addDays(today, weekOffset * 7 + i);
        const count = data.bookings.filter((b) => b.date === iso && b.status !== 'cancelled' && b.status !== 'noshow').length;
        week.push({ iso, count });
    }
    const day = data.bookings
        .filter((b) => b.date === selectedDay)
        .sort((a, b) => (a.time < b.time ? -1 : 1))
        .map((b) => ({ b, p: patientOf(b.patientId) }))
        .filter((r) => r.p);

    return '<section class="panel">' +
        '<div class="panel-head"><h2 class="panel-title">المواعيد</h2><div class="row">' +
        '<button class="btn sm" data-action="today">النهاردة</button>' +
        '<button class="btn sm gold" data-action="new-patient">حجز جديد</button></div></div>' +
        '<div class="week-nav"><button class="arrow" data-action="week" data-delta="-1" aria-label="الأسبوع اللي فات">‹</button>' +
        '<span class="week-label">أسبوع <bdi>' + shortDate(week[0].iso) + '</bdi> إلى <bdi>' + shortDate(week[6].iso) + '</bdi></span>' +
        '<button class="arrow" data-action="week" data-delta="1" aria-label="الأسبوع الجاي">›</button></div>' +
        '<div class="week">' + week.map((d) =>
            '<button class="weekday' + (d.iso === selectedDay ? ' on' : '') + (d.iso === today ? ' today' : '') + '" data-action="day" data-iso="' + d.iso + '">' +
            '<span>' + dayName(d.iso) + '</span><b>' + shortDate(d.iso) + '</b><i class="dot' + (d.count ? ' on' : '') + '">' + (d.count || '') + '</i></button>').join('') +
        '</div>' +
        '<p class="label">' + dayName(selectedDay) + ' <bdi>' + dateLabel(selectedDay) + '</bdi> · ' + day.length + ' موعد</p>' +
        (day.length
            ? '<ul class="appts">' + day.map(({ b, p }) =>
                '<li class="appt"><div class="appt-top"><bdi class="time">' + esc(fmtTime(b.time)) + '</bdi>' +
                '<div class="who"><b>' + esc(p.name) + '</b><span>' + esc(b.service) + ' · متبقي ' + money(Math.max(0, b.price - b.paid)) + '</span></div>' +
                badge(b.status) + '</div><div class="appt-actions">' +
                (b.status === 'new' ? '<button class="btn sm gold" data-action="status" data-id="' + b.id + '" data-status="confirmed">تأكيد</button>' : '') +
                (b.status === 'confirmed' ? '<button class="btn sm gold" data-action="status" data-id="' + b.id + '" data-status="arrived">وصل</button>' +
                    '<button class="btn sm" data-action="status" data-id="' + b.id + '" data-status="noshow">لم يحضر</button>' : '') +
                (b.status === 'arrived' ? '<button class="btn sm gold" data-action="status" data-id="' + b.id + '" data-status="done">تم الكشف</button>' : '') +
                '<button class="btn sm" data-action="open-file" data-patient="' + p.id + '" data-booking="' + b.id + '">الملف</button>' +
                '</div></li>').join('') + '</ul>'
            : '<div class="empty"><p>مفيش مواعيد في اليوم ده.</p><button class="btn sm" data-action="new-patient">حجز جديد</button></div>') +
        '<p class="label">نظرة على الأسبوع</p>' +
        '<div class="weeklist">' + week.map((d) => {
            const items = data.bookings
                .filter((b) => b.date === d.iso && b.status !== 'cancelled')
                .sort((a, b) => (a.time < b.time ? -1 : 1));
            return '<button class="weekrow' + (d.iso === selectedDay ? ' on' : '') + '" data-action="day" data-iso="' + d.iso + '">' +
                '<span class="wd">' + dayName(d.iso) + ' <bdi>' + shortDate(d.iso) + '</bdi></span>' +
                '<span class="wl">' + (items.length
                    ? items.map((b) => '<bdi>' + esc(fmtTime(b.time)) + '</bdi> ' + esc((patientOf(b.patientId) || {}).name || '')).join(' · ')
                    : 'مفيش مواعيد') + '</span>' +
                '<span class="badge ' + (items.length ? 'b-confirmed' : 'b-cancelled') + '">' + items.length + '</span></button>';
        }).join('') + '</div>' +
        '</section>';
}

function moneyPanel() {
    const active = data.bookings.filter((b) => b.status !== 'cancelled');
    const total = active.reduce((s, b) => s + Number(b.price), 0);
    const paid = active.reduce((s, b) => s + Math.min(Number(b.paid), Number(b.price)), 0);
    const due = Math.max(0, total - paid);
    const outstanding = active.filter((b) => b.price - b.paid > 0);
    const services = Object.keys(data.prices);

    return '<section class="panel">' +
        '<div class="panel-head"><h2 class="panel-title">الحسابات</h2></div>' +
        '<div class="money"><div><span>المحصّل</span><b>' + money(paid) + '</b></div>' +
        '<div><span>المتبقي</span><b class="due">' + money(due) + '</b></div>' +
        '<div><span>إجمالي الخدمات</span><b>' + money(total) + '</b></div></div>' +
        '<p class="label">حجوزات عليها متبقي</p>' +
        (outstanding.length ? '<ul class="agenda">' + outstanding.map((b) => {
            const p = patientOf(b.patientId);
            if (!p) return '';
            return '<li><div class="who"><b>' + esc(p.name) + '</b><span>' + esc(b.service) + ' · <bdi>' + dateLabel(b.date) + '</bdi> · دفع ' + money(b.paid) + ' من ' + money(b.price) + '</span></div>' +
                '<div class="side"><b class="due">' + money(b.price - b.paid) + '</b><div class="row">' +
                '<button class="btn sm gold" data-action="collect" data-id="' + b.id + '">تحصيل الباقي</button>' +
                '<button class="btn sm" data-action="open-file" data-patient="' + p.id + '" data-booking="' + b.id + '">الملف</button>' +
                '</div></div></li>';
        }).join('') + '</ul>' : '<p class="empty">مفيش مبالغ متبقية.</p>') +
        '<p class="label">أسعار الخدمات</p><p class="hint">الأسعار دي مبدئية، عدّلها لأسعار العيادة وهتتطبق على الحجوزات الجديدة.</p>' +
        '<div class="prices">' + services.map((s) =>
            '<div class="price-row"><span>' + esc(s) + '</span><input class="inp" type="number" min="0" value="' + Number(data.prices[s] || 0) + '" data-action="price" data-service="' + esc(s) + '" aria-label="سعر ' + esc(s) + '"></div>').join('') +
        '</div></section>';
}

/* ---------- patient follow-up ---------- */

// Standard clinical steps, kept in English the way the dentist charts.
const VISIT_STEPS = ['Access', 'Mechanical', 'Obturation', 'Restoration', 'Extraction', 'Crown', 'Scaling / Cleaning'];
const ORDINALS = ['الأولى', 'التانية', 'التالتة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة', 'التامنة', 'التاسعة', 'العاشرة',
    'الـ11', 'الـ12', 'الـ13', 'الـ14', 'الـ15', 'الـ16', 'الـ17', 'الـ18', 'الـ19', 'الـ20'];

const sessionLabel = (n) => 'الجلسة ' + (ORDINALS[n - 1] || 'رقم ' + n);

// Oldest first: the log reads as a course of treatment.
function visitsOf(patientId) {
    return (data.visits || [])
        .filter((v) => v.patientId === patientId)
        .sort((a, b) => (a.date > b.date ? 1 : a.date < b.date ? -1 : 0));
}

function stepTags(steps) {
    return (steps || []).map((s) => '<span class="step-tag">' + esc(s) + '</span>').join('');
}

function followPanel() {
    const needle = followQ.trim();
    const patients = data.patients.filter((p) => !needle || p.name.includes(needle) || String(p.phone || '').includes(needle));
    const selected = patientOf(followPatientId);
    const visits = selected ? visitsOf(selected.id) : [];
    const finished = visits.length ? visits[visits.length - 1].courseDone : false;

    return '<section class="panel">' +
        '<div class="panel-head"><h2 class="panel-title">متابعة المرضى</h2>' +
        (selected ? '<button class="btn sm gold" data-action="new-visit" data-patient="' + selected.id + '">جلسة جديدة</button>' : '') + '</div>' +
        '<p class="hint">سجل جلسات لكل مريض بالترتيب: خطوات الجلسة بالإنجليزي، اللي اتعمل، خطة العلاج، والجلسة الجاية محتاجة إيه.</p>' +
        '<label class="field"><span>اختار المريض</span><input class="inp" id="follow-search" value="' + esc(followQ) + '" placeholder="اكتب اسم المريض أو الموبايل"></label>' +
        (patients.length
            ? '<div class="chips">' + patients.map((p) => {
                const n = visitsOf(p.id).length;
                return '<button class="chip' + (p.id === followPatientId ? ' on' : '') + '" data-action="pick-patient" data-patient="' + p.id + '">' +
                    esc(p.name) + (n ? ' · ' + n : '') + '</button>';
            }).join('') + '</div>'
            : '<p class="empty">مفيش مريض بالاسم ده.</p>') +
        (selected
            ? '<div class="row"><p class="label">' + esc(selected.name) + ' · ' + visits.length + ' جلسة</p>' +
              (visits.length ? '<span class="badge ' + (finished ? 'b-confirmed' : 'b-new') + '">' + (finished ? 'العلاج خلص' : 'محتاج جلسة تانية') + '</span>' : '') + '</div>' +
              (visits.length
                ? '<ul class="history">' + visits.map((v, i) =>
                    '<li><div class="history-head"><span><b>' + sessionLabel(i + 1) + '</b> · <bdi>' + dateLabel(v.date) + '</bdi></span>' +
                    '<span class="row"><button class="btn sm" data-action="edit-visit" data-patient="' + selected.id + '" data-id="' + v.id + '">تعديل</button>' +
                    '<button class="btn sm danger" data-action="delete-visit" data-id="' + v.id + '">حذف</button></span></div>' +
                    ((v.steps || []).length ? '<p class="steps">' + stepTags(v.steps) + '</p>' : '') +
                    (v.done ? '<p class="note"><b>اللي اتعمل: </b>' + esc(v.done) + '</p>' : '') +
                    (v.plan ? '<p class="note"><b>خطة العلاج: </b>' + esc(v.plan) + '</p>' : '') +
                    (v.courseDone
                        ? '<p class="note"><b>الجلسة الجاية: </b>العلاج خلص، مش محتاج جلسة تانية</p>'
                        : (v.nextPlan ? '<p class="note"><b>الجلسة الجاية: </b>' + esc(v.nextPlan) + '</p>' : '<p class="note"><b>الجلسة الجاية: </b>لسه محتاج جلسة تانية</p>')) +
                    '</li>').join('') + '</ul>'
                : '<div class="empty"><p>مفيش جلسات مسجلة للمريض ده لسه.</p>' +
                  '<button class="btn sm gold" data-action="new-visit" data-patient="' + selected.id + '">سجّل أول جلسة</button></div>') +
              xrayBlock(selected)
            : '<p class="empty">اختار مريض من فوق عشان تشوف سجل جلساته.</p>') +
        '</section>';
}

let markedId = '';

// Tell the server which patient's file is open, so an X-ray coming from the
// clinic PC lands on the right person. The server forgets it after 45 minutes.
function markCurrent(id) {
    if (!id || markedId === id) return;
    markedId = id;
    api('/api/patients/' + id + '/current', 'POST', {}).catch(() => { markedId = ''; });
}

function openXrays() {
    return (data.xrays || []).filter((x) => !x.patientId);
}

function queueBlock(patient) {
    const images = openXrays();
    if (!images.length) return '';
    return '<div class="queue"><p class="label">صور مستنية تتحدد (' + images.length + ')</p>' +
        '<p class="hint">وصلت من الجهاز ومحدش كان مفتوح، أو من غير اسم. حطها على المريض اللي قدامك بضغطة.</p>' +
        '<div class="xray-grid">' + images.map((x) => {
            const isImage = String(x.mime || '').startsWith('image/');
            return '<div class="xray">' +
                (isImage
                    ? '<a href="/api/xrays/' + x.id + '" target="_blank" rel="noopener"><img src="/api/xrays/' + x.id + '" alt="أشعة ' + esc(x.date) + '" loading="lazy"></a>'
                    : '<a class="file" href="/api/xrays/' + x.id + '" target="_blank" rel="noopener">' + esc(x.filename || 'DICOM') + '</a>') +
                '<span>' + esc(x.date) + '</span>' +
                '<button class="btn sm gold" data-action="assign-xray" data-id="' + x.id + '" data-patient="' + patient.id + '">حطها على المريض ده</button>' +
                '<button class="btn sm danger" data-action="delete-xray" data-id="' + x.id + '">حذف</button>' +
                '</div>';
        }).join('') + '</div></div>';
}

function xrayBlock(patient) {
    const images = (data.xrays || []).filter((x) => x.patientId === patient.id);
    return '<div class="xray-box"><p class="label">أشعة المريض</p>' +
        '<label class="drop" id="xray-drop" data-patient="' + patient.id + '">' +
        '<input type="file" id="xray-file" accept="image/*,application/dicom,.dcm" multiple hidden>' +
        '<b>اسحب صورة الأشعة هنا</b><span class="hint">أو اضغط للاختيار من الجهاز · JPEG / PNG من Nanopix أو DICOM</span></label>' +
        (images.length
            ? '<div class="xray-grid">' + images.map((x) => {
                const isImage = String(x.mime || '').startsWith('image/');
                return '<div class="xray">' +
                    (isImage
                        ? '<a href="/api/xrays/' + x.id + '" target="_blank" rel="noopener"><img src="/api/xrays/' + x.id + '" alt="أشعة ' + esc(x.date) + '" loading="lazy"></a>'
                        : '<a class="file" href="/api/xrays/' + x.id + '" target="_blank" rel="noopener">' + esc(x.filename || 'DICOM') + '</a>') +
                    '<span>' + esc(x.date) + (x.byteSize ? ' · ' + Math.max(1, Math.round(Number(x.byteSize) / 1024)) + ' KB' : '') + '</span>' +
                    '<button class="btn sm danger" data-action="delete-xray" data-id="' + x.id + '">حذف</button>' +
                    '</div>';
            }).join('') + '</div>'
            : '<p class="hint">مفيش أشعة مرفوعة للمريض ده.</p>') +
        '</div>';
}

async function uploadXrays(files, patientId) {
    for (const file of Array.from(files || [])) {
        if (!file) continue;
        const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
        });
        await api('/api/patients/' + patientId + '/xrays', 'POST', {
            filename: file.name,
            mime: file.type || 'application/octet-stream',
            dataBase64: dataUrl,
        });
    }
    await load();
}

function visitSheet(patientId, visitId) {
    const p = patientOf(patientId);
    const v = visitId ? (data.visits || []).find((x) => x.id === visitId) : null;
    const picked = (v && v.steps) || [];
    openSheet('<div class="sheet-top"><div><p class="sheet-title">' + (v ? 'تعديل الجلسة' : 'جلسة جديدة') + '</p>' +
        '<p class="sheet-sub">' + esc(p ? p.name : '') + ' · ' + sessionLabel((visitsOf(patientId).length || 0) + (v ? 0 : 1)) + '</p></div>' +
        '<button class="close" data-action="close-sheet" aria-label="إغلاق">✕</button></div>' +
        '<form class="form" data-form="visit" data-id="' + (v ? v.id : '') + '" data-patient="' + patientId + '">' +
        '<label class="field"><span>تاريخ الجلسة</span><input class="inp" type="date" name="date" value="' + (v ? v.date : todayIso()) + '" required></label>' +
        '<div class="field"><span>خطوات الجلسة (بالإنجليزي)</span><div class="chips">' +
        VISIT_STEPS.map((st) => '<button type="button" class="chip' + (picked.includes(st) ? ' on' : '') + '" data-action="toggle-step" data-step="' + esc(st) + '">' + esc(st) + '</button>').join('') +
        '</div><input type="hidden" name="steps" value="' + esc(picked.filter((x) => VISIT_STEPS.includes(x)).join(',')) + '">' +
        '<input class="inp" name="stepsText" placeholder="أو اكتب خطوة تانية بنفسك" value="' + esc(picked.filter((x) => !VISIT_STEPS.includes(x)).join(', ')) + '"></div>' +
        '<label class="field"><span>اللي اتعمل في الجلسة (تفاصيل)</span><textarea class="inp" name="done" rows="2" placeholder="مثال: ضرس 6 علوي، تخدير موضعي">' + esc(v ? v.done : '') + '</textarea></label>' +
        '<label class="field"><span>خطة العلاج (بعد الكشف)</span><textarea class="inp" name="plan" rows="2" placeholder="مثال: علاج عصب + حشو + تاج">' + esc(v ? v.plan : '') + '</textarea></label>' +
        '<label class="field"><span>الجلسة الجاية محتاجة إيه</span><textarea class="inp" name="nextPlan" rows="2" placeholder="مثال: Obturation + Restoration">' + esc(v ? v.nextPlan : '') + '</textarea></label>' +
        '<label class="checkline"><input type="checkbox" name="courseDone"' + (v && v.courseDone ? ' checked' : '') + '> <span>العلاج خلص، مش محتاج جلسة تانية</span></label>' +
        '<p class="error" data-role="error" hidden></p>' +
        '<div class="row"><button class="btn gold" type="submit">حفظ الجلسة</button>' +
        '<button class="btn" type="button" data-action="close-sheet">إلغاء</button>' +
        (v ? '<button class="btn danger" type="button" data-action="delete-visit" data-id="' + v.id + '">حذف الجلسة</button>' : '') +
        '</div></form>');
}

/* ---------- dashboard ---------- */

function statusActions(b, p, compact) {
    const cls = compact ? 'btn sm' : 'btn sm';
    return '<div class="row">' +
        (b.status === 'new' ? '<button class="' + cls + ' gold" data-action="status" data-id="' + b.id + '" data-status="confirmed">تأكيد</button>' : '') +
        (b.status === 'confirmed' ? '<button class="' + cls + ' gold" data-action="status" data-id="' + b.id + '" data-status="arrived">وصل</button>' : '') +
        (b.status === 'arrived' ? '<button class="' + cls + ' gold" data-action="status" data-id="' + b.id + '" data-status="done">تم الكشف</button>' : '') +
        '<button class="' + cls + '" data-action="open-file" data-patient="' + p.id + '">الملف</button>' +
        '</div>';
}

let installEvt = null;
let pairCode = null;

window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installEvt = event;
    if (data) render();
});
window.addEventListener('appinstalled', () => {
    installEvt = null;
    try { localStorage.setItem('installHint', 'off'); } catch (error) {}
    if (data) render();
});

function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
}

function installCard() {
    if (isStandalone()) return '';
    let hidden = false;
    try { hidden = localStorage.getItem('installHint') === 'off'; } catch (error) {}
    if (hidden && !installEvt) return '';
    const head = '<div><b>ثبّت التطبيق على الموبايل</b><span>';
    if (installEvt) {
        return '<div class="installcard">' + head + 'يفتح من الشاشة الرئيسية زي أي تطبيق، من غير شريط المتصفح.</span></div>' +
            '<div class="row"><button class="btn sm gold" data-action="install-app">ثبّت التطبيق</button>' +
            '<button class="btn sm" data-action="dismiss-install">مش دلوقتي</button></div></div>';
    }
    if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
        return '<div class="installcard">' + head + 'من سفاري: زر المشاركة (المربع بالسهم) ← «إضافة إلى الشاشة الرئيسية».</span></div>' +
            '<div class="row"><button class="btn sm" data-action="dismiss-install">تمام</button></div></div>';
    }
    if (/android/i.test(navigator.userAgent)) {
        return '<div class="installcard">' + head + 'من قائمة كروم (⋮) ← «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».</span></div>' +
            '<div class="row"><button class="btn sm" data-action="dismiss-install">تمام</button></div></div>';
    }
    return '';
}

function homePanel() {
    const today = todayIso();
    const active = data.bookings.filter((b) => b.status !== 'cancelled');
    const todays = active.filter((b) => b.date === today).sort((a, b) => (a.time < b.time ? -1 : 1));
    const pending = active.filter((b) => b.status === 'new').sort((a, b) => ((a.date + a.time) < (b.date + b.time) ? -1 : 1));
    const waiting = todays.filter((b) => b.status === 'arrived');
    const due = active.reduce((sum, b) => sum + Math.max(0, Number(b.price) - Number(b.paid)), 0);
    const recent = data.patients.slice(-4).reverse();

    return '<section class="panel">' +
        '<div class="panel-head"><div><h2 class="panel-title">النهاردة</h2>' +
        '<p class="panel-sub">' + dayName(today) + ' <bdi>' + dateLabel(today) + '</bdi></p></div>' +
        '<div class="row"><button class="btn sm gold" data-action="new-patient">مريض جديد</button>' +
        '<a class="btn sm" href="/book" target="_blank" rel="noopener">صفحة الحجز</a></div></div>' +
        '<div class="stats2">' +
        '<div><b>' + todays.length + '</b><span>مواعيد النهاردة</span></div>' +
        '<div><b>' + pending.length + '</b><span>طلبات مستنية تأكيد</span></div>' +
        '<div><b>' + waiting.length + '</b><span>وصلوا مستنيين الكشف</span></div>' +
        '<div><b>' + money(due) + '</b><span>متبقي على المرضى</span></div>' +
        '</div>' + installCard() +
        (pending.length
            ? '<div class="attention"><p class="label">محتاج تأكيد (' + pending.length + ')</p>' + pending.slice(0, 4).map((b) => {
                const p = patientOf(b.patientId);
                if (!p) return '';
                return '<div class="att-row"><div class="who"><b>' + esc(p.name) + '</b>' +
                    '<span>' + esc(b.service) + ' · <bdi>' + dateLabel(b.date) + '</bdi> · <bdi>' + esc(fmtTime(b.time)) + '</bdi></span></div>' +
                    statusActions(b, p, true) + '</div>';
            }).join('') + '</div>'
            : '') +
        '<p class="label">مواعيد النهاردة (' + todays.length + ')</p>' +
        (todays.length
            ? '<ul class="appts">' + todays.map((b) => {
                const p = patientOf(b.patientId);
                if (!p) return '';
                return '<li class="appt"><div class="appt-top"><bdi class="time">' + esc(fmtTime(b.time)) + '</bdi>' +
                    '<div class="who"><b>' + esc(p.name) + '</b><span>' + esc(b.service) + ' · متبقي ' + money(Math.max(0, b.price - b.paid)) + '</span></div>' +
                    badge(b.status) + '</div>' + statusActions(b, p, true) + '</li>';
            }).join('') + '</ul>'
            : '<div class="empty"><p>مفيش مواعيد النهاردة.</p><button class="btn sm" data-action="new-patient">احجز مريض</button></div>') +
        (openXrays().length
            ? '<div class="attention"><p class="label">صور مستنية تتحدد (' + openXrays().length + ')</p>' +
              '<p class="hint">افتح ملف المريض واضغط «حطها على المريض ده».</p>' +
              '<div class="chips">' + openXrays().slice(0, 6).map((x) =>
                  '<a class="chip" href="/api/xrays/' + x.id + '" target="_blank" rel="noopener">صورة ' + esc(x.date) + '</a>').join('') + '</div></div>'
            : '') +
        '<p class="label">آخر مرضى اتضافوا</p>' +
        '<div class="chips">' + recent.map((p) =>
            '<button class="chip" data-action="open-file" data-patient="' + p.id + '">' + esc(p.name) + '</button>').join('') + '</div>' +
        '</section>';
}

/* ---------- full patient file ---------- */

function patientPage(id) {
    const p = patientOf(id);
    if (!p) return '<section class="panel"><div class="empty"><p>المريض مش موجود.</p>' +
        '<button class="btn sm" data-action="back">رجوع</button></div></section>';
    const list = data.bookings.filter((b) => b.patientId === id).sort((a, b) => ((a.date + a.time) < (b.date + b.time) ? 1 : -1));
    const visits = visitsOf(id);
    const total = list.filter((b) => b.status !== 'cancelled').reduce((sum, b) => sum + Number(b.price), 0);
    const paid = list.filter((b) => b.status !== 'cancelled').reduce((sum, b) => sum + Math.min(Number(b.paid), Number(b.price)), 0);
    const due = Math.max(0, total - paid);
    const finished = visits.length ? visits[visits.length - 1].courseDone : false;

    return '<section class="panel">' +
        '<div class="panel-head"><div class="row" style="align-items:center">' +
        '<button class="btn sm" data-action="back">‹ رجوع</button>' +
        '<div><h2 class="panel-title">' + esc(p.name) + '</h2>' +
        '<p class="panel-sub">' + (p.phone ? '<bdi>' + esc(p.phone) + '</bdi>' : 'مفيش رقم') + (p.age ? ' · ' + esc(p.age) + ' سنة' : '') + '</p></div></div>' +
        '<div class="row"><button class="btn sm gold" data-action="add-booking" data-patient="' + p.id + '">حجز جديد</button>' +
        '<button class="btn sm" data-action="new-visit" data-patient="' + p.id + '">جلسة جديدة</button>' +
        '<button class="btn sm" data-action="edit-patient" data-patient="' + p.id + '">تعديل البيانات</button></div></div>' +
        '<dl class="facts">' +
        '<div><dt>العنوان</dt><dd>' + esc(p.address || '-') + '</dd></div>' +
        '<div><dt>الملاحظات</dt><dd>' + esc(p.notes || '-') + '</dd></div>' +
        '<div><dt>الحالة</dt><dd>' + (visits.length ? (finished ? 'العلاج خلص' : 'تحت العلاج · ' + visits.length + ' جلسة') : 'لسه مفيش جلسات') + '</dd></div>' +
        '</dl>' +
        '<div class="money"><div><span>إجمالي الخدمات</span><b>' + money(total) + '</b></div>' +
        '<div><span>المدفوع</span><b>' + money(paid) + '</b></div>' +
        '<div><span>المتبقي</span><b class="' + (due > 0 ? 'due' : '') + '">' + money(due) + '</b></div></div>' +
        '<p class="label">الحجوزات (' + list.length + ')</p>' +
        (list.length
            ? '<ul class="history">' + list.map((b) =>
                '<li><div class="history-head"><span><bdi>' + dateLabel(b.date) + '</bdi> · <bdi>' + esc(fmtTime(b.time)) + '</bdi> · ' + (b.day || dayName(b.date)) + '</span>' + badge(b.status) + '</div>' +
                '<p>' + esc(b.service) + ' · ' + money(b.price) + '، مدفوع ' + money(b.paid) + '</p>' +
                (b.plan ? '<p class="note hint">خطة العلاج: ' + esc(b.plan) + '</p>' : '') +
                '<div class="row"><button class="btn sm" data-action="edit-booking" data-id="' + b.id + '" data-patient="' + p.id + '">تعديل الحجز</button>' +
                (b.status === 'new' ? '<button class="btn sm gold" data-action="status" data-id="' + b.id + '" data-status="confirmed">تأكيد</button>' : '') +
                '</div></li>').join('') + '</ul>'
            : '<p class="empty">مفيش حجوزات.</p>') +
        '<p class="label">سجل الجلسات (' + visits.length + ') ' + (visits.length ? (finished ? '· العلاج خلص' : '· محتاج جلسة تانية') : '') + '</p>' +
        (visits.length
            ? '<ul class="history">' + visits.map((v, i) =>
                '<li><div class="history-head"><span><b>' + sessionLabel(i + 1) + '</b> · <bdi>' + dateLabel(v.date) + '</bdi></span>' +
                '<span class="row"><button class="btn sm" data-action="edit-visit" data-patient="' + p.id + '" data-id="' + v.id + '">تعديل</button>' +
                '<button class="btn sm danger" data-action="delete-visit" data-id="' + v.id + '">حذف</button></span></div>' +
                ((v.steps || []).length ? '<p class="steps">' + stepTags(v.steps) + '</p>' : '') +
                (v.done ? '<p class="note"><b>اللي اتعمل: </b>' + esc(v.done) + '</p>' : '') +
                (v.plan ? '<p class="note"><b>خطة العلاج: </b>' + esc(v.plan) + '</p>' : '') +
                '<p class="note"><b>الجلسة الجاية: </b>' + (v.courseDone ? 'العلاج خلص، مش محتاج جلسة تانية' : (v.nextPlan || 'لسه محتاج جلسة تانية')) + '</p>' +
                '</li>').join('') + '</ul>'
            : '<div class="empty"><p>مفيش جلسات مسجلة لسه.</p>' +
              '<button class="btn sm gold" data-action="new-visit" data-patient="' + p.id + '">سجّل أول جلسة</button></div>') +
        queueBlock(p) +
        xrayBlock(p) +
        '</section>';
}

function globalResults() {
    const needle = globalQ.trim();
    if (!needle) return '';
    const hits = data.patients.filter((p) => p.name.includes(needle) || String(p.phone || '').includes(needle)).slice(0, 6);
    if (!hits.length) return '<div class="results"><p class="hint">مفيش مريض بالاسم أو الرقم ده.</p></div>';
    return '<div class="results">' + hits.map((p) => {
        const n = data.bookings.filter((b) => b.patientId === p.id).length;
        return '<button class="result" data-action="open-file" data-patient="' + p.id + '">' +
            '<b>' + esc(p.name) + '</b><span>' + (p.phone ? '<bdi>' + esc(p.phone) + '</bdi>' : '') + (n ? ' · ' + n + ' حجز' : '') + '</span></button>';
    }).join('') + '</div>';
}

function render() {
    document.title = (((data.settings || {}).name) || 'العيادة') + ' · سجل المرضى';
    const today = todayIso();
    const todayCount = data.bookings.filter((b) => b.date === today && b.status !== 'cancelled' && b.status !== 'noshow').length;
    const pending = data.bookings.filter((b) => b.status === 'new').length;
    app.innerHTML =
        '<header class="hero"><div class="brand"><span class="mark">' +
        '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5.5c-1.6-1.4-3.4-1.9-5-1.2C5 5.2 4.2 7.4 4.7 9.9c.4 2.2.9 3.2 1.2 5.2.3 1.9.5 3.4 1.5 3.6 1.1.2 1.3-1.6 1.7-3.1.3-1.2.7-1.9 1.5-1.9.9 0 1.2.7 1.5 1.9.4 1.5.6 3.3 1.7 3.1 1-.2 1.2-1.7 1.5-3.6.3-2 .8-3 1.2-5.2.5-2.5-.3-4.7-2.3-5.6-1.6-.7-3.4-.2-5 1.2Z"/></svg>' +
        '</span><div>' + (((data.settings || {}).doctor) ? '<p class="eyebrow">' + esc((data.settings || {}).name || '') + '</p>' : '') + '<h1 class="clinic">' + esc((data.settings || {}).doctor || (data.settings || {}).name || 'العيادة') + '</h1></div></div>' +
        '<p class="tag">' + (((data.settings || {}).address) ? esc(data.settings.address) + ((data.settings || {}).phone ? ' · ' + esc(data.settings.phone) : '') : 'سجل المرضى، المواعيد، الحسابات، وحجز الكشف') + '</p>' +
        '<div class="stats"><div><b>' + todayCount + '</b><span>حجوزات اليوم</span></div>' +
        '<div><b>' + pending + '</b><span>طلبات جديدة</span></div>' +
        '<div><b>' + data.patients.length + '</b><span>إجمالي المرضى</span></div></div>' +
        '<div class="topsearch"><input class="inp" id="globalsearch" value="' + esc(globalQ) + '" placeholder="ابحث باسم المريض أو الموبايل من أي مكان" autocomplete="off">' +
        (globalQ.trim() ? globalResults() : '') + '</div></header>' +
        '<nav class="tabs">' +
        [['home', 'الرئيسية'], ['register', 'السجل'], ['schedule', 'المواعيد'], ['money', 'الحسابات'], ['follow', 'المتابعة'], ['settings', 'الإعدادات'], ['logout', 'خروج']].map(([v, l]) =>
            '<button class="tab' + ((patientId ? false : tab === v) ? ' on' : '') + '" data-action="tab" data-tab="' + v + '">' + l + '</button>').join('') +
        '</nav>' +
        (patientId ? patientPage(patientId)
            : tab === 'home' ? homePanel()
            : tab === 'register' ? registerPanel() : tab === 'schedule' ? schedulePanel() : tab === 'money' ? moneyPanel() : tab === 'follow' ? followPanel() : tab === 'settings' ? settingsPanel() : '');
    const search = document.getElementById('search');
    if (search && q) { search.focus(); search.setSelectionRange(q.length, q.length); }
    const followSearch = document.getElementById('follow-search');
    if (followSearch && followQ) { followSearch.focus(); followSearch.setSelectionRange(followQ.length, followQ.length); }
    if (patientId) markCurrent(patientId);
    const globalSearch = document.getElementById('globalsearch');
    if (globalSearch && globalQ) { globalSearch.focus(); globalSearch.setSelectionRange(globalQ.length, globalQ.length); }
}

/* ---------- sheet ---------- */

function openSheet(html) { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); }
function closeSheet() { sheet = null; if (dialog.open) dialog.close(); }

function patientFileSheet(patientId, editing = false) {
    const p = patientOf(patientId);
    if (!p) return;
    const list = data.bookings.filter((b) => b.patientId === p.id).sort((a, b) => ((a.date + a.time) < (b.date + b.time) ? 1 : -1));
    const total = list.filter((b) => b.status !== 'cancelled').reduce((s, b) => s + Number(b.price), 0);
    const paid = list.filter((b) => b.status !== 'cancelled').reduce((s, b) => s + Math.min(Number(b.paid), Number(b.price)), 0);
    const due = Math.max(0, total - paid);

    const body = editing
        ? '<form class="form" data-form="patient" data-id="' + p.id + '">' +
            '<label class="field"><span>اسم المريض</span><input class="inp" name="name" value="' + esc(p.name) + '" required></label>' +
            '<label class="field"><span>العنوان</span><input class="inp" name="address" value="' + esc(p.address) + '"></label>' +
            '<label class="field"><span>رقم الهاتف</span><input class="inp" name="phone" inputmode="tel" value="' + esc(p.phone) + '"></label>' +
            '<label class="field"><span>العمر</span><input class="inp" name="age" inputmode="numeric" value="' + esc(p.age) + '"></label>' +
            '<label class="field"><span>الملاحظات</span><input class="inp" name="notes" value="' + esc(p.notes) + '" placeholder="حساسية، أمراض مزمنة، متابعة"></label>' +
            '<p class="error" data-role="error" hidden></p>' +
            '<div class="row"><button class="btn gold" type="submit">حفظ البيانات</button>' +
            '<button class="btn" type="button" data-action="cancel-edit-patient" data-patient="' + p.id + '">إلغاء</button></div></form>'
        : '<dl class="facts">' +
            '<div><dt>رقم الهاتف</dt><dd><bdi>' + esc(p.phone || '-') + '</bdi></dd></div>' +
            '<div><dt>العمر</dt><dd>' + esc(p.age || '-') + '</dd></div>' +
            '<div><dt>العنوان</dt><dd>' + esc(p.address || '-') + '</dd></div>' +
            '<div><dt>الملاحظات</dt><dd>' + esc(p.notes || '-') + '</dd></div></dl>' +
            '<div class="money"><div><span>إجمالي الخدمات</span><b>' + money(total) + '</b></div>' +
            '<div><span>المدفوع</span><b>' + money(paid) + '</b></div>' +
            '<div><span>المتبقي</span><b class="' + (due > 0 ? 'due' : '') + '">' + money(due) + '</b></div></div>' +
            '<p class="label">تاريخ الحجوزات (' + list.length + ')</p>' +
            (list.length ? '<ul class="history">' + list.map((b) =>
                '<li><div class="history-head"><span><bdi>' + dateLabel(b.date) + '</bdi> · <bdi>' + esc(fmtTime(b.time)) + '</bdi> · ' + (b.day || dayName(b.date)) + '</span>' + badge(b.status) + '</div>' +
                '<p>' + esc(b.service) + ' · ' + money(b.price) + '، مدفوع ' + money(b.paid) + '</p>' +
                (b.plan ? '<p class="hint">خطة العلاج: ' + esc(b.plan) + '</p>' : '') +
                '<div><button class="btn sm" data-action="edit-booking" data-id="' + b.id + '" data-patient="' + p.id + '">تعديل الحجز والحساب</button></div></li>').join('') + '</ul>'
                : '<p class="empty">مفيش حجوزات لسه.</p>') +
            '<div class="row"><button class="btn gold" data-action="add-booking" data-patient="' + p.id + '">حجز جديد لنفس المريض</button>' +
            '<button class="btn" data-action="edit-patient" data-patient="' + p.id + '">تعديل البيانات</button></div>';

    openSheet('<div class="sheet-top"><div><p class="sheet-title">' + esc(p.name) + '</p>' +
        '<p class="sheet-sub">ملف المريض' + (p.phone ? ' · ' + esc(p.phone) : '') + '</p></div>' +
        '<button class="close" data-action="close-sheet" aria-label="إغلاق">✕</button></div>' + body);
}

function bookingSheet(bookingId, patientId) {
    const b = bookingOf(bookingId);
    const isNew = !b;
    const draft = b || { service: Object.keys(data.prices)[0], date: todayIso(), time: '', status: 'confirmed', plan: '', price: Number(data.prices[Object.keys(data.prices)[0]] || 0), paid: 0 };
    const services = Object.keys(data.prices);
    openSheet('<div class="sheet-top"><div><p class="sheet-title">' + (isNew ? 'حجز جديد' : 'تعديل الحجز') + '</p>' +
        '<p class="sheet-sub">' + esc((patientOf(patientId) || {}).name || '') + '</p></div>' +
        '<button class="close" data-action="close-sheet" aria-label="إغلاق">✕</button></div>' +
        '<form class="form" data-form="booking" data-id="' + (isNew ? '' : b.id) + '" data-patient="' + patientId + '">' +
        '<label class="field"><span>الخدمة</span><select class="inp" name="service">' +
        services.map((s) => '<option' + (s === draft.service ? ' selected' : '') + '>' + esc(s) + '</option>').join('') + '</select></label>' +
        '<div class="two"><label class="field"><span>تاريخ الحجز</span><input class="inp" type="date" name="date" value="' + String(draft.date).slice(0, 10) + '" required></label>' +
        '<label class="field"><span>توقيت الحجز</span><select class="inp" name="time" required>' + timeOptions(draft.time) + '</select></label></div>' +
        '<label class="field"><span>حالة الحجز</span><select class="inp" name="status">' +
        STATUSES.map((s) => '<option value="' + s + '"' + (s === draft.status ? ' selected' : '') + '>' + STATUS_LABEL[s] + '</option>').join('') + '</select></label>' +
        '<label class="field"><span>خطة العلاج (بعد الكشف)</span><input class="inp" name="plan" value="' + esc(draft.plan) + '"></label>' +
        '<div class="two"><label class="field"><span>سعر الخدمة</span><input class="inp" type="number" min="0" name="price" value="' + Number(draft.price) + '"></label>' +
        '<label class="field"><span>المدفوع</span><input class="inp" type="number" min="0" name="paid" value="' + Number(draft.paid) + '"></label></div>' +
        '<p class="error" data-role="error" hidden></p>' +
        '<div class="row"><button class="btn gold" type="submit">حفظ</button>' +
        '<button class="btn" type="button" data-action="close-sheet">إلغاء</button>' +
        (isNew ? '' : '<button class="btn danger" type="button" data-action="delete-booking" data-id="' + b.id + '">حذف الحجز</button>') +
        '</div></form>');
}

function newPatientSheet() {
    const services = Object.keys(data.prices);
    const first = services[0] || '';
    openSheet('<div class="sheet-top"><div><p class="sheet-title">مريض جديد</p><p class="sheet-sub">بيانات المريض وأول حجز</p></div>' +
        '<button class="close" data-action="close-sheet" aria-label="إغلاق">✕</button></div>' +
        '<form class="form" data-form="new">' +
        '<label class="field"><span>اسم المريض</span><input class="inp" name="name" required></label>' +
        '<label class="field"><span>العنوان</span><input class="inp" name="address"></label>' +
        '<label class="field"><span>رقم الهاتف</span><input class="inp" name="phone" inputmode="tel"></label>' +
        '<label class="field"><span>العمر</span><input class="inp" name="age" inputmode="numeric"></label>' +
        '<label class="field"><span>الملاحظات</span><input class="inp" name="notes" placeholder="حساسية، أمراض مزمنة، متابعة"></label>' +
        '<p class="label">الحجز</p>' +
        '<label class="field"><span>الخدمة</span><select class="inp" name="service">' +
        services.map((s) => '<option>' + esc(s) + '</option>').join('') + '</select></label>' +
        '<div class="two"><label class="field"><span>تاريخ الحجز</span><input class="inp" type="date" name="date" value="' + todayIso() + '" required></label>' +
        '<label class="field"><span>توقيت الحجز</span><select class="inp" name="time" required>' + timeOptions('15:00') + '</select></label></div>' +
        '<label class="field"><span>حالة الحجز</span><select class="inp" name="status">' +
        STATUSES.map((s) => '<option value="' + s + '"' + (s === 'confirmed' ? ' selected' : '') + '>' + STATUS_LABEL[s] + '</option>').join('') + '</select></label>' +
        '<p class="error" data-role="error" hidden></p>' +
        '<div class="row"><button class="btn gold" type="submit">حفظ المريض والحجز</button>' +
        '<button class="btn" type="button" data-action="close-sheet">إلغاء</button></div></form>');
}

function settingsPanel() {
    const s = data.settings || {};
    const services = Object.keys(data.prices || {});
    const bindMode = (data.bridge || {}).bindMode === 'auto' ? 'auto' : 'queue';
    return '<section class="panel"><div class="panel-head"><div><h2 class="panel-title">بيانات العيادة</h2>' +
        '<p class="panel-sub">الاسم واسم الدكتور والعنوان والتليفون بيظهروا في الهيدر هنا وفي صفحة حجز المرضى.</p></div></div>' +
        (notice ? '<p class="hint ok-line">' + esc(notice) + '</p>' : '') +
        '<form class="form" data-form="settings">' +
        '<label class="field"><span>اسم العيادة</span><input class="inp" name="name" value="' + esc(s.name || '') + '" required></label>' +
        '<label class="field"><span>اسم الدكتور</span><input class="inp" name="doctor" value="' + esc(s.doctor || '') + '"></label>' +
        '<div class="two"><label class="field"><span>تليفون العيادة</span><input class="inp" name="phone" inputmode="tel" value="' + esc(s.phone || '') + '"></label>' +
        '<label class="field"><span>عنوان العيادة</span><input class="inp" name="address" value="' + esc(s.address || '') + '"></label></div>' +
        '<p class="label">أسعار الخدمات</p><div class="prices">' +
        services.map((n) => '<div class="price-row"><span>' + esc(n) + '</span><input class="inp" inputmode="numeric" data-action="price" data-service="' + esc(n) + '" value="' + Number(data.prices[n] || 0) + '"></div>').join('') +
        '</div><p class="hint">تغيير السعر بيسري على الحجوزات الجديدة، والحجوزات القديمة بتفضل بسعرها.</p>' +
        '<p class="label">ربط جهاز الأشعة (Nanopix)</p>' +
        '<p class="hint">اضغط «كود ربط جديد» واكتب الكود اللي هيظهر في البرنامج اللي على جهاز الأشعة مرة واحدة بس. الكود بيشتغل ٢٠ دقيقة وبيتستخدم مرة واحدة، والبرنامج بياخد كوده الطويل لوحده من غير ما يمر على أي حد.</p>' +
        (pairCode ? '<div class="paircode"><b>' + esc(pairCode.code) + '</b><span>صالح لحد ' + esc(pairCode.until) + '</span></div>' : '') +
        '<div class="row"><button class="btn sm gold" type="button" data-action="bridge-code">كود ربط جديد</button>' +
        '<button class="btn sm" type="button" data-action="rotate-bridge">جدّد كود الجهاز</button></div>' +
        '<p class="hint">' + ((data.bridge || {}).paired
            ? 'الجهاز مربوط' + ((data.bridge || {}).lastSeen ? ' · آخر صورة وصلت ' + esc(data.bridge.lastSeen) : ' · لسه مفيش صور وصلت') +
              ((data.bridge || {}).previousActive ? ' · الكود القديم شغال لحد ' + esc(data.bridge.previousUntil) + ' وبعدها لازم تحط الكود الجديد في البرنامج' : '')
            : 'لسه مفيش جهاز مربوط. اعمل كود ربط وحطه في البرنامج على جهاز الأشعة.') + '</p>' +
        '<p class="label">وضع ربط صور الأشعة</p>' +
        (bindMode === 'auto'
            ? '<p class="hint warn-line">الربط التلقائي شغال: الصورة بتتحفظ على ملف المريض اللي كان مفتوح وقت التصوير. لازم تفتح ملف المريض في الموقع قبل ما تصوّر، وإلا الصورة ممكن تتحفظ على مريض غلط.</p>'
            : '<p class="hint ok-line">وضع الأمان: كل صورة بتستنى في «صور مستنية تتحدد» لحد ما انت تحددها بإيدك.</p>') +
        '<div class="row"><button class="btn sm" type="button" data-action="bind-mode" data-mode="' + (bindMode === 'auto' ? 'queue' : 'auto') + '">' +
        (bindMode === 'auto' ? 'رجّع وضع الأمان (كل صورة تتحدد بإيدك)' : 'شغّل الربط التلقائي') + '</button></div>' +
        '<p class="hint">التغيير بيوصل للجهاز في خلال دقيقة من غير ما تقفل البرنامج.</p>' +
        '<p class="error" data-role="error" hidden></p>' +
        '<button class="btn gold wide" type="submit">حفظ البيانات</button></form></section>';
}

/* ---------- events ---------- */

document.addEventListener('click', async (event) => {
    const el = event.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    try {
        if (action === 'tab') {
            if (el.dataset.tab === 'logout') {
                await api('/api/logout', 'POST', {});
                window.location.href = '/login';
                return;
            }
            tab = el.dataset.tab;
            patientId = '';
            notice = '';
            render();
            window.scrollTo(0, 0);
        } else if (action === 'date-filter') { dateFilter = el.dataset.value; render(); }
        else if (action === 'status-filter') { statusFilter = el.dataset.value; render(); }
        else if (action === 'clear-filters') { q = ''; dateFilter = 'all'; statusFilter = 'all'; render(); }
        else if (action === 'new-patient') newPatientSheet();
        else if (action === 'pick-patient') { followPatientId = el.dataset.patient; render(); }
        else if (action === 'new-visit') visitSheet(el.dataset.patient);
        else if (action === 'toggle-step') {
            el.classList.toggle('on');
            const form = el.closest('form');
            const box = form.querySelector('input[name="steps"]');
            const on = Array.from(form.querySelectorAll('.chip.on[data-step]')).map((c) => c.dataset.step);
            box.value = on.join(',');
        }
        else if (action === 'edit-visit') visitSheet(el.dataset.patient, el.dataset.id);
        else if (action === 'bridge-code') {
            const result = await api('/api/settings/bridge-code', 'POST', {});
            pairCode = { code: result.code, until: result.until };
            notice = 'كود الربط جاهز: اكتبه في البرنامج على جهاز الأشعة قبل ' + result.until + '.';
            render();
        }
        else if (action === 'rotate-bridge') {
            if (!window.confirm('تجديد كود الجهاز؟ الكود القديم هيفضل شغال ٢٤ ساعة وبعدها لازم تحط الكود الجديد في البرنامج.')) return;
            await api('/api/settings/rotate-bridge', 'POST', {});
            await load();
            notice = 'اتجدد. الكود القديم شغال ٢٤ ساعة، وبعد كده اعمل كود ربط جديد وحطه في البرنامج.';
            render();
        }
        else if (action === 'bind-mode') {
            const next = el.dataset.mode;
            if (next === 'auto' && !window.confirm('تشغيل الربط التلقائي؟ لازم تفتح ملف المريض في الموقع قبل التصوير، وإلا الصورة ممكن تتحفظ على المريض اللي كان مفتوح.')) return;
            await api('/api/settings/bridge-bind-mode', 'POST', { mode: next });
            await load();
            notice = next === 'auto' ? 'الربط التلقائي شغال. افتح ملف المريض قبل التصوير.' : 'وضع الأمان شغال: كل صورة هتستنى لحد ما تحددها بإيدك.';
            render();
        }
        else if (action === 'delete-xray') {
            await api('/api/xrays/' + el.dataset.id, 'DELETE');
            await load();
        }
        else if (action === 'delete-visit') {
            await api('/api/visits/' + el.dataset.id, 'DELETE');
            closeSheet();
            await load();
        }
        else if (action === 'open-file') { patientId = el.dataset.patient; globalQ = ''; render(); window.scrollTo(0, 0); }
        else if (action === 'back') { patientId = ''; render(); window.scrollTo(0, 0); }
        else if (action === 'assign-xray') {
            await api('/api/xrays/' + el.dataset.id + '/assign', 'POST', { patientId: el.dataset.patient });
            await load();
        }
        else if (action === 'install-app') {
            if (installEvt) { const evt = installEvt; installEvt = null; try { await evt.prompt(); } catch (error) {} }
            render();
        }
        else if (action === 'dismiss-install') {
            try { localStorage.setItem('installHint', 'off'); } catch (error) {}
            render();
        }
        else if (action === 'edit-patient') patientFileSheet(el.dataset.patient, true);
        else if (action === 'cancel-edit-patient') patientFileSheet(el.dataset.patient, false);
        else if (action === 'add-booking') bookingSheet('', el.dataset.patient);
        else if (action === 'edit-booking') bookingSheet(el.dataset.id, el.dataset.patient);
        else if (action === 'close-sheet') closeSheet();
        else if (action === 'week') { weekOffset += Number(el.dataset.delta); render(); }
        else if (action === 'day') { selectedDay = el.dataset.iso; render(); }
        else if (action === 'today') { weekOffset = 0; selectedDay = todayIso(); render(); }
        else if (action === 'status') {
            await api('/api/bookings/' + el.dataset.id, 'PATCH', { status: el.dataset.status });
            await load();
        } else if (action === 'collect') {
            await api('/api/bookings/' + el.dataset.id + '/pay', 'POST', {});
            await load();
        } else if (action === 'delete-booking') {
            await api('/api/bookings/' + el.dataset.id, 'DELETE');
            closeSheet();
            await load();
        }
    } catch (error) {
        showError(error.message);
    }
});

document.addEventListener('input', (event) => {
    if (event.target.id === 'search') { q = event.target.value; render(); }
    if (event.target.id === 'globalsearch') { globalQ = event.target.value; render(); }
    if (event.target.id === 'follow-search') { followQ = event.target.value; render(); }
});

document.addEventListener('change', async (event) => {
    const el = event.target;
    if (el.id === 'xray-file') {
        const drop = document.getElementById('xray-drop');
        try {
            if (drop && el.files && el.files.length) await uploadXrays(el.files, drop.dataset.patient);
        } catch (error) { showError(error.message); }
        return;
    }
    if (el.dataset.action === 'price') {
        try {
            await api('/api/prices', 'PUT', { service: el.dataset.service, price: Number(el.value) });
            data.prices[el.dataset.service] = Number(el.value);
        } catch (error) { showError(error.message); }
    }
});

document.addEventListener('submit', async (event) => {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const errorBox = form.querySelector('[data-role="error"]');
    if (errorBox) errorBox.hidden = true;
    try {
        if (form.dataset.form === 'patient') {
            await api('/api/patients/' + form.dataset.id, 'PATCH', values);
            if (patientId) closeSheet();
            await load();
            if (!patientId) patientFileSheet(form.dataset.id, false);
        } else if (form.dataset.form === 'booking') {
            const owner = form.dataset.patient;
            if (form.dataset.id) await api('/api/bookings/' + form.dataset.id, 'PATCH', values);
            else await api('/api/bookings', 'POST', { ...values, patientId: owner, name: (patientOf(owner) || {}).name });
            if (patientId) closeSheet();
            await load();
            if (!patientId) patientFileSheet(owner, false);
        } else if (form.dataset.form === 'settings') {
            await api('/api/settings', 'PUT', values);
            notice = 'تم حفظ بيانات العيادة.';
            await load();
            return;
        } else if (form.dataset.form === 'new') {
            await api('/api/bookings', 'POST', values);
            closeSheet();
            await load();
        } else if (form.dataset.form === 'visit') {
            const patientId = form.dataset.patient;
            if (form.dataset.id) await api('/api/visits/' + form.dataset.id, 'PATCH', values);
            else await api('/api/visits', 'POST', { ...values, patientId });
            closeSheet();
            await load();
        }
    } catch (error) {
        if (errorBox) { errorBox.textContent = error.message; errorBox.hidden = false; }
    }
});

document.addEventListener('dragover', (event) => {
    const drop = event.target.closest && event.target.closest('#xray-drop');
    if (!drop) return;
    event.preventDefault();
    drop.classList.add('over');
});
document.addEventListener('dragleave', (event) => {
    const drop = event.target.closest && event.target.closest('#xray-drop');
    if (drop) drop.classList.remove('over');
});
document.addEventListener('drop', async (event) => {
    const drop = event.target.closest && event.target.closest('#xray-drop');
    if (!drop) return;
    event.preventDefault();
    drop.classList.remove('over');
    try {
        await uploadXrays(event.dataTransfer.files, drop.dataset.patient);
    } catch (error) { showError(error.message); }
});

function showError(message) { window.alert(message); }

async function load() {
    data = await api('/api/state');
    render();
    if (sheet) sheet();
}

(async () => {
    await load();
})();
