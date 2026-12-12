# تشغيل المنصة على سيرفر (VPS)

السيرفر: Ubuntu 26.04 (يعمل أيضًا على 24.04)، ومواصفاته 2 vCPU و4 GB RAM على الأقل.
القيم المستخدمة في هذا الدليل: الدومين `ec.outlets.sa` وعنوان السيرفر `77.216.204.73`.

## 1. سجلات الـ DNS

افتح لوحة الدومين `outlets.sa` لدى المسجّل، وأضف سجلين من نوع A:

| النوع | الاسم (Host) | القيمة |
|---|---|---|
| A | `ec` | `77.216.204.73` |
| A | `*.ec` | `77.216.204.73` |

- السجل الأول للوحة التحكم: `https://ec.outlets.sa/admin`.
- المتاجر تُعرض على مسار بعد الدومين: `https://ec.outlets.sa/mystore`. السجل الثاني (اختياري) يحوّل الروابط القديمة `mystore.ec.outlets.sa` إلى المسار الجديد.
- انتشار السجلات قد يأخذ من دقائق إلى ساعة.

## 2. تجهيز السيرفر (مرة واحدة)

ادخل السيرفر من الطرفية:

```
ssh root@77.216.204.73
```

ثم انسخ هذين الأمرين:

```
curl -fsSLo bootstrap.sh https://raw.githubusercontent.com/is4l3h-netizen/outlets/main/deploy/bootstrap.sh
sudo bash bootstrap.sh --domain ec.outlets.sa --email بريدك@example.com
```

يستغرق السكربت 5 إلى 10 دقائق، ويقوم بما يلي:
- تحديث النظام، وتفعيل التحديثات الأمنية التلقائية.
- جدار حماية لا يفتح إلا SSH و HTTP و HTTPS، وحماية fail2ban من محاولات الدخول المتكررة.
- تثبيت Docker، وتشغيل قاعدة البيانات والتطبيق والعامل الخلفي (worker).
- خادم Caddy يصدر شهادات HTTPS تلقائيًا للوحة التحكم ولكل متجر.
- إنشاء أسرار عشوائية جديدة في الملف `/opt/outlets/deploy/.env`.
- نسخة احتياطية يومية الساعة 3:30 فجرًا في `/var/backups/outlets`.

## 3. ربط النشر التلقائي من GitHub

في آخر خطواته يطبع السكربت **3 قيم**. أضفها في GitHub من: المستودع ← Settings ← Secrets and variables ← Actions ← New repository secret.

| الاسم | القيمة |
|---|---|
| `DEPLOY_HOST` | عنوان السيرفر |
| `DEPLOY_KNOWN_HOSTS` | السطر الذي يبدأ بعنوان السيرفر |
| `DEPLOY_SSH_KEY` | المفتاح كاملًا، من سطر BEGIN إلى سطر END |

- المفتاح يُعرض مرة واحدة ثم يُحذف من السيرفر.
- لا يستطيع هذا المفتاح إلا تشغيل سكربت النشر، فلا يفتح السيرفر لأي شيء آخر.
- لا ترسل المفتاح في المحادثة لأي أحد، فمكانه أسرار GitHub فقط.
- إن انكشف المفتاح، ألغِه واصنع مفتاحًا جديدًا بهذا الأمر، ثم ضع الجديد مكان القديم في `DEPLOY_SSH_KEY`:

```
sudo bash /opt/outlets/deploy/rotate-deploy-key.sh
```

بعد إضافتها، كل دمج في فرع `main` يجري الاختبارات ثم ينشر على السيرفر تلقائيًا. إذا لم تعمل النسخة الجديدة، يعود السيرفر تلقائيًا إلى النسخة السابقة.

لتشغيل النشر يدويًا: Actions ← Deploy ← Run workflow.

## 4. إنشاء متجرك الأول وحسابك

على السيرفر:

```
cd /opt/outlets/deploy
sudo -u deploy ./new-store.sh --email بريدك@example.com --name "صالح" --slug mystore --store "اسم المتجر" --admin
```

- يطبع الأمر كلمة مرور لمرة واحدة، فاحفظها في مدير كلمات المرور.
- ادخل إلى `https://ec.outlets.sa/admin` وفعّل تطبيق المصادقة عند أول دخول.
- لإضافة جمعية بدل متجر، أضف `--charity` إلى الأمر.

## 5. احفظ نسخة من ملف الأسرار

```
sudo cat /opt/outlets/deploy/.env
```

انسخ المحتوى إلى مدير كلمات المرور.

**مهم:** `MASTER_KEY` يفك تشفير كل المفاتيح المحفوظة في المنصة (ميسر وواتساب والذكاء الاصطناعي). إذا ضاع هذا الملف ضاعت معه هذه المفاتيح.

## 6. مراقبة الموقع (5 دقائق، مجانًا)

الرابط `https://ec.outlets.sa/api/status` يرجع 200 إذا كانت قاعدة البيانات والعامل الخلفي يعملان، و503 إذا توقف أحدهما (مثلًا: الطلبات تُدفع لكن الملفات الرقمية والرسائل لا تخرج).

1. أنشئ حسابًا مجانيًا في UptimeRobot أو Better Stack.
2. أضف مراقبًا من نوع HTTP(s) على الرابط أعلاه، كل 5 دقائق.
3. اختر التنبيه بالبريد أو تيليجرام.

تصلك رسالة خلال دقائق من أي توقف، وأخرى عند العودة.

## أوامر مفيدة

```
cd /opt/outlets/deploy
docker compose ps                      # حالة الخدمات
docker compose logs -f web             # سجل التطبيق
docker compose logs -f worker          # سجل العامل الخلفي
sudo -u deploy ./deploy.sh             # نشر آخر نسخة من main يدويًا
sudo ./backup.sh                       # نسخة احتياطية الآن
```

## استرجاع نسخة احتياطية

```
cd /opt/outlets/deploy
docker compose stop web worker
docker compose exec -T db pg_restore -U postgres -d platform --clean --if-exists < /var/backups/outlets/db-YYYY-MM-DD-HHMM.dump
docker run --rm -v outlets_storage:/data -v /var/backups/outlets:/backup busybox tar xzf /backup/files-YYYY-MM-DD-HHMM.tgz -C /data
docker compose start web worker
```

## نسخة احتياطية خارج السيرفر (مشفّرة)

النسخ اليومية في `/var/backups/outlets` تضيع إذا تعطل السيرفر نفسه. لذلك ارفع نسخة مشفّرة كل يوم إلى خدمة تخزين:

1. أنشئ حساب Cloudflare (مجاني حتى 10 GB في R2)، ثم R2 ← Create bucket باسم مثل `outlets-backups`.
2. من R2 ← Manage API tokens ← Create API token: صلاحية Object Read & Write على هذا الـ bucket فقط. احفظ Access Key ID وSecret Access Key ورابط الـ endpoint.
3. على السيرفر:

```
sudo bash /opt/outlets/deploy/setup-offsite-backup.sh
```

يسألك عن القيم الأربع، ويصنع كلمة تشفير عشوائية، ثم يجرب نسخة كاملة ويرفعها. **احفظ كلمة التشفير التي يطبعها في مدير كلمات المرور**؛ بدونها لا تُفتح النسخ.

بعدها كل نسخة يومية تُشفَّر (AES-256) وتُرفع تلقائيًا، وتبقى 30 يومًا هناك. لاسترجاع نسخة منها: نزّلها من R2 ثم `gpg -d db-….dump.gpg > db.dump` وأكمل خطوات الاسترجاع أعلاه.

## ملاحظات

- المستودع عام، فالكود ظاهر للجميع. لا توجد في المستودع أي أسرار، فكلها في ملف `.env` على السيرفر فقط.
- إذا جعلت المستودع خاصًا، أعد تشغيل السكربت مع `--repo git@github.com:is4l3h-netizen/outlets.git`. سيطلب منك حينها إضافة مفتاح قراءة في: Settings ← Deploy keys.
- تبقى المنصة على الدفع التجريبي (`PAYMENTS_DRIVER=sandbox`) حتى تصل مفاتيح ميسر. للتحويل إلى الدفع الحقيقي غيّر القيمة إلى `moyasar` في `.env`، ثم شغّل:

```
cd /opt/outlets/deploy && docker compose up -d
```
