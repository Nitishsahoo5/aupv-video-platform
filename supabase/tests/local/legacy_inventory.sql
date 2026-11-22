-- Read-only inventory. Run only with operator authorization against the target.
-- Aggregate results do not expose video URLs or user IDs.
BEGIN READ ONLY;
SELECT visibility,
 count(*) AS videos,
 count(*) FILTER (WHERE video_url LIKE 'storage:videos/%') AS storage_identifiers,
 count(*) FILTER (WHERE position('/storage/v1/object/public/videos/' IN video_url) > 0) AS legacy_public_urls,
 count(*) FILTER (WHERE video_url NOT LIKE 'storage:videos/%' AND position('/storage/v1/object/public/videos/' IN video_url) = 0) AS external_urls,
 count(*) FILTER (WHERE visibility = 'private' AND left(video_url, length('storage:videos/' || user_id::text || '/')) <> 'storage:videos/' || user_id::text || '/') AS private_requiring_review
FROM public.videos GROUP BY visibility ORDER BY visibility;
SELECT id, public FROM storage.buckets WHERE id = 'videos';
ROLLBACK;
