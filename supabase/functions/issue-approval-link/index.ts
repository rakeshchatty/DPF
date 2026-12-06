import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("Required Supabase environment variables are missing.");
    return json({ error: "The approval service is not configured." }, 500);
  }

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) {
    return json({ error: "Sign in is required." }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) {
    return json({ error: "Your session is invalid. Please sign in again." }, 401);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let newApprovalId: string | null = null;
  let inspectionId: string | null = null;

  try {
    let body: { inspection_id?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ error: "Request body must be valid JSON." }, 400);
    }

    inspectionId = typeof body.inspection_id === "string" ? body.inspection_id : null;
    if (!inspectionId || !UUID_RE.test(inspectionId)) {
      return json({ error: "A valid inspection ID is required." }, 400);
    }

    // Require an active staff profile, not merely an existing profile.
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("role,is_active")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (profileError) throw profileError;
    if (!profile || profile.is_active !== true || !["owner", "technician"].includes(profile.role)) {
      return json({ error: "Your account is not an active authorized staff account." }, 403);
    }

    const { data: inspection, error: inspectionError } = await admin
      .from("inspections")
      .select("id,created_by,status,customer_id,customers(full_name,phone),vehicles(registration_number)")
      .eq("id", inspectionId)
      .maybeSingle();

    if (inspectionError) throw inspectionError;
    if (!inspection) return json({ error: "Inspection not found." }, 404);

    if (profile.role !== "owner" && inspection.created_by !== authData.user.id) {
      return json({ error: "You can only issue approval links for inspections you created." }, 403);
    }

    if (["approved", "completed", "cleaning_in_progress"].includes(inspection.status)) {
      return json({ error: "This inspection is already approved or cleaning is in progress." }, 409);
    }

    const { data: terms, error: termsError } = await admin
      .from("terms_versions")
      .select("id,version,title,content")
      .eq("is_active", true)
      .order("effective_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (termsError) throw termsError;
    if (!terms) {
      return json({ error: "No active terms version was found. Activate the customer consent terms first." }, 409);
    }

    const customer = inspection.customers as { full_name?: string; phone?: string } | null;
    if (!customer?.phone) return json({ error: "The customer record has no phone number." }, 400);

    // Revoke any previous pending link. Abort if this update fails.
    const revokedAt = new Date().toISOString();
    const { error: revokeError } = await admin
      .from("approvals")
      .update({ status: "revoked", revoked_at: revokedAt })
      .eq("inspection_id", inspectionId)
      .eq("status", "pending");

    if (revokeError) throw revokeError;

    const random = new Uint8Array(32);
    crypto.getRandomValues(random);
    const token = base64url(random);
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();

    const { data: approval, error: insertError } = await admin
      .from("approvals")
      .insert({
        inspection_id: inspectionId,
        token_hash: tokenHash,
        status: "pending",
        expires_at: expiresAt,
        terms_version_id: terms.id,
      })
      .select("id")
      .single();

    if (insertError) {
      // A concurrent request may have inserted the pending row first.
      if (insertError.code === "23505") {
        return json({ error: "An approval link was just issued for this inspection. Refresh and try again." }, 409);
      }
      throw insertError;
    }
    newApprovalId = approval.id;

    const { error: inspectionUpdateError } = await admin
      .from("inspections")
      .update({ status: "approval_pending" })
      .eq("id", inspectionId);

    if (inspectionUpdateError) throw inspectionUpdateError;

    const approvalUrl = `https://dpf-pro-services.rakeshchatty.workers.dev/?token=${encodeURIComponent(token)}`;
    return json({
      approval_url: approvalUrl,
      expires_at: expiresAt,
      approval_id: approval.id,
      terms_version: terms.version,
    });
  } catch (error) {
    // Best-effort compensation: do not leave a newly-created usable link if
    // the inspection status update failed after the approval insert.
    if (newApprovalId) {
      const { error: cleanupError } = await admin
        .from("approvals")
        .update({ status: "revoked", revoked_at: new Date().toISOString() })
        .eq("id", newApprovalId)
        .eq("status", "pending");
      if (cleanupError) console.error("Failed to revoke partially-created approval:", cleanupError);
    }

    console.error("issue-approval-link failed:", error);
    return json({ error: error instanceof Error ? error.message : "Could not issue approval link." }, 500);
  }
});
