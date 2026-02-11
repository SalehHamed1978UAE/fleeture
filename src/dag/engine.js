/**
 * Agent Bus v2 — DAG Engine
 * 
 * Parses the DAG section of MISSION.md, validates it for cycles
 * and conflicts, and computes execution waves (which tasks can
 * run in parallel safely).
 * 
 * Two graphs:
 * 1. Task DAG — logical dependencies between tasks
 * 2. Resource Map — file/port/service conflicts
 * 
 * Combined, they produce the true execution schedule.
 */

import { TaskState } from '../types/schema.js';

/**
 * @typedef {Object} DagNode
 * @property {number} id
 * @property {string} task - Task description
 * @property {string} agent - Assigned agent
 * @property {string} size - S, M, L, XL
 */

/**
 * @typedef {Object} ResourceEntry
 * @property {number[]} [write] - Tasks that write to this resource
 * @property {number[]} [read] - Tasks that read from this resource
 * @property {number[]} [exclusive] - Tasks that need exclusive access
 */

/**
 * @typedef {Object} DagDefinition
 * @property {Map<number, DagNode>} nodes
 * @property {Map<number, number[]>} edges - task_id → [dependency_ids]
 * @property {Map<string, ResourceEntry>} resources
 */

/**
 * @typedef {Object} DagValidationResult
 * @property {boolean} valid
 * @property {string[]} errors
 * @property {number[][]} [waves] - Execution waves (only if valid)
 * @property {number[]} [criticalPath] - Longest dependency chain
 * @property {Array<{from: number, to: number, resource: string}>} [implicitEdges]
 */

/**
 * Parse a DAG definition object (already extracted from MISSION.md YAML).
 * 
 * @param {Object} dagDef - Raw DAG definition
 * @param {Object} dagDef.nodes - { id: { task, agent, size } }
 * @param {Object} dagDef.edges - { "target -> source" or "target -> [sources]" }
 * @param {Object} [dagDef.resources] - { path: { write: [], read: [], exclusive: [] } }
 * @returns {DagDefinition}
 */
export function parseDag(dagDef) {
  const nodes = new Map();
  const edges = new Map();  // task_id → [task_ids it depends on]
  const resources = new Map();

  // Parse nodes
  if (dagDef.nodes) {
    for (const [id, info] of Object.entries(dagDef.nodes)) {
      const numId = Number(id);
      nodes.set(numId, { id: numId, ...info });
      edges.set(numId, []);  // Initialize with empty deps
    }
  }

  // Parse edges: "2 -> 1" means task 2 depends on task 1
  if (dagDef.edges) {
    for (const [target, deps] of Object.entries(dagDef.edges)) {
      const targetId = Number(target);
      const depList = Array.isArray(deps) ? deps.map(Number) : [Number(deps)];
      edges.set(targetId, depList);
    }
  }

  // Parse resources
  if (dagDef.resources) {
    for (const [path, entry] of Object.entries(dagDef.resources)) {
      resources.set(path, {
        write: (entry.write || []).map(Number),
        read: (entry.read || []).map(Number),
        exclusive: (entry.exclusive || []).map(Number),
      });
    }
  }

  return { nodes, edges, resources };
}

/**
 * Validate a DAG and compute execution waves.
 * 
 * @param {DagDefinition} dag
 * @param {Set<string>} validAgents - Known agent names
 * @returns {DagValidationResult}
 */
export function validateAndComputeWaves(dag, validAgents) {
  const errors = [];

  // 1. Check all edge references point to existing nodes
  for (const [taskId, deps] of dag.edges) {
    if (!dag.nodes.has(taskId)) {
      errors.push(`Edge references non-existent task: ${taskId}`);
    }
    for (const dep of deps) {
      if (!dag.nodes.has(dep)) {
        errors.push(`Task ${taskId} depends on non-existent task ${dep}`);
      }
    }
  }

  // 2. Check all resource references point to existing tasks
  for (const [path, entry] of dag.resources) {
    for (const taskId of [...entry.write, ...entry.read, ...entry.exclusive]) {
      if (!dag.nodes.has(taskId)) {
        errors.push(`Resource '${path}' references non-existent task ${taskId}`);
      }
    }
  }

  // 3. Check agent assignments are valid
  for (const [id, node] of dag.nodes) {
    if (!validAgents.has(node.agent)) {
      errors.push(`Task ${id} assigned to unknown agent '${node.agent}'`);
    }
  }

  // 4. Cycle detection (Kahn's algorithm)
  const cycleResult = detectCycles(dag);
  if (cycleResult.hasCycle) {
    errors.push(`Circular dependency detected involving tasks: ${cycleResult.cycleNodes.join(', ')}`);
    return { valid: false, errors };
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  // 5. Compute implicit edges from resource conflicts
  const implicitEdges = computeResourceEdges(dag);

  // 6. Merge explicit + implicit edges into a combined graph
  const combinedEdges = new Map();
  for (const [taskId, deps] of dag.edges) {
    combinedEdges.set(taskId, [...deps]);
  }
  for (const edge of implicitEdges) {
    // edge.to depends on edge.from (edge.to must wait for edge.from)
    const existing = combinedEdges.get(edge.to) || [];
    if (!existing.includes(edge.from)) {
      existing.push(edge.from);
      combinedEdges.set(edge.to, existing);
    }
  }

  // 7. Re-check for cycles with combined edges
  const combinedDag = { ...dag, edges: combinedEdges };
  const combinedCycleResult = detectCycles(combinedDag);
  if (combinedCycleResult.hasCycle) {
    errors.push(
      `Resource constraints create circular dependency involving tasks: ` +
      `${combinedCycleResult.cycleNodes.join(', ')}. Review resource assignments.`
    );
    return { valid: false, errors };
  }

  // 8. Compute execution waves via topological layers
  const waves = computeWaves(combinedEdges, dag.nodes);

  // 9. Compute critical path
  const criticalPath = computeCriticalPath(combinedEdges, dag.nodes);

  return {
    valid: true,
    errors: [],
    waves,
    criticalPath,
    implicitEdges,
  };
}

/**
 * Detect cycles using Kahn's algorithm.
 * Returns { hasCycle, topologicalOrder, cycleNodes }
 */
function detectCycles(dag) {
  const inDegree = new Map();
  const adjacency = new Map();  // Forward edges: dependency → [dependents]

  // Initialize
  for (const id of dag.nodes.keys()) {
    inDegree.set(id, 0);
    adjacency.set(id, []);
  }

  // Build in-degree and forward adjacency
  for (const [taskId, deps] of dag.edges) {
    inDegree.set(taskId, (inDegree.get(taskId) || 0));
    for (const dep of deps) {
      inDegree.set(taskId, inDegree.get(taskId) + 1);
      const adj = adjacency.get(dep) || [];
      adj.push(taskId);
      adjacency.set(dep, adj);
    }
  }

  // Process nodes with in-degree 0
  const queue = [];
  for (const [id, degree] of inDegree) {
    if (degree === 0) queue.push(id);
  }

  const order = [];
  while (queue.length > 0) {
    const node = queue.shift();
    order.push(node);

    for (const dependent of (adjacency.get(node) || [])) {
      const newDegree = inDegree.get(dependent) - 1;
      inDegree.set(dependent, newDegree);
      if (newDegree === 0) queue.push(dependent);
    }
  }

  if (order.length !== dag.nodes.size) {
    // Cycle exists — nodes not in order are in cycles
    const cycleNodes = [];
    for (const id of dag.nodes.keys()) {
      if (!order.includes(id)) cycleNodes.push(id);
    }
    return { hasCycle: true, topologicalOrder: order, cycleNodes };
  }

  return { hasCycle: false, topologicalOrder: order, cycleNodes: [] };
}

/**
 * Compute implicit edges from resource conflicts.
 * 
 * Rules:
 * - Two writers on same resource → serialize (later one waits)
 * - Writer + reader on same resource → reader waits for writer
 * - Two exclusive tasks on same resource → serialize
 * 
 * "Later" is determined by task ID (lower ID goes first when no
 * other ordering exists). This is a tiebreaker, not a preference.
 */
function computeResourceEdges(dag) {
  const implicitEdges = [];

  for (const [path, entry] of dag.resources) {
    const writers = entry.write || [];
    const readers = entry.read || [];
    const exclusives = entry.exclusive || [];

    // Write-write conflicts: serialize all writers
    for (let i = 0; i < writers.length; i++) {
      for (let j = i + 1; j < writers.length; j++) {
        const a = writers[i], b = writers[j];
        // Only add if not already ordered by DAG
        if (!isOrdered(dag, a, b) && !isOrdered(dag, b, a)) {
          // Lower ID goes first (arbitrary but deterministic)
          const [first, second] = a < b ? [a, b] : [b, a];
          implicitEdges.push({ from: first, to: second, resource: path, reason: 'write-write' });
        }
      }
    }

    // Read-after-write: readers wait for writers
    for (const writer of writers) {
      for (const reader of readers) {
        if (writer !== reader && !isOrdered(dag, writer, reader) && !isOrdered(dag, reader, writer)) {
          implicitEdges.push({ from: writer, to: reader, resource: path, reason: 'read-after-write' });
        }
      }
    }

    // Exclusive conflicts: serialize all exclusive users
    for (let i = 0; i < exclusives.length; i++) {
      for (let j = i + 1; j < exclusives.length; j++) {
        const a = exclusives[i], b = exclusives[j];
        if (!isOrdered(dag, a, b) && !isOrdered(dag, b, a)) {
          const [first, second] = a < b ? [a, b] : [b, a];
          implicitEdges.push({ from: first, to: second, resource: path, reason: 'exclusive' });
        }
      }
    }
  }

  return implicitEdges;
}

/**
 * Check if task `a` is ordered before task `b` in the DAG
 * (i.e., b depends on a, directly or transitively).
 */
function isOrdered(dag, a, b) {
  // BFS from b backwards through dependencies to see if we reach a
  const visited = new Set();
  const queue = [b];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === a) return true;
    if (visited.has(current)) continue;
    visited.add(current);

    const deps = dag.edges.get(current) || [];
    for (const dep of deps) {
      if (!visited.has(dep)) queue.push(dep);
    }
  }

  return false;
}

/**
 * Compute execution waves from the combined edge graph.
 * Each wave is a set of tasks that can run in parallel.
 * 
 * @param {Map<number, number[]>} edges
 * @param {Map<number, DagNode>} nodes
 * @returns {number[][]}
 */
function computeWaves(edges, nodes) {
  const inDegree = new Map();

  // Initialize
  for (const id of nodes.keys()) {
    inDegree.set(id, 0);
  }

  // Calculate in-degrees
  for (const [taskId, deps] of edges) {
    for (const dep of deps) {
      // dep → taskId means taskId depends on dep
      inDegree.set(taskId, (inDegree.get(taskId) || 0) + 1);
    }
    // Re-count: we may have double-counted. Recalculate properly.
  }

  // Recalculate cleanly
  for (const id of nodes.keys()) {
    inDegree.set(id, 0);
  }
  for (const [taskId, deps] of edges) {
    inDegree.set(taskId, deps.length);
  }

  const waves = [];
  const remaining = new Set(nodes.keys());

  while (remaining.size > 0) {
    // Find all nodes with in-degree 0 (among remaining)
    const wave = [];
    for (const id of remaining) {
      if (inDegree.get(id) === 0) {
        wave.push(id);
      }
    }

    if (wave.length === 0) {
      // This shouldn't happen if cycle detection passed, but safety net
      break;
    }

    // Sort wave for deterministic output
    wave.sort((a, b) => a - b);
    waves.push(wave);

    // Remove wave nodes and update in-degrees
    for (const id of wave) {
      remaining.delete(id);
      // For every remaining task that depends on this one, decrement in-degree
      for (const [taskId, deps] of edges) {
        if (remaining.has(taskId) && deps.includes(id)) {
          inDegree.set(taskId, inDegree.get(taskId) - 1);
        }
      }
    }
  }

  return waves;
}

/**
 * Compute the critical path — longest chain through the DAG.
 * Uses size estimates: S=5, M=10, L=20, XL=40 (minutes)
 * 
 * @param {Map<number, number[]>} edges
 * @param {Map<number, DagNode>} nodes
 * @returns {number[]} Task IDs on the critical path
 */
function computeCriticalPath(edges, nodes) {
  const SIZE_WEIGHTS = { S: 5, M: 10, L: 20, XL: 40 };

  // Compute longest path to each node
  const dist = new Map();    // task_id → longest distance to this node
  const prev = new Map();    // task_id → previous node on longest path

  // Topological order first
  const topoOrder = topologicalSort(edges, nodes);

  for (const id of nodes.keys()) {
    dist.set(id, 0);
    prev.set(id, null);
  }

  for (const id of topoOrder) {
    const node = nodes.get(id);
    const weight = SIZE_WEIGHTS[node.size] || 10;
    const currentDist = dist.get(id) + weight;

    // Update all dependents
    for (const [taskId, deps] of edges) {
      if (deps.includes(id) && currentDist > dist.get(taskId)) {
        dist.set(taskId, currentDist);
        prev.set(taskId, id);
      }
    }
  }

  // Find the end node (highest distance)
  let endNode = null;
  let maxDist = -1;
  for (const [id, d] of dist) {
    const node = nodes.get(id);
    const totalDist = d + (SIZE_WEIGHTS[node.size] || 10);
    if (totalDist > maxDist) {
      maxDist = totalDist;
      endNode = id;
    }
  }

  // Trace back
  const path = [];
  let current = endNode;
  while (current !== null) {
    path.unshift(current);
    current = prev.get(current);
  }

  return path;
}

/**
 * Simple topological sort helper.
 */
function topologicalSort(edges, nodes) {
  const inDegree = new Map();
  for (const id of nodes.keys()) inDegree.set(id, 0);
  for (const [taskId, deps] of edges) {
    inDegree.set(taskId, deps.length);
  }

  const queue = [];
  for (const [id, d] of inDegree) {
    if (d === 0) queue.push(id);
  }

  const order = [];
  while (queue.length > 0) {
    const id = queue.shift();
    order.push(id);
    for (const [taskId, deps] of edges) {
      if (deps.includes(id)) {
        inDegree.set(taskId, inDegree.get(taskId) - 1);
        if (inDegree.get(taskId) === 0) queue.push(taskId);
      }
    }
  }

  return order;
}

/**
 * Check if a task is ready to be dispatched.
 * 
 * @param {number} taskId
 * @param {DagDefinition} dag - The full DAG with combined edges
 * @param {Map<number, string>} taskStates - Current task_id → TaskState
 * @param {Set<number>} runningTasks - Currently executing task IDs
 * @returns {{ ready: boolean, reason?: string }}
 */
export function isTaskReady(taskId, dag, taskStates, runningTasks) {
  // All predecessors must be DONE
  const deps = dag.edges.get(taskId) || [];
  for (const dep of deps) {
    const state = taskStates.get(dep);
    if (state !== TaskState.DONE) {
      return {
        ready: false,
        reason: `Waiting on task ${dep} (currently ${state})`,
      };
    }
  }

  // Check resource conflicts with running tasks
  for (const [path, entry] of dag.resources) {
    const allForResource = [
      ...entry.write,
      ...entry.read,
      ...entry.exclusive,
    ];

    if (!allForResource.includes(taskId)) continue;

    const taskWrites = entry.write.includes(taskId);
    const taskExclusive = entry.exclusive.includes(taskId);

    for (const runningId of runningTasks) {
      if (!allForResource.includes(runningId)) continue;

      const runningWrites = entry.write.includes(runningId);
      const runningExclusive = entry.exclusive.includes(runningId);

      // Write-write conflict
      if (taskWrites && runningWrites) {
        return {
          ready: false,
          reason: `Resource conflict on '${path}': task ${runningId} is also writing`,
        };
      }

      // Read-write conflict
      if (taskWrites && entry.read.includes(runningId)) {
        return {
          ready: false,
          reason: `Resource conflict on '${path}': task ${runningId} is reading`,
        };
      }
      if (entry.read.includes(taskId) && runningWrites) {
        return {
          ready: false,
          reason: `Resource conflict on '${path}': task ${runningId} is writing`,
        };
      }

      // Exclusive conflict
      if (taskExclusive || runningExclusive) {
        return {
          ready: false,
          reason: `Resource conflict on '${path}': task ${runningId} has exclusive access`,
        };
      }
    }
  }

  return { ready: true };
}
