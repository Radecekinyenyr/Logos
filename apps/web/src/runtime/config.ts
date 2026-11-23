import type { PoolConfig } from 'pg';

export function workerConfig(env:Record<string,string|undefined>): {pool:PoolConfig;principal:string} {
  const raw=env.LOGOS_WORKER_DATABASE_URL;
  const principal=env.LOGOS_WORKER_PRINCIPAL;
  const schema=env.LOGOS_WORKER_SCHEMA ?? 'public';
  if (!raw || !principal || !/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(principal) || !/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(schema)) throw new Error('worker_configuration_invalid');
  let url:URL;
  try {url=new URL(raw);} catch {throw new Error('worker_configuration_invalid');}
  if (!['postgres:','postgresql:'].includes(url.protocol) || url.search || url.hash || decodeURIComponent(url.username)!==principal || !url.password || !url.pathname.slice(1)) throw new Error('worker_configuration_invalid');
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  return {principal,pool:{connectionString:raw,ssl:local?false:{rejectUnauthorized:true},options:`-c search_path="${schema}"`,
    max:4,connectionTimeoutMillis:5000,idleTimeoutMillis:10000,statement_timeout:4000,idle_in_transaction_session_timeout:5000}};
}
