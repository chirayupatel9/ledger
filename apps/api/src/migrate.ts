import { getMigrations } from 'better-auth/db/migration';
import {upgradeAccounts} from '../../../packages/domain/accounts.js';
import { auth } from './auth.js';
import { pool } from './database.js';
// Pinned Better Auth owns its schema; all Ledger schema changes are versioned below.
const client=await pool.connect();
try {
 await client.query('SELECT pg_advisory_lock(74639201)');
 const {runMigrations}=await getMigrations(auth.options);await runMigrations();
 await client.query('BEGIN');
 await client.query('CREATE TABLE IF NOT EXISTS ledger_migrations(version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
 const existing=await client.query('SELECT version FROM ledger_migrations WHERE version=1');
 if(!existing.rowCount){await client.query(`
 CREATE TABLE ledgers(owner text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),state jsonb NOT NULL DEFAULT '{"transactions":[],"statements":[],"rules":[],"initialized":false}',updated_at timestamptz NOT NULL DEFAULT now());
 CREATE TABLE files(owner text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,id text NOT NULL,name text NOT NULL,mime text NOT NULL,size integer NOT NULL CHECK(size>0 AND size<=20971520),data bytea NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(owner,id));
 CREATE TABLE activity(id bigserial PRIMARY KEY,owner text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,at timestamptz NOT NULL DEFAULT now(),action text NOT NULL,detail jsonb NOT NULL);
 CREATE INDEX activity_owner_at ON activity(owner,at DESC);
 CREATE TABLE request_limits(key text PRIMARY KEY,hits integer NOT NULL,expires_at timestamptz NOT NULL);
 CREATE TABLE mail_outbox(id bigserial PRIMARY KEY,recipient text NOT NULL,subject text NOT NULL,body text NOT NULL,attempts integer NOT NULL DEFAULT 0,next_attempt timestamptz NOT NULL DEFAULT now());
 INSERT INTO ledger_migrations(version) VALUES(1);
 `);}
 const accountsMigration=await client.query('SELECT version FROM ledger_migrations WHERE version=2');
 if(!accountsMigration.rowCount){
  const owners=await client.query('SELECT owner FROM ledgers');
  for(const {owner} of owners.rows){
   const {rows}=await client.query('SELECT state FROM ledgers WHERE owner=$1 FOR UPDATE',[owner]);
   await client.query('UPDATE ledgers SET state=$2,revision=revision+1,updated_at=now() WHERE owner=$1',[owner,JSON.stringify(upgradeAccounts(rows[0].state))]);
  }
  await client.query(`ALTER TABLE ledgers ALTER COLUMN state SET DEFAULT '{"schemaVersion":2,"accounts":[],"transactions":[],"statements":[],"rules":[],"initialized":false}'::jsonb`);
  await client.query('INSERT INTO ledger_migrations(version) VALUES(2)');
 }
 const invitesMigration=await client.query('SELECT version FROM ledger_migrations WHERE version=3');
 if(!invitesMigration.rowCount){await client.query(`
 CREATE TABLE signup_invites(email text PRIMARY KEY CHECK(email=lower(email)),invited_by text REFERENCES "user"(id) ON DELETE CASCADE,created_at timestamptz NOT NULL DEFAULT now(),accepted_at timestamptz);
 CREATE TABLE workspace_owners(user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,created_at timestamptz NOT NULL DEFAULT now());
 INSERT INTO workspace_owners(user_id) SELECT id FROM "user" WHERE "emailVerified" ORDER BY "createdAt" LIMIT 1;
 ALTER TABLE mail_outbox ADD COLUMN suppressed boolean NOT NULL DEFAULT false;
 INSERT INTO ledger_migrations(version) VALUES(3);
 `);}
 // Statements that could not be read: kept only to send one report per file and cap reports per person.
 const importFailuresMigration=await client.query('SELECT version FROM ledger_migrations WHERE version=4');
 if(!importFailuresMigration.rowCount){await client.query(`
 CREATE TABLE import_failures(id bigserial PRIMARY KEY,user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,file_hash text NOT NULL,kind text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
 CREATE INDEX import_failures_recent ON import_failures(user_id,file_hash,created_at);
 INSERT INTO ledger_migrations(version) VALUES(4);
 `);}
 const htmlMailMigration=await client.query('SELECT version FROM ledger_migrations WHERE version=5');
 if(!htmlMailMigration.rowCount){await client.query(`
 ALTER TABLE mail_outbox ADD COLUMN html text;
 INSERT INTO ledger_migrations(version) VALUES(5);
 `);}
 // Official mutual fund NAVs from AMFI, the latest per scheme. Public data shared by every ledger (navs.ts keeps it current).
 const navsMigration=await client.query('SELECT version FROM ledger_migrations WHERE version=6');
 if(!navsMigration.rowCount){await client.query(`
 CREATE TABLE fund_navs(code integer PRIMARY KEY,isins text[] NOT NULL DEFAULT '{}',name text NOT NULL,plan text NOT NULL DEFAULT '',option text NOT NULL DEFAULT '',amc text NOT NULL DEFAULT '',category text NOT NULL DEFAULT '',nav numeric NOT NULL CHECK(nav>0),nav_date date NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
 INSERT INTO ledger_migrations(version) VALUES(6);
 `);}
 // The ledger as it was before each of the last changes, so a change can be undone (ledger.ts keeps the latest 30).
 const versionsMigration=await client.query('SELECT version FROM ledger_migrations WHERE version=7');
 if(!versionsMigration.rowCount){await client.query(`
 CREATE TABLE ledger_versions(owner text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,revision integer NOT NULL,action text NOT NULL,at timestamptz NOT NULL DEFAULT now(),state jsonb NOT NULL,PRIMARY KEY(owner,revision));
 INSERT INTO ledger_migrations(version) VALUES(7);
 `);}
 // A secret token per invitation, carried in the invite link, so an invited address cannot be pre-registered by
 // someone who merely guesses it. Existing invites are backfilled; a token already accepted stays single-use.
 const inviteTokenMigration=await client.query('SELECT version FROM ledger_migrations WHERE version=8');
 if(!inviteTokenMigration.rowCount){await client.query(`
 ALTER TABLE signup_invites ADD COLUMN token text;
 UPDATE signup_invites SET token=md5(random()::text||email||clock_timestamp()::text) WHERE token IS NULL;
 ALTER TABLE signup_invites ALTER COLUMN token SET NOT NULL;
 INSERT INTO ledger_migrations(version) VALUES(8);
 `);}
 // Stored files encrypted at rest: the id of the key a row was encrypted with (file-crypto.ts), or NULL for a file stored
 // before encryption (or on a server without a key). Additive: existing rows stay as they are until encrypt-files runs.
 const fileKeyMigration=await client.query('SELECT version FROM ledger_migrations WHERE version=9');
 if(!fileKeyMigration.rowCount){await client.query(`
 ALTER TABLE files ADD COLUMN key_id text;
 INSERT INTO ledger_migrations(version) VALUES(9);
 `);}
 // CA access: someone you let open your ledger from their own login (by their verified email), until a day you choose
 // (inclusive, India time), unless you revoke it first. Last viewed is shown to you.
 const caAccessMigration=await client.query('SELECT version FROM ledger_migrations WHERE version=10');
 if(!caAccessMigration.rowCount){await client.query(`
 CREATE TABLE ledger_access(id text PRIMARY KEY,owner text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,email text NOT NULL CHECK(email=lower(email)),name text,expires_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),revoked_at timestamptz,last_viewed_at timestamptz,UNIQUE(owner,email));
 CREATE INDEX ledger_access_email ON ledger_access(email);
 INSERT INTO ledger_migrations(version) VALUES(10);
 `);}
 // Optionally run apps/api as a non-superuser role (it connects as LEDGER_APP_USER; see compose.yaml). The superuser
 // the migrations run as creates it and grants DML on the schema, every time and idempotently so later tables are
 // covered. Default privileges cover tables future migrations add (they are created by this same superuser).
 const appUser=process.env.LEDGER_APP_USER,appPassword=process.env.LEDGER_APP_PASSWORD;
 if(appUser&&appUser!=='ledger'&&appPassword){
  if(!/^[a-z_][a-z0-9_]*$/.test(appUser))throw new Error('LEDGER_APP_USER must be a plain lowercase identifier');
  await client.query(`DO $do$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='${appUser}') THEN CREATE ROLE ${appUser} LOGIN; END IF; END $do$;`);
  const {rows}=await client.query(`SELECT format('ALTER ROLE %I LOGIN PASSWORD %L',$1::text,$2::text) AS sql`,[appUser,appPassword]);
  await client.query(rows[0].sql);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${appUser}`);
  await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${appUser}`);
  await client.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ${appUser}`);
  await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO ${appUser}`);
  await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO ${appUser}`);
 }
 await client.query('COMMIT');console.log('Database migrations complete');
} catch(error){await client.query('ROLLBACK');throw error;}finally{await client.query('SELECT pg_advisory_unlock(74639201)');client.release();await pool.end();}
