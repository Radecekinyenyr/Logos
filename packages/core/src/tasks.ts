import type { AuditEvent } from './contracts.js';

export type CreateTaskInput = { title: string; dueDate?: string | null; idempotencyKey: string };
export type NormalizedTaskInput = { title: string; dueDate: string | null; idempotencyKey: string };
export type Task = { id: string; title: string; dueDate: string | null; createdAt: string };
export type TaskCreatedEvent = AuditEvent & {
  taskId: string;
  eventType: 'task.created'; operation: 'tasks.create'; status: 'succeeded';
} & ({
  actorKind: 'user'; actorId: string; initiatedBy: 'user';
  authorizationBasis: 'direct_user_command'; actionRequestId: null; executionId: null;
} | {
  actorKind: 'application'; actorId: null; initiatedBy: 'assistant';
  authorizationBasis: 'delegated_grant'; actionRequestId: string; executionId: string;
  grantId: string; purpose: 'create_private_school_task'; intentHash: string;
  source: { id: string; ref: string; version: string };
});

export class TaskError extends Error {
  constructor(public readonly code: 'invalid_input' | 'forbidden' | 'idempotency_conflict' | 'unavailable') {
    super(code);
    this.name = 'TaskError';
  }
}

/** Exact JSON fields at both the direct-command and proposal boundaries. */
function taskFields(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Object.hasOwn(value, 'title') || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new TaskError('invalid_input');
  }
  return value as Record<string, unknown>;
}

export type TaskDraft = Pick<NormalizedTaskInput, 'title' | 'dueDate'>;

function normalizeTaskDraft(input: Record<string, unknown>): TaskDraft {
  if (typeof input.title !== 'string') throw new TaskError('invalid_input');
  const title = input.title.trim();
  if (!title || title.length > 200 || /[\u0000-\u001f\u007f\uD800-\uDFFF\p{Bidi_Control}]/u.test(title)) {
    throw new TaskError('invalid_input');
  }
  const suppliedDate = Object.hasOwn(input, 'dueDate') ? input.dueDate : undefined;
  const dueDate = suppliedDate === undefined || suppliedDate === '' ? null : suppliedDate;
  if (dueDate !== null) {
    if (typeof dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new TaskError('invalid_input');
    const [year = 0, month = 0, day = 0] = dueDate.split('-').map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (year < 1 || month < 1 || month > 12 || day < 1 || day > (days[month - 1] ?? 0)) {
      throw new TaskError('invalid_input');
    }
  }
  return { title, dueDate };
}

export function parseTaskDraft(value: unknown): TaskDraft {
  return normalizeTaskDraft(taskFields(value, ['title', 'dueDate']));
}

export function parseCreateTaskInput(value: unknown): NormalizedTaskInput {
  const input = taskFields(value, ['title', 'dueDate', 'idempotencyKey']);
  const draft = normalizeTaskDraft(input);
  if (!Object.hasOwn(input, 'idempotencyKey') || typeof input.idempotencyKey !== 'string' ||
      !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(input.idempotencyKey)) {
    throw new TaskError('invalid_input');
  }
  return { ...draft, idempotencyKey: input.idempotencyKey.toLowerCase() };
}

/** Facts must come from a trusted application service, never from a model/client. */
export function canDirectlyCreateOwnTask(context: {
  actorId: string;
  ownerId: string;
  canCreateTasks: boolean;
  invocation: string;
}): boolean {
  return Boolean(context.actorId) && context.actorId === context.ownerId &&
    context.canCreateTasks === true && context.invocation === 'direct_user_command';
}

/** Infrastructure adapter; create atomically persists the task and its audit. */
export interface TaskStore {
  create(ownerId: string, input: NormalizedTaskInput): Promise<Task>;
  list(ownerId: string): Promise<Task[]>;
  listAudit(ownerId: string): Promise<TaskCreatedEvent[]>;
}

/** Preserve the original direct-command fingerprint representation. */
export function taskInputEncoding(input: TaskDraft): string {
  return JSON.stringify(['tasks.create', 1, input.title, input.dueDate]);
}
