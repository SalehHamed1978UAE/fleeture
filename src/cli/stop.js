/**
 * Agent Bus v2 — Stop Command
 * 
 * Gracefully stops the running project:
 * 1. Kills the harness daemon
 * 2. Kills the tmux session
 * 3. Clears the lock file
 */

import { readFile, writeFile, unlink } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { AGENT_BUS_HOME, getLockPath } from '../config/loader.js';
import { generateHandoff, archiveMission, clearActive, clearRuntime } from '../persistence/index.js';

export async function stop() {
  // Read lock file to find running project
  let slug;
  try {
    slug = (await readFile(getLockPath(), 'utf-8')).trim();
  } catch {
    console.log('No project is currently running.');
    return;
  }

  if (!slug) {
    console.log('No project is currently running.');
    return;
  }

  console.log(`Stopping project: ${slug}`);

  // Generate HANDOFF.md before killing anything
  try {
    await generateHandoff(slug);
    console.log(`  HANDOFF.md written`);
  } catch (err) {
    console.warn(`  Warning: couldn't write HANDOFF.md: ${err.message}`);
  }

  // Archive active mission
  try {
    const archived = await archiveMission(slug);
    if (archived) console.log(`  Mission archived`);
  } catch (err) {
    console.warn(`  Warning: couldn't archive mission: ${err.message}`);
  }

  // Kill dashboard server
  const dashPidPath = join(AGENT_BUS_HOME, '.dashboard.pid');
  try {
    const pid = (await readFile(dashPidPath, 'utf-8')).trim();
    if (pid) {
      try { process.kill(Number(pid), 'SIGTERM'); } catch {}
    }
    await unlink(dashPidPath).catch(() => {});
  } catch { /* no dashboard */ }

  // Kill harness daemon
  const pidPath = join(AGENT_BUS_HOME, '.harness.pid');
  try {
    const pid = (await readFile(pidPath, 'utf-8')).trim();
    if (pid) {
      try {
        process.kill(Number(pid), 'SIGTERM');
        console.log(`  Harness daemon (PID ${pid}) stopped`);
      } catch (err) {
        if (err.code !== 'ESRCH') {
          console.warn(`  Warning: couldn't kill harness PID ${pid}: ${err.message}`);
        }
      }
    }
    await unlink(pidPath).catch(() => {});
  } catch {
    // No PID file
  }

  // Kill tmux session
  const sessionName = `agentbus-${slug}`;
  try {
    execSync(`tmux kill-session -t ${sessionName} 2>/dev/null`, { stdio: 'pipe' });
    console.log(`  tmux session '${sessionName}' killed`);
  } catch {
    // Session might not exist
  }

  // Clean up daemon script
  try {
    await unlink(join(AGENT_BUS_HOME, '.harness-daemon.js')).catch(() => {});
  } catch { /* ignore */ }

  // Clear lock file
  await writeFile(getLockPath(), '');

  // Clear runtime inboxes/outboxes
  try {
    await clearRuntime();
  } catch { /* best effort */ }

  console.log(`\n✓ Project '${slug}' stopped`);
}
