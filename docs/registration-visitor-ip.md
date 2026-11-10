# تفعيل تتبع IP الزائر في موقع التسجيل

الداشبورد يعرض `visitor_ip` لكل تسجيل، لكن حالياً كل الصفوف تصل بقيمة `null` لأن موقع التسجيل لا يرسل IP.

## المطلوب

عند إنشاء الصف الأولي في `client_registrations` (INSERT)، أضف حقل `visitor_ip` بالقيمة الحقيقية للزائر مقروءة من رؤوس الطلب.

### قراءة IP (Cloudflare / Vercel / أي reverse proxy)

استخدم أول رأس متوفر بالترتيب التالي:

```ts
function getVisitorIp(req: Request): string | null {
  const h = req.headers;
  const cf = h.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const xff = h.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim(); // أول IP فقط
  const real = h.get("x-real-ip");
  if (real) return real.trim();
  return null;
}
```

### الاستخدام داخل INSERT

```ts
const visitor_ip = getVisitorIp(request);

await supabase.from("client_registrations").insert({
  id: uuid,
  progress_token: token,
  visitor_ip, // ← أضف هذا الحقل
  // ... باقي الحقول
});
```

### ملاحظات

- لا تُرسل `visitor_ip` مكرراً في UPDATE — الداشبورد يقرأ القيمة المسجّلة أول مرة فقط.
- إذا كنت خلف Cloudflare، `cf-connecting-ip` هو الأدق ولا يمكن انتحاله.
- `x-forwarded-for` قد يحتوي عدة IPs مفصولة بفواصل — استخدم أول واحد فقط (IP الزائر الحقيقي).
- لا تُخزّن IP إن كان الزائر يستخدم شبكة خاصة بشكل واضح؛ ذلك خارج نطاق هذا الدليل.

بعد التفعيل سيختفي تنبيه «IP فارغ» من صفحة `/mafia911` تلقائياً.
