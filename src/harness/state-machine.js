/**
 * Agent Bus v2 — State Machine
 * 
 * Manages the state of missions and tasks. Processes validated
 * messages and produces state transitions. The single source of
 * truth for "what is happening right now."
 */

import { TaskState, MissionState, MESSAGE_TO_STATE, MessageType } from '../types/schema.js';
import { isTaskReady } from '../dag/engine.js';

/**
 * @typedef {Object} TaskRecord
 * @property {number} id
 * @property {string} description
 * @property {string} agent
 * @property {string} size
 * @property {string} state - TaskState
 * @property {number} percent
 * @property {string|null} result
 * @property {string|null} blocked_by
 * @property {string|null} failed_reason
 * @property {number[]} depends_on
 * @property {string|null} started_at
 * @property {string|null} completed_at
 */

/**
 * @typedef {Object} MissionRecord
 * @property {string} slug
 * @property {string} title
 * @property {string} state - MissionState
 * @property {string} started_at
 * @property {string|null} completed_at
 * @property {string} objective
 * @property {string[]} success_criteria
 * @property {Map<number, TaskRecord>} tasks
 * @property {Array<FeedEntry>} feed
 */

/**
 * @typedef {Object} FeedEntry
 * @property {string} timestamp
 * @property {string} agent
 * @property {string} event
 * @property {string} status
 * @property {string} message
 */

/**
 * @typedef {Object} StateTransition
 * @property {string} type - 'task_state_change' | 'mission_state_change' | 'feed_entry' | 'dispatch_ready'
 * @property {number} [task_id]
 * @property {string} [from_state]
 * @property {string} [to_state]
 * @property {FeedEntry} [feed_entry]
 * @property {number[]} [ready_tasks] - Tasks now eligible for dispatch
 */

/**
 * Process a validated message and produce state transitions.
 * 
 * @param {Record<string, any>} envelope - Validated message envelope
 * @param {string} body - Message body
 * @param {MissionRecord} mission - Current mission state
 * @param {import('../dag/engine.js').DagDefinition} dag - The DAG
 * @returns {StateTransition[]}
 */
export function processMessage(envelope, body, mission, dag) {
  const transitions = [];

  // Task state changes
  if (envelope.task_id !== undefined && MESSAGE_TO_STATE[envelope.type]) {
    const task = mission.tasks.get(envelope.task_id);
    if (task) {
      const fromState = task.state;
      const toState = MESSAGE_TO_STATE[envelope.type];

      // Update task
      task.state = toState;

      if (toState === TaskState.IN_PROGRESS && !task.started_at) {
        task.started_at = envelope.timestamp;
      }

      if (envelope.percent !== undefined) {
        task.percent = envelope.percent;
      }

      if (toState === TaskState.DONE) {
        task.percent = 100;
        task.result = envelope.result || null;
        task.completed_at = envelope.timestamp;
      }

      if (toState === TaskState.BLOCKED) {
        task.blocked_by = envelope.blocked_by || null;
      }

      if (toState === TaskState.FAILED) {
        task.failed_reason = envelope.reason || null;
        task.completed_at = envelope.timestamp;
      }

      transitions.push({
        type: 'task_state_change',
        task_id: envelope.task_id,
        from_state: fromState,
        to_state: toState,
      });

      // If a task just completed, check for newly ready tasks
      if (toState === TaskState.DONE) {
        const readyTasks = findReadyTasks(mission, dag);
        if (readyTasks.length > 0) {
          transitions.push({
            type: 'dispatch_ready',
            ready_tasks: readyTasks,
          });
        }
      }

      // If a task failed, mark downstream tasks as blocked
      if (toState === TaskState.FAILED) {
        const downstream = findDownstreamTasks(envelope.task_id, dag);
        for (const downId of downstream) {
          const downTask = mission.tasks.get(downId);
          if (downTask && downTask.state === TaskState.QUEUED) {
            downTask.state = TaskState.BLOCKED;
            downTask.blocked_by = `task ${envelope.task_id} failed`;
            transitions.push({
              type: 'task_state_change',
              task_id: downId,
              from_state: TaskState.QUEUED,
              to_state: TaskState.BLOCKED,
            });
          }
        }
      }
    }
  }

  // Feed entry for every message
  const feedEntry = {
    timestamp: envelope.timestamp,
    agent: envelope.from,
    event: `${envelope.type}${envelope.task_id !== undefined ? `:${envelope.task_id}` : ''}`,
    status: envelope.type.split(':').pop().toUpperCase(),
    message: envelope.result || envelope.reason || envelope.blocked_by || summarizeBody(body),
  };
  mission.feed.push(feedEntry);
  transitions.push({ type: 'feed_entry', feed_entry: feedEntry });

  // Check if mission is complete
  const allDone = [...mission.tasks.values()].every(
    t => t.state === TaskState.DONE || t.state === TaskState.FAILED
  );
  const anyFailed = [...mission.tasks.values()].some(t => t.state === TaskState.FAILED);

  if (allDone && mission.state === MissionState.IN_PROGRESS) {
    mission.state = anyFailed ? MissionState.COMPLETED : MissionState.COMPLETED;
    mission.completed_at = envelope.timestamp;
    transitions.push({
      type: 'mission_state_change',
      from_state: MissionState.IN_PROGRESS,
      to_state: MissionState.COMPLETED,
    });
  }

  return transitions;
}

/**
 * Find all tasks that are QUEUED and have all dependencies met.
 */
function findReadyTasks(mission, dag) {
  const ready = [];
  const runningTasks = new Set();
  const taskStates = new Map();

  for (const [id, task] of mission.tasks) {
    taskStates.set(id, task.state);
    if (task.state === TaskState.IN_PROGRESS || task.state === TaskState.ACCEPTED) {
      runningTasks.add(id);
    }
  }

  for (const [id, task] of mission.tasks) {
    if (task.state !== TaskState.QUEUED) continue;

    const result = isTaskReady(id, dag, taskStates, runningTasks);
    if (result.ready) {
      ready.push(id);
    }
  }

  return ready;
}

/**
 * Find all tasks downstream of a given task (transitively).
 */
function findDownstreamTasks(taskId, dag) {
  const downstream = new Set();
  const queue = [taskId];

  while (queue.length > 0) {
    const current = queue.shift();
    // Find all tasks that depend on current
    for (const [id, deps] of dag.edges) {
      if (deps.includes(current) && !downstream.has(id)) {
        downstream.add(id);
        queue.push(id);
      }
    }
  }

  return [...downstream];
}

/**
 * Summarize message body to first 80 chars.
 */
function summarizeBody(body) {
  if (!body) return '';
  const firstLine = body.split('\n')[0].trim();
  return firstLine.length > 80 ? firstLine.slice(0, 77) + '...' : firstLine;
}

/**
 * Compute mission progress as a percentage.
 */
export function computeProgress(mission) {
  const tasks = [...mission.tasks.values()];
  if (tasks.length === 0) return 0;

  // Weighted by task percent
  const total = tasks.reduce((sum, t) => sum + t.percent, 0);
  return Math.round(total / tasks.length);
}

/**
 * Get a summary of the mission state for the UI.
 */
export function getMissionSummary(mission) {
  const tasks = [...mission.tasks.values()];
  return {
    slug: mission.slug,
    title: mission.title,
    state: mission.state,
    progress: computeProgress(mission),
    total_tasks: tasks.length,
    done: tasks.filter(t => t.state === TaskState.DONE).length,
    in_progress: tasks.filter(t => t.state === TaskState.IN_PROGRESS || t.state === TaskState.ACCEPTED).length,
    queued: tasks.filter(t => t.state === TaskState.QUEUED).length,
    blocked: tasks.filter(t => t.state === TaskState.BLOCKED).length,
    failed: tasks.filter(t => t.state === TaskState.FAILED).length,
    elapsed: mission.started_at
      ? Math.round((Date.now() - new Date(mission.started_at).getTime()) / 60000)
      : 0,
  };
}

/**
 * Create a new mission record from a plan.
 */
export function createMission(slug, title, objective, successCriteria, dagNodes) {
  const tasks = new Map();
  for (const [id, node] of dagNodes) {
    tasks.set(id, {
      id,
      description: node.task,
      agent: node.agent,
      size: node.size,
      state: TaskState.QUEUED,
      percent: 0,
      result: null,
      blocked_by: null,
      failed_reason: null,
      depends_on: [],
      started_at: null,
      completed_at: null,
    });
  }

  return {
    slug,
    title,
    state: MissionState.PLANNING,
    started_at: null,
    completed_at: null,
    objective,
    success_criteria: successCriteria,
    tasks,
    feed: [],
  };
}

/**
 * Deploy a mission (transition from PLANNING → DEPLOYED → IN_PROGRESS).
 */
export function deployMission(mission) {
  mission.state = MissionState.IN_PROGRESS;
  mission.started_at = new Date().toISOString();
  mission.feed.push({
    timestamp: mission.started_at,
    agent: 'System',
    event: 'mission:deployed',
    status: 'DEPLOYED',
    message: `Mission '${mission.title}' deployed`,
  });
}
