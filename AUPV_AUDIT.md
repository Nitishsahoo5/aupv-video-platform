# AUPV Project Audit

## Existing Features (Code Present)

| Feature | Status |
|---|---|
| Auth (sign up / sign in / sign out) | ✅ Working |
| Profile view & edit (name, bio) | ✅ Working |
| Video upload to Supabase Storage | ✅ Working (50 MB limit) |
| Video feed (latest / trending tabs) | ✅ Working |
| Watch page with video player | ✅ Working |
| Boost / un-boost | ⚠️ Broken — client-side counter drift (see §Security) |
| Downvote / un-downvote | ⚠️ Broken — same counter drift |
| Talks (comments) post & delete | ✅ Working |
| Follow / unfollow creator | ✅ Working |
| Spread (copy link / native share) | ✅ Working |
| Creator Hub page | ✅ Working |
| Collections create / delete | ✅ Working |
| Collection detail & remove video | ✅ Working |
| Add to Collection modal | ✅ Working |
| QuickClips grid | ✅ Working (grid only, no fullscreen player) |
| Hash-based SPA router | ✅ Working |
| Supabase RLS on all tables | ✅ Enabled |
| Storage bucket policies | ✅ Present |
| increment_view_count RPC | ✅ Present |
| seed-demo Edge Function | ✅ Present |

---

## Broken / Missing Functionality

### CRITICAL — Security

1. **Boost/Downvote counter drift** — `WatchPage` does a client-side `videos.update({ boost_count: ... })` after inserting/deleting a boost row. Any authenticated user can call this update with an arbitrary value because the `videos_update_own` policy only checks `user_id = auth.uid()` — meaning the *video owner* can set any count, but more importantly the client-side math is racy and can desync. The correct fix is a database trigger that maintains `boost_count` / `downvote_count` automatically.

2. **Private Collections leak** — `collections_select_all` policy uses `USING (true)`, so private collections (`is_public = false`) are readable by everyone. `collection_items_select_all` has the same problem — items inside private collections are exposed.

3. **seed-demo has `verify_jwt = false`** — the Edge Function is publicly callable by anyone without authentication. It uses the service-role key internally and can create/overwrite users and videos. Must be disabled or protected in production.

4. **increment_view_count has no rate-limiting** — any client can call it in a tight loop to inflate view counts arbitrarily.

5. **No video visibility field** — all videos are public. There is no `visibility` column (`public` / `unlisted` / `private`). Private video metadata and storage URLs are fully exposed.

6. **Storage UPDATE policy missing** — there is no `UPDATE` policy on `storage.objects`, so owners cannot replace/update their own files.

7. **Demo credentials hardcoded in AuthPage** — `creator_neon@aupv.demo` / `aupv-demo-2026` are shown in the UI. Fine for dev, must be removed before production.

### Missing Features (Phase gaps)

- No search page or full-text search
- No AUPV Studio / creator dashboard
- No fullscreen vertical QuickClips player (swipe/scroll)
- No Watch History
- No Save for Later
- No Alerts / Notifications system
- No Admin dashboard
- No video visibility controls (public/unlisted/private)
- No thumbnail upload
- No upload progress bar
- No video editing (title/description/tags after upload)
- No pagination on feed or comments
- No mobile bottom navigation
- No dark/light theme toggle
- No search route in router

### TypeScript / Lint Issues

- `CollectionsPage` load function is defined outside `useEffect` but called inside — missing `useCallback` / dependency array (ESLint react-hooks warning)
- `WatchPage` boost counter update passes stale `boostCount` closure value into the `.update()` call after async operations
- `seed-demo/index.ts` uses `err.message` on an `unknown` catch variable (TypeScript strict mode would flag this)

---

## Database Risks

| Risk | Severity |
|---|---|
| Private collections readable by all | HIGH |
| boost_count / downvote_count writable by video owner directly | HIGH |
| No video visibility column | HIGH |
| increment_view_count callable unlimited times per session | MEDIUM |
| No foreign-key index on `collection_items.added_by` | LOW |

---

## Security Risks

| Risk | Severity |
|---|---|
| seed-demo callable without auth (verify_jwt=false) | CRITICAL |
| Client-side counter manipulation on videos table | HIGH |
| Private collection items exposed | HIGH |
| Demo credentials in production UI | MEDIUM |
| No file-type server-side validation (only client-side) | MEDIUM |

---

## Prioritised Fix Order

1. Fix private Collections RLS (Phase 2.2)
2. Replace client-side counter updates with DB triggers (Phase 3.1/3.2)
3. Protect seed-demo function (Phase 2.3)
4. Add video visibility column + RLS (Phase 2.1 extension)
5. Add upload progress + thumbnail support (Phase 4.1)
6. Add search (Phase 5)
7. Add AUPV Studio (Phase 6)
8. Fullscreen QuickClips player (Phase 7)
9. Watch history + Save for Later (Phase 8)
10. Alerts (Phase 9)
11. Admin dashboard (Phase 10)
