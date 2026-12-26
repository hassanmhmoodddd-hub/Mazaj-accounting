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

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(response: Response, attempt: number) {
  const retryMs = Number(response.headers.get("retry-after-ms"));
  if (Number.isFinite(retryMs) && retryMs > 0) return retryMs;
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
    const dateMs = Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(dateMs) && dateMs > 0) return dateMs;
  }
  return attempt === 0 ? 3000 : 7000;
}

async function readOneImage(apiKey: string, imageUrl: string, prompt: string) {
  let response: Response | null = null;
  let detail = "";
  let upstreamCode = "";
  let retryAfterMs = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4.1-mini",
        temperature: 0.1,
        max_tokens: 3000,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: [
          { type: "text", text: prompt },
          { type: "image_url", image_url: { url: imageUrl, detail: "high" } },
        ] }],
      }),
    });
    if (response.ok) break;

    detail = await response.text();
    try {
      const parsed = JSON.parse(detail);
      upstreamCode = parsed?.error?.code || parsed?.error?.type || "";
    } catch { upstreamCode = ""; }

    const retryable = response.status === 429 && upstreamCode !== "insufficient_quota"
      || response.status >= 500 && response.status <= 599;
    if (!retryable || attempt === 2) break;
    const delayMs = retryDelayMs(response, attempt);
    retryAfterMs = delayMs;
    // Do not retry earlier than the provider's Retry-After instruction.
    // If it asks for more than 30 seconds, return the wait time to the UI instead.
    if (delayMs > 30000) break;
    console.warn("OpenAI invoice OCR retry", {
      status: response.status,
      code: upstreamCode || null,
      attempt: attempt + 1,
      retry_after_ms: delayMs,
    });
    await wait(delayMs + Math.floor(Math.random() * 500));
  }

  if (!response?.ok) {
    let message = "تعذر تحليل الصورة لدى مزود الخدمة (" + (response?.status || "unknown") + ").";
    if (response?.status === 429 && upstreamCode === "insufficient_quota") {
      message = "رصيد خدمة قراءة الصور API غير كافٍ أو بلغ حد الفوترة. راجع Billing وUsage في منصة API.";
    } else if (response?.status === 429) {
      const waitSeconds = retryAfterMs > 0 ? Math.ceil(retryAfterMs / 1000) : 0;
      message = waitSeconds > 30
        ? "مزود القراءة طلب الانتظار " + waitSeconds + " ثانية قبل المحاولة التالية. لم نكرر الطلب قبل انتهاء المدة؛ انتظر ثم جرّب صورة واحدة."
        : "خدمة قراءة الصور ما زالت ترفض الطلب بسبب حدود الاستخدام. راجع Limits في منصة API.";
      if (upstreamCode) message += " (رمز الخطأ: " + upstreamCode + ")";
    } else if (response?.status === 401) {
      message = "مفتاح خدمة قراءة الصور غير صالح أو لم يعد مفعّلاً. لا ترسل المفتاح هنا؛ راجع إعداد OPENAI_API_KEY في Supabase.";
    }
    return { error: message, provider_status: response?.status || null, provider_code: upstreamCode || null, retry_after_ms: retryAfterMs || null };
  }

  const result = await response.json();
  const raw = result.choices?.[0]?.message?.content;
  if (!raw) return { error: "لم تُرجع خدمة القراءة بيانات مفهومة." };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return { error: "نتيجة قراءة الصورة لم تكن بصيغة صحيحة." }; }
  const invoices = (parsed as { invoices?: unknown }).invoices;
  if (!Array.isArray(invoices) || !invoices.length) return { error: "لم يتم العثور على فاتورة قابلة للقراءة في الصورة." };
  return { invoice: invoices[0], usage: result.usage ?? null };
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
    "أنت قارئ فواتير مبيعات عربية لمحمصة. اقرأ صورة واحدة فقط كفاتورة مستقلة. أعد JSON فقط بالشكل:",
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
    "- النص قد يكون مطبوعاً أو بخط اليد؛ صرّح بعدم اليقين بدلاً من التخمين."
  ].join("\n");

  const invoices = [];
  const usage = [];
  for (let i = 0; i < images.length; i++) {
    const result = await readOneImage(apiKey, images[i].data_url!, prompt);
    if (result.error) {
      return json({
        error: "تعذرت قراءة الصورة رقم " + (i + 1) + (images[i].name ? " (" + images[i].name + ")" : "") + ": " + result.error,
        provider_status: result.provider_status ?? null,
        provider_code: result.provider_code ?? null,
        completed_images: invoices.length,
      }, 502);
    }
    invoices.push(result.invoice);
    if (result.usage) usage.push(result.usage);
  }
  return json({ invoices, usage });
});
