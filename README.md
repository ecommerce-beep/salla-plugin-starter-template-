# salla-app-starter

قالب احترافي قابل لإعادة الاستخدام لبناء **تطبيقات سلة (Salla Apps)**.

**Stack:** Next.js 16 (App Router, Cache Components) · TypeScript strict · PostgreSQL · Prisma ORM 7 + `@prisma/adapter-pg` · Zod 4 · Vitest

👉 **ابدأ من [START-HERE.md](START-HERE.md).**

> ⚠️ القالب ده **أساس للتطوير، مش تطبيق جاهز للإنتاج**. التكامل مع سلة مكتوب ومتغطّي باختبارات بـ mocks، لكن لازم يتجرّب على Demo Store حقيقي، ودخول اللوحة من جوه سلة **لسه مش مُنفَّذ** (شوف [حالة التكامل](#حالة-التكامل-مع-سلة)).

## إزاي تعمل تطبيق جديد من القالب

1. افتح ريبو القالب على GitHub.
2. اضغط **Use this template** ← **Create a new repository**.
3. اختار اسم الريبو الجديد (ويُفضّل Private).
4. اعمل clone للريبو الجديد على جهازك: `git clone <new-repo-url>`.
5. جهّز **قاعدة بيانات جديدة فاضية** خاصة بالتطبيق + قاعدة اختبارات منفصلة، وبعدين `npm run setup:env` وعدّل `.env.local`.
6. `npm ci`
7. `npm run db:migrate:deploy`
8. `npm run dev`

الخطوات بالتفصيل في [START-HERE.md](START-HERE.md). الريبو الجديد **مش بيورّث** أي `.env` أو أسرار أو بيانات من القالب؛ كل تطبيق بيولّد أسراره وقاعدته لوحده.

## فيه إيه؟

- **Easy Mode authorization**: استقبال `app.store.authorize` وتخزين التوكنات **مشفّرة** (AES-256-GCM + key rotation).
- **Webhooks آمنة**: تحقق `X-Salla-Signature` على الـ raw body بمقارنة timing-safe، منع التكرار (idempotency)، قبول دائم قبل الرد، حد لحجم الـ body.
- **Token refresh آمن** بين أكتر من process/instance (lease في قاعدة البيانات)، لأن refresh token في سلة بيتستخدم مرة واحدة بس.
- **Salla API client** مركزي: timeouts، pagination، rate-limit (429 / Retry-After)، retries محسوبة، refresh عند 401، logs من غير أسرار.
- **Durable jobs** على PostgreSQL (`FOR UPDATE SKIP LOCKED`) + worker.
- **Dashboard** بسيطة RTL: حالة الاتصال، إعدادات التاجر، مثال Salla API. بـ sessions على السيرفر، cookies `HttpOnly`، و CSRF.
- **عزل التجار (Multi-tenancy)**: الـ merchantId بييجي من الـ session المتحقق منها بس.
- **87 اختبار** (unit + integration على PostgreSQL حقيقي) + GitHub Actions CI.
- `npm run doctor`، Postman collection، توثيق كامل بالعربي.

## التوثيق

| الملف | المحتوى |
|---|---|
| [START-HERE.md](START-HERE.md) | أول تشغيل خطوة بخطوة |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | المعمارية، المجلدات، تدفق البيانات، القرارات |
| [docs/SALLA-INTEGRATION.md](docs/SALLA-INTEGRATION.md) | التفويض، الـ webhooks، الربط بـ Demo Store، HTTPS |
| [docs/SECURITY.md](docs/SECURITY.md) | نموذج الأمان والمخاطر المتبقية |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | النشر الآمن |
| [docs/TESTING.md](docs/TESTING.md) | الاختبارات |

## حالة التكامل مع سلة

| الجزء | الكود | اختبارات آلية | متجرّب مع سلة حقيقية؟ |
|---|---|---|---|
| Easy Mode (`app.store.authorize`) + تخزين التوكنات مشفّرة | ✅ مُنفَّذ | ✅ unit + integration (payloads مصنوعة) | ⏳ **لأ**. شكل `expires` مش متأكدين منه 100% |
| التحقق من توقيع الـ Webhooks (`X-Salla-Signature`) | ✅ مُنفَّذ | ✅ | ⏳ **لأ**. لازم يتأكد بتوقيع حقيقي من سلة |
| `app.installed` / `app.updated` / `app.uninstalled` / `app.settings.updated` | ✅ مُنفَّذ | ✅ | ⏳ **لأ** |
| تجديد التوكن (Refresh) مع منع التزامن | ✅ مُنفَّذ | ✅ (token endpoint وهمي) | ⏳ **لأ**. parameters الـ refresh مش متأكد منها من التوثيق |
| Salla API client (retries، 429، 401) | ✅ مُنفَّذ | ✅ (fetch وهمي) | ⏳ **لأ** |
| عزل التجار + sessions + CSRF | ✅ مُنفَّذ | ✅ integration | لا ينطبق |
| الـ Jobs والـ worker | ✅ مُنفَّذ | ✅ integration | ⏳ لازم تجهّز تشغيل الـ worker في الـ production ([DEPLOYMENT.md](docs/DEPLOYMENT.md)) |
| دخول اللوحة من جوه سلة (Embedded) | ⛔ **مش مُنفَّذ عمدًا (fail-closed، بيرجع 501)** | — | ⛔ في production **محدش هيقدر يدخل اللوحة** لحد ما يتنفّذ. شوف [SECURITY.md](docs/SECURITY.md) |

**قبل الإطلاق لازم:** تجرّب تثبيت كامل على Demo Store (authorize ثم webhook حقيقي ثم refresh)، وتنفّذ Embedded auth حسب توثيق سلة الرسمي (ممنوع تعتمد على query params)، وتشغّل الـ worker. التفاصيل في [docs/SALLA-INTEGRATION.md](docs/SALLA-INTEGRATION.md).
