import 'server-only';
import { createTaskService } from '@/application/tasks';
import { postgresTaskStore } from '@/adapters/postgres-tasks';
import { getOperatorSession } from './session';
import { pool } from './database';

export const tasks = createTaskService({
  store: postgresTaskStore(pool),
  getOperator: getOperatorSession,
  // Auth initialization validates this configuration before serving requests.
  trustedOrigin: new URL(process.env.BETTER_AUTH_URL!).origin,
});
