# الاختبارات (Testing)

```powershell
npm test                    # الكل
npm run test:unit           # من غير قاعدة بيانات (سريعة)
npm run test:integration    # على PostgreSQL حقيقي
npm run test:watch
```

## قاعدة بيانات الاختبارات

- بتتحدد بـ `TEST_DATABASE_URL` في `.env.local`.
- **لازم اسمها يكون فيه `test`** ولازم تختلف عن `DATABASE_URL`، وإلا الاختبارات بترفض تشتغل (لأنها بتمسح كل الصفوف).
- قبل التشغيل: بتتعمل لو مش موجودة (لو المستخدم عنده صلاحية `CREATEDB`) وبعدين `prisma migrate deploy`. **عمرها ما بتعمل `migrate reset`.**
- لو `TEST_DATABASE_URL` مش موجود: اختبارات الـ integration بتتعمل **skip** مع تحذير، والـ unit بتشتغل عادي.

## مفيش نداءات حقيقية لسلة

كل نداءات Salla API و OAuth في الاختبارات بتروح لـ `fetch` مزيّف (mock). الإعدادات في الاختبارات صناعية بالكامل (`tests/helpers/integration-env.ts`). مش محتاج أي بيانات سلة حقيقية.

## بنختبر إيه

| الملف | يغطي |
|---|---|
| `unit/encryption.test.ts` | تشفير/فك، IV عشوائي، ربط AAD (نسخ ciphertext لتاجر تاني يفشل)، tampering، key rotation، إعدادات مفاتيح غلط |
| `unit/webhook-signature.test.ts` | الخوارزمية الموثقة، توقيع صح/غلط/ناقص، body متعدل ولو بمسافة، طول غلط، strategy downgrade، token strategy |
| `unit/validation.test.ts` | envelope (merchant رقم/نص، أسماء أحداث خطيرة)، authorize payload، `expires` بالصيغتين، timestamps، إعدادات strict |
| `unit/config-and-logging.test.ts` | config من غير أسرار، رسائل فيها اسم المتغير بس، رفض dev-login و http في production، redaction، أخطاء آمنة، حد حجم الـ body |
| `unit/salla-clients.test.ts` | Bearer token، 429 + Retry-After، استنفاد المحاولات، 5xx للـ GET بس، network errors، 401 → refresh مرة واحدة، شكل أخطاء سلة، pagination، رفض origin غريب، OAuth refresh وتصنيف الأخطاء |
| `integration/webhooks.test.ts` | توقيع غلط ← 401 ومفيش أي كتابة، payload غلط، 413، authorize ← توكنات مشفّرة (مفيش نص صريح في أي جدول)، تكرار متتالي و**متوازي**، IGNORED، jobs (نجاح، retry، DEAD، استرجاع بعد crash، مفيش claim مزدوج)، uninstall، إعادة تثبيت + uninstall قديم STALE، re-authorization، settings.updated، cron endpoint |
| `integration/token-refresh.test.ts` | **20 طلب متوازي من 4 "processes" ← refresh واحد بس**، forceRefresh بعد 401، invalid_grant ← REAUTH_REQUIRED، فشل مؤقت، lease منتهي، إعدادات سلة ناقصة، مفيش refresh token |
| `integration/dashboard-auth.test.ts` | 401 من غير session، cookie مزيّف، query param مالوش قيمة، DTO من غير توكنات، **تاجر A ما يقدرش يقرا/يعدّل B**، CSRF (origin + token + token جلسة تانية)، 409/422، dev-login (مرة واحدة، HttpOnly، مقفول)، انتهاء الصلاحية، logout، embedded ← 501، store-info بـ mock + 429، session تاجر عمل uninstall |
| `integration/database.test.ts` | unique constraints، cascade، audit trail، BigInt، تطبيع الإعدادات القديمة |

## إضافة اختبار

- Unit: `tests/unit/<name>.test.ts`، ابني الـ service بـ dependencies مزيّفة.
- Integration: استخدم `describeDb`, `resetDb`, `makeContainer({ fetch })`, `installMerchant`, `loginAs` من `tests/helpers/integration.ts`، وادعي الـ Route Handler مباشرة بـ `Request`.
