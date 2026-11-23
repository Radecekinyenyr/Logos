import { ApprovalError, type RunHandler, type RuntimeStore } from '@logos/core';

/** One bounded dispatch. Persistence and domain checkpoints remain authoritative. */
export async function runOnce(store: RuntimeStore, handlers: readonly RunHandler[], instanceId: string, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  const work=await store.claim(instanceId);
  if (!work) return false;
  const handler=handlers.find(h=>h.scenarioKey===work.run.scenarioKey && h.scenarioVersion===work.run.scenarioVersion);
  if (!handler) {await store.unsupported(work.claim); return true;}
  const deadline=new AbortController();
  const remaining=Math.max(1,Date.parse(work.run.attemptDeadlineAt!)-Date.now());
  const timer=setTimeout(()=>deadline.abort(),remaining);
  try {
    await handler.checkpoint(work.claim);
    const result=await handler.step(work.claim,AbortSignal.any([signal,deadline.signal]));
    if(result.kind==='stop') {
      if(result.reason==='unsupported')await store.unsupported(work.claim);
      else await store.stop(work.claim,result.reason);
    }
  } catch (error) {
    // A lost COMMIT may already have completed the run. retry must recheck its fence;
    // failures here leave durable recovery to a subsequent authenticated process.
    try {
      if (error instanceof ApprovalError && error.code!=='unavailable') {
        await store.stop(work.claim,error.code==='conflict'||error.code==='invalid_input'?'conflict':'authority');
      } else if (!signal.aborted) await store.retry(work.claim);
    } catch { /* No claim of failure/success without a confirmed DB result. */ }
  } finally {clearTimeout(timer);}
  return true;
}
