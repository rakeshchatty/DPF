import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Pragma": "no-cache",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function hashToken(token: string) {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "GET") {
    return json({ error: "Method not allowed" }, 405);
  }

  const token = new URL(req.url).searchParams.get("token") || "";
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    return json({ error: "Invalid approval link." }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Customer approval data function is missing required environment variables.");
    return json({ error: "Approval service is temporarily unavailable." }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const tokenHash = await hashToken(token);
    const { data: approval, error: approvalError } = await admin
      .from("approvals")
      .select("id, inspection_id, status, expires_at, terms_version_id")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (approvalError) {
      console.error("Approval lookup failed:", approvalError);
      return json({ error: "Unable to validate this approval link." }, 500);
    }
    if (!approval) {
      return json({ error: "This approval link is invalid or has already been used." }, 404);
    }
    if (approval.status !== "pending") {
      return json({ error: "This approval link is no longer active." }, 410);
    }

    if (new Date(approval.expires_at).getTime() <= Date.now()) {
      const { error: expiryError } = await admin
        .from("approvals")
        .update({ status: "expired" })
        .eq("id", approval.id)
        .eq("status", "pending")
        .lte("expires_at", new Date().toISOString());

      if (expiryError) {
        console.error("Unable to mark expired approval:", expiryError);
        return json({ error: "Unable to validate this approval link. Please contact the workshop." }, 500);
      }
      return json({ error: "This approval link has expired." }, 410);
    }

    const [
      { data: inspection, error: inspectionError },
      { data: terms, error: termsError },
    ] = await Promise.all([
      admin
        .from("inspections")
        .select(`
          id,
          inspection_date,
          findings,
          service_cost,
          currency_code,
          customers(full_name),
          vehicles(registration_number, make, model)
        `)
        .eq("id", approval.inspection_id)
        .single(),
      admin
        .from("terms_versions")
        .select("version, title, content")
        .eq("id", approval.terms_version_id)
        .single(),
    ]);

    if (inspectionError || termsError || !inspection || !terms) {
      console.error("Approval data lookup failed:", inspectionError, termsError);
      return json({ error: "Unable to load inspection details." }, 500);
    }

    // Return only the fields needed by the customer consent page.
    return json({ inspection, terms, expires_at: approval.expires_at });
  } catch (error) {
    console.error("Customer approval data error:", error);
    return json({ error: "Unable to load approval details." }, 500);
  }
});
