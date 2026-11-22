import { ApprovalError, approvalId, exactFields, type RunState } from '@logos/core';
export type RunControl='pause'|'resume'|'cancel';
export type RunSummary={id:string;state:RunState;stateVersion:number;stepKey:string;deadlineAt:string;lastReason:string};
export interface RuntimeControlStore {
  list(ownerId:string):Promise<RunSummary[]>;
  control(actor:{ownerId:string;sessionId:string},id:string,action:RunControl):Promise<'changed'|'unchanged'|'already_completed'>;
}
export function createRuntimeControls(deps:{store:RuntimeControlStore;trustedOrigin:string;
  getOperator(headers:Headers):Promise<{user:{id:string};session:{id:string}}|null>}) {
  async function actor(headers:Headers,mutation:boolean) {
    const session=await deps.getOperator(headers);
    if (!session?.user.id || !session.session.id || (mutation && headers.get('origin')!==deps.trustedOrigin)) throw new ApprovalError('forbidden');
    return {ownerId:session.user.id,sessionId:session.session.id};
  }
  async function safely<T>(work:()=>Promise<T>):Promise<T> {
    try{return await work();}catch(error){if(error instanceof ApprovalError)throw error;
      console.error('[runtime-controls] operation_unavailable');throw new ApprovalError('unavailable');}
  }
  return {
    list(headers:Headers){return safely(async()=>deps.store.list((await actor(headers,false)).ownerId));},
    control(headers:Headers,input:unknown){return safely(async()=> {
      const who=await actor(headers,true);
      const value=exactFields(input,['runId','action']);
      if (!['pause','resume','cancel'].includes(value.action as string)) throw new ApprovalError('invalid_input');
      return deps.store.control(who,approvalId(value.runId),value.action as RunControl);
    });},
  };
}
