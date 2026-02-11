/**
 * Fleeture — Inbox Watcher
 *
 * Watches all agent inbox directories for new message files.
 * When a new message arrives, queues a trigger for that agent.
 *
 * This is the nervous system. Without this, agents don't get
 * notified when they receive messages.
 */

import { watch } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';

/**
 * @typedef {Object} InboxWatcherConfig
 * @property {string} baseDir - Root directory (e.g., ~/agent-bus-v2)
 * @property {string[]} agents - List of agent names to watch
 * @property {number} [batchDelay=500] - ms to wait before batching triggers
 */

export class InboxWatcher extends EventEmitter {
  /** @param {InboxWatcherConfig} config */
  constructor(config) {
    super();
    this.baseDir = config.baseDir;
    this.agents = config.agents;
    this.batchDelay = config.batchDelay || 500;
    this.inboxDir = join(config.baseDir, 'inbox');

    /** @type {Map<string, Set<string>>} - agent → pending message filenames */
    this.pending = new Map();

    /** @type {Map<string, NodeJS.Timeout>} - agent → batch timer */
    this.timers = new Map();

    /** @type {Set<string>} - files already processed (dedup) */
    this.processed = new Set();

    this._watchers = [];
    this._running = false;
  }

  /**
   * Start watching all agent inboxes.
   */
  async start() {
    this._running = true;

    for (const agent of this.agents) {
      const inboxPath = join(this.inboxDir, agent);
      this.pending.set(agent, new Set());

      // Initial scan for existing files
      try {
        const files = await readdir(inboxPath);
        for (const file of files) {
          if (file.endsWith('.md') && !this.processed.has(file)) {
            this._queueTrigger(agent, file);
          }
        }
      } catch (err) {
        if (err.code !== 'ENOENT') {
          this.emit('error', new Error(`Failed to scan inbox for ${agent}: ${err.message}`));
        }
      }

      // Watch for new files
      const watcher = watch(inboxPath, { persistent: true }, (eventType, filename) => {
        if (!this._running) return;
        if (!filename || !filename.endsWith('.md')) return;
        if (this.processed.has(filename)) return;

        if (eventType === 'rename' || eventType === 'change') {
          this._queueTrigger(agent, filename);
        }
      });

      watcher.on('error', (err) => {
        this.emit('error', new Error(`Watcher error for ${agent}: ${err.message}`));
      });

      this._watchers.push({ agent, watcher });
    }

    this.emit('started', { agents: this.agents.length });
  }

  /**
   * Stop all watchers.
   */
  async stop() {
    this._running = false;

    // Clear all pending timers
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();

    // Close all watchers
    for (const { watcher } of this._watchers) {
      watcher.close();
    }
    this._watchers = [];

    this.emit('stopped');
  }

  /**
   * Queue a trigger for an agent. Batches multiple messages within batchDelay.
   */
  _queueTrigger(agent, filename) {
    const pending = this.pending.get(agent);
    if (!pending) return;

    pending.add(filename);
    this.processed.add(filename);

    // Clear existing timer
    if (this.timers.has(agent)) {
      clearTimeout(this.timers.get(agent));
    }

    // Set new timer
    const timer = setTimeout(() => {
      this._flushTrigger(agent);
    }, this.batchDelay);

    this.timers.set(agent, timer);
  }

  /**
   * Flush pending triggers for an agent.
   */
  _flushTrigger(agent) {
    const pending = this.pending.get(agent);
    if (!pending || pending.size === 0) return;

    const messages = Array.from(pending);
    pending.clear();
    this.timers.delete(agent);

    this.emit('trigger', { agent, messages, count: messages.length });
  }

  /**
   * Manually mark a file as processed (for testing).
   */
  markProcessed(filename) {
    this.processed.add(filename);
  }
}
