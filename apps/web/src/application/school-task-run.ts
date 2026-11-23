import type { RunHandler } from '@logos/core';
import type { postgresSchoolTaskRun } from '../adapters/postgres-school-task-run';
import type { createSchoolTaskExecution } from './school-task-execution';

export function schoolTaskHandler(runs: ReturnType<typeof postgresSchoolTaskRun>, execution: ReturnType<typeof createSchoolTaskExecution>,
  model:(body:string,signal:AbortSignal)=>Promise<unknown>): RunHandler {
  return {scenarioKey:'school_task_v1',scenarioVersion:1,checkpoint:runs.checkpoint,
    async step(claim,signal) {
      const checkpoint=await runs.checkpoint(claim);
      if (checkpoint.stepKey==='prepare') {
        await runs.prepare(claim,model,signal);
        return {kind:'wait',reason:'approval'};
      }
      if (checkpoint.stepKey==='execute') {
        signal.throwIfAborted();
        await execution.execute(claim,await runs.command(claim));
        return {kind:'complete'};
      }
      return {kind:'stop',reason:'unsupported'};
    },
  };
}
