import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { composeWorker } from './composition';
import { runOnce } from '../application/runtime';

async function main() {
  const abort=new AbortController();
  process.once('SIGTERM',()=>abort.abort());
  process.once('SIGINT',()=>abort.abort());
  const runtime=await composeWorker(process.env);
  const instanceId=randomUUID();
  try {
    console.info('[runtime] ready');
    while (!abort.signal.aborted) {
      try {
        await runtime.maintain();
        const worked=await runOnce(runtime.store,runtime.handlers,instanceId,abort.signal);
        if (worked) continue;
      } catch {console.error('[runtime] operation_unavailable');}
      await delay(250,undefined,{signal:abort.signal}).catch(()=>undefined);
    }
  } finally {await runtime.close();}
}
void main().catch(()=>{console.error('[runtime] startup_failed');process.exitCode=1;});
