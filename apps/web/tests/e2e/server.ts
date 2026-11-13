import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createAuth } from '../../src/lib/auth-config';
import { createAuthDatabase } from '../helpers/auth-database';

async function main() {
  const stateFile = process.env.LOGOS_E2E_STATE;
  if (!stateFile) throw new Error('Run the browser suite through Playwright.');
  const database = await createAuthDatabase();
  const baseURL = 'http://127.0.0.1:3000';
  const secret = randomBytes(48).toString('base64url');
  const password = randomBytes(32).toString('base64url');
  const email = 'operator@example.invalid';
  const connection = new URL(process.env.TEST_DATABASE_URL!);
  connection.searchParams.set('options', `-c search_path=${database.schema}`);
  let stateCreated = false;
  let cleanupPromise: Promise<void> | undefined;
  const cleanup = () => cleanupPromise ??= (async () => {
    if (stateCreated) await unlink(stateFile).catch(() => undefined);
    await database.close();
  })();

  try {
    const auth = createAuth({ pool: database.pool, baseURL, secret });
    await auth.api.createUser({ body: { email, password, name: 'Synthetic operator', role: 'admin' } });
    await writeFile(stateFile, JSON.stringify({ email, password, databaseUrl: connection.toString() }),
      { mode: 0o600, flag: 'wx' });
    stateCreated = true;
    const child = spawn(process.execPath,
      [resolve('../../node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', '3000'],
      {
        stdio: 'inherit',
        env: { ...process.env, DATABASE_URL: connection.toString(), BETTER_AUTH_URL: baseURL,
          BETTER_AUTH_SECRET: secret, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' },
      });
    process.once('SIGTERM', () => child.kill('SIGTERM'));
    process.once('SIGINT', () => child.kill('SIGINT'));
    child.once('error', async () => {
      await cleanup();
      process.exitCode = 1;
    });
    child.once('exit', async (code) => {
      await cleanup();
      process.exitCode = code ?? 0;
    });
  } catch {
    await cleanup();
    throw new Error('Isolated browser test server setup failed.');
  }
}

main().catch(() => {
  // Do not forward database URLs, auth errors, or generated credentials to logs.
  console.error('Isolated browser test server setup failed. Check test DB and build.');
  process.exitCode = 1;
});
