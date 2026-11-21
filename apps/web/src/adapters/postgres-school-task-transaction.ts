import type { Pool, PoolClient } from 'pg';
import { ApprovalError } from '@logos/core';

/** Every authority mutation locks the same owner row, then reads current facts.
 * Deliberately coarse for this small local scenario. Shared unchanged owner/session locking for approvals and local execution.
 * No transaction is held over preparation or other external work.
 */
export async function schoolTaskTransaction<T>(pool: Pool, ownerId: string, sessionId: string | null,
  work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const owner = await client.query('SELECT id FROM "user" WHERE id = $1 AND role = \'admin\' AND banned IS NOT TRUE FOR UPDATE', [ownerId]);
    if (!owner.rowCount) throw new ApprovalError('forbidden');
    if (sessionId !== null) {
      const session = await client.query(`SELECT id FROM "session" WHERE id = $1 AND "userId" = $2
        AND "expiresAt" > clock_timestamp() FOR SHARE`, [sessionId, ownerId]);
      if (!session.rowCount) throw new ApprovalError('forbidden');
    }
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { client.release(); }
}
