# منصة المتاجر السعودية

منصة متعددة المتاجر: منتجات عينية، منتجات رقمية (ملفات للتنزيل)، وحملات تبرع للجمعيات المرخصة. عربية أولًا، RTL، بالريال، ومصممة للجوال.

هذا الكود ينفّذ المهام 2 إلى 10 من [مخطط التنفيذ](https://claude.ai/artifact/Wm4SnetTuyGiiL4917fJWj).

## ما يعمل الآن

| المهمة | ما بُني | الاختبار الذي يثبته |
|---|---|---|
| 2. الهيكل | Next.js 16 + TypeScript، Drizzle، PostgreSQL 16، pg-boss، Docker Compose، CI | `pnpm typecheck` و`pnpm test` في CI |
| 3. العزل | `store_id` في كل جدول، RLS مفروض (FORCE) على كل الجداول، دوران للقاعدة، `withStore`، حل المتجر من النطاق | `test/isolation.test.ts`: متجران ومحاولة قراءة وكتابة عابرة لكل جدول |
| 4. المصادقة والأدوار | بريد + كلمة مرور (argon2)، TOTP إلزامي للمالك، دعوات، 5 أدوار، مبدّل متاجر، سجل تدقيق | `test/auth.test.ts`: مصفوفة دور × صلاحية كاملة (90 حالة) |
| 5. الكتالوج | منتجات ومتغيرات ومخزون، صور AVIF/WebP بثلاثة مقاسات، ملفات رقمية خاصة، حملات، نصوص بلغتين | `test/catalog.test.ts` بما فيه عزل الملفات |
| 6. الطلبات والحجز | `quote` بالضريبة والشحن، `createOrder` بمفتاح ثابت، حجز 15 دقيقة بـ `SELECT … FOR UPDATE`، انتهاء بمهمة خلفية | 50 طلبًا متوازيًا على آخر قطعة: واحد ينجح دائمًا (3 جولات) |
| 7. الدفع | واجهة `PaymentProvider`، محوّل ميسر (فواتير مستضافة)، آلة حالات، مستقبل Webhook بقيد فريد، تأكيد بالاستعلام، حسم `unknown`، استرداد بمفتاح ثابت | `test/payments.test.ts`: إشعار متأخر 10 دقائق، مكرر 3 مرات، معكوس، توقيع خاطئ، مبلغ أو عملة مختلفة، انقطاع الشبكة أثناء الاسترداد |
| 8. صفحة الشراء | صفحات هبوط، صفحة شراء واحدة بثلاثة أقسام، RTL، استئناف الدفع، إعادة المحاولة بعد الرفض | `e2e/purchase.spec.ts` (Playwright على Pixel 7 + axe) |
| 9. التسليم الرقمي | استحقاق بعد الدفع، رابط موقّع 15 دقيقة، 5 تنزيلات، سجل لكل محاولة، بريد واحد، إلغاء عند الاسترداد | `test/digital.test.ts` |
| 10. التبرعات (اختبار) | حملات، وثائق بتواريخ سريان، `canActivateCampaign` بشروط القسم 2، صفحة حملة، إيصال، تقرير مطابقة CSV، تعليق آلي | `test/donations.test.ts` |

**الدفع الآن في بيئة اختبار مدمجة** (`PAYMENTS_DRIVER=sandbox`) تحاكي فواتير ميسر وإشعاراتها. عند توفر مفاتيح ميسر التجريبية: `PAYMENTS_DRIVER=moyasar` وأدخل المفاتيح من لوحة المتجر ← الدفع.

## التشغيل محليًا

المتطلبات: Node 22، pnpm 10، PostgreSQL 16.

```bash
pnpm install
cp .env.example .env.local      # واملأ MASTER_KEY وSIGNING_KEY
createdb platform
pnpm db:migrate                 # الجداول، سياسات RLS، طوابير pg-boss
pnpm db:seed                    # متجر تجريبي + جمعية تجريبية
pnpm dev                        # الويب على http://localhost:3000
pnpm worker                     # العامل الخلفي (عملية ثانية)
```

- لوحة التحكم: http://localhost:3000/admin — `owner@demo.test` / `demo-password-123` (يُطلب إعداد TOTP أول مرة)
- المتجر: http://demo.localhost:3000
- الجمعية: http://charity-demo.localhost:3000/c/water

أو بـ Docker: `docker compose up --build` (بعد إنشاء `.env`).

## الاختبارات

```bash
pnpm test        # 157 اختبارًا على قاعدة حقيقية (تُنشأ platform_test من الصفر)
pnpm e2e         # Playwright على تطبيق يعمل ببيانات seed
```

## البنية

```
src/
  db/            schema.ts (Drizzle) + client.ts (withStore / platformDb)
  modules/       tenancy, auth, catalog, checkout, payments, fulfillment, donations, messaging, storage, backoffice
  worker/        pg-boss: انتهاء الحجز، حسم الدفع، التسليم الرقمي، الرسائل، الصور، المسح الدوري
  app/           admin (اللوحة)، s/[host] (واجهة المتجر حسب النطاق)، api/webhooks، sandbox
  proxy.ts       توجيه الطلب حسب النطاق
drizzle/         ترحيلات SQL، و0001_rls.sql للمراجعة سطرًا سطرًا
test/  e2e/
```

- دورا قاعدة البيانات: `app_user` يخضع لـ RLS ويُستخدم لكل بيانات المتجر، و`app_platform` يتجاوزه للهوية والعامل فقط.
- المبالغ أعداد صحيحة بالهللة. الأسعار شاملة الضريبة 15%.
- مفاتيح المزودين مشفرة بتشفير ظرفي (AES-256-GCM) بمفتاح رئيسي خارج القاعدة.
- كل انتقال حالة يُسجّل في `state_transition` بسببه ومصدره.

## ما ينتظر قرارًا أو حسابًا منك

- مفاتيح ميسر التجريبية ثم الفعلية (المهمة 1 في المخطط).
- طرود وواتساب وSMS: الواجهات جاهزة للربط (`ShippingProvider`، `MessageDriver`) دون تنفيذ فعلي بعد.
- مراجعات بشرية مطلوبة في المخطط: سياسات RLS، منطق القفل، مستقبل الـ Webhook، نص الإيصال وكتلة الترخيص (قانونيًا)، سياسة الاسترداد الرقمي.
