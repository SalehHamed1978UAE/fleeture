/**
 * Agent Bus v2 — Message Schema
 * 
 * Defines the 12 communication verbs, their required fields,
 * valid directions, and state transition rules.
 * 
 * This is the law. Every message in the system conforms to this
 * or gets rejected.
 */

/** @enum {string} */
export const MessageType = {
  // Task lifecycle (Lead ↔ Crew)
  TASK_ASSIGN:    'task:assign',
  TASK_ACCEPT:    'task:accept',
  TASK_PROGRESS:  'task:progress',
  TASK_COMPLETE:  'task:complete',
  TASK_BLOCKED:   'task:blocked',
  TASK_FAILED:    'task:failed',

  // Information exchange (Any ↔ Any)
  QUERY:          'query',
  ANSWER:         'answer',

  // Commands (one-to-many)
  BROADCAST:      'broadcast',
  DIRECTIVE:      'directive',

  // Status (Lead ↔ Crew)
  STATUS_REQUEST: 'status:request',
  STATUS_REPORT:  'status:report',

  // System (Harness → Agent)
  SYSTEM_ERROR:   'system:error',
  SYSTEM_ACK:     'system:ack',
};

/**
 * Required fields per message type.
 * Every message also requires: id, type, from, to, timestamp, mission
 */
export const REQUIRED_FIELDS = {
  [MessageType.TASK_ASSIGN]:    ['task_id', 'priority'],
  [MessageType.TASK_ACCEPT]:    ['task_id'],
  [MessageType.TASK_PROGRESS]:  ['task_id', 'percent'],
  [MessageType.TASK_COMPLETE]:  ['task_id', 'result'],
  [MessageType.TASK_BLOCKED]:   ['task_id', 'blocked_by'],
  [MessageType.TASK_FAILED]:    ['task_id', 'reason'],
  [MessageType.QUERY]:          ['ref'],
  [MessageType.ANSWER]:         ['ref', 're'],
  [MessageType.BROADCAST]:      ['priority'],
  [MessageType.DIRECTIVE]:      ['priority'],
  [MessageType.STATUS_REQUEST]: [],
  [MessageType.STATUS_REPORT]:  ['current_task_id', 'state'],
};

/** Fields required on EVERY message regardless of type */
export const ENVELOPE_FIELDS = ['id', 'type', 'from', 'to', 'timestamp', 'mission'];

/**
 * Who is allowed to send each message type.
 * 'Lead', 'Crew', 'Human', 'System', 'Any'
 */
export const ALLOWED_SENDERS = {
  [MessageType.TASK_ASSIGN]:    ['Lead'],
  [MessageType.TASK_ACCEPT]:    ['Crew'],
  [MessageType.TASK_PROGRESS]:  ['Crew'],
  [MessageType.TASK_COMPLETE]:  ['Crew'],
  [MessageType.TASK_BLOCKED]:   ['Crew'],
  [MessageType.TASK_FAILED]:    ['Crew'],
  [MessageType.QUERY]:          ['Any'],
  [MessageType.ANSWER]:         ['Any'],
  [MessageType.BROADCAST]:      ['Lead', 'Human'],
  [MessageType.DIRECTIVE]:      ['Human'],
  [MessageType.STATUS_REQUEST]: ['Lead'],
  [MessageType.STATUS_REPORT]:  ['Crew'],
};

/** @enum {string} */
export const TaskState = {
  QUEUED:       'QUEUED',
  ASSIGNED:     'ASSIGNED',
  ACCEPTED:     'ACCEPTED',
  IN_PROGRESS:  'IN_PROGRESS',
  DONE:         'DONE',
  BLOCKED:      'BLOCKED',
  FAILED:       'FAILED',
  REJECTED:     'REJECTED',
};

/** @enum {string} */
export const MissionState = {
  PLANNING:     'PLANNING',
  DEPLOYED:     'DEPLOYED',
  IN_PROGRESS:  'IN_PROGRESS',
  COMPLETED:    'COMPLETED',
  ABORTED:      'ABORTED',
  ARCHIVED:     'ARCHIVED',
};

/**
 * Valid task state transitions.
 * Key = current state, Value = array of valid next states.
 */
export const TASK_TRANSITIONS = {
  [TaskState.QUEUED]:      [TaskState.ASSIGNED],
  [TaskState.ASSIGNED]:    [TaskState.ACCEPTED, TaskState.REJECTED],
  [TaskState.ACCEPTED]:    [TaskState.IN_PROGRESS, TaskState.BLOCKED],
  [TaskState.IN_PROGRESS]: [TaskState.DONE, TaskState.BLOCKED, TaskState.FAILED],
  [TaskState.BLOCKED]:     [TaskState.IN_PROGRESS, TaskState.FAILED],
  [TaskState.DONE]:        [],  // Terminal state
  [TaskState.FAILED]:      [],  // Terminal state
  [TaskState.REJECTED]:    [TaskState.ASSIGNED],  // Can reassign
};

/**
 * Maps message types to the task state they produce.
 */
export const MESSAGE_TO_STATE = {
  [MessageType.TASK_ASSIGN]:   TaskState.ASSIGNED,
  [MessageType.TASK_ACCEPT]:   TaskState.ACCEPTED,
  [MessageType.TASK_PROGRESS]: TaskState.IN_PROGRESS,
  [MessageType.TASK_COMPLETE]: TaskState.DONE,
  [MessageType.TASK_BLOCKED]:  TaskState.BLOCKED,
  [MessageType.TASK_FAILED]:   TaskState.FAILED,
};

/** @enum {string} */
export const Priority = {
  LOW:      'low',
  NORMAL:   'normal',
  HIGH:     'high',
  URGENT:   'urgent',
};

/** Valid priority values */
export const VALID_PRIORITIES = Object.values(Priority);
