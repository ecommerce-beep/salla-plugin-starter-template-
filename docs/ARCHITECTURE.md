# المعمارية (Architecture)

## الفكرة العامة: Modular Monolith

تطبيق واحد (Next.js) مقسّم لـ **modules** حسب الوظيفة (merchants, salla, webhooks, auth, settings).
مفيش microservices ولا queues خارجية: PostgreSQL بيعمل كل حاجة (بيانات + idempotency + jobs + locks).
ده أبسط في التشغيل والـ debugging، وكفاية جدًا لتطبيق سلة لحد آلاف المتاجر. ولو احتجت تفصل جزء بعدين، الحدود بين الـ modules واضحة.

## المخطط

```mermaid
flowchart LR
    subgraph Salla
      SP[Salla Partners / App Store]
      SAPI[Salla Merchant API<br/>api.salla.dev/admin/v2]
      SACC[Salla Accounts<br/>oauth2/token]
    end

    subgraph App["Next.js app (Route Handlers = thin)"]
      WH["POST /api/salla/webhooks"]
      DASH["/dashboard (Server Components)"]
      DAPI["/api/dashboard/*"]
      CRON["POST /api/internal/jobs/run"]
    end

    subgraph Modules["src/modules (business logic)"]
      WS[webhooks<br/>verify → validate → dedupe]
      LC[merchants<br/>lifecycle + credentials]
      AU[auth<br/>sessions + CSRF]
      ST[settings]
      SC[salla<br/>API client + OAuth]
    end

    subgraph Server["src/server"]
      ENC[security<br/>AES-256-GCM]
      JQ[jobs<br/>Postgres queue]
      C[container<br/>DI]
    end

    DB[(PostgreSQL)]
    W[npm run worker]

    SP -- "signed webhook" --> WH --> WS
    WS -- "sync (same tx)" --> LC
    WS -- "enqueue (same tx)" --> JQ
    LC --> ENC
    LC --> DB
    JQ --> DB
    W --> JQ
    CRON --> JQ
    JQ -- "queued handlers" --> SC
    DASH --> AU
    DAPI --> AU --> DB
    DAPI --> ST --> DB
    DAPI --> SC
    SC -- "Bearer token" --> SAPI
    LC -- "refresh (1 at a time)" --> SACC
```

## تدفق البيانات

### 1. التثبيت (Easy Mode)
1. التاجر بيثبّت التطبيق على متجره.
2. سلة بتبعت `app.installed` ثم `app.store.authorize` (فيه `access_token` و `refresh_token`).
3. `POST /api/salla/webhooks`:
   - يقرا الـ **raw body** (بحد أقصى للحجم)
   - يتحقق من `X-Salla-Signature` **قبل أي parsing**
   - يعمل validate للـ envelope بـ Zod
   - في **transaction واحدة**: يعمل upsert للتاجر، يشفّر التوكنات ويخزنها، ويسجل الحدث (`webhook_events`) بمفتاح `sha256(rawBody)`
   - يرد `200` **بعد** الـ commit بس

### 2. أحداث البيزنس (مثلًا `order.created`)
نفس الخطوات، بس بدل ما يتنفذ جوه الـ request بيتعمل **Job** في نفس الـ transaction. الـ worker بينفذه بعدين (ممكن ينادي Salla API).

### 3. نداء Salla API
`sallaApi.request(merchantId, ...)` ← `credentials.getAccessToken(merchantId)`:
- التوكن صالح؟ يتفك تشفيره ويُستخدم.
- قرّب يخلص (أقل من 5 دقايق)؟ يحصل **refresh واحد بس** عبر lease في الـ DB، والباقي يستنوا ويقروا التوكن الجديد.

### 4. لوحة التحكم
Cookie `HttpOnly` → جدول `dashboard_sessions` (بنخزن hash بس) → `merchantId` → كل الاستعلامات مفلترة بيه.

## المجلدات

```text
prisma/
  schema.prisma            # الموديلات
  migrations/              # migrations (initial migration لقاعدة فاضية)
prisma.config.ts           # إعداد Prisma 7 (بيقرا DATABASE_URL من .env.local/.env)
src/
  app/                     # Next.js App Router: صفحات و Route Handlers "رفيعة"
    api/health/            # liveness + DB check
    api/salla/webhooks/    # استقبال webhooks سلة
    api/dashboard/*        # APIs اللوحة (محتاجة session)
    api/auth/*             # dev-login, logout, salla/embedded (501)
    api/internal/jobs/run/ # تشغيل jobs من cron (مقفول من غير CRON_SECRET)
    dashboard/             # واجهة اللوحة (RTL)
  modules/                 # منطق البيزنس، مقسّم حسب الوظيفة
    salla/                 # schemas, webhook signature, OAuth refresh, API client
    merchants/             # credentials (تشفير + refresh)، lifecycle، status DTO
    webhooks/              # webhook service + event-handlers.ts (هنا بتضيف منطقك)
    auth/                  # sessions, cookies, CSRF, embedded (placeholder)
    settings/              # schema + service لإعدادات التاجر
  server/
    db/client.ts           # PrismaClient + adapter-pg (lazy singleton)
    security/              # encryption, hashing, timing-safe compare
    jobs/job-queue.ts      # Postgres job queue
    container.ts           # composition root (Dependency Injection)
  shared/
    config/env.ts          # كل الإعدادات + validation (Zod)
    errors/                # AppError
    http/                  # قراءة body بحد، ردود الأخطاء الآمنة
    logging/               # JSON logger مع redaction
  generated/prisma/        # Prisma Client (متولّد، مش في git)
scripts/                   # doctor, worker, keys, dev-login-link, setup-env, package-template
tests/
  unit/                    # من غير DB
  integration/             # على PostgreSQL حقيقي (TEST_DATABASE_URL)
  helpers/
postman/                   # collection بطلبات آمنة
docs/                      # التوثيق
.github/workflows/ci.yml   # CI
```

## القرارات المعمارية وليه

| القرار | السبب |
|---|---|
| **Modular monolith** | أقل تعقيد تشغيلي؛ حدود واضحة تسمح بالفصل لاحقًا لو احتجنا. |
| **Route Handlers رفيعة** | المنطق في services قابلة للاختبار من غير Next.js. الـ route بيعمل auth → validate → service → DTO بس. |
| **Container (DI) بسيط من غير مكتبة** | الاختبارات بتبدّل `fetch` و `db` و `now` بسهولة. مفيش "magic". |
| **Config lazy مع validation** | الـ build والـ unit tests بيشتغلوا من غير أسرار؛ أي feature ناقصها إعداد بتفشل لوحدها برسالة فيها **اسم** المتغير بس. |
| **PostgreSQL للـ jobs بدل Redis/SQS** | قبول الـ webhook والـ job في **نفس transaction** = مفيش حدث يضيع. أداة أقل للتشغيل. |
| **Lease في الـ DB لعمل refresh** | refresh token في سلة single-use؛ لو اتنين استخدموه في نفس الوقت سلة بتلغي التفويض كله. الـ lease بيشتغل عبر أكتر من instance (عكس الـ in-memory mutex). |
| **Idempotency بـ `sha256(rawBody)`** | سلة مش بتبعت delivery id؛ إعادة الإرسال بتبعت نفس الـ body بالظبط. |
| **AES-256-GCM + AAD + key id** | تشفير مُصادَق؛ الـ AAD بيربط الـ ciphertext بالتاجر والحقل؛ الـ key id بيسمح بالـ rotation. |
| **Sessions في الـ DB (مش JWT)** | إلغاء فوري (logout/uninstall)، ونخزن hash بس. |
| **من غير UI framework** | CSS بسيط بـ logical properties (RTL/LTR) يكفي للوحة؛ أخف وأسهل في التعديل. |
| **Prisma 7 + adapter-pg** | المطلوب في المشروع؛ الـ client متولّد في `src/generated/prisma` ومش في git. |

## إزاي تضيف feature

1. **Module جديد**: `src/modules/<name>/` فيه `<name>.schema.ts` (Zod) و `<name>.service.ts` (بيستقبل dependencies).
2. سجّله في `src/server/container.ts`.
3. Route Handler في `src/app/api/...` يستخدم `withErrorHandling` و `requireSession` (و `requireCsrf` لو بيغيّر بيانات).
4. **أي استعلام لبيانات تاجر لازم يكون فيه `merchantId` اللي جاي من الـ session.**
5. اكتب اختبار integration فيه حالة "تاجر تاني ما يقدرش يوصل".
