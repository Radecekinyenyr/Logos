import 'server-only';
import { createApprovalService } from '@/application/approvals';
import { postgresApprovalStore } from '@/adapters/postgres-approvals';
import { pool } from './database';
import { getOperatorSession } from './session';

export const approvals = createApprovalService({ store: postgresApprovalStore(pool), getOperator: getOperatorSession,
  trustedOrigin: new URL(process.env.BETTER_AUTH_URL!).origin });
