// ============================================================
// Edge Function: send-sms
// Dërgon një SMS me Twilio ose Vonage dhe e regjistron rezultatin
// në pm_notifications. Vetëm përdorues i loguar me rol menaxher.
//
// Deploy:  supabase functions deploy send-sms
// Sekretet: SMS_PROVIDER=twilio|vonage
//           SMS_API_KEY=...            (Twilio: SID:AUTH_TOKEN)
//           SMS_FROM=+355...           (numri dërgues)
// ============================================================
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const SUPA = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

function serviceHeaders() {
  return { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" };
}

async function logNotification(id: string | undefined, patch: Record<string, unknown>) {
  if (!id) return;
  await fetch(`${SUPA}/rest/v1/pm_notifications?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: serviceHeaders(),
    body: JSON.stringify(patch)
  }).catch(() => {});
}

async function sendWithProvider(to: string, message: string) {
  const provider = (Deno.env.get("SMS_PROVIDER") || "twilio").toLowerCase();
  const key = Deno.env.get("SMS_API_KEY") || "";
  const from = Deno.env.get("SMS_FROM") || "";

  if (!key || !from) return { ok: false, provider, error: "Mungojnë SMS_API_KEY / SMS_FROM" };

  if (provider === "vonage") {
    const res = await fetch("https://rest.nexmo.com/sms/json", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: key, api_secret: Deno.env.get("SMS_API_SECRET") || "", from, to, text: message })
    });
    const body = await res.json().catch(() => ({}));
    const msg = body?.messages?.[0];
    return { ok: res.ok && msg?.status === "0", provider, error: msg?.["error-text"] || "" };
  }

  // Twilio: SMS_API_KEY = "ACCOUNT_SID:AUTH_TOKEN"
  const [sid, token] = key.split(":");
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(`${sid}:${token}`),
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({ To: to, From: from, Body: message })
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, provider: "twilio", id: body?.sid, error: res.ok ? "" : (body?.message || `HTTP ${res.status}`) };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "Metodë e palejuar" }, 405);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ ok: false, error: "Pa autorizim" }, 401);

  const userRes = await fetch(`${SUPA}/auth/v1/user`, {
    headers: { apikey: ANON, Authorization: `Bearer ${token}` }
  });
  if (!userRes.ok) return json({ ok: false, error: "Sesion i pavlefshëm" }, 401);
  const user = await userRes.json();

  const profRes = await fetch(
    `${SUPA}/rest/v1/pm_profiles?id=eq.${encodeURIComponent(user.id)}&select=role,full_name`,
    { headers: serviceHeaders() }
  );
  const profiles = await profRes.json().catch(() => []);
  if (!profiles?.[0] || profiles[0].role !== "menaxher") {
    return json({ ok: false, error: "Vetëm menaxheri dërgon kujtesa." }, 403);
  }

  let payload: { to?: string; message?: string; notificationId?: string };
  try { payload = await req.json(); } catch { return json({ ok: false, error: "JSON i pavlefshëm" }, 400); }

  const to = (payload.to || "").trim();
  const message = (payload.message || "").trim();
  if (!to) return json({ ok: false, error: "Mungon numri" }, 400);
  if (!message) return json({ ok: false, error: "Mungon mesazhi" }, 400);
  if (message.length > 480) return json({ ok: false, error: "Mesazhi është shumë i gjatë" }, 400);

  const result = await sendWithProvider(to, message);
  await logNotification(payload.notificationId, {
    status: result.ok ? "derguar" : "gabim",
    provider: result.provider,
    error: result.error || "",
    dedupe: result.ok ? Deno.env.get("__dedupe_keep") || undefined : undefined,
    sent_at: result.ok ? new Date().toISOString() : null
  });

  return json({ ok: result.ok, provider: result.provider, id: (result as { id?: string }).id, error: result.error });
});
