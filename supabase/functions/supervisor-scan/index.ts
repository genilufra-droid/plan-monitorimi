// ============================================================
// Edge Function: supervisor-scan
// Thirret nga pg_cron (pg_net) çdo 15 min ose me dorë nga menaxheri.
// 1) analizon javën aktuale për çdo punonjës
// 2) krijon pyetjet «Çka u bë me këtë detyrë?» që mungojnë
// 3) dërgon kujtesat e radhës duke respektuar orarin e qetësisë
//
// Deploy: supabase functions deploy supervisor-scan
// Cron:   select cron.schedule('pm-scan','*/15 * * * *', $$
//           select net.http_post(
//             url:='https://<projekti>.functions.supabase.co/supervisor-scan',
//             headers:='{"Authorization":"Bearer <SERVICE_ROLE_KEY>"}'::jsonb) $$);
// ============================================================
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const SUPA = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" };

function pad(n: number) { return String(n).padStart(2, "0"); }
function iso(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function monday(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return iso(x);
}
function inQuiet(now: Date, from = "21:00", to = "07:00") {
  const mins = (s: string) => {
    const [h, m] = s.split(":").map((v) => parseInt(v, 10));
    return (h || 0) * 60 + (m || 0);
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const a = mins(from), b = mins(to);
  if (a === b) return false;
  return a < b ? cur >= a && cur < b : cur >= a || cur < b;
}

async function rest(path: string, init: RequestInit = {}) {
  const res = await fetch(`${SUPA}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  if (!res.ok) throw new Error(`REST ${res.status}: ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

type Row = { index: number; name: string; status: string };

function rowsOf(store: Record<string, unknown>, which: "week" | "month" | "kpi"): Row[] {
  const t = (store?.[which] || {}) as { name?: Record<string, string>; status?: Record<string, string>; count?: number };
  const names = t.name || {};
  const status = t.status || {};
  let n = Number(t.count) || 0;
  if (!n) {
    n = which === "kpi" ? 3 : 5;
    Object.keys(names).forEach((k) => {
      if (String(names[k] || "").trim()) n = Math.max(n, Number(k) + 1);
    });
  }
  const out: Row[] = [];
  for (let i = 0; i < Math.min(10, n); i++) {
    out.push({ index: i, name: String(names[i] || "").trim(), status: status[i] || "plan" });
  }
  return out;
}

serve(async (req) => {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (token !== SERVICE) return new Response(JSON.stringify({ ok: false, error: "Pa autorizim" }), { status: 401 });

  const now = new Date();
  const weekStart = monday(now);
  const [profiles, reports, settingsRows] = await Promise.all([
    rest("pm_profiles?role=eq.punonjes&select=id,full_name,phone"),
    rest(`pm_reports?week_start=eq.${weekStart}&select=employee_id,week_start,status,data,week_pct`),
    rest("pm_settings?key=eq.reminders&select=value")
  ]);
  const settings = settingsRows?.[0]?.value || {};
  const quiet = inQuiet(now, settings.quietFrom, settings.quietTo);
  const today = iso(now);

  const byEmp = new Map<string, Record<string, unknown>>();
  (reports || []).forEach((r: Record<string, unknown>) => byEmp.set(String(r.employee_id), r));

  let created = 0, sent = 0;
  for (const p of profiles || []) {
    const rep = byEmp.get(p.id);
    const questions: Record<string, unknown>[] = [];
    const pending: Row[] = [];

    if (rep) {
      const store = (rep.data || {}) as Record<string, unknown>;
      rowsOf(store, "week").forEach((t) => {
        if (!t.name) return;
        if (t.status === "late" || t.status === "work" || t.status === "plan") {
          pending.push(t);
          const kind = t.status === "late" ? "task_late" : t.status === "work" ? "task_work" : "task_plan";
          questions.push({
            id: `q-${p.id}-${weekStart}-${kind}-${t.index}`,
            employee_id: p.id,
            week_start: weekStart,
            kind,
            task_index: t.index,
            task_name: t.name
          });
        }
      });
    }

    if (questions.length) {
      const res = await fetch(`${SUPA}/rest/v1/pm_questions?on_conflict=id`, {
        method: "POST",
        headers: { ...H, Prefer: "resolution=ignore-duplicates,return=representation" },
        body: JSON.stringify(questions)
      });
      if (res.ok) created += (await res.json()).length || 0;
    }

    if (pending.length && p.phone && !quiet) {
      const dedupe = `${p.id}|${today}|digest`;
      const existing = await rest(`pm_notifications?dedupe=eq.${encodeURIComponent(dedupe)}&select=id`);
      if (existing && existing.length) continue;

      const late = pending.filter((t) => t.status === "late").length;
      const work = pending.filter((t) => t.status === "work").length;
      const plan = pending.filter((t) => t.status === "plan").length;
      const parts = [late ? `${late} detyrë me vonesë` : "", work ? `${work} detyrë në punë` : "", plan ? `${plan} detyrë e pafilluar` : ""].filter(Boolean);
      const message = `Pershendetje ${p.full_name}! Sistemi i monitorimit: ${parts.join(", ")}. Hyr në sistem dhe përgjigju: «Çka u bë me këtë detyrë?»`;

      const notificationId = `n-${Date.now()}-${p.id.slice(0, 8)}`;
      await rest("pm_notifications", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          id: notificationId, employee_id: p.id, employee_name: p.full_name, channel: "sms",
          kind: "digest", to_phone: p.phone, message, status: "pritje", dedupe, day: today
        })
      });

      const endpoint = `${SUPA}/functions/v1/send-sms`;
      const sms = await fetch(endpoint, {
        method: "POST",
        headers: { ...H, Authorization: `Bearer ${SERVICE}` },
        body: JSON.stringify({ to: p.phone, message, notificationId })
      }).catch(() => null);
      if (sms?.ok) sent++;
    }
  }

  return new Response(JSON.stringify({ ok: true, weekStart, quiet, created, sent }), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
});
