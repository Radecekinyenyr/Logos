import { Pool } from 'pg';
import { workerConfig } from './config';
import { postgresRuntime } from '../adapters/postgres-runtime';
import { postgresSchoolTaskRun } from '../adapters/postgres-school-task-run';
import { postgresSchoolTaskExecution } from '../adapters/postgres-school-task-execution';
import { verifyRuntimePrivileges } from '../adapters/postgres-runtime-identity';
import { fakeSchoolTaskModel } from '../adapters/fake-school-task-model';
import { createSchoolTaskExecution } from '../application/school-task-execution';
import { schoolTaskHandler } from '../application/school-task-run';

export async function composeWorker(env:NodeJS.ProcessEnv) {
  const config=workerConfig(env);
  const pool=new Pool(config.pool);
  pool.on('error',()=>console.error('[runtime] database_unavailable'));
  try {await verifyRuntimePrivileges(pool,config.principal);} catch (error) {await pool.end(); throw error;}
  const store=postgresRuntime(pool,config.principal);
  const school=postgresSchoolTaskRun(pool,config.principal);
  const execution=createSchoolTaskExecution({store:postgresSchoolTaskExecution(pool,config.principal),authenticateInvocation:school.authenticateInvocation});
  return {store,handlers:[schoolTaskHandler(school,execution,fakeSchoolTaskModel)],
    async maintain(){await store.recover(); await school.poll();},close:()=>pool.end()};
}
