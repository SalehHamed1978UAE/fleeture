/**
 * Fleeture — Agent Health Monitor
 *
 * Monitors tmux sessions to detect dead or hung agents.
 * Reports issues to the system.
 */

import { execSync } from 'node:child_process';
import { EventEmitter } from 'node:events';

/**
 * @typedef {Object} HealthMonitorConfig
 * @property {string} sessionName - tmux session name
 * @property {Map<string, number>} agentPanes - agent name → pane index
 * @property {number} [checkInterval=10000] - Health check interval in ms
 */

export class AgentHealthMonitor extends EventEmitter {
  /** @param {HealthMonitorConfig} config */
  constructor(config) {
    super();
    this.sessionName = config.sessionName;
    this.agentPanes = config.agentPanes;
    this.checkInterval = config.checkInterval || 10000;

    /** @type {Map<string, {dead: boolean, lastCheck: number}>} */
    this.status = new Map();

    for (const agent of this.agentPanes.keys()) {
      this.status.set(agent, { dead: false, lastCheck: 0 });
    }

    this._timer = null;
    this._running = false;
  }

  /**
   * Start monitoring.
   */
  start() {
    this._running = true;
    this._check();
    this._timer = setInterval(() => this._check(), this.checkInterval);
    this.emit('started');
  }

  /**
   * Stop monitoring.
   */
  stop() {
    this._running = false;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    this.emit('stopped');
  }

  /**
   * Check health of all agents.
   */
  async _check() {
    for (const [agent, paneIndex] of this.agentPanes.entries()) {
      const target = `${this.sessionName}:0.${paneIndex}`;
      const wasAlive = !this.status.get(agent).dead;
      const isAlive = this._checkPane(target);

      this.status.set(agent, { dead: !isAlive, lastCheck: Date.now() });

      // State change detection
      if (wasAlive && !isAlive) {
        this.emit('agent_died', { agent, paneIndex, target });
      } else if (!wasAlive && isAlive) {
        this.emit('agent_recovered', { agent, paneIndex, target });
      }
    }
  }

  /**
   * Check if a specific tmux pane is alive.
   */
  _checkPane(target) {
    try {
      execSync(`tmux list-panes -t "${target}" 2>/dev/null`, {
        stdio: 'pipe',
        timeout: 2000,
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get current health status of all agents.
   */
  getStatus() {
    const status = {};
    for (const [agent, state] of this.status.entries()) {
      status[agent] = {
        alive: !state.dead,
        lastCheck: state.lastCheck,
      };
    }
    return status;
  }

  /**
   * Check if the entire tmux session exists.
   */
  isSessionAlive() {
    try {
      execSync(`tmux has-session -t "${this.sessionName}" 2>/dev/null`, {
        stdio: 'pipe',
        timeout: 2000,
      });
      return true;
    } catch {
      return false;
    }
  }
}
