# ابدأ من هنا 👋

ده **قالب (Template)** جاهز لبناء تطبيقات سلة (Salla Apps) بـ Next.js 16 و PostgreSQL و Prisma 7.
فيه كل البنية التحتية: التفويض (Authorization)، استقبال الـ Webhooks بأمان، تخزين التوكنات مشفّرة، تجديد التوكن (Refresh)، لوحة تحكم بسيطة، واختبارات.
إنت بس تبدأ تكتب منطق التطبيق بتاعك.

> كل الأوامر هنا مكتوبة لـ **Windows PowerShell**.

---

## 0) المتطلبات

| الأداة | الإصدار |
|---|---|
| Node.js | 20.19 أو أحدث (مُجرَّب على 24) |
| npm | يجي مع Node |
| PostgreSQL | 14 أو أحدث (مُجرَّب على 18) |

اتأكد:

```powershell
node -v
npm -v
```

---

## 1) اعمل ريبو جديد من القالب

1. افتح ريبو القالب على GitHub.
2. اضغط **Use this template** ← **Create a new repository**.
3. اختار الـ owner واسم التطبيق (مثلًا `my-salla-app`)، ويُفضّل **Private**.
4. اعمل clone للريبو **الجديد** (مش القالب):

```powershell
cd C:\dev
git clone https://github.com/<you>/my-salla-app.git
cd my-salla-app
```

غيّر اسم المشروع في `package.json` (الحقل `"name"`).

> الريبو الجديد مفيهوش أي `.env` أو أسرار أو بيانات. كل اللي جاي (قاعدة البيانات، مفاتيح التشفير، بيانات App سلة) بيتعمل جديد لتطبيقك.
>
> مش بتستخدم GitHub؟ `npm run package:template` في القالب بيعمل `salla-app-starter.zip` نظيف (من غير أسرار) تقدر تفكّه في مكان جديد.

---

## 2) ثبّت الـ dependencies

```powershell
npm ci
```

ده كمان بيعمل `prisma generate` أوتوماتيك (عن طريق `postinstall`)، فمش محتاج قاعدة بيانات في الخطوة دي.
لازم الخطوة دي تيجي **قبل** `npm run setup:env`، لأن السكريبت ده محتاج الـ dependencies.

---

## 3) جهّز قاعدة بيانات **جديدة** خاصة بالتطبيق

⚠️ **ما تستخدمش قاعدة بيانات مشروع تاني أبدًا.** كل تطبيق له قاعدة بيانات لوحده.

افتح `psql` (أو pgAdmin) بمستخدم عنده صلاحيات، وأنشئ مستخدم وقاعدتين (واحدة للتطوير وواحدة للاختبارات):

```sql
CREATE USER my_app WITH PASSWORD 'ChangeMe_Strong_Password';
CREATE DATABASE my_salla_app OWNER my_app;
CREATE DATABASE my_salla_app_test OWNER my_app;
```

> اسم قاعدة الاختبارات **لازم** يكون فيه كلمة `test`؛ الاختبارات بتمسح كل الصفوف فيها، والقالب بيرفض يشتغل على أي قاعدة اسمها مش فيه `test`.

---

## 4) جهّز ملف الإعدادات

```powershell
npm run setup:env
```

ده بيعمل `.env.local` من `.env.example` وبيولّد لك أسرار محلية (مفتاح التشفير و `SESSION_SECRET`).
افتح `.env.local` وعدّل:

```dotenv
DATABASE_URL="postgresql://my_app:ChangeMe_Strong_Password@localhost:5432/my_salla_app?schema=public"
TEST_DATABASE_URL="postgresql://my_app:ChangeMe_Strong_Password@localhost:5432/my_salla_app_test?schema=public"
APP_URL="http://localhost:3000"
```

> لو الباسورد فيه رموز خاصة (`@ : / ? #`) لازم تعملها URL-encode (مثلًا `@` تبقى `%40`).

قيم سلة (`SALLA_CLIENT_ID` ... ) سيبها فاضية دلوقتي؛ هنملاها في الخطوة 8.

---

## 5) طبّق الـ Migrations

```powershell
npm run db:migrate:deploy
```

ده بيعمل الجداول في قاعدة البيانات الجديدة الفاضية. (مش بيمسح أي حاجة.)

---

## 6) اتأكد إن كله تمام

```powershell
npm run doctor
```

هيطبع حالة كل إعداد **من غير ما يطبع أي سر**. عادي يطلع `[WARN]` لـ Client ID/Secret و `[FAIL]` لـ `Webhook secret` لحد ما تملا قيم سلة في الخطوة 8. المهم إن `database connection` و `migrations applied` يطلعوا `[ OK ]`.

---

## 7) شغّل الاختبارات والتطوير

```powershell
npm test            # unit + integration (بتستخدم TEST_DATABASE_URL)
npm run dev         # http://localhost:3000
```

افتح `http://localhost:3000/api/health` لازم ترجع `{"status":"ok"...}`.

التحقق الكامل (نفس اللي بيحصل في CI):

```powershell
npm run verify
```

---

## 8) اربط التطبيق بـ Salla Demo Store

التفاصيل الكاملة في [docs/SALLA-INTEGRATION.md](docs/SALLA-INTEGRATION.md). باختصار:

1. ادخل [Salla Partners Portal](https://salla.partners) واعمل App جديد.
2. اختار **Easy Mode** للتفويض.
3. محتاج **رابط HTTPS عام** للـ webhooks. في التطوير استخدم tunnel، مثلًا:
   ```powershell
   npx cloudflared tunnel --url http://localhost:3000
   ```
   وحط الرابط اللي طلع في `APP_URL`.
4. في إعدادات الـ Webhooks في البورتال:
   - URL: `https://<your-tunnel>/api/salla/webhooks`
   - Security strategy: **Signature**
   - انسخ الـ **Webhook Secret** لـ `SALLA_WEBHOOK_SECRET`.
5. انسخ `Client ID` و `Client Secret` لـ `SALLA_CLIENT_ID` و `SALLA_CLIENT_SECRET`.
6. اطلب أقل Scopes محتاجها، **ومعاها `offline_access`** (من غيرها مفيش refresh token).
7. اشترك في الأحداث: `app.store.authorize`, `app.installed`, `app.updated`, `app.uninstalled`, `app.settings.updated` + أي أحداث تخص تطبيقك.
8. ثبّت التطبيق على **Demo Store**. لازم توصلك `app.store.authorize` وتلاقي المتجر في جدول `merchants`.

---

## 9) افتح لوحة التحكم (تطوير محلي)

تسجيل الدخول من داخل لوحة سلة (Embedded) **مش مُفعّل لسه** (شوف [docs/SECURITY.md](docs/SECURITY.md)). للتطوير:

```powershell
# في .env.local:  DASHBOARD_DEV_LOGIN=true
npm run dev:login-link -- <رقم المتجر في سلة>
```

افتح الرابط اللي هيطلع (صالح 10 دقايق ولمرة واحدة).

---

## 10) ابدأ تكتب منطق تطبيقك

| عايز تعمل | فين |
|---|---|
| تتعامل مع Webhook جديد (مثلًا `order.created`) | `src/modules/webhooks/event-handlers.ts` (جزء `queued`) |
| تنادي Salla API | `getContainer().sallaApi.request(merchantId, { path: "/orders" })` ، مثال في `src/app/api/dashboard/store-info/route.ts` |
| تغيّر إعدادات التاجر | `src/modules/settings/settings.schema.ts` |
| تضيف جدول | `prisma/schema.prisma` ثم `npm run db:migrate:dev -- --name add_x` |
| تضيف Job | `src/server/container.ts` (`jobHandlers`) ثم `npm run worker` |
| تعدّل اللوحة | `src/app/dashboard/` |

اقرأ بعد كده: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ← [docs/SALLA-INTEGRATION.md](docs/SALLA-INTEGRATION.md) ← [docs/SECURITY.md](docs/SECURITY.md) ← [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) ← [docs/TESTING.md](docs/TESTING.md)

---

## ⛔ قبل الإطلاق (Production)

القالب **مش جاهز للإنتاج لوحده**. الحاجات دي لازم تتعمل وتتجرّب على **Demo Store** حقيقي:

| المطلوب | ليه |
|---|---|
| تنفيذ دخول اللوحة من جوه سلة (`verifySallaEmbeddedToken`) | دلوقتي بيرجع 501 عمدًا (fail-closed). من غيره **محدش هيقدر يفتح اللوحة في production**. نفّذه حسب توثيق سلة الرسمي بس، وممنوع تثق في `?merchant=` أو أي query param |
| تجربة `app.store.authorize` حقيقي | شكل `expires` والـ scopes متجرّبين بـ payloads مصنوعة بس |
| تجربة Refresh حقيقي | parameters الـ refresh مأخوذة من OAuth القياسي ومحتاجة تأكيد |
| تجربة توقيع Webhook حقيقي | الـ HMAC متجرّب بتوقيعات احنا عاملينها |
| تشغيل الـ worker | `npm start` مش بيشغّل الـ jobs. شوف [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |

---

## الأوامر المتاحة

| الأمر | بيعمل إيه |
|---|---|
| `npm run setup:env` | يعمل `.env.local` بأسرار محلية (مش بيكتب فوق ملف موجود) |
| `npm run dev` | سيرفر التطوير |
| `npm run build` / `npm start` | build وتشغيل production |
| `npm run typecheck` | TypeScript |
| `npm run lint` | ESLint |
| `npm test` | كل الاختبارات |
| `npm run test:unit` | اختبارات من غير قاعدة بيانات |
| `npm run test:integration` | اختبارات على `TEST_DATABASE_URL` |
| `npm run verify` | validate + typecheck + lint + test + build |
| `npm run doctor` | فحص الإعدادات والاتصال |
| `npm run db:generate` | `prisma generate` |
| `npm run db:validate` | `prisma validate` |
| `npm run db:migrate:dev -- --name x` | يعمل migration جديدة (تطوير فقط) |
| `npm run db:migrate:deploy` | يطبّق الـ migrations (آمن لـ production) |
| `npm run db:migrate:status` | حالة الـ migrations |
| `npm run worker` | worker دائم للـ jobs |
| `npm run jobs:run-once` | يشغّل دفعة jobs واحدة ويخرج |
| `npm run keys:generate` | يولّد مفتاح تشفير جديد |
| `npm run keys:rotate` | يعيد تشفير التوكنات بالمفتاح النشط |
| `npm run dev:login-link -- <id>` | رابط دخول للوحة (تطوير فقط) |
| `npm run package:template` | يعمل `salla-app-starter.zip` نظيف |

⛔ **ممنوع** تشغّل `prisma migrate reset` أو `prisma db push --force-reset` على أي قاعدة فيها بيانات.
