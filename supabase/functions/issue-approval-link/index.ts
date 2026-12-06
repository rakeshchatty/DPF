import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
function base64url(bytes: Uint8Array) { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""); }
async function sha256(value: string) { const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)); return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join(""); }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sign in is required." }, 401);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: "Your session is invalid. Please sign in again." }, 401);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const body = await req.json();
    const inspectionId = String(body.inspection_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(inspectionId)) return json({ error: "A valid inspection ID is required." }, 400);
    const { data: profile, error: profileError } = await admin.from("profiles").select("role").eq("id", userData.user.id).single();
    if (profileError || !profile || !["owner", "technician"].includes(profile.role)) return json({ error: "Your account is not authorized to issue approval links." }, 403);
    const { data: inspection, error: inspectionError } = await admin.from("inspections").select("id,created_by,status,customer_id,customers(full_name,phone),vehicles(registration_number)").eq("id", inspectionId).single();
    if (inspectionError || !inspection) return json({ error: "Inspection not found." }, 404);
    if (profile.role !== "owner" && inspection.created_by !== userData.user.id) return json({ error: "You can only issue links for inspections you created." }, 403);
    if (["approved", "completed", "cleaning_in_progress"].includes(inspection.status)) return json({ error: "This inspection is already approved or in progress." }, 409);
    const { data: terms, error: termsError } = await admin.from("terms_versions").select("id,version,title,content").eq("is_active", true).order("effective_at", { ascending: false }).limit(1).maybeSingle();
    if (termsError || !terms) return json({ error: "No active terms version was found. Add and activate the customer consent terms first." }, 409);
    const customer = inspection.customers as any;
    if (!customer?.phone) return json({ error: "The customer record has no phone number." }, 400);
    // Revoke any previous unconsumed link for this inspection before issuing a fresh one.
    await admin.from("approvals").update({ status: "revoked", revoked_at: new Date().toISOString() }).eq("inspection_id", inspectionId).eq("status", "pending");
    const random = new Uint8Array(32); crypto.getRandomValues(random);
    const token = base64url(random);
    const tokenHash = await sha256(token);
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    const { data: approval, error: insertError } = await admin.from("approvals").insert({ inspection_id: inspectionId, token_hash: tokenHash, status: "pending", expires_at: expiresAt, terms_version_id: terms.id }).select("id").single();
    if (insertError) throw insertError;
    const { error: updateError } = await admin.from("inspections").update({ status: "approval_pending" }).eq("id", inspectionId);
    if (updateError) throw updateError;
    const approvalUrl = `https://dpf-pro-services.rakeshchatty.workers.dev/?token=${encodeURIComponent(token)}`;
    return json({ approval_url: approvalUrl, expires_at: expiresAt, approval_id: approval.id, terms_version: terms.version });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : "Could not issue approval link." }, 500);
  }
});
