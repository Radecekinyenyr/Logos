import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Pool } from 'pg';
import { applyMigrations } from '../src/lib/auth-migrations';
import { workerConfig } from '../src/runtime/config';
import { validateTestDatabaseURL } from './helpers/auth-database';
import { createRuntimeDatabase } from './helpers/runtime-database';

test('worker and provisioning select exactly the configured PostgreSQL schema', async t => {
  const url = new URL(validateTestDatabaseURL(process.env.TEST_DATABASE_URL));
  const roles = await createRuntimeDatabase();
  const name = 'logos_schema_' + randomUUID().replaceAll('-', '') + '_test';
  const provisionScript = fileURLToPath(new URL('../scripts/runtime-provision.ts', import.meta.url));
  try {
    await roles.pool.query(`CREATE DATABASE "${name}"`);
    try {
      url.pathname = '/' + name;
      const workerURL = new URL(url);
      workerURL.username = roles.workerLogin;
      workerURL.password = roles.workerConfig.password;
      const env = {
        LOGOS_WORKER_DATABASE_URL: workerURL.toString(),
        LOGOS_MIGRATION_DATABASE_URL: url.toString(),
        LOGOS_WORKER_PRINCIPAL: roles.workerLogin,
        LOGOS_WEB_PRINCIPAL: roles.webLogin,
        LOGOS_LOCK_OWNER: roles.lockOwner,
      };
      function provision(schema: string) {
        return spawnSync(process.execPath, ['--import', 'tsx', provisionScript], {
          env: { ...env, LOGOS_WORKER_SCHEMA: schema, NODE_ENV: 'test', PATH: process.env.PATH },
          encoding: 'utf8',
        }).status;
      }
      const admin = new Pool({ connectionString: url.toString() });
      try {
        // Both spellings exist and the worker can see both. Folding "Logos"
        // would select a real but incorrect namespace.
        for (const schema of ['logos', 'Logos']) {
          await admin.query(`CREATE SCHEMA "${schema}"`);
          await admin.query(`GRANT USAGE ON SCHEMA "${schema}" TO "${roles.workerLogin}"`);
        }
        for (const schema of ['public', 'logos', 'Logos']) {
          await t.test('worker selects ' + schema, async () => {
            const pool = new Pool(workerConfig({ ...env, LOGOS_WORKER_SCHEMA: schema }).pool);
            try {
              const { rows } = await pool.query('SELECT current_schemas(false)::text[] AS path');
              assert.deepEqual(rows[0].path, [schema]);
            } finally { await pool.end(); }
          });
          await t.test('CLI provisions ' + schema, async () => {
            const setup = new Pool({ connectionString: url.toString(), options: `-c search_path="${schema}"` });
            try {
              await applyMigrations(setup);
              assert.equal(provision(schema), 0);
              const { rows } = await setup.query('SELECT kind FROM "runtimePrincipal" WHERE login=$1', [roles.workerLogin]);
              assert.deepEqual(rows, [{ kind: 'worker' }]);
            } finally { await setup.end(); }
          });
        }
        for (const schema of ['logos,public', 'Logos"', 'logos -c role=postgres', 'logos;SELECT 1']) {
          assert.throws(() => workerConfig({ ...env, LOGOS_WORKER_SCHEMA: schema }));
          assert.equal(provision(schema), 1);
        }
      } finally { await admin.end(); }
    } finally { await roles.pool.query(`DROP DATABASE "${name}"`); }
  } finally { await roles.close(); }
});
