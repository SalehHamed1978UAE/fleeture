/**
 * Agent Bus v2 — Harness Coordinator
 * 
 * The main runtime loop. Watches agent outboxes for new messages,
 * runs them through the validation pipeline, routes to inboxes,
 * updates mission state, and notifies the UI.
 * 
 * This is the central nervous system. All code, no AI.
 */

import { watch } from 'node:fs';
import { readdir, readFile, writeFile, rename, mkdir, unlink } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { EventEmitter } from 'node:events';

import { parseMessage, serializeMessage } from './parser.js';
import { validateMessage, generateErrorResponse } from './validator.js';
import { processMessage, getMissionSummary } from './state-machine.js';
import { MessageType, TaskState } from '../types/schema.js';

/**
 * @typedef {Object} HarnessConfig
 * @property {string} baseDir - Root directory (e.g., ~/agent-bus)
 * @property {string} projectSlug - Active project name
 * @property {import('./state-machine.js').MissionRecord} mission - Active mission
 * @property {import('../dag/engine.js').DagDefinition} dag - Active DAG
 * @property {import('./validator.js').ValidationContext} validationContext
 * @property {number} [pollInterval=500] - Outbox poll interval in ms
 */

export class Harness extends EventEmitter {
  /** @param {HarnessConfig} config */
  constructor(config) {
    super();
    this.config = config;
    this.baseDir = config.baseDir;
    this.outboxDir = join(config.baseDir, 'outbox');
    this.inboxDir = join(config.baseDir, 'inbox');
    this.rejectedDir = join(config.baseDir, 'rejected');
    this.feedPath = join(config.baseDir, 'projects', config.projectSlug, 'active', 'FEED.md');

    this.mission = config.mission;
    this.dag = config.dag;
    this.ctx = config.validationContext;
    this.pollInterval = config.pollInterval || 500;

    this._running = false;
    this._watchers = [];
    this._processedFiles = new Set();
  }

  /**
   * Initialize directory structure and start watching.
   */
  async start() {
    // Ensure directories exist
    const agents = [...this.ctx.validAgents].filter(a => a !== 'System');
    for (const agent of agents) {
      await mkdir(join(this.outboxDir, agent), { recursive: true });
      await mkdir(join(this.inboxDir, agent), { recursive: true });
    }
    await mkdir(this.rejectedDir, { recursive: true });

    this._running = true;
    this.emit('started');

    // Start polling outboxes
    this._pollLoop();
  }

  /**
   * Stop watching and clean up.
   */
  async stop() {
    this._running = false;
    for (const watcher of this._watchers) {
      watcher.close();
    }
    this._watchers = [];
    this.emit('stopped');
  }

  /**
   * Main polling loop — checks all outboxes for new messages.
   */
  async _pollLoop() {
    while (this._running) {
      try {
        await this._scanOutboxes();
      } catch (err) {
        this.emit('error', err);
      }
      await sleep(this.pollInterval);
    }
  }

  /**
   * Scan all agent outboxes for new message files.
   */
  async _scanOutboxes() {
    const agents = [...this.ctx.validAgents].filter(a => a !== 'System');

    for (const agent of agents) {
      const outboxPath = join(this.outboxDir, agent);
      let files;
      try {
        files = await readdir(outboxPath);
      } catch {
        continue;  // Directory might not exist yet
      }

      // Process .md files only, sorted by name (timestamp-based IDs ensure order)
      const mdFiles = files.filter(f => f.endsWith('.md')).sort();

      for (const file of mdFiles) {
        const filePath = join(outboxPath, file);
        const fileKey = `${agent}/${file}`;

        if (this._processedFiles.has(fileKey)) continue;

        try {
          await this._processOutboxMessage(filePath, agent);
          this._processedFiles.add(fileKey);
        } catch (err) {
          this.emit('error', { agent, file, error: err.message });
        }
      }
    }
  }

  /**
   * Process a single message file from an agent's outbox.
   */
  async _processOutboxMessage(filePath, outboxOwner) {
    // 1. Read the file
    const raw = await readFile(filePath, 'utf-8');

    // 2. Parse
    const parsed = parseMessage(raw);
    if (parsed.error) {
      await this._rejectMessage(filePath, outboxOwner, [{
        valid: false,
        errors: [parsed.error],
        error_code: 'PARSE_ERROR',
      }], { from: outboxOwner, id: basename(filePath) });
      return;
    }

    const { envelope, body } = parsed;

    // 3. Validate
    const result = validateMessage(envelope, this.ctx, outboxOwner);

    if (!result.valid) {
      await this._rejectMessage(filePath, outboxOwner, result, envelope);
      return;
    }

    // 4. Mark as processed (dedup)
    this.ctx.processedIds.add(envelope.id);

    // 5. Route to recipient(s)
    if (envelope.to === 'All') {
      // Broadcast: deliver to all crew inboxes
      const crew = [...this.ctx.agentRoles.entries()]
        .filter(([_, role]) => role === 'Crew')
        .map(([name]) => name);
      for (const agent of crew) {
        await this._deliverToInbox(envelope, body, agent);
      }
    } else {
      await this._deliverToInbox(envelope, body, envelope.to);
    }

    // 6. Update mission state
    const transitions = processMessage(envelope, body, this.mission, this.dag);

    // 7. Log to FEED
    for (const t of transitions) {
      if (t.type === 'feed_entry') {
        await this._appendToFeed(t.feed_entry);
      }
    }

    // 8. Handle dispatch-ready tasks
    for (const t of transitions) {
      if (t.type === 'dispatch_ready') {
        this.emit('tasks_ready', t.ready_tasks);
      }
    }

    // 9. Handle mission completion
    for (const t of transitions) {
      if (t.type === 'mission_state_change') {
        this.emit('mission_state_change', t);
      }
    }

    // 10. Push UI update
    this.emit('state_update', getMissionSummary(this.mission));

    // 11. Remove from outbox (processed successfully)
    await unlink(filePath);

    this.emit('message_processed', {
      id: envelope.id,
      type: envelope.type,
      from: envelope.from,
      to: envelope.to,
    });
  }

  /**
   * Deliver a message to an agent's inbox.
   */
  async _deliverToInbox(envelope, body, recipient) {
    const inboxPath = join(this.inboxDir, recipient);
    await mkdir(inboxPath, { recursive: true });

    const fileName = `${envelope.id}.md`;
    const content = serializeMessage(envelope, body);
    await writeFile(join(inboxPath, fileName), content, 'utf-8');

    this.emit('message_delivered', { to: recipient, id: envelope.id });
  }

  /**
   * Handle a rejected message: move to rejected/, send error to sender.
   */
  async _rejectMessage(filePath, sender, validationResult, envelope) {
    // Move original to rejected/
    const rejectedPath = join(this.rejectedDir, `${Date.now()}-${basename(filePath)}`);
    try {
      const content = await readFile(filePath, 'utf-8');
      await writeFile(rejectedPath, content, 'utf-8');
      await unlink(filePath);
    } catch {
      // Best effort — file might already be gone
    }

    // Generate and deliver error response to sender's inbox
    const errorResponse = generateErrorResponse(envelope, validationResult);
    await this._deliverToInbox(errorResponse.envelope, errorResponse.body, sender);

    this.emit('message_rejected', {
      from: sender,
      id: envelope.id || 'unknown',
      errors: validationResult.errors,
    });
  }

  /**
   * Append a feed entry to FEED.md.
   */
  async _appendToFeed(entry) {
    const line = `- ${entry.timestamp} | ${entry.agent} | ${entry.event} | ${entry.status} | ${entry.message}\n`;
    try {
      const existing = await readFile(this.feedPath, 'utf-8').catch(() => '# Mission Feed\n\n');
      await writeFile(this.feedPath, existing + line, 'utf-8');
    } catch (err) {
      this.emit('error', { context: 'feed_write', error: err.message });
    }
  }

  /**
   * Dispatch a task to a crew member by writing to their inbox.
   * Called by the Lead (or auto-dispatcher for routine cases).
   */
  async dispatchTask(taskId, instructions) {
    const task = this.mission.tasks.get(taskId);
    if (!task) throw new Error(`Task ${taskId} not found`);

    const envelope = {
      id: `sys-dispatch-${Date.now()}-${taskId}`,
      type: MessageType.TASK_ASSIGN,
      from: 'Lead',
      to: task.agent,
      timestamp: new Date().toISOString(),
      mission: this.mission.slug,
      task_id: taskId,
      priority: 'normal',
    };

    // Update task state
    task.state = TaskState.ASSIGNED;

    await this._deliverToInbox(envelope, instructions, task.agent);

    this.emit('task_dispatched', { task_id: taskId, agent: task.agent });
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
