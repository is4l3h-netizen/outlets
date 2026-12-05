-- Store isolation with PostgreSQL row-level security.
--
-- Two runtime roles:
--   app_user      used by the web server for store-scoped work. Subject to RLS.
--                 Every transaction sets app.store_id via withStore(); with no
--                 store set, every store table returns zero rows.
--   app_platform  used by authentication, the platform dashboard and the worker's
--                 cross-store sweeps. Bypasses RLS; its use is audited in code.
--
-- Passwords are set outside migrations (ALTER ROLE ... PASSWORD) per environment.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_platform') THEN
    CREATE ROLE app_platform LOGIN BYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO app_user, app_platform;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user, app_platform;
--> statement-breakpoint

-- The current store, or NULL when none is set (NULL matches no row).
CREATE OR REPLACE FUNCTION app_current_store() RETURNS uuid
  LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.store_id', true), '')::uuid $$;
--> statement-breakpoint

-- Every table that carries store_id: enable + FORCE RLS, one isolation policy,
-- and full DML for app_user (RLS decides which rows).
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables tb ON tb.table_name = c.table_name AND tb.table_schema = c.table_schema
    WHERE c.table_schema = 'public' AND c.column_name = 'store_id' AND tb.table_type = 'BASE TABLE'
      AND c.table_name NOT IN ('audit_log', 'session')
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY store_isolation ON %I USING (store_id = app_current_store()) WITH CHECK (store_id = app_current_store())',
      t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_user', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_platform', t);
  END LOOP;
END
$$;
--> statement-breakpoint

-- The store row itself: visible only as the current store. Stores are created by the platform role.
ALTER TABLE store ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE store FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY store_isolation ON store USING (id = app_current_store()) WITH CHECK (id = app_current_store());
--> statement-breakpoint
GRANT SELECT, UPDATE ON store TO app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON store TO app_platform;
--> statement-breakpoint

-- Audit log: append-only for everyone, store-scoped for app_user.
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY store_isolation ON audit_log USING (store_id = app_current_store()) WITH CHECK (store_id = app_current_store());
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_log TO app_user;
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_log TO app_platform;
--> statement-breakpoint

-- Identity tables are platform-only: app_user has no access at all.
GRANT SELECT, INSERT, UPDATE, DELETE ON account, session TO app_platform;
--> statement-breakpoint

-- Host → store resolution happens before a store is known, so it is a narrow
-- SECURITY DEFINER function returning only the store id.
CREATE OR REPLACE FUNCTION resolve_store_by_host(p_host text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT store_id FROM store_domain WHERE hostname = lower(p_host) LIMIT 1 $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_store_by_host(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_store_by_host(text) TO app_user, app_platform;
--> statement-breakpoint

-- Store tables created by later migrations must repeat the pattern above;
-- test/isolation.test.ts fails if any store_id table lacks RLS.
