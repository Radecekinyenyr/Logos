import 'server-only';
import { createRuntimeControls } from '@/application/runtime-controls';
import { postgresRuntimeControls } from '@/adapters/postgres-runtime-controls';
import { pool } from './database';
import { getOperatorSession } from './session';
export const runtimeControls=createRuntimeControls({store:postgresRuntimeControls(pool),getOperator:getOperatorSession,
  trustedOrigin:new URL(process.env.BETTER_AUTH_URL!).origin});
