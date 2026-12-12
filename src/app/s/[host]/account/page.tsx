import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { clientIp, storeBase, storeForHost, storePath } from "@/app/_lib/storefront";
import { AppError } from "@/lib/errors";
import { formatSar } from "@/lib/money";
import { customerFromSession, customerOrders, endSession, sendOtp, SESSION_COOKIE, SESSION_TTL_MS, verifyOtp } from "@/modules/otp";

export const metadata = { title: "حسابي", robots: { index: false } };
export const dynamic = "force-dynamic";

const PHONE_COOKIE = "otp_phone";
const secure = () => process.env.NODE_ENV === "production";

const STATUS: Record<string, string> = {
  pending_payment: "بانتظار الدفع",
  paid: "مدفوع",
  expired: "منتهي",
  cancelled: "ملغي",
  partially_refunded: "مسترد جزئياً",
  refunded: "مسترد",
  awaiting_cod: "الدفع عند الاستلام",
};

async function requestCode(host: string, form: FormData) {
  "use server";
  const { store } = await storeForHost(host);
  const phone = String(form.get("phone") ?? "");
  let sent;
  try {
    sent = await sendOtp(store.id, phone, { ip: await clientIp() });
  } catch (e) {
    redirect(`${await storeBase()}/account?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر إرسال الرمز")}`);
  }
  (await cookies()).set(PHONE_COOKIE, sent.phone, { httpOnly: true, sameSite: "lax", secure: secure(), maxAge: 600, path: await storePath("/") });
  redirect(`${await storeBase()}/account?sent=${sent.channel}`);
}

async function confirmCode(host: string, form: FormData) {
  "use server";
  const { store } = await storeForHost(host);
  const jar = await cookies();
  const phone = jar.get(PHONE_COOKIE)?.value;
  const account = await storePath("/account");
  if (!phone) redirect(account);
  let session;
  try {
    session = await verifyOtp(store.id, phone, String(form.get("code") ?? ""));
  } catch (e) {
    redirect(`${account}?sent=1&error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر التحقق")}`);
  }
  const path = await storePath("/");
  jar.delete({ name: PHONE_COOKIE, path });
  jar.set(SESSION_COOKIE, session.token, { httpOnly: true, sameSite: "lax", secure: secure(), maxAge: SESSION_TTL_MS / 1000, path });
  redirect(account);
}

async function logout(host: string) {
  "use server";
  const { store } = await storeForHost(host);
  const jar = await cookies();
  await endSession(store.id, jar.get(SESSION_COOKIE)?.value);
  jar.delete({ name: SESSION_COOKIE, path: await storePath("/") });
  redirect(await storePath("/account"));
}

type Props = { params: Promise<{ host: string }>; searchParams: Promise<{ sent?: string; error?: string }> };

export default async function AccountPage({ params, searchParams }: Props) {
  const { host } = await params;
  const { sent, error } = await searchParams;
  const { store } = await storeForHost(host);
  const base = await storeBase();
  const jar = await cookies();
  const me = await customerFromSession(store.id, jar.get(SESSION_COOKIE)?.value);

  if (me) {
    const orders = await customerOrders(store.id, me.id);
    return (
      <section className="mx-auto w-full max-w-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold">حسابي</h1>
          <form action={logout.bind(null, host)}>
            <button className="text-sm text-stone-600 underline">تسجيل الخروج</button>
          </form>
        </div>
        <p className="text-sm text-stone-600" dir="ltr">{me.phone}</p>
        <h2 className="font-semibold">طلباتي</h2>
        {orders.length === 0 ? (
          <p className="text-stone-600">لا توجد طلبات بعد.</p>
        ) : (
          <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
            {orders.map((o) => (
              <li key={o.id}>
                <Link href={`${base}/orders/${o.accessToken}`} className="flex items-center justify-between p-3">
                  <span>
                    {o.kind === "donation" ? "تبرع" : "طلب"} #{o.number}
                    <span className="ms-2 text-xs text-stone-600">{o.createdAt.toLocaleDateString("ar-SA")}</span>
                  </span>
                  <span className="text-sm">
                    {STATUS[o.status] ?? o.status} · {formatSar(o.totalHalalas)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  const phone = jar.get(PHONE_COOKIE)?.value;
  const codeStep = Boolean(sent && phone);
  return (
    <section className="mx-auto w-full max-w-2xl mx-auto max-w-sm space-y-4">
      <h1 className="text-xl font-bold">تسجيل الدخول</h1>
      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
      {codeStep ? (
        <>
          <p className="text-sm text-stone-600">
            أرسلنا رمز التحقق {sent === "sms" ? "برسالة نصية" : "عبر واتساب"} إلى <span dir="ltr">{phone}</span>. إن لم يصلك عبر واتساب خلال ثوانٍ سيصلك برسالة نصية.
          </p>
          <form action={confirmCode.bind(null, host)} className="space-y-3">
            <label className="block">
              <span className="mb-1 block text-sm">رمز التحقق</span>
              <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required className="input text-center tracking-widest" dir="ltr" />
            </label>
            <button className="btn w-full">تأكيد</button>
          </form>
          <form action={requestCode.bind(null, host)}>
            <input type="hidden" name="phone" value={phone} />
            <button className="text-sm text-stone-600 underline">إعادة إرسال الرمز</button>
          </form>
        </>
      ) : (
        <form action={requestCode.bind(null, host)} className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-sm">رقم الجوال</span>
            <input name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="05xxxxxxxx" required className="input" dir="ltr" />
          </label>
          <button className="btn w-full">أرسل رمز التحقق</button>
          <p className="text-xs text-stone-600">نرسل الرمز عبر واتساب، وإن تعذر وصوله فبرسالة نصية.</p>
        </form>
      )}
    </section>
  );
}
