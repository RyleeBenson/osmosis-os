-- The account behind a record, beside the name that was shown (coordinator, 2026-12-28; worker/src/ops/maker.ts). A name can be changed by
-- the person who has it, so it can't decide who may approve something or whose draft it is.
-- '' means it was made before this and the log could not settle it; 'app' means the app made it by itself, with nobody signed in.
-- Every company schema (dist/migrate.mjs). Safe to run again, and older images ignore it.
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS created_by_id TEXT NOT NULL DEFAULT '';
ALTER TABLE estimates ADD COLUMN IF NOT EXISTS submitted_by_id TEXT NOT NULL DEFAULT '';
ALTER TABLE project_changes ADD COLUMN IF NOT EXISTS requested_by_id TEXT NOT NULL DEFAULT '';
ALTER TABLE captures ADD COLUMN IF NOT EXISTS created_by_id TEXT NOT NULL DEFAULT '';
ALTER TABLE job_log ADD COLUMN IF NOT EXISTS author_id TEXT NOT NULL DEFAULT '';
ALTER TABLE stock_moves ADD COLUMN IF NOT EXISTS actor_id TEXT NOT NULL DEFAULT '';
-- For the ones the log can't settle: every account that had the saved name on the day this ran, or earlier in the log, with commas between.
-- None of them can approve it, whatever they are called later.
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS created_by_maybe TEXT NOT NULL DEFAULT '';
ALTER TABLE estimates ADD COLUMN IF NOT EXISTS submitted_by_maybe TEXT NOT NULL DEFAULT '';
ALTER TABLE project_changes ADD COLUMN IF NOT EXISTS requested_by_maybe TEXT NOT NULL DEFAULT '';

-- Settled from the log, which has always kept the account: the request that made it, in the same minute, under the same name, when only
-- one account fits. Two people with one name, or a request that ended in the next minute, stay unsettled.
UPDATE purchase_orders SET created_by_id=COALESCE((SELECT MIN(a.user_id) FROM audit a WHERE a.at>=purchase_orders.created_at AND a.at<SUBSTR(purchase_orders.created_at,1,16)||':99'
  AND a.actor=purchase_orders.created_by AND a.user_id<>'' AND a.method='POST' AND a.status<400 AND (a.path IN ('/purchasing','/parts/orders') OR a.path LIKE '/estimates/%/award')
  HAVING COUNT(DISTINCT a.user_id)=1),'') WHERE created_by_id='' AND created_by<>'';
UPDATE estimates SET submitted_by_id=COALESCE((SELECT MIN(a.user_id) FROM audit a WHERE a.at>=estimates.submitted_at AND a.at<SUBSTR(estimates.submitted_at,1,16)||':99'
  AND a.actor=estimates.submitted_by AND a.user_id<>'' AND a.method='POST' AND a.status<400 AND a.path LIKE '/estimates/%/submit'
  HAVING COUNT(DISTINCT a.user_id)=1),'') WHERE submitted_by_id='' AND submitted_by<>'';
UPDATE project_changes SET requested_by_id=COALESCE((SELECT MIN(a.user_id) FROM audit a WHERE a.at>=project_changes.created_at AND a.at<SUBSTR(project_changes.created_at,1,16)||':99'
  AND a.actor=project_changes.requested_by AND a.user_id<>'' AND a.method='POST' AND a.status<400 AND a.path LIKE '/projects/%/changes'
  HAVING COUNT(DISTINCT a.user_id)=1),'') WHERE requested_by_id='' AND requested_by<>'';
UPDATE captures SET created_by_id=COALESCE((SELECT MIN(a.user_id) FROM audit a WHERE a.at>=captures.created_at AND a.at<SUBSTR(captures.created_at,1,16)||':99'
  AND a.actor=captures.created_by AND a.user_id<>'' AND a.method='POST' AND a.status<400 AND a.path LIKE '/capture%'
  HAVING COUNT(DISTINCT a.user_id)=1),'') WHERE created_by_id='' AND created_by<>'' AND status='review';
UPDATE job_log SET author_id=COALESCE((SELECT MIN(a.user_id) FROM audit a WHERE a.at>=job_log.created_at AND a.at<SUBSTR(job_log.created_at,1,16)||':99'
  AND a.actor=job_log.author AND a.user_id<>'' AND a.method='POST' AND a.status<400 AND a.path LIKE '%/jobs/%'
  HAVING COUNT(DISTINCT a.user_id)=1),'') WHERE author_id='' AND author<>'' AND person_id IS NULL;
UPDATE stock_moves SET actor_id=COALESCE((SELECT MIN(a.user_id) FROM audit a WHERE a.at>=stock_moves.at AND a.at<SUBSTR(stock_moves.at,1,16)||':99'
  AND a.actor=stock_moves.actor AND a.user_id<>'' AND a.method='POST' AND a.status<400 AND a.path='/parts/out'
  HAVING COUNT(DISTINCT a.user_id)=1),'') WHERE actor_id='' AND actor<>'' AND person_id IS NULL AND kind='use';

-- Accounts are kept in the main database's own tables (public), never in a company's schema. The demo database has none for its companies,
-- so there the log alone answers.
UPDATE purchase_orders SET created_by_maybe=COALESCE((SELECT STRING_AGG(DISTINCT x.id, ',') FROM (
  SELECT a.user_id AS id FROM audit a WHERE a.actor=purchase_orders.created_by AND a.user_id<>'' UNION
  SELECT u.id FROM public.users u JOIN public.memberships m ON m.user_id=u.id JOIN public.companies co ON co.id=m.company_id
    WHERE (u.name=purchase_orders.created_by OR u.email=purchase_orders.created_by) AND (co.db_binding='schema:'||CURRENT_SCHEMA() OR (CURRENT_SCHEMA()='public' AND co.db_binding NOT LIKE 'schema:%'))) x),'')
  WHERE created_by_id='' AND created_by_maybe='' AND created_by<>'' AND status='draft';
UPDATE estimates SET submitted_by_maybe=COALESCE((SELECT STRING_AGG(DISTINCT x.id, ',') FROM (
  SELECT a.user_id AS id FROM audit a WHERE a.actor=estimates.submitted_by AND a.user_id<>'' UNION
  SELECT u.id FROM public.users u JOIN public.memberships m ON m.user_id=u.id JOIN public.companies co ON co.id=m.company_id
    WHERE (u.name=estimates.submitted_by OR u.email=estimates.submitted_by) AND (co.db_binding='schema:'||CURRENT_SCHEMA() OR (CURRENT_SCHEMA()='public' AND co.db_binding NOT LIKE 'schema:%'))) x),'')
  WHERE submitted_by_id='' AND submitted_by_maybe='' AND submitted_by<>'' AND status='submitted';
UPDATE project_changes SET requested_by_maybe=COALESCE((SELECT STRING_AGG(DISTINCT x.id, ',') FROM (
  SELECT a.user_id AS id FROM audit a WHERE a.actor=project_changes.requested_by AND a.user_id<>'' UNION
  SELECT u.id FROM public.users u JOIN public.memberships m ON m.user_id=u.id JOIN public.companies co ON co.id=m.company_id
    WHERE (u.name=project_changes.requested_by OR u.email=project_changes.requested_by) AND (co.db_binding='schema:'||CURRENT_SCHEMA() OR (CURRENT_SCHEMA()='public' AND co.db_binding NOT LIKE 'schema:%'))) x),'')
  WHERE requested_by_id='' AND requested_by_maybe='' AND requested_by<>'' AND status='pending';
