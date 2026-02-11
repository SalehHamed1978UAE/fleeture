/**
 * Agent Bus v2 — Test Suite
 * 
 * Run: node --test src/test/harness.test.js
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { parseMessage, serializeMessage } from '../harness/parser.js';
import { validateMessage, generateErrorResponse, ErrorCode } from '../harness/validator.js';
import { parseDag, validateAndComputeWaves, isTaskReady } from '../dag/engine.js';
import { processMessage, createMission, deployMission, computeProgress, getMissionSummary } from '../harness/state-machine.js';
import { MessageType, TaskState, MissionState } from '../types/schema.js';

// ============================================================
// TEST FIXTURES
// ============================================================

function makeContext(overrides = {}) {
  return {
    validAgents: new Set(['Lead', 'Agent-1', 'Agent-2', 'Agent-3', 'Agent-4', 'Human', 'System']),
    activeMission: 'fix-chunking',
    tasks: new Map([
      [1, { state: TaskState.DONE, agent: 'Agent-1', depends_on: [] }],
      [2, { state: TaskState.IN_PROGRESS, agent: 'Agent-1', depends_on: [1] }],
      [3, { state: TaskState.QUEUED, agent: 'Agent-2', depends_on: [] }],
      [4, { state: TaskState.ASSIGNED, agent: 'Agent-4', depends_on: [] }],
      [5, { state: TaskState.ACCEPTED, agent: 'Agent-1', depends_on: [2] }],
    ]),
    agentRoles: new Map([
      ['Lead', 'Lead'],
      ['Agent-1', 'Crew'],
      ['Agent-2', 'Crew'],
      ['Agent-3', 'Crew'],
      ['Agent-4', 'Crew'],
      ['Human', 'Human'],
      ['System', 'System'],
    ]),
    directChannels: [['Agent-1', 'Agent-2']],
    processedIds: new Set(),
    ...overrides,
  };
}

function makeValidEnvelope(overrides = {}) {
  return {
    id: 'msg-20260210-014530-agent1-001',
    type: MessageType.TASK_COMPLETE,
    from: 'Agent-1',
    to: 'Lead',
    timestamp: '2026-02-10T01:45:30Z',
    mission: 'fix-chunking',
    task_id: 2,
    result: 'Fixed extraction, 55 entities now',
    ...overrides,
  };
}

// ============================================================
// PARSER TESTS
// ============================================================

describe('Message Parser', () => {
  it('should parse valid message with frontmatter and body', () => {
    const raw = `---
id: msg-001
type: task:complete
from: Agent-1
to: Lead
timestamp: 2026-02-10T01:45:30Z
mission: fix-chunking
task_id: 5
result: All entities mapped
---

Detailed explanation here.
Multiple lines.`;

    const result = parseMessage(raw);
    assert.ok(!result.error, `Unexpected error: ${result.error}`);
    assert.equal(result.envelope.id, 'msg-001');
    assert.equal(result.envelope.type, 'task:complete');
    assert.equal(result.envelope.from, 'Agent-1');
    assert.equal(result.envelope.task_id, 5);  // Should be coerced to number
    assert.ok(result.body.includes('Detailed explanation'));
    assert.ok(result.body.includes('Multiple lines'));
  });

  it('should parse message without body', () => {
    const raw = `---
id: msg-002
type: task:accept
from: Agent-1
to: Lead
timestamp: 2026-02-10T01:45:30Z
mission: fix-chunking
task_id: 3
---`;

    const result = parseMessage(raw);
    assert.ok(!result.error);
    assert.equal(result.envelope.task_id, 3);
    assert.equal(result.body, '');
  });

  it('should parse arrays in frontmatter', () => {
    const raw = `---
id: msg-003
type: task:blocked
from: Agent-3
to: Lead
timestamp: 2026-02-10T01:45:30Z
mission: fix-chunking
task_id: 7
blocked_by: [5, 6]
---`;

    const result = parseMessage(raw);
    assert.ok(!result.error);
    assert.deepEqual(result.envelope.blocked_by, [5, 6]);
  });

  it('should reject message without frontmatter', () => {
    const result = parseMessage('Hello, this is just text');
    assert.ok(result.error);
    assert.ok(result.error.includes('must start with YAML frontmatter'));
  });

  it('should reject message with unclosed frontmatter', () => {
    const result = parseMessage('---\nid: msg-001\ntype: task:complete\n');
    assert.ok(result.error);
    assert.ok(result.error.includes('must be closed'));
  });

  it('should reject non-string input', () => {
    const result = parseMessage(42);
    assert.ok(result.error);
  });

  it('should roundtrip serialize/parse', () => {
    const envelope = {
      id: 'msg-round',
      type: 'task:complete',
      from: 'Agent-1',
      to: 'Lead',
      task_id: 5,
    };
    const body = 'Test body content';

    const serialized = serializeMessage(envelope, body);
    const parsed = parseMessage(serialized);
    assert.ok(!parsed.error);
    assert.equal(parsed.envelope.id, 'msg-round');
    assert.equal(parsed.envelope.task_id, 5);
    assert.ok(parsed.body.includes('Test body content'));
  });
});

// ============================================================
// VALIDATOR TESTS
// ============================================================

describe('Message Validator', () => {

  describe('Schema Validation', () => {
    it('should accept a valid task:complete message', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope();
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(result.valid, `Unexpected errors: ${result.errors.join(', ')}`);
    });

    it('should reject missing envelope field', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope();
      delete envelope.timestamp;
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('timestamp')));
    });

    it('should reject missing type-specific field', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope();
      delete envelope.result;
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('result')));
    });

    it('should reject invalid message type', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({ type: 'task:explode' });
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.equal(result.error_code, ErrorCode.INVALID_TYPE);
    });

    it('should reject invalid priority', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.BROADCAST,
        from: 'Lead',
        priority: 'super-urgent',
      });
      const result = validateMessage(envelope, ctx, 'Lead');
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('priority')));
    });

    it('should reject invalid percent', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.TASK_PROGRESS,
        task_id: 2,
        percent: 150,
      });
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('percent')));
    });
  });

  describe('Sender Authorization', () => {
    it('should reject crew sending task:assign', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.TASK_ASSIGN,
        from: 'Agent-1',
        task_id: 3,
        priority: 'high',
      });
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('not allowed to send')));
    });

    it('should allow Lead to send task:assign', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.TASK_ASSIGN,
        from: 'Lead',
        to: 'Agent-2',
        task_id: 3,
        priority: 'high',
      });
      const result = validateMessage(envelope, ctx, 'Lead');
      assert.ok(result.valid, `Errors: ${result.errors.join(', ')}`);
    });

    it('should reject crew sending broadcast', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.BROADCAST,
        from: 'Agent-1',
        to: 'All',
        priority: 'high',
      });
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
    });

    it('should allow Human to send directive', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.DIRECTIVE,
        from: 'Human',
        to: 'Lead',
        priority: 'urgent',
      });
      const result = validateMessage(envelope, ctx, 'Human');
      assert.ok(result.valid, `Errors: ${result.errors.join(', ')}`);
    });
  });

  describe('Sender Identity (Outbox Ownership)', () => {
    it('should reject message where from != outbox owner', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({ from: 'Agent-2' });
      // Message in Agent-1's outbox claims to be from Agent-2
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.equal(result.error_code, ErrorCode.SENDER_MISMATCH);
    });
  });

  describe('Routing Validation', () => {
    it('should reject unknown recipient', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({ to: 'Agent-99' });
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('Unknown recipient')));
    });

    it('should allow crew-to-crew on approved direct channel', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.QUERY,
        from: 'Agent-1',
        to: 'Agent-2',
        ref: 'EntityType definition',
      });
      delete envelope.task_id;
      delete envelope.result;
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(result.valid, `Errors: ${result.errors.join(', ')}`);
    });

    it('should reject crew-to-crew on unapproved channel', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.QUERY,
        from: 'Agent-1',
        to: 'Agent-3',  // No direct channel with Agent-3
        ref: 'some question',
      });
      delete envelope.task_id;
      delete envelope.result;
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.equal(result.error_code, ErrorCode.INVALID_CHANNEL);
    });

    it('should reject non-query/answer on direct channel', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.TASK_COMPLETE,
        from: 'Agent-1',
        to: 'Agent-2',
        task_id: 2,
        result: 'done',
      });
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('Only') && e.includes('direct channels')));
    });
  });

  describe('State Transition Validation', () => {
    it('should allow valid transition: IN_PROGRESS → DONE', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.TASK_COMPLETE,
        task_id: 2,  // IN_PROGRESS
        result: 'done',
      });
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(result.valid, `Errors: ${result.errors.join(', ')}`);
    });

    it('should reject invalid transition: QUEUED → DONE', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.TASK_COMPLETE,
        task_id: 3,  // QUEUED
        result: 'done',
      });
      // Agent-2 owns task 3
      envelope.from = 'Agent-2';
      const result = validateMessage(envelope, ctx, 'Agent-2');
      assert.ok(!result.valid);
      assert.equal(result.error_code, ErrorCode.INVALID_TRANSITION);
    });

    it('should reject crew reporting on another agent\'s task', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({
        type: MessageType.TASK_COMPLETE,
        from: 'Agent-2',
        task_id: 2,  // Assigned to Agent-1
        result: 'done',
      });
      const result = validateMessage(envelope, ctx, 'Agent-2');
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('cannot report')));
    });

    it('should reject reporting on non-existent task', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({ task_id: 999 });
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
    });
  });

  describe('Duplicate Detection', () => {
    it('should reject duplicate message ID', () => {
      const ctx = makeContext({ processedIds: new Set(['msg-20260210-014530-agent1-001']) });
      const envelope = makeValidEnvelope();
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.equal(result.error_code, ErrorCode.DUPLICATE_MESSAGE);
    });
  });

  describe('Mission Mismatch', () => {
    it('should reject message targeting wrong mission', () => {
      const ctx = makeContext();
      const envelope = makeValidEnvelope({ mission: 'build-api' });
      const result = validateMessage(envelope, ctx, 'Agent-1');
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('Mission mismatch')));
    });
  });

  describe('Error Response Generation', () => {
    it('should generate clear error message', () => {
      const envelope = makeValidEnvelope();
      delete envelope.result;
      const validationResult = {
        valid: false,
        errors: ["Missing required field 'result' for message type 'task:complete'"],
        error_code: ErrorCode.MISSING_FIELD,
      };

      const response = generateErrorResponse(envelope, validationResult);
      assert.equal(response.envelope.type, MessageType.SYSTEM_ERROR);
      assert.equal(response.envelope.to, 'Agent-1');
      assert.ok(response.body.includes('rejected'));
      assert.ok(response.body.includes('result'));
    });
  });
});

// ============================================================
// DAG ENGINE TESTS
// ============================================================

describe('DAG Engine', () => {

  const sampleDag = {
    nodes: {
      1: { task: 'Analyze chunker', agent: 'Agent-1', size: 'S' },
      2: { task: 'Fix extraction', agent: 'Agent-1', size: 'L' },
      3: { task: 'Update types', agent: 'Agent-2', size: 'S' },
      4: { task: 'Write tests', agent: 'Agent-4', size: 'M' },
      5: { task: 'Wire relations', agent: 'Agent-1', size: 'M' },
      6: { task: 'API endpoints', agent: 'Agent-2', size: 'L' },
      7: { task: 'Frontend hooks', agent: 'Agent-3', size: 'M' },
      8: { task: 'Integration tests', agent: 'Agent-4', size: 'L' },
    },
    edges: {
      2: 1,         // 2 depends on 1
      5: 2,         // 5 depends on 2
      6: 3,         // 6 depends on 3
      7: 6,         // 7 depends on 6
      8: [5, 6, 7], // 8 depends on 5, 6, 7
    },
    resources: {
      'src/types/': { write: [3], read: [6] },
      'src/graph/': { write: [1, 2, 5] },
      'src/api/':   { write: [6], read: [7] },
      'src/ui/':    { write: [7] },
      'tests/':     { write: [4, 8] },
      'port:3000':  { exclusive: [6, 8] },
    },
  };

  const validAgents = new Set(['Agent-1', 'Agent-2', 'Agent-3', 'Agent-4', 'Lead']);

  describe('DAG Parsing', () => {
    it('should parse nodes correctly', () => {
      const dag = parseDag(sampleDag);
      assert.equal(dag.nodes.size, 8);
      assert.equal(dag.nodes.get(1).agent, 'Agent-1');
      assert.equal(dag.nodes.get(7).size, 'M');
    });

    it('should parse edges correctly', () => {
      const dag = parseDag(sampleDag);
      assert.deepEqual(dag.edges.get(2), [1]);
      assert.deepEqual(dag.edges.get(8), [5, 6, 7]);
      assert.deepEqual(dag.edges.get(1), []);  // No dependencies
    });

    it('should parse resources correctly', () => {
      const dag = parseDag(sampleDag);
      const types = dag.resources.get('src/types/');
      assert.deepEqual(types.write, [3]);
      assert.deepEqual(types.read, [6]);
    });
  });

  describe('DAG Validation', () => {
    it('should validate a correct DAG and compute waves', () => {
      const dag = parseDag(sampleDag);
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(result.valid, `Errors: ${result.errors.join(', ')}`);
      assert.ok(result.waves.length > 0);
    });

    it('should detect cycles', () => {
      const cycleDag = parseDag({
        nodes: {
          1: { task: 'A', agent: 'Agent-1', size: 'S' },
          2: { task: 'B', agent: 'Agent-1', size: 'S' },
          3: { task: 'C', agent: 'Agent-1', size: 'S' },
        },
        edges: { 2: 1, 3: 2, 1: 3 },  // 1→2→3→1 cycle
      });
      const result = validateAndComputeWaves(cycleDag, validAgents);
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('Circular dependency')));
    });

    it('should detect unknown agent in task assignment', () => {
      const dag = parseDag({
        nodes: { 1: { task: 'A', agent: 'Agent-99', size: 'S' } },
        edges: {},
      });
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('Agent-99')));
    });

    it('should detect edges referencing non-existent tasks', () => {
      const dag = parseDag({
        nodes: { 1: { task: 'A', agent: 'Agent-1', size: 'S' } },
        edges: { 1: 99 },  // Task 99 doesn't exist
      });
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(!result.valid);
      assert.ok(result.errors.some(e => e.includes('non-existent task 99')));
    });
  });

  describe('Wave Computation', () => {
    it('should compute correct waves for sample DAG', () => {
      const dag = parseDag(sampleDag);
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(result.valid);

      // Wave 1: tasks with no deps and no resource conflicts
      // Tasks 1, 3, 4 have no logical deps
      // But resource conflicts may affect this
      assert.ok(result.waves.length >= 3, `Expected at least 3 waves, got ${result.waves.length}`);

      // Task 8 must be in the last wave (depends on everything)
      const lastWave = result.waves[result.waves.length - 1];
      assert.ok(lastWave.includes(8), 'Task 8 should be in the last wave');

      // Task 1 must be in the first wave (no deps)
      assert.ok(result.waves[0].includes(1), 'Task 1 should be in wave 1');
    });

    it('should compute waves for fully parallel tasks', () => {
      const dag = parseDag({
        nodes: {
          1: { task: 'A', agent: 'Agent-1', size: 'S' },
          2: { task: 'B', agent: 'Agent-2', size: 'S' },
          3: { task: 'C', agent: 'Agent-3', size: 'S' },
        },
        edges: {},
      });
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(result.valid);
      assert.equal(result.waves.length, 1, 'All tasks should be in one wave');
      assert.deepEqual(result.waves[0].sort(), [1, 2, 3]);
    });

    it('should compute waves for fully sequential tasks', () => {
      const dag = parseDag({
        nodes: {
          1: { task: 'A', agent: 'Agent-1', size: 'S' },
          2: { task: 'B', agent: 'Agent-1', size: 'S' },
          3: { task: 'C', agent: 'Agent-1', size: 'S' },
        },
        edges: { 2: 1, 3: 2 },
      });
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(result.valid);
      assert.equal(result.waves.length, 3, 'Sequential tasks = 3 waves');
      assert.deepEqual(result.waves[0], [1]);
      assert.deepEqual(result.waves[1], [2]);
      assert.deepEqual(result.waves[2], [3]);
    });
  });

  describe('Resource Conflict Detection', () => {
    it('should detect write-write conflict and add implicit edge', () => {
      const dag = parseDag({
        nodes: {
          1: { task: 'A', agent: 'Agent-1', size: 'S' },
          2: { task: 'B', agent: 'Agent-2', size: 'S' },
        },
        edges: {},  // Logically independent
        resources: {
          'shared.ts': { write: [1, 2] },  // Both write
        },
      });
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(result.valid);
      // Should be serialized: 2 waves instead of 1
      assert.equal(result.waves.length, 2, 'Write-write conflict should serialize tasks');
      assert.ok(result.implicitEdges.length > 0, 'Should have implicit edge');
    });

    it('should detect read-after-write conflict', () => {
      const dag = parseDag({
        nodes: {
          1: { task: 'Write types', agent: 'Agent-1', size: 'S' },
          2: { task: 'Read types', agent: 'Agent-2', size: 'S' },
        },
        edges: {},  // Logically independent
        resources: {
          'types.ts': { write: [1], read: [2] },
        },
      });
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(result.valid);
      assert.equal(result.waves.length, 2, 'Read-after-write should serialize');
    });

    it('should allow parallel reads', () => {
      const dag = parseDag({
        nodes: {
          1: { task: 'Read A', agent: 'Agent-1', size: 'S' },
          2: { task: 'Read B', agent: 'Agent-2', size: 'S' },
        },
        edges: {},
        resources: {
          'config.ts': { read: [1, 2] },  // Both read — should be fine
        },
      });
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(result.valid);
      assert.equal(result.waves.length, 1, 'Parallel reads should be in one wave');
    });

    it('should serialize exclusive resource access', () => {
      const dag = parseDag({
        nodes: {
          1: { task: 'Run server', agent: 'Agent-1', size: 'S' },
          2: { task: 'Run tests', agent: 'Agent-2', size: 'S' },
        },
        edges: {},
        resources: {
          'port:3000': { exclusive: [1, 2] },
        },
      });
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(result.valid);
      assert.equal(result.waves.length, 2, 'Exclusive access should serialize');
    });
  });

  describe('Critical Path', () => {
    it('should compute critical path', () => {
      const dag = parseDag(sampleDag);
      const result = validateAndComputeWaves(dag, validAgents);
      assert.ok(result.valid);
      assert.ok(result.criticalPath.length > 0);
      // Task 8 must be on the critical path (it's the final convergence point)
      assert.ok(result.criticalPath.includes(8), 'Task 8 should be on critical path');
    });
  });

  describe('Task Readiness Check', () => {
    it('should report task ready when all deps done', () => {
      const dag = parseDag({
        nodes: {
          1: { task: 'A', agent: 'Agent-1', size: 'S' },
          2: { task: 'B', agent: 'Agent-1', size: 'S' },
        },
        edges: { 2: 1 },
        resources: {},
      });
      const taskStates = new Map([[1, TaskState.DONE], [2, TaskState.QUEUED]]);
      const running = new Set();
      const result = isTaskReady(2, dag, taskStates, running);
      assert.ok(result.ready);
    });

    it('should report task not ready when dep not done', () => {
      const dag = parseDag({
        nodes: {
          1: { task: 'A', agent: 'Agent-1', size: 'S' },
          2: { task: 'B', agent: 'Agent-1', size: 'S' },
        },
        edges: { 2: 1 },
        resources: {},
      });
      const taskStates = new Map([[1, TaskState.IN_PROGRESS], [2, TaskState.QUEUED]]);
      const running = new Set([1]);
      const result = isTaskReady(2, dag, taskStates, running);
      assert.ok(!result.ready);
      assert.ok(result.reason.includes('task 1'));
    });

    it('should block on resource conflict with running task', () => {
      const dag = parseDag({
        nodes: {
          1: { task: 'A', agent: 'Agent-1', size: 'S' },
          2: { task: 'B', agent: 'Agent-2', size: 'S' },
        },
        edges: {},
        resources: {
          'shared.ts': { write: [1, 2] },
        },
      });
      const taskStates = new Map([[1, TaskState.IN_PROGRESS], [2, TaskState.QUEUED]]);
      const running = new Set([1]);
      const result = isTaskReady(2, dag, taskStates, running);
      assert.ok(!result.ready);
      assert.ok(result.reason.includes('Resource conflict'));
    });
  });
});

// ============================================================
// STATE MACHINE TESTS
// ============================================================

describe('State Machine', () => {
  let mission;
  let dag;

  beforeEach(() => {
    const dagDef = parseDag({
      nodes: {
        1: { task: 'Task A', agent: 'Agent-1', size: 'S' },
        2: { task: 'Task B', agent: 'Agent-2', size: 'M' },
        3: { task: 'Task C', agent: 'Agent-1', size: 'L' },
      },
      edges: { 3: [1, 2] },
      resources: {},
    });
    dag = dagDef;

    mission = createMission(
      'test-mission',
      'Test Mission',
      'Test objective',
      ['Criterion 1'],
      dagDef.nodes
    );
    deployMission(mission);

    // Set up task states for testing
    mission.tasks.get(1).state = TaskState.IN_PROGRESS;
    mission.tasks.get(1).agent = 'Agent-1';
    mission.tasks.get(2).state = TaskState.IN_PROGRESS;
    mission.tasks.get(2).agent = 'Agent-2';
  });

  it('should process task:complete and update state', () => {
    const envelope = {
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-1',
      task_id: 1,
      result: 'Finished task A',
      timestamp: new Date().toISOString(),
    };

    const transitions = processMessage(envelope, 'Details', mission, dag);

    assert.equal(mission.tasks.get(1).state, TaskState.DONE);
    assert.equal(mission.tasks.get(1).percent, 100);
    assert.ok(transitions.some(t => t.type === 'task_state_change'));
    assert.ok(transitions.some(t => t.type === 'feed_entry'));
  });

  it('should signal ready tasks when dependency is met', () => {
    // Complete both tasks 1 and 2 — task 3 should become ready
    mission.tasks.get(1).state = TaskState.DONE;

    const envelope = {
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-2',
      task_id: 2,
      result: 'Finished task B',
      timestamp: new Date().toISOString(),
    };

    const transitions = processMessage(envelope, '', mission, dag);

    const dispatch = transitions.find(t => t.type === 'dispatch_ready');
    assert.ok(dispatch, 'Should signal dispatch_ready');
    assert.ok(dispatch.ready_tasks.includes(3), 'Task 3 should be ready');
  });

  it('should mark downstream tasks as blocked on failure', () => {
    const envelope = {
      type: MessageType.TASK_FAILED,
      from: 'Agent-1',
      task_id: 1,
      reason: 'Compilation error',
      timestamp: new Date().toISOString(),
    };

    const transitions = processMessage(envelope, '', mission, dag);

    assert.equal(mission.tasks.get(1).state, TaskState.FAILED);
    assert.equal(mission.tasks.get(3).state, TaskState.BLOCKED);
    assert.ok(mission.tasks.get(3).blocked_by.includes('task 1'));
  });

  it('should detect mission completion', () => {
    mission.tasks.get(1).state = TaskState.DONE;
    mission.tasks.get(2).state = TaskState.DONE;
    mission.tasks.get(3).state = TaskState.IN_PROGRESS;
    mission.tasks.get(3).agent = 'Agent-1';

    const envelope = {
      type: MessageType.TASK_COMPLETE,
      from: 'Agent-1',
      task_id: 3,
      result: 'All done',
      timestamp: new Date().toISOString(),
    };

    const transitions = processMessage(envelope, '', mission, dag);

    assert.equal(mission.state, MissionState.COMPLETED);
    assert.ok(transitions.some(t => t.type === 'mission_state_change'));
  });

  it('should compute progress correctly', () => {
    mission.tasks.get(1).percent = 100;
    mission.tasks.get(2).percent = 50;
    mission.tasks.get(3).percent = 0;

    const progress = computeProgress(mission);
    assert.equal(progress, 50);  // (100 + 50 + 0) / 3 = 50
  });

  it('should generate mission summary', () => {
    mission.tasks.get(1).state = TaskState.DONE;
    mission.tasks.get(1).percent = 100;
    mission.tasks.get(2).state = TaskState.IN_PROGRESS;
    mission.tasks.get(2).percent = 50;
    mission.tasks.get(3).state = TaskState.QUEUED;

    const summary = getMissionSummary(mission);
    assert.equal(summary.total_tasks, 3);
    assert.equal(summary.done, 1);
    assert.equal(summary.in_progress, 1);
    assert.equal(summary.queued, 1);
  });

  it('should add feed entries for every message', () => {
    const initialFeedLength = mission.feed.length;

    const envelope = {
      type: MessageType.TASK_PROGRESS,
      from: 'Agent-1',
      task_id: 1,
      percent: 50,
      timestamp: new Date().toISOString(),
    };

    processMessage(envelope, 'Halfway there', mission, dag);

    assert.equal(mission.feed.length, initialFeedLength + 1);
    assert.ok(mission.feed[mission.feed.length - 1].event.includes('task:progress'));
  });
});
