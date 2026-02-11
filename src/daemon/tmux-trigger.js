/**
 * Fleeture — Tmux Trigger
 *
 * Sends commands to tmux panes to trigger agents.
 * Handles queuing, busy detection, and retries.
 */

import { execSync } from 'node:child_process';
import { EventEmitter } from 'node:events';

/**
 * @typedef {Object} TmuxTriggerConfig
 * @property {string} sessionName - tmux session name (e.g., "agentbus-premisia")
 * @property {Map<string, number>} agentPanes - agent name → pane index
 * @property {number} [maxQueueSize=50] - Max queued triggers per agent
 */

export class TmuxTrigger extends EventEmitter {
  /** @param {TmuxTriggerConfig} config */
  constructor(config) {
    super();
    this.sessionName = config.sessionName;
    this.agentPanes = config.agentPanes;
    this.maxQueueSize = config.maxQueueSize || 50;

    /** @type {Map<string, Array<{messages: string[], timestamp: number}>>} */
    this.queue = new Map();

    /** @type {Map<string, boolean>} - agent → is currently busy */
    this.busy = new Map();

    for (const agent of this.agentPanes.keys()) {
      this.queue.set(agent, []);
      this.busy.set(agent, false);
    }
  }

  /**
   * Trigger an agent with one or more messages.
   * If agent is busy, queues the trigger.
   */
  async trigger(agent, messages) {
    if (!this.agentPanes.has(agent)) {
      this.emit('error', new Error(`Unknown agent: ${agent}`));
      return false;
    }

    // Check if agent is busy
    if (this.busy.get(agent)) {
      return this._queueTrigger(agent, messages);
    }

    return this._sendTrigger(agent, messages);
  }

  /**
   * Queue a trigger for later delivery.
   */
  _queueTrigger(agent, messages) {
    const q = this.queue.get(agent);
    if (q.length >= this.maxQueueSize) {
      this.emit('queue_overflow', { agent, dropped: messages });
      return false;
    }

    q.push({ messages, timestamp: Date.now() });
    this.emit('queued', { agent, count: messages.length });
    return true;
  }

  /**
   * Send trigger command to tmux pane.
   */
  async _sendTrigger(agent, messages) {
    const paneIndex = this.agentPanes.get(agent);
    const target = `${this.sessionName}:0.${paneIndex}`;

    // Check if pane exists
    if (!this._paneExists(target)) {
      this.emit('error', new Error(`Pane does not exist: ${target} (${agent})`));
      return false;
    }

    // Build trigger message
    const msgText = messages.length === 1
      ? `New message in your inbox: ${messages[0]}`
      : `You have ${messages.length} new messages in your inbox: ${messages.join(', ')}`;

    const cmd = `${msgText} — Read and process according to your protocol.`;

    try {
      this.busy.set(agent, true);

      execSync(`tmux send-keys -t "${target}" "${this._escapeTmux(cmd)}" Enter`, {
        stdio: 'pipe',
        timeout: 5000,
      });

      this.emit('triggered', { agent, messages, count: messages.length });

      // Mark as not busy after a delay (agent needs time to process)
      setTimeout(() => {
        this.busy.set(agent, false);
        this._processQueue(agent);
      }, 1000);

      return true;
    } catch (err) {
      this.busy.set(agent, false);
      this.emit('error', new Error(`Failed to trigger ${agent}: ${err.message}`));
      return false;
    }
  }

  /**
   * Process queued triggers for an agent.
   */
  _processQueue(agent) {
    const q = this.queue.get(agent);
    if (!q || q.length === 0) return;

    // Get oldest queued trigger
    const item = q.shift();
    this._sendTrigger(agent, item.messages);
  }

  /**
   * Check if a tmux pane exists.
   */
  _paneExists(target) {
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
   * Check if an agent's tmux pane is busy (has active process).
   */
  async checkBusy(agent) {
    const paneIndex = this.agentPanes.get(agent);
    const target = `${this.sessionName}:0.${paneIndex}`;

    try {
      const output = execSync(
        `tmux display -t "${target}" -p '#{pane_in_mode}:#{pane_dead}' 2>/dev/null`,
        { encoding: 'utf-8', timeout: 2000 }
      ).trim();

      const [inMode, dead] = output.split(':');

      if (dead === '1') {
        this.emit('dead_pane', { agent, target });
        return false;
      }

      // If in copy mode or similar, consider busy
      if (inMode === '1') {
        return true;
      }

      // Additional check: see if there's a running command
      const cmd = execSync(
        `tmux display -t "${target}" -p '#{pane_current_command}' 2>/dev/null`,
        { encoding: 'utf-8', timeout: 2000 }
      ).trim();

      // If running bash/zsh, not busy. If running something else, busy.
      return cmd !== 'bash' && cmd !== 'zsh' && cmd !== 'sh';
    } catch {
      return false;
    }
  }

  /**
   * Escape special characters for tmux send-keys.
   */
  _escapeTmux(str) {
    return str.replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`');
  }

  /**
   * Get queue status for all agents.
   */
  getStatus() {
    const status = {};
    for (const [agent, q] of this.queue.entries()) {
      status[agent] = {
        queued: q.length,
        busy: this.busy.get(agent),
      };
    }
    return status;
  }
}
