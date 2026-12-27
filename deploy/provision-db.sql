-- PostgreSQL's entrypoint loads this only on an empty data volume.
\getenv database POSTGRES_DB
\getenv migration_password POSTGRES_MIGRATION_PASSWORD
\getenv runtime_password POSTGRES_RUNTIME_PASSWORD
SELECT :'migration_password' <> '' AS provision_roles \gset
\if :provision_roles
BEGIN;
CREATE ROLE adpulse_migrate LOGIN PASSWORD :'migration_password';
CREATE ROLE adpulse_runtime LOGIN PASSWORD :'runtime_password';
ALTER DATABASE :"database" OWNER TO adpulse_migrate;
REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"database" TO adpulse_runtime;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO adpulse_runtime;
COMMIT;
\endif
