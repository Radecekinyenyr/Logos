import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { requireOperatorSession } from '@/lib/session';
import { approvals } from '@/lib/approvals';
import { Panel, Placeholder, Screen } from '@/components/ui';
import { ApprovalControl } from '@/components/approval-control';

const eventLabels: Record<string, string> = {
  'source.registered': 'Syntetický zdroj zaregistrován', 'source.revoked': 'Použití zdroje odvoláno',
  'grant.issued': 'Pověření uděleno', 'grant.revoked': 'Pověření odvoláno', 'intent.proposed': 'Verze návrhu uložena',
  'request.cancelled': 'Návrh nahrazen novou verzí', 'request.approved': 'Schváleno', 'request.rejected': 'Zamítnuto',
  'execution.succeeded': 'Úkol vytvořen aplikací', 'execution.denied': 'Vykonání odmítnuto',
  'request.withdrawn': 'Souhlas odvolán', 'request.denied': 'Operace odmítnuta',
};
export default async function Approvals() {
  await requireOperatorSession();
  const data = await approvals.list(await headers());
  return <Screen title="Ke schválení" description="Přesné návrhy soukromých místních úkolů ze syntetických školních zpráv. Automatické běhy zatím nejsou připojené.">
    <Panel title="Návrhy a rozhodnutí">
      <p className="muted">Všechny neuzavřené žádosti včetně schválených s neodvolaným souhlasem bez dokončeného účinku a 100 nejnovějších uzavřených návrhů. Zobrazení samo nepotvrzuje platnost oprávnění.</p>
      {!data.requests.length && <Placeholder>Žádné návrhy. Zpracování skutečných zpráv ani automatické běhy zatím nejsou připojené.</Placeholder>}
      {data.requests.map(request => <article className="taskItem" key={request.id}>
        <h3>{request.title}</h3>
        <p>Termín: {request.dueDate ?? 'neuveden'} · Verze návrhu: {request.revision}</p>
        <p>Podklad: {request.sourceRef} · verze {request.sourceVersion}</p>
        <p>Účel: zachytit školní povinnost. Účinek: jeden soukromý místní úkol pro tebe, bez sdílení, oznámení a kalendáře.</p>
        <p className="muted">Název a termín mohou být chybně odvozené; ověř je podle podkladu. Mazání úkolů zatím není dostupné.</p>
        <p>Platnost žádosti: {request.expiresAt}. Pověření: {request.grantId}</p>
        <p>{request.decision === 'approved' ? 'Schváleno' : request.decision === 'rejected' ? 'Zamítnuto' : request.cancelledAt ? 'Nahrazeno' : 'Čeká na rozhodnutí'}
          {request.decidedAt && ` (${request.decidedAt})`}{request.withdrawnAt && ' · Souhlas odvolán'}
          {!request.eligible && ' · Nelze použít'}.</p>
        {request.execution ? <p>Úkol vytvořen · {request.execution.completedAt} · Výsledek {request.execution.id}. <a href={`/tasks#task-${request.execution.taskId}`}>Zobrazit úkol</a>. Souhlas již nelze odvolat.</p> : <p>Úkol nebyl vytvořen.</p>}
        {!request.decision && request.eligible && <>
          <ApprovalControl kind="decide" input={{ requestId: request.id, intentHash: request.intentHash, choice: 'approve' }} label="Schválit přesný návrh" />
          <ApprovalControl kind="decide" input={{ requestId: request.id, intentHash: request.intentHash, choice: 'reject' }} label="Zamítnout návrh" />
        </>}
        {request.decision === 'approved' && !request.withdrawnAt && !request.execution &&
          <ApprovalControl kind="decide" input={{ requestId: request.id, intentHash: request.intentHash, choice: 'withdraw' }} label="Odvolat souhlas" />}
      </article>)}
    </Panel>
    <Panel title="Pověření a zdroje">
      <p>Pověření dovolí po dobu 24 hodin připravovat návrhy z jedné verze zdroje a po samostatném schválení vytvořit nejvýše jeden soukromý místní úkol. Předání modelovým službám není povoleno. Souhlas s přesným návrhem platí nejvýše hodinu a neprodlužuje pověření.</p>
      <p className="muted">Všechny neodvolané zdroje a pověření, po 100 nejnovějších odvolaných záznamech a podklady zobrazených pověření a návrhů. Neodvolané záznamy zůstávají dostupné i po vypršení platnosti.</p>
      {!data.sources.length && <Placeholder>Žádné syntetické zdroje. Připojení reálných dat není dostupné.</Placeholder>}
      {data.sources.map(source => <article className="taskItem" key={source.id}>
        <h3>{source.ref} · {source.version}</h3>
        {source.body !== null && <details><summary>Podklad návrhu</summary><p>{source.body}</p></details>}
        <p>{source.usable ? 'Zdroj lze použít pro tento soukromý návrh a úkol.' : 'Použití zdroje není povoleno.'}</p>
        {source.usable && <ApprovalControl kind="grant" input={{ sourceId: source.id, idempotencyKey: randomUUID() }} label="Udělit pověření na 24 hodin" />}
        {!source.revoked && <ApprovalControl kind="revoke" input={{ kind: 'source', id: source.id }} label="Odvolat použití zdroje" />}
        {data.grants.filter(grant => grant.sourceId === source.id).map(grant => <div key={grant.id}>
          <p>Pověření {grant.id}: {grant.revoked ? 'odvoláno' : `platnost do ${grant.expiresAt}`}</p>
          {!grant.revoked && <ApprovalControl kind="revoke" input={{ kind: 'grant', id: grant.id }} label="Odvolat pověření" />}
        </div>)}
      </article>)}
    </Panel>
    <Panel title="Historie rozhodování">
      <p className="muted">Nejnovějších 100 záznamů. Odvolání nemaže historický souhlas.</p>
      {data.audit.map(event => <p key={event.id}>{eventLabels[event.eventType]} · {event.createdAt} · {event.subjectId}</p>)}
    </Panel>
  </Screen>;
}
