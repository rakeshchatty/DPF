import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const VALID_ROLES = ["owner", "technician"] as const;

type UserRole = (typeof VALID_ROLES)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function validPassword(value: unknown): value is string {
  return typeof value === "string" &&
    value.length >= MIN_PASSWORD_LENGTH &&
    value.length <= 128 &&
    !/^\s+$/.test(value);
}

function getEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function isRole(value: unknown): value is UserRole {
  return typeof value === "string" && VALID_ROLES.includes(value as UserRole);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+$/i.test(authorization)) {
    return json({ error: "Sign in is required." }, 401);
  }

  let url: string;
  let anonKey: string;
  let serviceRoleKey: string;

  try {
    url = getEnv("SUPABASE_URL");
    anonKey = getEnv("SUPABASE_ANON_KEY");
    serviceRoleKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  } catch (error) {
    console.error("manage-users configuration error", error);
    return json({ error: "User management is not configured." }, 500);
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) {
    return json({ error: "Your session is invalid. Please sign in again." }, 401);
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return json({ error: "Request body must be valid JSON." }, 400);
    }
    if (!isRecord(body)) return json({ error: "Request body must be a JSON object." }, 400);

    const action = cleanString(body.action, 40);
    const requesterId = authData.user.id;

    const { data: requester, error: requesterError } = await admin
      .from("profiles")
      .select("id, role, is_active")
      .eq("id", requesterId)
      .maybeSingle();

    if (
      requesterError ||
      !requester ||
      requester.is_active !== true ||
      requester.role !== "owner"
    ) {
      return json({ error: "Only active owners can manage user accounts." }, 403);
    }

    if (action === "list") {
      const { data: profiles, error: profilesError } = await admin
        .from("profiles")
        .select("id, full_name, role, is_active, created_at")
        .order("created_at", { ascending: true });

      if (profilesError) throw profilesError;

      const { data: authUsers, error: usersError } = await admin.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      if (usersError) throw usersError;

      const emailById = new Map(
        authUsers.users.map((user) => [user.id, user.email ?? ""]),
      );

      return json({
        users: (profiles ?? []).map((profile) => ({
          ...profile,
          email: emailById.get(profile.id) ?? "",
        })),
      });
    }

    if (action === "create") {
      const fullName = cleanString(body.full_name, 120);
      const email = cleanString(body.email, 254).toLowerCase();
      const password = body.password;
      const role = body.role;

      if (!fullName) return json({ error: "Full name is required." }, 400);
      if (!EMAIL_RE.test(email)) return json({ error: "A valid login email is required." }, 400);
      if (!validPassword(password)) {
        return json({ error: "Temporary password must be 8–128 characters." }, 400);
      }
      if (!isRole(role)) return json({ error: "Role must be owner or technician." }, 400);

      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });

      if (createError || !created.user) {
        if (createError?.message.toLowerCase().includes("already")) {
          return json({ error: "An account with this email already exists." }, 409);
        }
        console.error("manage-users create auth user failed", createError);
        return json({ error: "Could not create the user account." }, 400);
      }

      const { error: profileError } = await admin.from("profiles").insert({
        id: created.user.id,
        full_name: fullName,
        role,
        is_active: true,
      });

      if (profileError) {
        const { error: rollbackError } = await admin.auth.admin.deleteUser(created.user.id);
        console.error("manage-users profile insert failed", profileError);
        if (rollbackError) {
          console.error("manage-users auth rollback failed", rollbackError);
          return json({
            error: "The login was created but its profile could not be saved. Owner action is required.",
            user_id: created.user.id,
          }, 500);
        }
        return json({ error: "Could not create the user profile. The login creation was rolled back." }, 500);
      }

      return json({ success: true, user_id: created.user.id });
    }

    if (action === "update") {
      const userId = cleanString(body.user_id, 64);
      const fullName = cleanString(body.full_name, 120);
      const email = cleanString(body.email, 254).toLowerCase();
      const role = body.role;
      const passwordProvided = Object.prototype.hasOwnProperty.call(body, "password");

      if (!UUID_RE.test(userId)) return json({ error: "A valid user ID is required." }, 400);
      if (!fullName) return json({ error: "Full name is required." }, 400);
      if (!EMAIL_RE.test(email)) return json({ error: "A valid login email is required." }, 400);
      if (!isRole(role)) return json({ error: "Role must be owner or technician." }, 400);
      if (passwordProvided && !validPassword(body.password)) {
        return json({ error: "New password must be 8–128 characters." }, 400);
      }

      const { data: target, error: targetError } = await admin
        .from("profiles")
        .select("id, role, is_active")
        .eq("id", userId)
        .maybeSingle();

      if (targetError || !target) return json({ error: "User not found." }, 404);

      if (target.role === "owner" && role !== "owner" && target.is_active === true) {
        const { count, error: countError } = await admin
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("role", "owner")
          .eq("is_active", true);
        if (countError) throw countError;
        if ((count ?? 0) <= 1) {
          return json({ error: "The last active owner cannot be changed to a technician." }, 409);
        }
      }

      const authUpdate: { email: string; user_metadata: { full_name: string }; password?: string } = {
        email,
        user_metadata: { full_name: fullName },
      };
      if (passwordProvided) authUpdate.password = body.password as string;

      const { error: authUpdateError } = await admin.auth.admin.updateUserById(userId, authUpdate);
      if (authUpdateError) {
        console.error("manage-users auth update failed", authUpdateError);
        return json({ error: "Could not update the login account." }, 400);
      }

      const { error: profileUpdateError } = await admin
        .from("profiles")
        .update({ full_name: fullName, role })
        .eq("id", userId);

      if (profileUpdateError) {
        console.error("manage-users profile update failed", profileUpdateError);
        return json({
          error: "Login details were updated, but the profile update failed. Please retry or review this user.",
        }, 500);
      }

      return json({ success: true });
    }

    if (action === "set_status") {
      const userId = cleanString(body.user_id, 64);
      const isActive = body.is_active;

      if (!UUID_RE.test(userId)) return json({ error: "A valid user ID is required." }, 400);
      if (typeof isActive !== "boolean") {
        return json({ error: "is_active must be true or false." }, 400);
      }
      if (userId === requesterId && !isActive) {
        return json({ error: "You cannot deactivate your own account." }, 409);
      }

      const { data: target, error: targetError } = await admin
        .from("profiles")
        .select("id, role, is_active")
        .eq("id", userId)
        .maybeSingle();

      if (targetError || !target) return json({ error: "User not found." }, 404);
      if (target.is_active === isActive) return json({ success: true, unchanged: true });

      if (!isActive && target.role === "owner") {
        const { count, error: countError } = await admin
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("role", "owner")
          .eq("is_active", true);
        if (countError) throw countError;
        if ((count ?? 0) <= 1) {
          return json({ error: "The last active owner cannot be deactivated." }, 409);
        }
      }

      const { error: banError } = await admin.auth.admin.updateUserById(userId, {
        ban_duration: isActive ? "none" : "876000h",
      });
      if (banError) {
        console.error("manage-users auth status update failed", banError);
        return json({ error: "Could not update the login access status." }, 400);
      }

      const { error: profileStatusError } = await admin
        .from("profiles")
        .update({ is_active: isActive })
        .eq("id", userId);

      if (profileStatusError) {
        const rollbackDuration = target.is_active === true ? "none" : "876000h";
        const { error: rollbackError } = await admin.auth.admin.updateUserById(userId, {
          ban_duration: rollbackDuration,
        });
        console.error("manage-users profile status update failed", profileStatusError);
        if (rollbackError) console.error("manage-users auth status rollback failed", rollbackError);
        return json({
          error: rollbackError
            ? "Profile status update failed and login rollback also failed. Owner action is required."
            : "Profile status update failed. Login access was rolled back.",
        }, 500);
      }

      return json({ success: true });
    }

    return json({ error: "Unsupported action. Use list, create, update, or set_status." }, 400);
  } catch (error) {
    console.error("manage-users unexpected error", error);
    return json({ error: "User management request failed. Please try again." }, 500);
  }
});
