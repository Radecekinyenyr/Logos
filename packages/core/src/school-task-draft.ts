import type { ActionIntent, PolicyDecision } from './policy.js';
import { parseTaskDraft, TaskError, type TaskDraft } from './tasks.js';

export type SchoolTaskPurpose = 'prepare_school_task_draft';
type SourceVersion = { ref: string; version: string };

/** Application metadata for each input actually exposed to the preparation. */
export type SchoolTaskSource = SourceVersion & {
  kind: 'synthetic_school_message';
  ownerId: string;
  readable: boolean;
  // Permission for this purpose, destination and audience, independent of read access.
  privateSchoolTaskDraftAllowed: boolean;
};

export type SchoolTaskGrant = {
  id: string;
  ownerId: string;
  purpose: SchoolTaskPurpose;
  capability: 'tasks.draft';
  destination: 'local.tasks';
  audience: 'owner';
  source: SourceVersion;
  status: 'active' | 'revoked';
  expiresAtMs: number;
};

/** Supplied by trusted application code. Never deserialize this from a proposal. */
export type SchoolTaskContext = {
  intentId: string;
  ownerId: string;
  purpose: SchoolTaskPurpose;
  grantId: string;
  grant: SchoolTaskGrant | null;
  inputs: readonly SchoolTaskSource[];
};

export type SchoolTaskDraftIntent = ActionIntent & {
  capability: 'tasks.draft';
  operation: 'draft';
  resourceRef: 'local.tasks';
  initiatedBy: 'assistant';
  ownerId: string;
  purpose: SchoolTaskPurpose;
  audience: 'owner';
  source: SourceVersion;
  authorizationBasis: 'delegated_grant';
  grantId: string;
  parameters: TaskDraft;
};

type Denied = PolicyDecision & { result: 'deny' };
const deny = (reason: string): Denied => ({ result: 'deny', reason });
const hasId = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** Check before preparing content locally, and check current facts again on the proposed output. */
export function checkSchoolTaskDraftScope(
  context: SchoolTaskContext, nowMs: number,
): Denied | { result: 'allow'; source: SourceVersion } {
  const { grant, inputs } = context;
  if (!hasId(context.intentId) || !hasId(context.ownerId) || context.purpose !== 'prepare_school_task_draft') {
    return deny('missing_identity_or_purpose');
  }
  if (!grant || !hasId(context.grantId) || grant.id !== context.grantId ||
      grant.ownerId !== context.ownerId || grant.purpose !== context.purpose ||
      grant.status !== 'active' || !Number.isSafeInteger(nowMs) ||
      !Number.isSafeInteger(grant.expiresAtMs) || nowMs >= grant.expiresAtMs) {
    return deny('invalid_grant');
  }
  if (grant.capability !== 'tasks.draft' || grant.destination !== 'local.tasks' || grant.audience !== 'owner') {
    return deny('outside_draft_scope');
  }
  // One exact version only. A mixed context cannot be narrowed by omitting citations.
  if (!Array.isArray(inputs) || inputs.length !== 1) return deny('invalid_provenance');
  const source: SchoolTaskSource | undefined = inputs[0];
  if (!source || source.kind !== 'synthetic_school_message' || source.ownerId !== context.ownerId ||
      !hasId(source.ref) || !hasId(source.version) ||
      grant.source?.ref !== source.ref || grant.source.version !== source.version) {
    return deny('invalid_provenance');
  }
  if (source.readable !== true || source.privateSchoolTaskDraftAllowed !== true) {
    return deny('source_use_denied');
  }
  return { result: 'allow', source: { ref: source.ref, version: source.version } };
}

export type SchoolTaskPreparation = Readonly<Pick<SchoolTaskContext, 'intentId' | 'ownerId' | 'grantId' | 'purpose'>> & {
  readonly source: Readonly<SourceVersion>;
};

/** Trusted application dependencies. Only the value returned by prepare is model JSON. */
export type SchoolTaskDraftApplication = {
  // Load current grant, source permissions and the complete input manifest on EVERY call.
  // Return null when current facts cannot be established. Never use cached preflight facts.
  readCurrentContext(intentId: string): Promise<SchoolTaskContext | null>;
  nowMs(): number;
  // Use only this exact source version in an isolated local context. Resolve this call's
  // promise with its own response, using application routing independent of model fields.
  prepare(binding: SchoolTaskPreparation): Promise<unknown>;
};

export async function evaluateSchoolTaskDraft(
  intentId: string, application: SchoolTaskDraftApplication,
): Promise<Denied | { result: 'allow'; intent: SchoolTaskDraftIntent }> {
  if (!hasId(intentId)) return deny('missing_identity_or_purpose');
  try {
    const initial = await application.readCurrentContext(intentId);
    if (!initial || initial.intentId !== intentId) return deny('unknown_preparation');
    const scope = checkSchoolTaskDraftScope(initial, application.nowMs());
    if (scope.result === 'deny') return scope;

    // Copy before dispatch: a reader may return mutable objects shared with its store.
    const binding = Object.freeze({
      intentId, ownerId: initial.ownerId, grantId: initial.grantId, purpose: initial.purpose,
      source: Object.freeze(scope.source),
    });
    const parameters = parseTaskDraft(await application.prepare(binding));

    const current = await application.readCurrentContext(intentId);
    if (!current || current.intentId !== intentId || current.ownerId !== binding.ownerId ||
        current.grantId !== binding.grantId || current.purpose !== binding.purpose) {
      return deny('preparation_mismatch');
    }
    const finalScope = checkSchoolTaskDraftScope(current, application.nowMs());
    if (finalScope.result === 'deny') return finalScope;
    if (finalScope.source.ref !== binding.source.ref || finalScope.source.version !== binding.source.version) {
      return deny('preparation_mismatch');
    }

    return { result: 'allow', intent: {
      id: intentId, ownerId: binding.ownerId, initiatedBy: 'assistant',
      capability: 'tasks.draft', operation: 'draft', resourceRef: 'local.tasks', audience: 'owner',
      purpose: binding.purpose, authorizationBasis: 'delegated_grant', grantId: binding.grantId,
      source: binding.source, parameters,
    } };
  } catch (error) {
    if (error instanceof TaskError && error.code === 'invalid_input') return deny('invalid_proposal');
    return deny('preparation_unavailable');
  }
}
