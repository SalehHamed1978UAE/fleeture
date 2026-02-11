/**
 * Fleeture — Main Daemon
 *
 * The nervous system. Watches inboxes, triggers agents, monitors health.
 * This makes the system autonomous.
 */

import { join } from 'node:path';
import { appendFile } from 'node:fs/promises';
import { InboxWatcher } from './inbox-watcher.js';
import { TmuxTrigger } from './tmux-trigger.js';
import { AgentHealthMonitor } from './agent-health.js';

/**
 * @typedef {Object} DaemonConfig
 * @property {string} baseDir - Root directory (~/agent-bus-v2)
 * @property {string} projectSlug - Active project
 * @property {string} sessionName - tmux session name
 * @property {string[]} agents - Agent names
 * @property {Map<string, number>} agentPanes - agent name → pane index
 */

export class Daemon {
  /** @param {DaemonConfig} config */
  constructor(config) {
    this.baseDir = config.baseDir;
    this.projectSlug = config.projectSlug;
    this.sessionName = config.sessionName;
    this.agents = config.agents;
    this.agentPanes = config.agentPanes;

    this.feedPath = join(
      this.baseDir,
      'projects',
      this.projectSlug,
      'active',
      'FEED.md'
    );

    // Create components
    this.watcher = new InboxWatcher({
      baseDir: this.baseDir,
      agents: this.agents,
      batchDelay: 500,
    });

    this.trigger = new TmuxTrigger({
      sessionName: this.sessionName,
      agentPanes: this.agentPanes,
      maxQueueSize: 50,
    });

    this.health = new AgentHealthMonitor({
      sessionName: this.sessionName,
      agentPanes: this.agentPanes,
      checkInterval: 10000,
    });

    this._setupEventHandlers();
  }

  /**
   * Wire up event handlers.
   */
  _setupEventHandlers() {
    // When watcher detects new messages → trigger agent
    this.watcher.on('trigger', ({ agent, messages, count }) => {
      this.trigger.trigger(agent, messages);
      this._logFeed(`Daemon triggered ${agent} with ${count} message(s)`);
    });

    // When trigger succeeds
    this.trigger.on('triggered', ({ agent, messages, count }) => {
      this._logFeed(`${agent} triggered: ${count} message(s)`);
    });

    // When trigger gets queued (agent busy)
    this.trigger.on('queued', ({ agent, count }) => {
      this._logFeed(`${agent} busy, queued ${count} message(s)`);
    });

    // When agent dies
    this.health.on('agent_died', ({ agent, target }) => {
      this._logFeed(`ALERT: ${agent} pane died (${target})`);
    });

    // When agent recovers
    this.health.on('agent_recovered', ({ agent, target }) => {
      this._logFeed(`${agent} pane recovered (${target})`);
    });

    // Errors
    this.watcher.on('error', (err) => this._logError('Watcher', err));
    this.trigger.on('error', (err) => this._logError('Trigger', err));
    this.health.on('error', (err) => this._logError('Health', err));
  }

  /**
   * Start all components.
   */
  async start() {
    console.log('[daemon] Starting for project:', this.projectSlug);
    console.log('[daemon] Session:', this.sessionName);
    console.log('[daemon] Agents:', this.agents.join(', '));

    await this.watcher.start();
    this.health.start();

    await this._logFeed('Daemon started');
    console.log('[daemon] All systems running');
  }

  /**
   * Stop all components.
   */
  async stop() {
    console.log('[daemon] Shutting down...');

    await this.watcher.stop();
    this.health.stop();

    await this._logFeed('Daemon stopped');
    console.log('[daemon] Stopped');
  }

  /**
   * Log event to FEED.md.
   */
  async _logFeed(message) {
    const timestamp = new Date().toISOString().slice(11, 19); // HH:MM:SS
    const line = `- ${timestamp} | Daemon | ${message}\n`;

    try {
      await appendFile(this.feedPath, line, 'utf-8');
    } catch (err) {
      console.error('[daemon] Failed to write to FEED:', err.message);
    }
  }

  /**
   * Log error.
   */
  async _logError(component, error) {
    const msg = `ERROR in ${component}: ${error.message}`;
    console.error('[daemon]', msg);
    await this._logFeed(msg);
  }

  /**
   * Get current status of all components.
   */
  getStatus() {
    return {
      trigger: this.trigger.getStatus(),
      health: this.health.getStatus(),
      session: this.health.isSessionAlive(),
    };
  }
}
