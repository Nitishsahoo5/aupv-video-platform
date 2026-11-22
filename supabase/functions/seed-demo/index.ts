// Development-only seeder. Disabled unless AUPV_ENABLE_DEMO_SEEDING=true
// and SUPABASE_URL names a loopback host. It also requires SEED_SECRET,
// a bearer token, and AUPV_DEMO_PASSWORD of at least 12 characters.
// Do not deploy to production. Existing demo accounts require a separate audit.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { allowLocalDemoSeeding } from "./local-policy.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-seed-secret",
};

// Authorized public sample videos (Google's test bucket, widely used for demos).
const DEMO_CREATORS = [
  {
    email: "creator_neon@aupv.demo",
    display_name: "Neon Visions",
    bio: "Synthetic dreams & retro-futurist visuals.",
    avatar_color: "from-pink-500 to-orange-400",
    videos: [
      { title: "Neon City Drive", description: "A cinematic night drive through a neon-lit metropolis.", url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4", quickclip: false, duration: 15 },
      { title: "Quick Clip: Sunset Synth", description: "30s synthwave sunset loop.", url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4", quickclip: true, duration: 60 },
    ],
  },
  {
    email: "creator_pulse@aupv.demo",
    display_name: "Pulse Motion",
    bio: "High-energy motion design & stingers.",
    avatar_color: "from-cyan-400 to-blue-600",
    videos: [
      { title: "Kinetic Type Burst", description: "Fast kinetic typography experiment.", url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4", quickclip: false, duration: 15 },
      { title: "Quick Clip: Logo Sting", description: "15s brand sting.", url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4", quickclip: true, duration: 16 },
    ],
  },
  {
    email: "creator_natura@aupv.demo",
    display_name: "Natura Frames",
    bio: "Calm nature timelapses & ambient scenes.",
    avatar_color: "from-emerald-400 to-teal-600",
    videos: [
      { title: "Forest Morning Timelapse", description: "Morning mist rolling through a pine forest.", url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4", quickclip: false, duration: 14 },
      { title: "Quick Clip: Wave Loop", description: "Looping ocean wave for focus.", url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4", quickclip: true, duration: 60 },
    ],
  },
];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  // Demo accounts must never be seeded through a remote Supabase deployment.
  // Require both an explicit local-only opt-in and a loopback Supabase URL.
  if (!allowLocalDemoSeeding(Deno.env.get("AUPV_ENABLE_DEMO_SEEDING"), Deno.env.get("SUPABASE_URL"))) {
    return new Response(JSON.stringify({ error: "Demo seeding is disabled.", ok: false }), {
      status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const demoPassword = Deno.env.get("AUPV_DEMO_PASSWORD");
  if (!demoPassword || demoPassword.length < 12) {
    return new Response(JSON.stringify({ error: "Demo seeding is not configured.", ok: false }), {
      status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // ── Secret-header guard ────────────────────────────────────────────────────
  // SEED_SECRET must be set in Dashboard secrets. If it is absent the function
  // refuses all requests — this prevents accidental exposure on a project where
  // the secret was never configured.
  // Reject missing bearer tokens here, then validate before any writes.
  const authorization = req.headers.get("Authorization") || "";
  const bearer = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
  if (!bearer) {
    return new Response(JSON.stringify({ error: "Unauthorized.", ok: false }), {
      status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const expectedSecret = Deno.env.get("SEED_SECRET");
  if (!expectedSecret) {
    return new Response(
      JSON.stringify({ error: "Function not configured: SEED_SECRET is not set.", ok: false }),
      { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  const providedSecret = req.headers.get("x-seed-secret");
  if (!providedSecret || providedSecret !== expectedSecret) {
    return new Response(
      JSON.stringify({ error: "Forbidden.", ok: false }),
      { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // ── Only allow POST after auth checks pass ─────────────────────────────────
  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed.", ok: false }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  try {
    // Service-role key is read from the runtime environment only.
    // It is never logged, returned in responses, or embedded in source.
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Permit the documented service-role invocation or a verified user JWT.
    // Both paths still require the seed secret above.
    if (bearer !== serviceKey) {
      const { data, error } = await admin.auth.getUser(bearer);
      if (error || !data.user) {
        return new Response(JSON.stringify({ error: "Unauthorized.", ok: false }), {
          status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    const created: string[] = [];
    const skip: string[] = [];

    for (const c of DEMO_CREATORS) {
      let exists: { id: string; email?: string } | undefined;
      for (let page = 1; ; page++) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw new Error(`list users: ${error.message}`);
        exists = data.users.find((u) => u.email === c.email);
        if (exists || data.users.length < 1000) break;
      }

      let userId: string;
      if (exists) {
        userId = exists.id;
        skip.push(c.email);
      } else {
        const { data: newUser, error } = await admin.auth.admin.createUser({
          email: c.email,
          password: demoPassword,
          email_confirm: true,
          user_metadata: { display_name: c.display_name },
        });
        if (error) throw new Error(`create user ${c.email}: ${error.message}`);
        userId = newUser.user.id;
        created.push(c.email);
      }

      const { error: profileError } = await admin.from("profiles").upsert({
        id: userId,
        display_name: c.display_name,
        bio: c.bio,
        avatar_url: c.avatar_color,
      });
      if (profileError) throw new Error(`upsert profile: ${profileError.message}`);

      const { data: existingVids, error: videosError } = await admin
        .from("videos")
        .select("id, title")
        .eq("user_id", userId);
      if (videosError) throw new Error(`list videos: ${videosError.message}`);

      for (const v of c.videos) {
        const already = existingVids?.find((ev) => ev.title === v.title);
        if (already) continue;

        // IMPORTANT: boost_count, downvote_count, and view_count are intentionally
        // omitted. Migration 002 triggers (sync_boost_count, sync_downvote_count)
        // own those columns. Writing them directly here would conflict with the
        // triggers and produce incorrect counts. The DB defaults (0) are correct
        // for freshly seeded videos.
        const { error: insertError } = await admin.from("videos").insert({
          user_id: userId,
          title: v.title,
          description: v.description,
          video_url: v.url,
          thumbnail_url: "",
          duration_sec: v.duration,
          is_quickclip: v.quickclip,
        });
        if (insertError) throw new Error(`insert video: ${insertError.message}`);
      }
    }

    return new Response(
      JSON.stringify({ created, skipped: skip, ok: true }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    // Never reflect internal error details that could leak infrastructure info.
    console.error("seed-demo error:", err);
    return new Response(
      JSON.stringify({ error: "Internal error. Check function logs.", ok: false }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
