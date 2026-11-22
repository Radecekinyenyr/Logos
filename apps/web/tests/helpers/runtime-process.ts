import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { createRuntimeDatabase } from './runtime-database';

export async function eventually(check:()=>Promise<boolean>,message:string,timeout=15000) {
  const end=Date.now()+timeout;
  while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,25));}
  assert.fail(message);
}
export async function startWorker(db:Awaited<ReturnType<typeof createRuntimeDatabase>>) {
  const connection=new URL(process.env.TEST_DATABASE_URL!);
  connection.username=db.workerLogin;connection.password=db.workerConfig.password;
  const child=spawn(process.execPath,[fileURLToPath(new URL('../../dist/worker/runtime/worker.js',import.meta.url))],{
    stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,NODE_ENV:'production',LOGOS_WORKER_DATABASE_URL:connection.toString(),LOGOS_WORKER_PRINCIPAL:db.workerLogin,LOGOS_WORKER_SCHEMA:db.schema},
  });
  let ready=false,output='';
  child.stdout.on('data',chunk=>{output+=chunk.toString();if(output.includes('[runtime] ready'))ready=true;});
  child.stderr.on('data',()=>{}); // Production diagnostics contain fixed markers only.
  const ended=new Promise<void>(resolve=>child.once('exit',()=>resolve()));
  await eventually(async()=>ready,'built worker must start as the real LOGIN');
  return {child,async stop(signal:NodeJS.Signals='SIGTERM'){
    if(child.exitCode===null && child.signalCode===null)child.kill(signal);
    await ended;
  }};
}
