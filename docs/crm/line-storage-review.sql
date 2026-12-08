-- REVIEW ONLY. Run on the isolated Supabase environment after approval of its setup.
-- No browser/API grants on this bucket: access is proxied through authenticated server routes.
-- Keep object versioning OFF so unsend deletions do not retain retrievable old versions.
insert into storage.buckets(id,name,public,file_size_limit)
values('crm-line-private','crm-line-private',false,10485760)
on conflict(id) do nothing;
-- Verify the bucket remains private and existing policies do not grant general bucket access.
