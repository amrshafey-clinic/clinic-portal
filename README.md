# نظام سجل العيادة والحجز

تطبيق واحد فيه وشين:

- **لوحة العيادة** على `/` (بعد تسجيل دخول) — سجل المرضى، المواعيد، الحسابات، الإعدادات.
- **صفحة حجز المرضى** على `/book` — مفتوحة للناس بدون تسجيل دخول، والحجز بينزل في السجل على طول بحالة «جديد».

البيانات كلها في قاعدة بيانات PostgreSQL واحدة، فالوشين بيقروا من نفس المصدر.

## التشغيل محليًا (تجربة سريعة)

```bash
npm install
node server.mjs
# افتح http://localhost:3000/login
# من غير DATABASE_URL بيشتغل على قاعدة مؤقتة في الذاكرة (PGlite) وبيتمسح كل restart
# حساب الديمو: clinic@demo.local / clinic1234
```

## التشغيل على سيرفر حقيقي

1. نزّل المشروع على السيرفر.
2. اعمل ملف `.env` من `.env.example` واملا:
   - `DATABASE_URL` (من مزود قاعدة البيانات، أو `postgres://clinic:PASSWORD@db:5432/clinic` لو بتستخدم docker compose)
   - `SESSION_SECRET` (شغّل `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `NODE_ENV=production`
3. أنشئ الجداول: `node migrate.mjs`
4. أنشئ حساب العيادة: `node migrate.mjs --email dr@clinic.com --password 'كلمة-سر-طويلة'`
5. شغّل: `node server.mjs` (أو `docker compose up -d --build` لو بتستخدم Docker).
6. ورّيه على الإنترنت: HTTPS ضروري، لأن كوكي الدخول Secure في وضع production.

### Docker (سيرفر واحد: التطبيق + قاعدة البيانات)

```bash
cp .env.example .env      # املا SESSION_SECRET و NODE_ENV=production
docker compose up -d --build
docker compose exec app node migrate.mjs --email dr@clinic.com --password 'كلمة-سر-طويلة'
```

قاعدة البيانات محفوظة في volume اسمه `db-data`، فمحتاجة نسخة احتياطية دورية:

```bash
docker compose exec db pg_dump -U clinic clinic > backup-$(date +%F).sql
```

### أوامر migrate

```bash
node migrate.mjs                                   # الجداول + أسعار الخدمات الافتراضية
node migrate.mjs --email x@y.com --password '...'  # إنشاء/تحديث حساب العيادة
node migrate.mjs --seed                            # إدخال بيانات تجريبية (مرضى وحجوزات)
```

## الملفات

| ملف | وظيفته |
| --- | --- |
| `server.mjs` | سيرفر HTTP بدون مكتبات: تسجيل الدخول، API العيادة، API الحجز العام، تقديم الملفات |
| `db.mjs` | الاتصال بـ PostgreSQL (أو PGlite للتجربة) |
| `schema.sql` | الجداول والفهارس |
| `seed.sql` | بيانات تجريبية |
| `migrate.mjs` | تنفيذ الـ schema وإنشاء حساب العيادة |
| `public/staff.js` | واجهة العيادة |
| `public/book.js` | صفحة حجز المرضى |
| `public/app.css` | التصميم المشترك |

## الأمان في النسخة دي

- كلمة السر متخزنة بـ scrypt مع salt، والجلسة في كوكي HttpOnly موقّع.
- 8 محاولات دخول غلط في 15 دقيقة من نفس الـ IP بتتقفل مؤقتًا.
- السجل والحسابات محتاجين تسجيل دخول؛ الحجز العام بيكتب حجز جديد بس ومش بيقرا أي بيانات مرضى.
- الميعاد الواحد مش بيتحجز مرتين: فهرس unique على (التاريخ، التوقيت) للحجوزات الحيّة.

## اللي مش موجود في النسخة دي (مقصود)

- مفيش استرجاع كلمة سر بالإيميل (محتاج خدمة إيميل).
- مفيش رسائل واتساب/SMS تذكير للمرضى.
- مفيش صلاحيات متعددة (دكتور/استقبال) — حساب واحد للعيادة.
- مفيش فواتير ضريبية ولا تأمين.
- مفيش رفع أشعة أو صور.
- النسخ الاحتياطي مسؤولية السيرفر (الأمر فوق).

## الطريق المجاني (بدون فلوس وبدون كارت)

المكوّنات: Neon (قاعدة البيانات) + مستودع GitHub (الكود) + Render (تشغيل التطبيق).
الثلاثة مجانيين وبدون كارت. ليه مش Render Postgres؟ لأن قاعدة Render المجانية بتخلص بعد 30 يوم.

### 1) Neon — قاعدة البيانات
1. اعمل حساب على console.neon.tech بنفس الإيميل، وفعّل الحساب من لينك التفعيل اللي بيجي على الإيميل.
2. New Project، واختار أقرب ريجن (Frankfurt).
3. من Connection string انسخ الرابط (بيبدأ بـ `postgresql://...`) وحطه في `DATABASE_URL`.

حدود الخطة المجانية: 1 جيجا تخزين، 100 ساعة-حوسبة شهريًا، 5 جيجا نقل بيانات.
القاعدة بتنام بعد 5 دقايق سكون وبتصحى في أقل من ثانية. مفيش حذف ولا إيقاف للمشروع بسبب عدم الاستخدام.

### 2) GitHub — مكان الكود
1. اعمل حساب على github.com بنفس الإيميل وفعّله.
2. اعمل Repository جديد (Public)، وارفع المشروع:
   ```bash
   cd clinic-app
   git remote add origin https://github.com/<user>/clinic-app.git
   git push -u origin main
   ```
   الكود بيبقى ظاهر للناس (مفيش فيه أي بيانات مرضى)، وده اللي بيسمح لـ Render يسحبه من غير ربط حساب GitHub.

### 3) Render — تشغيل التطبيق
1. اعمل حساب على render.com بالإيميل (أو Google).
2. New > Web Service > Public Git repository، وحط رابط المستودع.
3. Runtime: Node، Build: `npm install`، Start: `node server.mjs`، Plan: Free.
4. Environment:
   - `DATABASE_URL` = رابط Neon
   - `SESSION_SECRET` = نص عشوائي طويل
   - `CLINIC_EMAIL` = إيميل دخول العيادة
   - `CLINIC_PASSWORD` = كلمة سر 10 حروف على الأقل
   - `NODE_ENV` = production
5. Deploy. أول تشغيل بيعمل الجداول وبينشئ حساب العيادة لوحده، مش محتاج أي أوامر.

حدود الخطة المجانية: 750 ساعة خدمة شهريًا (الشهر 744 ساعة)، HTTPS ولينك `onrender.com` مجانًا.
الخدمة بتنام بعد 15 دقيقة بدون زيارات، وأول طلب بعد كده بياخد حوالي دقيقة لحد ما تصحى.

### اللي بيحس بيه المستخدم في الاستخدام اليومي
أول شاشة بعد فترة سكون بتاخد حوالي دقيقة (Render بيصحى، وبعده Neon). بعد كده كل حاجة فورية.
في النسخة المدفوعة مفيش سكون خالص.

### حاجات لازم تتقال بصراحة
- الخطة المجانية من غير أي ضمان تشغيل ولا دعم، ومش المفروض عيادة تعتمد عليها للأبد مع بيانات مرضى حقيقية.
- Render المجاني ممكن يعيد تشغيل الخدمة في أي وقت: التطبيق بيقف دقيقة ويرجع، والبيانات مش بتضيع لأنها في Neon.
- النسخ الاحتياطي على الخطة المجانية مسؤوليتك: `pg_dump` من رابط Neon كل فترة.

## Windows X-ray bridge (`bridge/`)

One-click PowerShell watcher for the clinic PC: it watches the folder Nanopix saves
into and posts each new image to `/api/ingest/xray` with the clinic token. The portal
attaches it to the patient whose file is open (marked by the staff UI, expires after
45 idle minutes); with nothing open the image waits in the unassigned queue and staff
assign it with one tap. Hand over `BlanQet-Bridge.zip`; see `bridge/README-عربي.txt`.
