import "jsr:@supabase/functions-js/edge-runtime.d.ts";

function corsHeaders(req: Request) {
  const requested = req.headers.get("Access-Control-Request-Headers") || "";
  const allowed = "authorization, x-client-info, apikey, content-type, x-supabase-api-version, x-supabase-client-platform, x-supabase-client-version, x-supabase-client-runtime, x-supabase-client-runtime-version";
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": requested || allowed,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Access-Control-Expose-Headers": "content-type, x-request-id",
    "Vary": "Access-Control-Request-Headers",
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(new Request("https://local.invalid")), "Content-Type": "application/json; charset=utf-8" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const apiKey = Deno.env.get("OPENAI_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKeys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  let fallbackPublishable = "";
  try { fallbackPublishable = publishableKeys ? (JSON.parse(publishableKeys).default || "") : ""; } catch { fallbackPublishable = ""; }
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || fallbackPublishable;
  if (!apiKey) return json({ error: "لم يتم إعداد مفتاح خدمة قراءة الصور OPENAI_API_KEY في إعدادات مزاج السحابية." }, 503);
  if (!supabaseUrl || !anonKey) return json({ error: "إعدادات الاتصال السحابي غير مكتملة." }, 503);

  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ error: "يلزم تسجيل الدخول." }, 401);
  const userCheck = await fetch(supabaseUrl + "/auth/v1/user", {
    headers: { apikey: anonKey, Authorization: auth },
  });
  if (!userCheck.ok) return json({ error: "انتهت جلسة الدخول. سجّل الدخول مجدداً." }, 401);

  let body: { images?: Array<{ name?: string; mime_type?: string; data_url?: string }>; products?: string[] };
  try { body = await req.json(); } catch { return json({ error: "بيانات الطلب غير صالحة." }, 400); }
  const images = Array.isArray(body.images) ? body.images : [];
  if (!images.length || images.length > 12) return json({ error: "اختر من صورة واحدة إلى 12 صورة في الدفعة." }, 400);

  let totalBytes = 0;
  for (const image of images) {
    if (!image.data_url || !/^data:image\/(jpeg|png|webp);base64,/i.test(image.data_url)) {
      return json({ error: "إحدى الصور ليست بصيغة JPG أو PNG أو WEBP." }, 400);
    }
    totalBytes += image.data_url.length;
  }
  if (totalBytes > 18_000_000) return json({ error: "حجم الصور كبير. قلّل عدد الصور أو اختر صوراً أوضح بحجم أصغر." }, 413);

  const productNames = (Array.isArray(body.products) ? body.products : [])
    .filter((x) => typeof x === "string").slice(0, 500);
  const prompt = [
    "أنت قارئ فواتير مبيعات عربية لمحمصة. اقرأ كل صورة كفاتورة مستقلة، ولا تدمج فاتورتين. أعد JSON فقط بالشكل:",
    '{"invoices":[{"invoice_no":null,"invoice_date":"YYYY-MM-DD أو null","customer_name":null,"currency":"ليرة سورية أو دولار أمريكي أو null","sale_type":"جملة أو مفرق أو null","exchange_rate":null,"total":null,"paid":0,"notes":null,"items":[{"product_name":null,"quantity":null,"unit":"كغ أو ظرف أو علبة أو كرتونة","package_weight_g":null,"box_weight_g":null,"carton_weight_kg":null,"unit_price":null,"line_total":null}],"warnings":[]}]}',
    "قواعد مهمة:",
    "- استخرج الأرقام كما هي تماماً ولا تخترع رقماً أو اسماً أو تاريخاً. الحقل غير المقروء اجعله null وأضف سبباً إلى warnings.",
    "- انتبه للفاصلة العشرية وفواصل الآلاف. لا تحوّل العملة ولا تحسب سعر صرف من عندك.",
    "- إذا لم تكن الوحدة مكتوبة بوضوح، استخدم كغ فقط عندما يكون ذلك مؤكداً؛ وإلا أضف تحذيراً.",
    "- وزن الظرف بالغرام في package_weight_g، وزن العلبة الصافي بالغرام في box_weight_g، وزن الكرتونة بالكيلو في carton_weight_kg.",
    "- unit_price هو سعر الوحدة الواحدة، وline_total إجمالي السطر. إذا لم يظهر أحدهما اجعله null.",
    "- paid هو المقبوض الفعلي المكتوب. لا تعتبر الإجمالي كله مقبوضاً إذا لم يظهر قبض.",
    "- currency استخدم ليرة سورية أو دولار أمريكي فقط عند وجود دليل على العملة.",
    "- أسماء الأصناف الموجودة في النظام (للمطابقة فقط، لا تستبدل اسماً غير واضح بالتخمين): " + productNames.join("، "),
    "- عدد الفواتير الناتجة يجب أن يساوي عدد الصور ما لم تكن الصورة غير فاتورة؛ في هذه الحالة أضف تحذيراً ولا تنشئ بيانات مختلقة.",
    "- النص قد يكون مطبوعاً أو بخط اليد؛ صرّح بعدم اليقين بدلاً من التخمين."
  ].join("\n");

  const content: Array<Record<string, unknown>> = [{ type: "text", text: prompt }];
  for (const image of images) {
    content.push({ type: "image_url", image_url: { url: image.data_url, detail: "high" } });
  }

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-4.1-mini",
      temperature: 0.1,
      max_tokens: 9000,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content }],
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    let upstreamCode = "";
    try {
      const parsedError = JSON.parse(detail);
      upstreamCode = parsedError?.error?.code || parsedError?.error?.type || "";
    } catch { /* keep provider response private */ }
    let message = "تعذر تحليل الصور لدى مزود الخدمة (" + response.status + "). حاول لاحقاً.";
    if (response.status === 429 && upstreamCode === "insufficient_quota") {
      message = "رصيد خدمة قراءة الصور API غير كافٍ أو بلغ حد الفوترة. يلزم مراجعة Billing وUsage في منصة API؛ إعادة المحاولة وحدها لن تحل المشكلة.";
    } else if (response.status === 429) {
      message = "خدمة قراءة الصور عليها ضغط أو تم بلوغ حد الطلبات المؤقت. انتظر دقيقة ثم جرّب صورة واحدة فقط.";
    }
    return json({ error: message, provider_status: response.status, provider_code: upstreamCode || null }, 502);
  }
  const result = await response.json();
  const raw = result.choices?.[0]?.message?.content;
  if (!raw) return json({ error: "لم تُرجع خدمة القراءة بيانات مفهومة." }, 502);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return json({ error: "نتيجة قراءة الصور لم تكن بصيغة صحيحة." }, 502); }
  const invoices = (parsed as { invoices?: unknown }).invoices;
  if (!Array.isArray(invoices)) return json({ error: "لم يتم العثور على قائمة فواتير قابلة للقراءة." }, 502);
  return json({ invoices: invoices.slice(0, 12), usage: result.usage ?? null });
});