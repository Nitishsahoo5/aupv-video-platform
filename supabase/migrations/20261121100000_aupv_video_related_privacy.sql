BEGIN;
-- Related content must not reveal or permit reactions to videos the caller
-- cannot read. The videos table's RLS evaluates visibility and ownership.
DROP POLICY IF EXISTS comments_select_all ON public.comments;
DROP POLICY IF EXISTS comments_select_visible_video ON public.comments;
CREATE POLICY comments_select_visible_video ON public.comments FOR SELECT TO anon, authenticated
USING (EXISTS (SELECT 1 FROM public.videos v WHERE v.id = comments.video_id));
DROP POLICY IF EXISTS comments_insert_own ON public.comments;
DROP POLICY IF EXISTS comments_insert_visible_video ON public.comments;
CREATE POLICY comments_insert_visible_video ON public.comments FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = comments.video_id));
DROP POLICY IF EXISTS boosts_select_all ON public.boosts;
DROP POLICY IF EXISTS boosts_select_visible_video ON public.boosts;
CREATE POLICY boosts_select_visible_video ON public.boosts FOR SELECT TO anon, authenticated
USING (EXISTS (SELECT 1 FROM public.videos v WHERE v.id = boosts.video_id));
DROP POLICY IF EXISTS boosts_insert_own ON public.boosts;
DROP POLICY IF EXISTS boosts_insert_visible_video ON public.boosts;
CREATE POLICY boosts_insert_visible_video ON public.boosts FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = boosts.video_id));
DROP POLICY IF EXISTS downvotes_select_all ON public.downvotes;
DROP POLICY IF EXISTS downvotes_select_visible_video ON public.downvotes;
CREATE POLICY downvotes_select_visible_video ON public.downvotes FOR SELECT TO anon, authenticated
USING (EXISTS (SELECT 1 FROM public.videos v WHERE v.id = downvotes.video_id));
DROP POLICY IF EXISTS downvotes_insert_own ON public.downvotes;
DROP POLICY IF EXISTS downvotes_insert_visible_video ON public.downvotes;
CREATE POLICY downvotes_insert_visible_video ON public.downvotes FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = downvotes.video_id));
DROP POLICY IF EXISTS collection_items_select_public_or_own ON public.collection_items;
DROP POLICY IF EXISTS collection_items_select_visible_video ON public.collection_items;
CREATE POLICY collection_items_select_visible_video ON public.collection_items FOR SELECT TO anon, authenticated
USING (EXISTS (SELECT 1 FROM public.collections c WHERE c.id = collection_items.collection_id AND (c.is_public OR c.user_id = auth.uid()))
       AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = collection_items.video_id));
COMMIT;
