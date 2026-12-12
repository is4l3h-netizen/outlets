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

انسخ ملفات النسخ الاحتياطي خارج السيرفر من وقت لآخر، إلى جهازك أو إلى خدمة تخزين.

## الخط المرخّص (Graphik Arabic)

الخط الرئيسي للمتجر ولوحة التحكم هو Graphik Arabic، وهو خط تجاري برخصة ويب. المستودع عام، لذلك ملفات الخط **لا تُرفع إلى GitHub أبدًا**، وتبقى على السيرفر فقط في المجلد `/opt/outlets/deploy/fonts/`، ويقدّمها Caddy على المسار `/fonts/licensed/`.

الملفات المطلوبة (woff2):

```
GraphikArabic-Light.woff2      (300)
GraphikArabic-Regular.woff2    (400)
GraphikArabic-Medium.woff2     (500)
GraphikArabic-SemiBold.woff2   (600)
GraphikArabic-Bold.woff2       (700)
```

انسخها إلى السيرفر من جهازك (أو بـ WinSCP إلى نفس المجلد):

```
scp GraphikArabic-*.woff2 root@77.216.204.73:/opt/outlets/deploy/fonts/
```

ثم على السيرفر:

```
chmod 644 /opt/outlets/deploy/fonts/*.woff2
cd /opt/outlets/deploy && docker compose up -d caddy
```

إذا غابت الملفات يعرض الموقع خط IBM Plex Sans Arabic تلقائيًا، فلا يتعطل شيء. للتطوير على جهازك ضع نفس الملفات في `public/fonts/licensed/`.

## ملاحظات

- المستودع عام، فالكود ظاهر للجميع. لا توجد في المستودع أي أسرار، فكلها في ملف `.env` على السيرفر فقط.
- إذا جعلت المستودع خاصًا، أعد تشغيل السكربت مع `--repo git@github.com:is4l3h-netizen/outlets.git`. سيطلب منك حينها إضافة مفتاح قراءة في: Settings ← Deploy keys.
- تبقى المنصة على الدفع التجريبي (`PAYMENTS_DRIVER=sandbox`) حتى تصل مفاتيح ميسر. للتحويل إلى الدفع الحقيقي غيّر القيمة إلى `moyasar` في `.env`، ثم شغّل:

```
cd /opt/outlets/deploy && docker compose up -d
```
