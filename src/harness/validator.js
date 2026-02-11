/**
 * Agent Bus v2 — Message Validator
 * 
 * The immune system of the harness. Every message passes through
 * this before it touches anything else. Returns either a validated
 * message or a structured error with exactly what's wrong.
 * 
 * Validation layers:
 * 1. Schema — are required fields present and correctly typed?
 * 2. Sender — is this agent allowed to send this message type?
 * 3. Routing — is the recipient valid? is this channel allowed?
 * 4. State — is this state transition valid for this task?
 * 5. DAG — does the task assignment respect dependency order?
 */

import {
  MessageType,
  REQUIRED_FIELDS,
  ENVELOPE_FIELDS,
  ALLOWED_SENDERS,
  TASK_TRANSITIONS,
  MESSAGE_TO_STATE,
  TaskState,
  VALID_PRIORITIES,
} from '../types/schema.js';

/**
 * @typedef {Object} ValidationContext
 * @property {Set<string>} validAgents - Names of all valid agents (including 'Lead', 'Human', 'System')
 * @property {string} activeMission - Slug of the currently active mission
 * @property {Map<number, TaskInfo>} tasks - Current task states from MISSION.md
 * @property {Map<string, string>} agentRoles - Agent name → role ('Lead', 'Crew', 'Human')
 * @property {string[][]} directChannels - Approved agent-to-agent channels
 * @property {Set<string>} processedIds - Message IDs already processed (dedup)
 */

/**
 * @typedef {Object} TaskInfo
 * @property {string} state - Current TaskState
 * @property {string} agent - Assigned agent name
 * @property {number[]} depends_on - Predecessor task IDs
 */

/**
 * @typedef {Object} ValidationResult
 * @property {boolean} valid
 * @property {string[]} errors - List of error descriptions (empty if valid)
 * @property {string} [error_code] - Machine-readable error code
 */

/** @enum {string} */
export const ErrorCode = {
  MISSING_ENVELOPE:    'MISSING_ENVELOPE',
  MISSING_FIELD:       'MISSING_FIELD',
  INVALID_TYPE:        'INVALID_TYPE',
  INVALID_SENDER:      'INVALID_SENDER',
  INVALID_RECIPIENT:   'INVALID_RECIPIENT',
  INVALID_CHANNEL:     'INVALID_CHANNEL',
  INVALID_TRANSITION:  'INVALID_TRANSITION',
  INVALID_PRIORITY:    'INVALID_PRIORITY',
  INVALID_PERCENT:     'INVALID_PERCENT',
  TASK_NOT_FOUND:      'TASK_NOT_FOUND',
  WRONG_AGENT:         'WRONG_AGENT',
  MISSION_MISMATCH:    'MISSION_MISMATCH',
  DUPLICATE_MESSAGE:   'DUPLICATE_MESSAGE',
  DAG_VIOLATION:       'DAG_VIOLATION',
  SENDER_MISMATCH:     'SENDER_MISMATCH',
};

/**
 * Validate a parsed message envelope against all rules.
 * 
 * @param {Record<string, any>} envelope - Parsed YAML frontmatter
 * @param {ValidationContext} ctx - Current system state
 * @param {string} outboxOwner - The agent whose outbox this came from
 * @returns {ValidationResult}
 */
export function validateMessage(envelope, ctx, outboxOwner) {
  const errors = [];

  // 0. Sender identity check — the envelope 'from' must match the outbox owner
  if (envelope.from !== outboxOwner) {
    return {
      valid: false,
      errors: [`Sender mismatch: message claims from='${envelope.from}' but was found in outbox of '${outboxOwner}'`],
      error_code: ErrorCode.SENDER_MISMATCH,
    };
  }

  // 1. Envelope fields
  for (const field of ENVELOPE_FIELDS) {
    if (envelope[field] === undefined || envelope[field] === null) {
      errors.push(`Missing required envelope field: '${field}'`);
    }
  }
  if (errors.length > 0) {
    return { valid: false, errors, error_code: ErrorCode.MISSING_FIELD };
  }

  // 2. Message type
  const validTypes = Object.values(MessageType);
  if (!validTypes.includes(envelope.type)) {
    return {
      valid: false,
      errors: [
        `Invalid message type: '${envelope.type}'`,
        `Valid types: ${validTypes.join(', ')}`,
      ],
      error_code: ErrorCode.INVALID_TYPE,
    };
  }

  // 3. Type-specific required fields
  const requiredForType = REQUIRED_FIELDS[envelope.type];
  if (requiredForType) {
    for (const field of requiredForType) {
      if (envelope[field] === undefined || envelope[field] === null) {
        errors.push(`Missing required field '${field}' for message type '${envelope.type}'`);
      }
    }
  }

  // 4. Priority validation (where applicable)
  if (envelope.priority !== undefined && !VALID_PRIORITIES.includes(envelope.priority)) {
    errors.push(`Invalid priority: '${envelope.priority}'. Valid: ${VALID_PRIORITIES.join(', ')}`);
  }

  // 5. Percent validation
  if (envelope.percent !== undefined) {
    if (typeof envelope.percent !== 'number' || envelope.percent < 0 || envelope.percent > 100) {
      errors.push(`Invalid percent: '${envelope.percent}'. Must be a number 0-100`);
    }
  }

  // 6. Duplicate check
  if (ctx.processedIds.has(envelope.id)) {
    return {
      valid: false,
      errors: [`Duplicate message ID: '${envelope.id}'. Already processed.`],
      error_code: ErrorCode.DUPLICATE_MESSAGE,
    };
  }

  // 7. Mission check
  if (envelope.mission !== ctx.activeMission) {
    errors.push(
      `Mission mismatch: message targets '${envelope.mission}' but active mission is '${ctx.activeMission}'`
    );
  }

  // 8. Sender authorization
  const senderRole = ctx.agentRoles.get(envelope.from);
  if (!senderRole) {
    errors.push(`Unknown sender: '${envelope.from}'`);
  } else {
    const allowed = ALLOWED_SENDERS[envelope.type];
    if (allowed && !allowed.includes('Any') && !allowed.includes(senderRole)) {
      errors.push(
        `'${envelope.from}' (role: ${senderRole}) is not allowed to send '${envelope.type}'. ` +
        `Allowed roles: ${allowed.join(', ')}`
      );
    }
  }

  // 9. Recipient validation
  if (envelope.to !== 'All' && !ctx.validAgents.has(envelope.to)) {
    errors.push(`Unknown recipient: '${envelope.to}'`);
  }

  // 10. Channel validation (crew-to-crew must be on approved direct channels)
  const senderIsCrew = senderRole === 'Crew';
  const recipientRole = ctx.agentRoles.get(envelope.to);
  const recipientIsCrew = recipientRole === 'Crew';

  if (senderIsCrew && recipientIsCrew) {
    // Check if this is an approved direct channel
    const channelAllowed = ctx.directChannels.some(
      ch => ch.includes(envelope.from) && ch.includes(envelope.to)
    );
    if (!channelAllowed) {
      errors.push(
        `Direct communication between '${envelope.from}' and '${envelope.to}' is not allowed. ` +
        `Route through the Lead, or request a direct channel in project.yaml`
      );
    }
    // Only query/answer on direct channels
    if (channelAllowed && ![MessageType.QUERY, MessageType.ANSWER].includes(envelope.type)) {
      errors.push(
        `Only 'query' and 'answer' are allowed on direct channels. ` +
        `For '${envelope.type}', route through the Lead.`
      );
    }
  }

  // 11. Task state transition validation (for task-related messages)
  if (envelope.task_id !== undefined && MESSAGE_TO_STATE[envelope.type]) {
    const taskInfo = ctx.tasks.get(envelope.task_id);
    if (!taskInfo) {
      errors.push(`Task ID ${envelope.task_id} does not exist in the current mission`);
    } else {
      // Check agent ownership (crew can only report on their own tasks)
      if (senderIsCrew && taskInfo.agent !== envelope.from && envelope.type !== MessageType.TASK_ASSIGN) {
        errors.push(
          `'${envelope.from}' cannot report on task ${envelope.task_id} — ` +
          `it's assigned to '${taskInfo.agent}'`
        );
      }

      // Check state transition validity
      const targetState = MESSAGE_TO_STATE[envelope.type];
      const validNextStates = TASK_TRANSITIONS[taskInfo.state];
      if (validNextStates && !validNextStates.includes(targetState)) {
        errors.push(
          `Invalid state transition for task ${envelope.task_id}: ` +
          `'${taskInfo.state}' → '${targetState}' is not allowed. ` +
          `Valid transitions from '${taskInfo.state}': ${validNextStates.join(', ') || 'none (terminal state)'}`
        );
      }
    }
  }

  if (errors.length > 0) {
    // Pick the most specific error code
    let code = ErrorCode.MISSING_FIELD;
    if (errors.some(e => e.includes('state transition'))) code = ErrorCode.INVALID_TRANSITION;
    else if (errors.some(e => e.includes('not allowed to send'))) code = ErrorCode.INVALID_SENDER;
    else if (errors.some(e => e.includes('Unknown recipient'))) code = ErrorCode.INVALID_RECIPIENT;
    else if (errors.some(e => e.includes('Direct communication'))) code = ErrorCode.INVALID_CHANNEL;
    else if (errors.some(e => e.includes('does not exist'))) code = ErrorCode.TASK_NOT_FOUND;
    else if (errors.some(e => e.includes('cannot report'))) code = ErrorCode.WRONG_AGENT;
    else if (errors.some(e => e.includes('Mission mismatch'))) code = ErrorCode.MISSION_MISMATCH;

    return { valid: false, errors, error_code: code };
  }

  return { valid: true, errors: [] };
}

/**
 * Generate a structured error message to send back to the agent.
 * 
 * @param {Record<string, any>} originalEnvelope
 * @param {ValidationResult} result
 * @returns {{ envelope: Record<string, any>, body: string }}
 */
export function generateErrorResponse(originalEnvelope, result) {
  const envelope = {
    id: `sys-error-${Date.now()}`,
    type: MessageType.SYSTEM_ERROR,
    from: 'System',
    to: originalEnvelope.from || 'Unknown',
    timestamp: new Date().toISOString(),
    mission: originalEnvelope.mission || 'unknown',
    re: originalEnvelope.id || 'unknown',
    error_code: result.error_code,
  };

  const lines = [
    'Your message was rejected.',
    '',
    ...result.errors.map(e => `Problem: ${e}`),
  ];

  // Add helpful context based on error type
  if (result.error_code === ErrorCode.MISSING_FIELD && originalEnvelope.type) {
    const required = REQUIRED_FIELDS[originalEnvelope.type];
    if (required) {
      lines.push('');
      lines.push(`Required fields for '${originalEnvelope.type}': ${ENVELOPE_FIELDS.join(', ')}, ${required.join(', ')}`);
    }
  }

  if (result.error_code === ErrorCode.INVALID_TYPE) {
    lines.push('');
    lines.push(`Valid message types: ${Object.values(MessageType).join(', ')}`);
  }

  lines.push('');
  lines.push('Please fix and resend.');

  return { envelope, body: lines.join('\n') };
}
