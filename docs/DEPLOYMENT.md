# النشر الآمن (Deployment)

> القالب **مش متنشر** في أي مكان، ومفيش أي deploy بيحصل أوتوماتيك. الخطوات دي لما تقرر تنشر.

## Checklist قبل الإطلاق

- [ ] قاعدة PostgreSQL مخصصة للتطبيق ده (مش مشتركة)، مع backups.
- [ ] `NODE_ENV=production`، و `APP_URL` بـ **https**.
- [ ] كل الأسرار في متغيرات البيئة في منصة الاستضافة: `DATABASE_URL`, `SALLA_CLIENT_ID`, `SALLA_CLIENT_SECRET`, `SALLA_WEBHOOK_SECRET`, `TOKEN_ENCRYPTION_KEYS`, `TOKEN_ENCRYPTION_ACTIVE_KEY_ID`, `SESSION_SECRET`.
- [ ] مفاتيح production **جديدة** (`npm run keys:generate`)، مش نفس مفاتيح التطوير.
- [ ] `DASHBOARD_DEV_LOGIN` مش موجود أو `false` (التطبيق بيرفض يشتغل بيه في production).
- [ ] تسجيل الدخول من داخل سلة (Embedded) **اتنفّذ واتختبر** (شوف SECURITY.md). من غيره محدش هيقدر يدخل اللوحة.
- [ ] لو اللوحة هتتعرض جوه iframe سلة: `SESSION_COOKIE_SAMESITE=none`.
- [ ] الـ worker شغال (شوف تحت). **من غيره أحداث الـ queued مش هتتنفذ.**
- [ ] `npm run doctor` على بيئة production كله `[ OK ]`.
- [ ] Webhook URL في البورتال = `https://<domain>/api/salla/webhooks`.
- [ ] rate limiting / WAF قدام التطبيق.

## الخطوات

```powershell
npm ci
npm run db:migrate:deploy   # آمن: بيطبّق الـ migrations الجديدة بس، مش بيمسح
npm run build
npm start
```

⛔ **ممنوع في production:** `prisma migrate dev`، `prisma migrate reset`، `prisma db push`.

### الـ Migrations بأمان
- اعمل الـ migration في التطوير بـ `npm run db:migrate:dev -- --name <وصف>` وراجع الـ SQL في `prisma/migrations/`.
- تغييرات خطيرة (حذف عمود/جدول، تغيير نوع) اعملها على مراحل (expand → migrate data → contract).
- خد backup قبل `migrate deploy`.

## الـ Jobs Worker

الـ worker **مش بيشتغل لوحده** مع `npm start`. اختار واحد:

| المنصة | الطريقة |
|---|---|
| VPS / Docker / Railway / Render | process تاني: `npm run worker` (بيقف بأمان مع SIGTERM) |
| Serverless (Vercel ...) | cron كل دقيقة: `POST https://<domain>/api/internal/jobs/run` بـ header `Authorization: Bearer <CRON_SECRET>` |
| أي حاجة فيها cron | `npm run jobs:run-once` |

الـ jobs بتتنفذ **at-least-once**: الـ handlers لازم تكون idempotent. الـ jobs اللي فشلت 5 مرات بتبقى `DEAD` (راقبها).

## المراقبة

- الـ logs بتطلع JSON سطر لكل حدث على stdout/stderr (مناسبة لأي log aggregator)، والأسرار بتتشال أوتوماتيك.
- راقب: `GET /api/health` (503 لو الـ DB واقعة)، عدد `jobs` بحالة `DEAD`، و `oauth_credentials` بحالة `REAUTH_REQUIRED`.

## اللي مش متضمن

- Dockerfile / إعداد منصة معينة: اختار حسب الاستضافة.
- النشر نفسه أو النشر على متجر تطبيقات سلة: **محتاج موافقتك وقرارك.**
