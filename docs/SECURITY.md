# الأمان (Security)

الأمان هنا **شرط للإصدار** مش إضافة. ده ملخص اللي متعمل، واللي **لسه ناقص**.

## اللي متعمل

| الخطر | الحماية | فين |
|---|---|---|
| Webhook مزيّف | HMAC-SHA256 على الـ raw body + `timingSafeEqual`، رفض **قبل** أي side effect، منع strategy downgrade | `modules/salla/webhook-signature.ts` |
| تنفيذ webhook مرتين | `UNIQUE(delivery_key)` + rollback للـ transaction | `modules/webhooks/webhook.service.ts` |
| حدث قديم يلغي حالة أحدث | `last_lifecycle_event_at` | `merchant-lifecycle.service.ts` |
| تسريب التوكنات من الـ DB | AES-256-GCM، IV عشوائي، AAD = `merchant:<id>:<field>`، key id للـ rotation | `server/security/encryption.ts` |
| إلغاء التفويض بسبب refresh متوازي | lease ذري في PostgreSQL + `version` | `credential.service.ts` |
| تسريب أسرار في الـ logs | redaction تلقائي لأي key فيه token/secret/password/authorization/cookie/signature ولأي string شكله توكن | `shared/logging/logger.ts` |
| تسريب تفاصيل داخلية في الأخطاء | `errorResponse` بيرجّع رسالة عامة لأي خطأ غير متوقع؛ أسماء المتغيرات الناقصة بتتكتب في الـ log بس | `shared/http/responses.ts` |
| Body ضخم (DoS) | حد للـ webhook (1MB افتراضي) و 16KB للـ JSON | `shared/http/body.ts` |
| مدخلات غلط | Zod في كل حدود النظام؛ `.strict()` لمدخلات اللوحة | `*.schema.ts` |
| تاجر يشوف بيانات تاجر تاني | الـ `merchantId` من الـ session بس، وكل استعلام مفلتر بيه؛ اختبارات صريحة | `request-auth.ts`، `tests/integration/dashboard-auth.test.ts` |
| سرقة الـ session | توكن عشوائي 256-bit، cookie `HttpOnly` و `Secure` (في production) و `__Host-` prefix، hash بس في الـ DB، انتهاء صلاحية، إلغاء عند logout/uninstall | `modules/auth/*` |
| CSRF | Origin لازم = `APP_URL` **و** `X-CSRF-Token` = HMAC(session) | `requireCsrf` |
| Clickjacking | `frame-ancestors 'self' https://*.salla.sa` | `next.config.ts` |
| تسريب التوكن لـ origin تاني | الـ API client بيرفض أي URL برّه `SALLA_API_BASE_URL` | `api-client.ts` |
| endpoints داخلية مكشوفة | `/api/internal/jobs/run` بيرجع 404 من غير `CRON_SECRET`؛ `dev-login` 404 إلا لو `DASHBOARD_DEV_LOGIN=true`، و**مرفوض تمامًا في production** | routes + `env.ts` |
| أسرار في الريبو/الـ ZIP | `.env*` متجاهَل (ما عدا `.env.example`)، الـ ZIP بيتبني من allow-list + deny-list | `.gitignore`، `scripts/package-template.mjs` |

## Endpoints

| Endpoint | الحماية |
|---|---|
| `GET /api/health` | عام، بيرجع حالة الـ DB بس (من غير تفاصيل إعدادات) |
| `POST /api/salla/webhooks` | توقيع سلة |
| `GET/PUT /api/dashboard/*` | session (+ CSRF لـ PUT) |
| `GET /api/auth/dev-login` | **تطوير فقط**؛ 404 افتراضيًا؛ ممنوع في production |
| `POST /api/auth/logout` | session + CSRF |
| `POST /api/auth/salla/embedded` | **501 دايمًا** لحد ما يتنفذ |
| `POST /api/internal/jobs/run` | `Bearer CRON_SECRET`؛ 404 من غيره |

> الـ endpoints التعليمية القديمة (`/api/hello`, `/api/products`, `/api/prisma-products`) اتشالت من القالب. أي endpoint جديد لازم يحدد الحماية بتاعته هنا.

## ⛔ ناقص / مخاطر متبقية (اقرأها قبل الإطلاق)

1. **تسجيل الدخول للوحة من داخل سلة (Embedded) غير مُنفَّذ.**
   ما لقيناش في التوثيق العام آلية موثّقة للتحقق من هوية التاجر اللي فاتح اللوحة جوه سلة. بدل ما نخمّن، القالب **fail-closed**: من غير session متحقق منها اللوحة مش بتعرض أي بيانات، و `/api/auth/salla/embedded` بيرجع 501.
   **ممنوع** تثق في `?merchant=123` أو أي query param. لازم تنفّذ `verifySallaEmbeddedToken` (التعليمات في `src/modules/auth/salla-embedded.ts`) وتختبرها بتوكنات مزيّفة/منتهية قبل الإطلاق.
   لحد ما ده يتعمل: **اللوحة في production مش هيقدر حد يدخلها.** ده مقصود.

2. **Refresh غامض النتيجة:** لو طلب الـ refresh وصل سلة لكن الرد ضاع (timeout)، ممكن يكون الـ refresh token اتستهلك. القالب بيسجّل الفشل ويسمح بمحاولة تانية، ولو سلة رفضت هتتعلم `REAUTH_REQUIRED`. مفيش حل كامل غير إن سلة تدعم idempotency.

3. **Replay لـ webhook قديم موقّع:** التوقيع مش بيغطي timestamp. التكرار بيتمنع طالما الحدث الأصلي لسه في `webhook_events`. **ما تمسحش الأحداث القديمة بسرعة**، وخلي الـ secret سري، وغيّره لو اتسرب.

4. **صيغة `expires` و parameters الـ refresh** مش متأكدين منها 100% من التوثيق (شوف SALLA-INTEGRATION.md).

5. **Rate limiting على الـ endpoints بتاعتنا** مش متعمل في التطبيق (مثلًا `/api/health` و `/api/salla/webhooks`). استخدم WAF/CDN أو rate limit من منصة الاستضافة.

6. **Content-Security-Policy** حاليًا بيحدد `frame-ancestors` و `object-src` و `base-uri` بس (مفيش `script-src` بـ nonce). شوف `content-security-policy.md` في توثيق Next لو محتاج CSP كامل.

7. **الـ `created_at` من سلة** المنطقة الزمنية بتاعته مش موثّقة؛ بنستخدمه للترتيب النسبي بس.

8. **احتفاظ البيانات:** `webhook_events` بيتخزن فيه الـ payload (من غير التوكنات) وممكن يكون فيه بيانات عملاء (PII) في أحداث الطلبات. حدد سياسة احتفاظ ومسح مناسبة.

## إدارة الأسرار

- `.env.local` للتطوير، **ومتغيرات البيئة في منصة الاستضافة** لـ production (مش ملفات).
- كل سر مختلف لكل بيئة ولكل تطبيق.
- **Rotation لمفتاح التشفير:**
  1. `npm run keys:generate`
  2. `TOKEN_ENCRYPTION_KEYS="k1:<old>,k2:<new>"` و `TOKEN_ENCRYPTION_ACTIVE_KEY_ID=k2`
  3. deploy ثم `npm run keys:rotate`
  4. `npm run doctor` (مفيش credentials على k1) ← شيل k1
- **Rotation لـ `SESSION_SECRET`:** بيلغي كل CSRF tokens الحالية (المستخدمين يعملوا refresh للصفحة).
