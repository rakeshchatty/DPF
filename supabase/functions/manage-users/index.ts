import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json({ error: "Server configuration is incomplete." }, 500);

  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Sign in is required." }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return json({ error: "Your session is invalid. Please sign in again." }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { data: requester, error: requesterError } = await admin
      .from("profiles").select("id, role, is_active").eq("id", authData.user.id).single();
    if (requesterError || !requester || requester.role !== "owner" || requester.is_active === false) {
      return json({ error: "Only an active owner can manage users." }, 403);
    }

    const body = await req.json();
    const action = String(body.action || "");

    if (action === "list") {
      const { data, error } = await admin.from("profiles")
        .select("id, full_name, email, role, is_active, created_at")
        .in("role", ["owner", "technician"])
        .order("created_at", { ascending: false });
      if (error) throw error;
      return json({ users: data || [] });
    }

    if (action === "create") {
      const fullName = String(body.full_name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const role = String(body.role || "");
      if (fullName.length < 2 || fullName.length > 100) return json({ error: "Enter a valid full name (2–100 characters)." }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json({ error: "Enter a valid login email address." }, 400);
      if (password.length < 8 || password.length > 72) return json({ error: "Set a password between 8 and 72 characters." }, 400);
      if (role !== "owner" && role !== "technician") return json({ error: "Role must be owner or technician." }, 400);

      // Create the Auth account directly. email_confirm=true prevents an email
      // confirmation/invitation message; the owner supplies the credentials.
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { full_name: fullName, role },
      });
      if (createError) {
        const message = /already|registered|exists/i.test(createError.message)
          ? "An account with this login email already exists." : createError.message;
        return json({ error: message }, 409);
      }
      if (!created.user) throw new Error("Supabase did not return the created user.");

      const { error: profileError } = await admin.from("profiles").upsert({
        id: created.user.id, full_name: fullName, email, role, is_active: true, created_by: authData.user.id,
      }, { onConflict: "id" });
      if (profileError) {
        await admin.auth.admin.deleteUser(created.user.id);
        throw profileError;
      }
      return json({ success: true, user_id: created.user.id, email });
    }

    if (action === "update") {
      const targetId = String(body.user_id || "");
      const fullName = String(body.full_name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const role = String(body.role || "");
      const password = body.password == null ? "" : String(body.password);
      if (!/^[0-9a-f-]{36}$/i.test(targetId)) return json({ error: "A valid user ID is required." }, 400);
      if (fullName.length < 2 || fullName.length > 100) return json({ error: "Enter a valid full name." }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json({ error: "Enter a valid login email address." }, 400);
      if (role !== "owner" && role !== "technician") return json({ error: "Role must be owner or technician." }, 400);
      if (password && (password.length < 8 || password.length > 72)) return json({ error: "Password must be between 8 and 72 characters." }, 400);

      const { data: target, error: targetError } = await admin.from("profiles")
        .select("id, role, is_active").eq("id", targetId).single();
      if (targetError || !target) return json({ error: "User not found." }, 404);
      if (target.is_active && target.role === "owner" && role !== "owner") {
        const { count, error: countError } = await admin.from("profiles")
          .select("id", { count: "exact", head: true }).eq("role", "owner").eq("is_active", true);
        if (countError) throw countError;
        if ((count || 0) <= 1) return json({ error: "You cannot change the role of the last active owner." }, 409);
      }

      const authUpdate: Record<string, unknown> = { email, user_metadata: { full_name: fullName, role } };
      if (password) authUpdate.password = password;
      const { error: authUpdateError } = await admin.auth.admin.updateUserById(targetId, authUpdate);
      if (authUpdateError) return json({ error: authUpdateError.message }, 409);
      const { error: profileUpdateError } = await admin.from("profiles")
        .update({ full_name: fullName, email, role }).eq("id", targetId);
      if (profileUpdateError) throw profileUpdateError;
      return json({ success: true, user_id: targetId });
    }

    if (action === "set_status") {
      const targetId = String(body.user_id || "");
      const isActive = body.is_active;
      if (!/^[0-9a-f-]{36}$/i.test(targetId)) return json({ error: "A valid user ID is required." }, 400);
      if (typeof isActive !== "boolean") return json({ error: "is_active must be true or false." }, 400);
      if (targetId === authData.user.id && !isActive) return json({ error: "You cannot deactivate your own account." }, 409);

      const { data: target, error: targetError } = await admin.from("profiles")
        .select("id, role, is_active").eq("id", targetId).single();
      if (targetError || !target) return json({ error: "User not found." }, 404);

      if (!isActive && target.role === "owner" && target.is_active) {
        const { count, error: countError } = await admin.from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("role", "owner").eq("is_active", true);
        if (countError) throw countError;
        if ((count || 0) <= 1) return json({ error: "You cannot deactivate the last active owner." }, 409);
      }

      // Ban at the Auth layer as well as changing the profile flag, so a disabled
      // account cannot simply bypass the app's UI and sign in directly.
      const { error: authUpdateError } = await admin.auth.admin.updateUserById(targetId, {
        ban_duration: isActive ? "none" : "876000h",
      });
      if (authUpdateError) throw authUpdateError;

      const { error: profileUpdateError } = await admin.from("profiles")
        .update({ is_active: isActive }).eq("id", targetId);
      if (profileUpdateError) {
        // Best-effort rollback of the Auth ban if the profile update fails.
        await admin.auth.admin.updateUserById(targetId, { ban_duration: isActive ? "876000h" : "none" });
        throw profileUpdateError;
      }
      return json({ success: true, user_id: targetId, is_active: isActive });
    }

    return json({ error: "Unsupported action." }, 400);
  } catch (error) {
    console.error("manage-users error:", error);
    return json({ error: error instanceof Error ? error.message : "User management failed." }, 500);
  }
});
