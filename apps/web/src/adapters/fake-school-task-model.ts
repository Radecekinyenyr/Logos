import { ApprovalError, parseTaskDraft } from '@logos/core';
/** Deterministic local fixture format. No prose instructions are interpreted.
 * Exactly: {"fixture":"school_task_v1","title":"…","dueDate":"YYYY-MM-DD"}. */
export async function fakeSchoolTaskModel(body: string, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  if (Buffer.byteLength(body,'utf8')>40*1024) throw new ApprovalError('invalid_input');
  let v: unknown;
  try { v=JSON.parse(body); } catch { throw new ApprovalError('invalid_input'); }
  if (!v || typeof v!=='object' || Array.isArray(v) || Object.keys(v).sort().join(',')!=='dueDate,fixture,title') throw new ApprovalError('invalid_input');
  const data=v as Record<string,unknown>;
  if (data.fixture!=='school_task_v1' || typeof data.dueDate!=='string' || !data.dueDate) throw new ApprovalError('invalid_input');
  const result=parseTaskDraft({title:data.title,dueDate:data.dueDate});
  if (Buffer.byteLength(JSON.stringify(result),'utf8')>1024) throw new ApprovalError('invalid_input');
  signal.throwIfAborted();
  return result;
}
