/**
 * Agent Bus v2 — Integration Test
 * 
 * Simulates a complete mission lifecycle:
 * 1. Create mission with DAG
 * 2. Start harness
 * 3. Dispatch tasks (wave 1)
 * 4. Agents accept and complete tasks
 * 5. DAG unlocks next wave
 * 6. Handle a blocked task
 * 7. Mission completes
 * 
 * Run: node --test src/test/integration.test.js
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { Harness } from '../harness/coordinator.js';
import { parseDag, validateAndComputeWaves } from '../dag/engine.js';
import { createMission, deployMission } from '../harness/state-machine.js';
import { serializeMessage } from '../harness/parser.js';
import { TaskState, MissionState, MessageType } from '../types/schema.js';

const TEST_DIR = '/tmp/agent-bus-test-' + Date.now();

describe('Integration: Full Mission Lifecycle', () => {
  let harness;

  const dagDef = {
    nodes: {
      1: { task: 'Analyze code', agent: 'Agent-1', size: 'S' },
      2: { task: 'Fix extraction', agent: 'Agent-1', size: 'L' },
      3: { task: 'Update types', agent: 'Agent-2', size: 'S' },
      4: { task: 'Build API', agent: 'Agent-2', size: 'L' },
    },
    edges: {
      2: 1,       // Fix depends on analyze
      4: [2, 3],  // API depends on fix + types
    },
    resources: {},
  };

  const validAgents = new Set(['Lead', 'Agent-1', 'Agent-2', 'Human', 'System']);

  beforeEach(async () => {
    // Create directory structure
    await mkdir(join(TEST_DIR, 'projects', 'test-project', 'active'), { recursive: true });

    const dag = parseDag(dagDef);
    const waveResult = validateAndComputeWaves(dag, validAgents);
    assert.ok(waveResult.valid, `DAG invalid: ${waveResult.errors.join(', ')}`);

    const mission = createMission(
      'test-mission',
      'Test Mission',
      'Fix the chunking pipeline',
      ['Entity count >= 55', 'All tests pass'],
      dag.nodes
    );

    // Set dependency info on tasks
    for (const [id, deps] of dag.edges) {
      const task = mission.tasks.get(id);
      if (task) task.depends_on = deps;
    }

    deployMission(mission);

    const ctx = {
      validAgents,
      activeMission: 'test-mission',
      tasks: mission.tasks,
      agentRoles: new Map([
        ['Lead', 'Lead'],
        ['Agent-1', 'Crew'],
        ['Agent-2', 'Crew'],
        ['Human', 'Human'],
        ['System', 'System'],
      ]),
      directChannels: [],
      processedIds: new Set(),
    };

    harness = new Harness({
      baseDir: TEST_DIR,
      projectSlug: 'test-project',
      mission,
      dag,
      validationContext: ctx,
      pollInterval: 50,  // Fast polling for tests
    });

    await harness.start();
  });

  afterEach(async () => {
    if (harness) await harness.stop();
    await rm(TEST_DIR, { recursive: true, force: true });
  });

  /**
   * Helper: write a message to an agent's outbox.
   */
  async function sendFromAgent(agent, envelope, body = '') {
    const outboxPath = join(TEST_DIR, 'outbox', agent);
    const content = serializeMessage(envelope, body);
    const fileName = `${envelope.id}.md`;
    await writeFile(join(outboxPath, fileName), content, 'utf-8');
  }

  /**
   * Helper: wait for an event with timeout.
   */
  function waitForEvent(emitter, event, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), timeoutMs);
      emitter.once(event, (data) => {
        clearTimeout(timer);
        resolve(data);
      });
    });
  }

  /**
   * Helper: read all messages from an agent's inbox.
   */
  async function readInbox(agent) {
    const inboxPath = join(TEST_DIR, 'inbox', agent);
    try {
      const files = await readdir(inboxPath);
      const messages = [];
      for (const f of files.filter(f => f.endsWith('.md'))) {
        const content = await readFile(join(inboxPath, f), 'utf-8');
        messages.push(content);
      }
      return messages;
    } catch {
      return [];
    }
  }

  it('should dispatch initial wave tasks', async () => {
    // Dispatch wave 1 tasks (1 and 3 — no dependencies)
    await harness.dispatchTask(1, 'Analyze the chunker code in src/chunker/');
    await harness.dispatchTask(3, 'Update the shared type definitions');

    // Check Agent-1 inbox
    const a1Inbox = await readInbox('Agent-1');
    assert.equal(a1Inbox.length, 1);
    assert.ok(a1Inbox[0].includes('task:assign'));
    assert.ok(a1Inbox[0].includes('task_id: 1'));

    // Check Agent-2 inbox
    const a2Inbox = await readInbox('Agent-2');
    assert.equal(a2Inbox.length, 1);
    assert.ok(a2Inbox[0].includes('task_id: 3'));

    // Check task states
    assert.equal(harness.mission.tasks.get(1).state, TaskState.ASSIGNED);
    assert.equal(harness.mission.tasks.get(3).state, TaskState.ASSIGNED);
  });

  it('should process task:accept from crew', async () => {
    // Setup: dispatch task 1
    await harness.dispatchTask(1, 'Analyze the code');

    // Agent-1 accepts
    const processedPromise = waitForEvent(harness, 'message_processed');
    await sendFromAgent('Agent-1', {
      id: 'msg-accept-1',
      type: MessageType.TASK_ACCEPT,
      from: 'Agent-1',
      to: 'Lead',
      timestamp: new Date().toISOString(),
      mission: 'test-mission',
      task_id: 1,
    });

    await processedPromise;
    assert.equal(harness.mission.tasks.get(1).state, TaskState.ACCEPTED);
  });

  it('should process task completion and signal ready downstream tasks', async () => {
    // Setup: dispatch and progress tasks 1 and 3
    await harness.dispatchTask(1, 'Analyze');
    await harness.dispatchTask(3, 'Types');

    // Move tasks to IN_PROGRESS manually (simulating accept + progress)
    harness.mission.tasks.get(1).state = TaskState.IN_PROGRESS;
    harness.mission.tasks.get(3).state = TaskState.IN_PROGRESS;

    // Complete task 1
    const processed1 = waitForEvent(harness, 'message_processed');
    await sendFromAgent('Agent-1', {
      id: 'msg-complete-1',
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-1',
      to: 'Lead',
      timestamp: new Date().toISOString(),
      mission: 'test-mission',
      task_id: 1,
      result: 'Analysis complete, found 12 entity types',
    });
    await processed1;

    assert.equal(harness.mission.tasks.get(1).state, TaskState.DONE);
    // Task 2 not yet ready (needs task 1 done — done, but task 2 is still QUEUED and 
    // also needs DAG check. Task 4 needs both 2 and 3.)

    // Complete task 3
    const readyPromise = waitForEvent(harness, 'tasks_ready');
    await sendFromAgent('Agent-2', {
      id: 'msg-complete-3',
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-2',
      to: 'Lead',
      timestamp: new Date().toISOString(),
      mission: 'test-mission',
      task_id: 3,
      result: 'Types updated successfully',
    });

    const readyData = await readyPromise;
    // Task 2 should now be ready (depends only on 1, which is DONE)
    assert.ok(readyData.includes(2), `Task 2 should be ready. Ready tasks: ${readyData}`);
  });

  it('should reject malformed messages and deliver error', async () => {
    // Send a message missing required fields
    const rejectedPromise = waitForEvent(harness, 'message_rejected');

    await sendFromAgent('Agent-1', {
      id: 'msg-bad-1',
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-1',
      to: 'Lead',
      timestamp: new Date().toISOString(),
      mission: 'test-mission',
      task_id: 1,
      // Missing 'result' field!
    });

    const rejected = await rejectedPromise;
    assert.ok(rejected.errors.some(e => e.includes('result')));

    // Error should be in Agent-1's inbox
    const inbox = await readInbox('Agent-1');
    assert.ok(inbox.length > 0, 'Agent-1 should have error in inbox');
    assert.ok(inbox.some(m => m.includes('system:error')));
  });

  it('should reject spoofed sender identity', async () => {
    const rejectedPromise = waitForEvent(harness, 'message_rejected');

    // Agent-1 tries to send a message claiming to be Agent-2
    await sendFromAgent('Agent-1', {
      id: 'msg-spoof-1',
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-2',  // Spoofed!
      to: 'Lead',
      timestamp: new Date().toISOString(),
      mission: 'test-mission',
      task_id: 3,
      result: 'done',
    });

    const rejected = await rejectedPromise;
    assert.ok(rejected.errors.some(e => e.includes('Sender mismatch')));
  });

  it('should reject invalid state transitions', async () => {
    // Task 2 is QUEUED — can't go directly to DONE
    const rejectedPromise = waitForEvent(harness, 'message_rejected');

    await sendFromAgent('Agent-1', {
      id: 'msg-invalid-transition',
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-1',
      to: 'Lead',
      timestamp: new Date().toISOString(),
      mission: 'test-mission',
      task_id: 2,
      result: 'skipped ahead',
    });

    const rejected = await rejectedPromise;
    assert.ok(rejected.errors.some(e => e.includes('state transition') || e.includes('QUEUED')));
  });

  it('should handle full mission completion', async () => {
    // Fast-forward: set all tasks to IN_PROGRESS
    for (const [id, task] of harness.mission.tasks) {
      task.state = TaskState.IN_PROGRESS;
    }
    // Update context tasks to match
    for (const [id, task] of harness.ctx.tasks) {
      task.state = TaskState.IN_PROGRESS;
    }

    // Complete tasks 1, 2, 3
    for (const [id, agent] of [[1, 'Agent-1'], [2, 'Agent-1'], [3, 'Agent-2']]) {
      const p = waitForEvent(harness, 'message_processed');
      await sendFromAgent(agent, {
        id: `msg-done-${id}`,
        type: MessageType.TASK_COMPLETE,
        from: agent,
        to: 'Lead',
        timestamp: new Date().toISOString(),
        mission: 'test-mission',
        task_id: id,
        result: `Task ${id} complete`,
      });
      await p;
    }

    // Complete final task — should trigger mission completion
    const missionChangePromise = waitForEvent(harness, 'mission_state_change');
    await sendFromAgent('Agent-2', {
      id: 'msg-done-4',
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-2',
      to: 'Lead',
      timestamp: new Date().toISOString(),
      mission: 'test-mission',
      task_id: 4,
      result: 'API built and tested',
    });

    const change = await missionChangePromise;
    assert.equal(change.to_state, MissionState.COMPLETED);
    assert.equal(harness.mission.state, MissionState.COMPLETED);
  });

  it('should write to FEED.md on every processed message', async () => {
    // Dispatch and complete a task
    await harness.dispatchTask(1, 'Go');
    harness.mission.tasks.get(1).state = TaskState.IN_PROGRESS;
    harness.ctx.tasks.get(1).state = TaskState.IN_PROGRESS;

    const p = waitForEvent(harness, 'message_processed');
    await sendFromAgent('Agent-1', {
      id: 'msg-feed-test',
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-1',
      to: 'Lead',
      timestamp: '2026-02-10T02:00:00Z',
      mission: 'test-mission',
      task_id: 1,
      result: 'Done analyzing',
    });
    await p;

    // Check FEED.md
    const feedPath = join(TEST_DIR, 'projects', 'test-project', 'active', 'FEED.md');
    const feed = await readFile(feedPath, 'utf-8');
    assert.ok(feed.includes('Agent-1'));
    assert.ok(feed.includes('task:complete'));
  });
});
