# التكامل مع سلة (Salla Integration)

المراجع الرسمية (مصدر الحقيقة، راجعها لأن سلة بتحدّث):
- Authorization: https://docs.salla.dev/421118m0
- App Events: https://docs.salla.dev/partner-apis/app-events
- Webhooks: https://docs.salla.dev/421119m0

> ⚠️ **مهم:** كل ده مُختبَر بـ **mocks** بس. التكامل الحقيقي **مش متأكد منه** لحد ما تعمل تثبيت فعلي على Demo Store وتشوف الـ webhooks توصل. شوف آخر الملف.

---

## 1) التفويض (Easy Mode)

في Easy Mode سلة هي اللي بتعمل الـ OAuth flow كله وبتبعتلك التوكنات في webhook اسمه `app.store.authorize`:

```json
{
  "event": "app.store.authorize",
  "merchant": 1234509876,
  "created_at": "2022-12-31 12:31:25",
  "data": {
    "access_token": "...",
    "expires": 1634819484,
    "refresh_token": "...",
    "scope": "settings.read branches.read offline_access",
    "token_type": "bearer"
  }
}
```

القالب بيعمل إيه:
- upsert للتاجر في `merchants` (بـ `salla_merchant_id`)
- يشفّر `access_token` و `refresh_token` ويخزنهم في `oauth_credentials` (**عمر ما بيتخزن نص صريح**)
- يحسب `access_token_expires_at`. التوثيق متضارب: `expires` ساعات timestamp وساعات مدة بالثواني. الكود بيتعامل مع الاتنين (`resolveExpiry`).
- يشيل التوكنات من الـ payload قبل ما يتخزن في `webhook_events`.

**Re-authorization:** لما التاجر يحدّث التطبيق، سلة بتبعت `app.updated` وبعدها `app.store.authorize` جديد. القالب بيستبدل التوكنات ويرجّع الحالة `ACTIVE`.

**Scopes:** اطلب أقل حاجة محتاجها **+ `offline_access`** (من غيرها مفيش refresh token، والتطبيق هيحتاج إعادة تثبيت كل 14 يوم).

> ⚠️ **التوكن ده مش تسجيل دخول.** امتلاك access token لمتجر معناه إن التطبيق يقدر ينادي API المتجر؛ **مش** معناه إن اللي فاتح اللوحة هو صاحب المتجر. علشان كده اللوحة ليها نظام sessions منفصل.

## 2) تجديد التوكن (Refresh)

- الـ access token صالح **14 يوم**، الـ refresh token **شهر**.
- Endpoint: `POST https://accounts.salla.sa/oauth2/token` (form-encoded: `grant_type=refresh_token`, `refresh_token`, `client_id`, `client_secret`).
  > جدول الـ parameters في التوثيق مش ظاهر، فالقالب بيستخدم OAuth 2.0 القياسي. **اتأكد منه على Demo Store.**
- **الـ refresh token بيتستخدم مرة واحدة.** لو اتستخدم مرتين (مثلًا عمليتين في نفس اللحظة) سلة بتلغي كل التوكنات والتاجر لازم يعيد التثبيت.

إزاي القالب بيحمي من ده (`src/modules/merchants/credential.service.ts`):
1. قبل ما التوكن يخلص بـ 5 دقايق، أول طلب بياخد **lease** على صف الـ credential بـ `UPDATE ... WHERE version = X AND lease فاضي أو منتهي` (عملية ذرية في PostgreSQL).
2. اللي خد الـ lease بس هو اللي بينادي سلة. الباقي بيستنوا ويقروا الصف لحد ما `version` يتغير.
3. النتيجة:
   - نجاح ← توكنات جديدة مشفّرة + `version + 1`
   - `invalid_grant` ← الحالة `REAUTH_REQUIRED` (ومش بنعيد المحاولة بنفس التوكن أبدًا)
   - خطأ مؤقت ← نفك الـ lease ونسجّل الخطأ
4. لو process وقع وهو ماسك الـ lease، الـ lease بينتهي (60 ثانية) وحد تاني بياخده.

## 3) الـ Webhooks: دورة الحياة

```mermaid
sequenceDiagram
    participant S as Salla
    participant R as POST /api/salla/webhooks
    participant DB as PostgreSQL
    participant W as Worker
    S->>R: POST (raw body + X-Salla-Signature)
    R->>R: قراءة raw body (حد أقصى 1MB)
    R->>R: HMAC-SHA256(secret, rawBody) + timingSafeEqual
    alt توقيع غلط
        R-->>S: 401 (من غير أي side effect)
    end
    R->>R: Zod validate للـ envelope
    R->>DB: BEGIN
    R->>DB: sync handler (authorize/uninstall/...) أو INSERT job
    R->>DB: INSERT webhook_events (delivery_key = sha256(body), UNIQUE)
    R->>DB: COMMIT
    alt delivery_key موجود (تكرار)
        R->>DB: ROLLBACK + duplicate_count++
        R-->>S: 200 {duplicate: true}
    end
    R-->>S: 200
    W->>DB: claim jobs (FOR UPDATE SKIP LOCKED)
    W->>W: queued handler (ممكن ينادي Salla API)
```

النقط المهمة:
- **التحقق على الـ raw bytes.** مثال Node في التوثيق بيعمل `JSON.stringify(req.body)`. ده ممكن يغيّر الـ bytes ويبوّظ التحقق، فالقالب بيستخدم الـ body الأصلي زي مثال PHP.
- **Timing-safe comparison** (`crypto.timingSafeEqual`).
- **Strategy:** الافتراضي `signature`. لو `X-Salla-Security-Strategy` جه بقيمة مختلفة عن الإعداد، الطلب بيترفض (منع downgrade). استراتيجية `token` مدعومة (التوثيق مش واضح في اسم الـ header، فبنقبل `Authorization` أو `X-Salla-Signature`).
- **Retry من سلة:** 3 مرات كل ~5 دقايق لو مارديناش بنجاح، و timeout حوالي 30 ثانية. علشان كده:
  - بنرد `200` **بعد** ما الحدث يتسجل بشكل دائم.
  - أي خطأ (DB واقعة مثلًا) = مش 200 = سلة هتعيد = مفيش حدث يضيع.
  - التكرار مش بيتنفذ مرتين (unique `delivery_key`).
- **ترتيب الأحداث:** retry قديم لـ `app.uninstalled` ممكن يوصل بعد إعادة تثبيت. `merchants.last_lifecycle_event_at` بيمنع تطبيق حدث أقدم (status = `STALE`).
- **مفيش fire-and-forget:** أي شغل تقيل بيبقى Job في نفس الـ transaction.

### `app.uninstalled`
في transaction واحدة: الحالة `UNINSTALLED`، **مسح التوكنات**، إلغاء كل sessions اللوحة وروابط الدخول، وإلغاء الـ jobs المعلّقة. الإعدادات بتفضل علشان لو رجع ثبّت (امسحها لو سياسة البيانات عندك بتطلب كده).

### إضافة webhook جديد
في `src/modules/webhooks/event-handlers.ts`:

```ts
queued: {
  "order.created": async (event, { logger }) => {
    // event.merchantId, event.payload
    // const api = getContainer().sallaApi;  await api.request(event.merchantId!, { path: `/orders/${id}` })
  },
},
```

وبعدين اشترك في الحدث من البورتال. **لازم الـ handler يكون idempotent** (ممكن يتنفذ أكتر من مرة).

## 4) Salla API Client

```ts
const api = getContainer().sallaApi;
const store = await api.request<{ data: { name: string } }>(merchantId, { path: "/store/info" });
for await (const order of api.paginate<{ id: number }>(merchantId, "/orders", { per_page: 50 })) { /* ... */ }
```

- Base URL: `https://api.salla.dev/admin/v2`
- **Timeout** لكل طلب (`SALLA_API_TIMEOUT_MS`).
- **429:** بيستنى `Retry-After` / `X-RateLimit-Reset` (بحد أقصى) ويعيد، لأي method (الطلب ماتنفذش).
- **5xx / network:** إعادة لـ `GET` بس (علشان ما نكررش إنشاء order مثلًا).
- **401:** refresh واحد بس ثم إعادة.
- بيرفض يبعت التوكن لأي origin غير Salla API (حماية من SSRF في `links.next`).
- الـ logs فيها method و path و status بس.
- الأخطاء `SallaApiError { status, code, message, fields, retryAfterSeconds }`.

مثال كامل: `src/app/api/dashboard/store-info/route.ts` (بيرجّع حقول محددة بس للمتصفح).

## 5) ربط Demo Store خطوة بخطوة

1. **Partners Portal** ← My Apps ← Create App (Public أو Private حسب احتياجك).
2. **App Keys:** انسخ `Client ID` و `Client Secret` لـ `.env.local`.
3. **Authorization Mode:** Easy Mode.
4. **Scopes:** أقل حاجة + `offline_access`. للمثال: صلاحية قراءة بيانات المتجر/الإعدادات.
5. **HTTPS tunnel** (سلة لازم توصل لجهازك):
   ```powershell
   npx cloudflared tunnel --url http://localhost:3000
   # أو: ngrok http 3000
   ```
   حط الرابط في `APP_URL` وأعد تشغيل `npm run dev`.
6. **Webhooks:** URL = `https://<tunnel>/api/salla/webhooks`، Security Strategy = Signature، انسخ الـ secret لـ `SALLA_WEBHOOK_SECRET`.
7. **Events:** `app.store.authorize`, `app.installed`, `app.updated`, `app.uninstalled`, `app.settings.updated` + أحداثك.
8. `npm run doctor` لازم يطلع كله `[ OK ]`.
9. من البورتال: ثبّت التطبيق على **Demo Store**.
10. اتأكد:
    ```powershell
    npm run db:studio   # جدول merchants فيه المتجر، oauth_credentials فيه صف مشفّر
    ```
11. `npm run dev:login-link -- <merchant id>` ← افتح اللوحة ← اضغط "جلب بيانات المتجر". ده أول نداء حقيقي لـ Salla API.
12. جرّب uninstall من الـ Demo Store واتأكد إن التوكنات اتمسحت.

## 6) اللي ماينفعش يتختبر من غير بيانات سلة حقيقية

| الحاجة | ليه | تتأكد منها إزاي |
|---|---|---|
| وصول `app.store.authorize` الحقيقي وشكله | محتاج App + Demo Store | الخطوات فوق |
| صيغة `expires` الفعلية (timestamp ولا مدة) | التوثيق متضارب | قارن `access_token_expires_at` بعد التثبيت |
| parameters الـ refresh الفعلية | جدول التوثيق مش ظاهر | استنى/قرّب الصلاحية واتأكد إن `last_refreshed_at` اتحدث |
| اسم الـ header في Token strategy | التوثيق متضارب | لو استخدمت token strategy |
| `/store/info` والـ scope المطلوب | يعتمد على إعدادات الـ App | زر "جلب بيانات المتجر" |
| شكل الـ pagination و 429 الحقيقي | مش موثّق بالكامل | راقب الـ logs |
| تسجيل الدخول من داخل لوحة سلة (Embedded) | **غير مُنفَّذ**. الآلية مش متأكد منها من التوثيق العام | `src/modules/auth/salla-embedded.ts` |
