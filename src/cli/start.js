/**
 * Agent Bus v2 — Start Command
 * 
 * Reads project.yaml, creates tmux session, bootstraps agents,
 * starts the harness daemon and dashboard server.
 */

import { execSync, spawn } from 'node:child_process';
import { mkdir, writeFile, readFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  loadProjectConfig,
  AGENT_BUS_HOME,
  USER_HOME,
  getLockPath,
  ensureUserConfigEnvTemplate,
  loadConfigEnvIntoProcessEnv,
  USER_CONFIG_ENV_PATH,
} from '../config/loader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = join(__dirname, '..', '..');

export async function start(slug) {
  // Ensure runtime config file exists and load env vars before launching tmux/agents.
  await ensureUserConfigEnvTemplate();
  loadConfigEnvIntoProcessEnv();

  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn(`Warning: ANTHROPIC_API_KEY not set. Add it to ${USER_CONFIG_ENV_PATH} for natural AI behavior.`);
  }

  // Check if something's already running
  try {
    const lock = await readFile(getLockPath(), 'utf-8');
    if (lock.trim()) {
      throw new Error(`Project '${lock.trim()}' is already running. Run 'fleeture stop' first.`);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  // Load project config
  console.log(`Loading project: ${slug}`);
  const config = await loadProjectConfig(slug);
  const projectDir = join(USER_HOME, 'projects', slug);

  // Verify tmux is available
  try {
    execSync('which tmux', { stdio: 'pipe' });
  } catch {
    throw new Error('tmux is not installed. Install it with: brew install tmux (macOS) or apt install tmux (Linux)');
  }

  const sessionName = `agentbus-${slug}`;
  const crew = config.crew || [];
  const crewCount = crew.length;

  console.log(`Starting ${crewCount} crew members + Lead`);

  // Create runtime directories (user-scoped)
  const agents = ['Lead', ...crew.map(c => c.name)];
  for (const agent of agents) {
    await mkdir(join(USER_HOME, 'outbox', agent), { recursive: true });
    await mkdir(join(USER_HOME, 'inbox', agent), { recursive: true });
  }
  await mkdir(join(USER_HOME, 'rejected'), { recursive: true });
  await mkdir(join(projectDir, 'active'), { recursive: true });

  // Kill existing session if it exists (stale)
  try {
    execSync(`tmux kill-session -t ${sessionName} 2>/dev/null`, { stdio: 'pipe' });
  } catch { /* ignore */ }

  // Create tmux session
  // Layout: Lead gets the left half, crew split the right half
  execSync(`tmux new-session -d -s ${sessionName} -x 200 -y 50`);

  // Name the first pane (Lead)
  execSync(`tmux rename-window -t ${sessionName}:0 "war-room"`);

  // Split for crew panes
  for (let i = 0; i < crewCount; i++) {
    if (i === 0) {
      // First split: right half
      execSync(`tmux split-window -h -t ${sessionName}:0`);
    } else {
      // Subsequent splits: stack vertically in right half
      execSync(`tmux split-window -v -t ${sessionName}:0.${i}`);
    }
  }

  // Even out the layout
  execSync(`tmux select-layout -t ${sessionName}:0 tiled`);

  // Bootstrap each pane
  const repoPath = config.repo?.replace('~', homedir()) || homedir();

  // Pane 0: Lead
  const leadRolePath = join(projectDir, 'lead', 'ROLE.md');
  const handoffPath = join(projectDir, 'HANDOFF.md');

  // Check if resuming (HANDOFF.md exists)
  let hasHandoff = false;
  try {
    await access(handoffPath);
    hasHandoff = true;
  } catch { /* no handoff */ }

  // Set pane title and change to repo directory
  tmuxSend(sessionName, 0, `printf '\\033]2;Lead\\033\\\\' && cd ${repoPath}`);

  if (hasHandoff) {
    console.log(`  Resuming from HANDOFF.md`);
    tmuxSend(sessionName, 0, `echo "=== LEAD AGENT — Resuming ${config.name || slug} ==="`);
    tmuxSend(sessionName, 0, `echo "Read HANDOFF.md for project state:"`);
    tmuxSend(sessionName, 0, `cat ${handoffPath}`);
  } else {
    tmuxSend(sessionName, 0, `echo "=== LEAD AGENT — ${config.name || slug} ==="`);
    tmuxSend(sessionName, 0, `echo "Role file: ${leadRolePath}"`);
  }

  // Show inbox location
  tmuxSend(sessionName, 0, `echo "Inbox: ~/agent-bus-v2/inbox/Lead/"`);
  tmuxSend(sessionName, 0, `echo "Outbox: ~/agent-bus-v2/outbox/Lead/"`);
  tmuxSend(sessionName, 0, `echo ""`);
  tmuxSend(sessionName, 0, `echo "Starting autonomous agent runtime..."`);

  // Spawn Lead autonomous agent
  const agentRuntimePath = join(PROJECT_ROOT, 'src', 'agent', 'agent-runtime.js');
  tmuxSend(sessionName, 0, `node "${agentRuntimePath}" Lead ${slug}`);

  // Crew panes
  for (let i = 0; i < crewCount; i++) {
    const agent = crew[i];
    const paneIdx = i + 1;
    const territory = agent.owns ? agent.owns.join(', ') : 'not assigned';

    tmuxSend(sessionName, paneIdx, `printf '\\033]2;${agent.name}\\033\\\\' && cd ${repoPath}`);
    tmuxSend(sessionName, paneIdx, `echo "=== ${agent.name}: ${agent.role || 'Crew'} ==="`);
    tmuxSend(sessionName, paneIdx, `echo "Territory: ${territory}"`);
    tmuxSend(sessionName, paneIdx, `echo "Inbox: ~/agent-bus-v2/inbox/${agent.name}/"`);
    tmuxSend(sessionName, paneIdx, `echo "Outbox: ~/agent-bus-v2/outbox/${agent.name}/"`);

    // Show bootstrap message
    if (config.bootstrap) {
      tmuxSend(sessionName, paneIdx, `echo ""`);
      tmuxSend(sessionName, paneIdx, `echo "${config.bootstrap.split('\n')[0]}"`);
    }
    tmuxSend(sessionName, paneIdx, `echo ""`);
    tmuxSend(sessionName, paneIdx, `echo "Starting autonomous agent runtime..."`);

    // Spawn crew autonomous agent
    tmuxSend(sessionName, paneIdx, `node "${agentRuntimePath}" ${agent.name} ${slug}`);
  }

  // Start the harness daemon
  const harnessScript = join(AGENT_BUS_HOME, '.harness-daemon.js');
  await writeFile(harnessScript, generateDaemonScript(slug, config, agents));

  const daemon = spawn('node', [harnessScript], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, AGENT_BUS_PROJECT: slug },
  });
  daemon.unref();

  // Save daemon PID
  const pidPath = join(AGENT_BUS_HOME, '.harness.pid');
  await writeFile(pidPath, String(daemon.pid));

  // Build dashboard UI bundle from command-center.jsx
  try {
    execSync('node scripts/build-command-center.mjs', {
      cwd: PROJECT_ROOT,
      stdio: 'pipe',
    });
    console.log('  Dashboard UI bundle rebuilt');
  } catch (err) {
    console.warn(`  Warning: dashboard UI build failed: ${readExecError(err)}`);
  }

  // Start the dashboard server unless explicitly skipped (used by dashboard homepage API).
  if (process.env.SKIP_DASHBOARD_START !== '1') {
    const dashboardScript = join(PROJECT_ROOT, 'src', 'dashboard', 'server.js');
    try {
      const dashProc = spawn('node', [dashboardScript, slug], {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        cwd: PROJECT_ROOT,
        env: { ...process.env, AGENT_BUS_PROJECT: slug, AGENT_BUS_PORT: '4040' },
      });
      dashProc.unref();
      const dashPidPath = join(AGENT_BUS_HOME, '.dashboard.pid');
      await writeFile(dashPidPath, String(dashProc.pid));
      console.log(`  Dashboard PID: ${dashProc.pid}`);
    } catch (err) {
      console.warn(`  Warning: couldn't start dashboard: ${err.message}`);
    }
  } else {
    console.log('  Dashboard start skipped (already running)');
  }

  // Write lock file
  await writeFile(getLockPath(), slug);

  console.log(`\n✓ Project '${slug}' started`);
  console.log(`  Session: ${sessionName}`);
  console.log(`  Agents: Lead + ${crewCount} crew`);
  console.log(`  Harness PID: ${daemon.pid}`);
  console.log(`  Dashboard: http://localhost:4040`);
  console.log(`\nAttach to session:`);
  console.log(`  tmux attach -t ${sessionName}`);
  console.log(`\nOpen War Room:`);
  console.log(`  open http://localhost:4040`);
}

function tmuxSend(session, pane, cmd) {
  try {
    execSync(`tmux send-keys -t ${session}:0.${pane} "${cmd.replace(/"/g, '\\"')}" Enter`, { stdio: 'pipe' });
  } catch {
    // Pane might not exist yet, best effort
  }
}

function readExecError(err) {
  if (typeof err?.stderr === 'string' && err.stderr.trim()) return err.stderr.trim();
  if (Buffer.isBuffer(err?.stderr) && err.stderr.length > 0) return err.stderr.toString('utf-8').trim();
  if (typeof err?.message === 'string' && err.message.trim()) return err.message.trim();
  return 'unknown error';
}

/**
 * Generate the daemon script that runs the harness AND inbox daemon in background.
 */
function generateDaemonScript(slug, config, agents) {
  const sessionName = `agentbus-${slug}`;

  // Build agent pane map
  const agentPaneMap = agents.map((agent, idx) => {
    return `  ['${agent}', ${idx}]`;
  }).join(',\n');

  return `
/**
 * Fleeture — Complete Daemon (auto-generated)
 * Project: ${slug}
 *
 * Runs BOTH the harness (message validation/routing) AND
 * the inbox daemon (triggers agents via tmux).
 *
 * Kill with: fleeture stop
 */

import { Harness } from '${join(PROJECT_ROOT, 'src', 'harness', 'coordinator.js')}';
import { Daemon } from '${join(PROJECT_ROOT, 'src', 'daemon', 'index.js')}';
import { parseDag } from '${join(PROJECT_ROOT, 'src', 'dag', 'engine.js')}';
import { createMission } from '${join(PROJECT_ROOT, 'src', 'harness', 'state-machine.js')}';
import { TaskState } from '${join(PROJECT_ROOT, 'src', 'types', 'schema.js')}';
import { join } from 'node:path';
import { homedir } from 'node:os';

const AGENT_BUS_HOME = join(homedir(), 'agent-bus-v2');

// Set up validation context
const validAgents = new Set([${agents.map(a => `'${a}'`).join(', ')}, 'Human', 'System']);
const agentRoles = new Map([
  ['Lead', 'Lead'],
  ${(config.crew || []).map(c => `['${c.name}', 'Crew']`).join(',\n  ')},
  ['Human', 'Human'],
  ['System', 'System'],
]);

const directChannels = ${JSON.stringify((config.coordination?.direct_channels || []).map(ch => ch.agents || []))};

// Create a standby mission (placeholder until Lead creates a real one)
const standbyDag = parseDag({ nodes: {}, edges: {}, resources: {} });
const mission = createMission('standby', 'Awaiting Mission', 'No active mission', [], standbyDag.nodes);

const ctx = {
  validAgents,
  activeMission: mission.slug,
  tasks: mission.tasks,
  agentRoles,
  directChannels,
  processedIds: new Set(),
};

// Create harness (message validation and routing)
const harness = new Harness({
  baseDir: AGENT_BUS_HOME,
  projectSlug: '${slug}',
  mission,
  dag: standbyDag,
  validationContext: ctx,
  pollInterval: 500,
});

harness.on('message_processed', (msg) => {
  console.log(\`[harness] Processed: \${msg.type} from \${msg.from} → \${msg.to}\`);
});

harness.on('message_rejected', (rej) => {
  console.log(\`[harness] REJECTED from \${rej.from}: \${rej.errors.join('; ')}\`);
});

harness.on('tasks_ready', (tasks) => {
  console.log(\`[harness] Tasks ready for dispatch: \${tasks.join(', ')}\`);
});

harness.on('mission_state_change', (change) => {
  console.log(\`[harness] Mission: \${change.from_state} → \${change.to_state}\`);
});

harness.on('error', (err) => {
  console.error(\`[harness] Error:\`, err);
});

// Create daemon (inbox watching and agent triggering)
const agentPanes = new Map([
${agentPaneMap}
]);

const daemon = new Daemon({
  baseDir: AGENT_BUS_HOME,
  projectSlug: '${slug}',
  sessionName: '${sessionName}',
  agents: [${agents.map(a => `'${a}'`).join(', ')}],
  agentPanes,
});

// Graceful shutdown for both components
const shutdown = async () => {
  console.log('[daemon] Shutting down harness and inbox daemon...');
  await Promise.all([
    harness.stop(),
    daemon.stop(),
  ]);
  process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

// Start both components
console.log('[daemon] Starting harness for project: ${slug}');
harness.start().catch(err => {
  console.error('[harness] Fatal:', err);
  process.exit(1);
});

console.log('[daemon] Starting inbox daemon...');
daemon.start().catch(err => {
  console.error('[daemon] Fatal:', err);
  process.exit(1);
});

console.log('[daemon] All systems running');
`;
}
