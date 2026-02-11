/**
 * Agent Bus v2 — War Room Dashboard Server
 * 
 * Single-file Node.js server (zero dependencies) that serves the War Room UI
 * and pushes real-time updates via WebSocket.
 * 
 * Data sources:
 * - MISSION.md → mission board (tasks, status, progress)
 * - FEED.md → live event feed
 * - tmux panes → crew terminal output
 * - Harness events → state changes (via file watch)
 * 
 * Start: node src/dashboard/server.js [project-slug]
 * Or: started automatically by `agent-bus start`
 */

import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import {
  FLEETURE_USER,
  USER_HOME,
  USER_CONFIG_ENV_PATH,
  loadConfigEnvIntoProcessEnv,
} from '../config/loader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ============================================================
// CONFIG
// ============================================================
const PORT = parseInt(process.env.AGENT_BUS_PORT || '4040');
loadConfigEnvIntoProcessEnv();

const SCOPING_MODEL =
  process.env.FLEETURE_SCOPING_MODEL ||
  process.env.ANTHROPIC_SCOPING_MODEL ||
  'claude-sonnet-4-20250514';
const SCOPING_CLIENT = process.env.ANTHROPIC_API_KEY
  ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  : null;

const DASHBOARD_FIXED_SLUG = process.argv[2] || process.env.AGENT_BUS_PROJECT || '';
const POLL_INTERVAL = 2000; // ms between tmux captures
const RUNNING_LOCK_PATH = join(USER_HOME, '.running');

// ============================================================
// STATE — everything the UI needs, rebuilt on each poll
// ============================================================
let state = {
  project: DASHBOARD_FIXED_SLUG,
  mission: null,       // parsed from MISSION.md
  feed: [],            // parsed from FEED.md
  crew: {},            // agent name → { terminal, task, status }
  progress: 0,         // 0-100
  elapsed: 0,          // seconds since mission start
  connected: false,
};

let lastStateHash = '';

// ============================================================
// MISSION.MD PARSER
// ============================================================
function parseMission(raw) {
  const mission = {
    title: '',
    slug: '',
    objective: '',
    status: 'PLANNING',
    progress: 0,
    started: null,
    tasks: [],
    dag: null,
  };

  // Title
  const titleMatch = raw.match(/^# Mission: (.+)$/m);
  if (titleMatch) mission.title = titleMatch[1];

  // Metadata
  const slugMatch = raw.match(/^slug: (.+)$/m);
  if (slugMatch) mission.slug = slugMatch[1];

  const statusMatch = raw.match(/^status: (.+)$/m);
  if (statusMatch) mission.status = statusMatch[1];

  const startedMatch = raw.match(/^started: (.+)$/m);
  if (startedMatch) mission.started = startedMatch[1];

  const objectiveMatch = raw.match(/^## Objective\n([\s\S]*?)(?=\n##|\n$)/m);
  if (objectiveMatch) mission.objective = objectiveMatch[1].trim();

  // Tasks — format: - [x] 1. Description | Agent-N | S | DONE | notes
  //          or:    - [ ] 2. Description | Agent-N | M | IN_PROGRESS | depends:1
  const taskRegex = /^- \[([ x])\] (\d+)\. (.+)$/gm;
  let match;
  while ((match = taskRegex.exec(raw)) !== null) {
    const done = match[1] === 'x';
    const id = parseInt(match[2]);
    const rest = match[3];
    
    const parts = rest.split('|').map(s => s.trim());
    const task = {
      id,
      description: parts[0] || '',
      agent: parts[1] || '',
      size: parts[2] || 'M',
      state: parts[3] || (done ? 'DONE' : 'QUEUED'),
      notes: parts[4] || '',
      done,
    };
    mission.tasks.push(task);
  }

  // Progress
  const doneCount = mission.tasks.filter(t => t.done).length;
  mission.progress = mission.tasks.length > 0
    ? Math.round((doneCount / mission.tasks.length) * 100)
    : 0;

  // DAG section (pass through as raw text for now)
  const dagMatch = raw.match(/## DAG\n([\s\S]*?)(?=\n## |\n$)/m);
  if (dagMatch) mission.dag = dagMatch[1].trim();

  return mission;
}

// ============================================================
// FEED.MD PARSER
// ============================================================
function parseFeed(raw) {
  const entries = [];
  const lines = raw.split('\n').filter(l => l.trim());
  
  for (const line of lines) {
    // Format: [HH:MM:SS] AGENT verb details
    // Or:     [ISO-timestamp] type from→to: summary
    const timeMatch = line.match(/^\[([^\]]+)\]\s*(.+)$/);
    if (timeMatch) {
      entries.push({
        time: timeMatch[1],
        text: timeMatch[2],
      });
    } else if (line.startsWith('- ')) {
      entries.push({ time: '', text: line.slice(2) });
    }
  }
  
  return entries.reverse(); // newest first
}

// ============================================================
// TMUX PANE CAPTURE (reused pattern from v1)
// ============================================================
function capturePane(sessionName, paneIndex) {
  try {
    const target = `${sessionName}:0.${paneIndex}`;
    
    // Get pane width for reflow
    let pw = 80;
    try {
      pw = parseInt(execSync(
        `tmux display -t "${target}" -p '#{pane_width}' 2>/dev/null`,
        { encoding: 'utf-8', timeout: 1000 }
      ).trim()) || 80;
    } catch { /* default 80 */ }
    
    // Capture raw (no -J flag — we handle reflow ourselves)
    const raw = execSync(
      `tmux capture-pane -t "${target}" -p -S -100 2>/dev/null`,
      { encoding: 'utf-8', timeout: 2000 }
    );
    
    return reflowText(raw, pw);
  } catch {
    return '';
  }
}

/**
 * Simple reflow: lines that fill the terminal width were wrapped.
 * Join them. Lines shorter than terminal width ended naturally.
 */
function reflowText(text, pw) {
  const lines = text.split('\n');
  const out = [];
  let buf = '';
  for (const line of lines) {
    if (line.length >= pw) {
      buf += line;
    } else {
      out.push(buf + line);
      buf = '';
    }
  }
  if (buf) out.push(buf);
  // Trim trailing empty lines
  while (out.length > 0 && out[out.length - 1].trim() === '') out.pop();
  return out.join('\n');
}

async function resolveActiveProjectSlug() {
  if (DASHBOARD_FIXED_SLUG) return DASHBOARD_FIXED_SLUG;

  try {
    const raw = await readFile(RUNNING_LOCK_PATH, 'utf-8');
    const slug = String(raw || '').trim();
    return slug || '';
  } catch {
    return '';
  }
}

/**
 * Capture all crew panes from tmux session.
 */
function captureAllPanes(projectSlug) {
  if (!projectSlug) return {};
  
  const sessionName = `agentbus-${projectSlug}`;
  const crew = {};
  
  try {
    // List panes
    const paneList = execSync(
      `tmux list-panes -t ${sessionName} -F "#{pane_index}:#{pane_title}" 2>/dev/null`,
      { encoding: 'utf-8', timeout: 2000 }
    ).trim();
    
    for (const line of paneList.split('\n')) {
      const [idx, title] = line.split(':');
      const name = title || (parseInt(idx) === 0 ? 'Lead' : `Agent-${idx}`);
      crew[name] = {
        terminal: capturePane(sessionName, parseInt(idx)),
        paneIndex: parseInt(idx),
      };
    }
  } catch {
    // tmux not running or session doesn't exist
  }
  
  return crew;
}

// ============================================================
// STATE BUILDER — combines all data sources
// ============================================================
async function rebuildState() {
  const activeSlug = await resolveActiveProjectSlug();
  const projectDir = activeSlug ? join(USER_HOME, 'projects', activeSlug) : '';
  const activeDir = activeSlug ? join(projectDir, 'active') : '';

  const newState = {
    project: activeSlug,
    mission: null,
    feed: [],
    crew: {},
    progress: 0,
    elapsed: 0,
    connected: true,
    timestamp: Date.now(),
  };
  
  if (!activeSlug) return newState;
  
  // Read MISSION.md
  try {
    const raw = await readFile(join(activeDir, 'MISSION.md'), 'utf-8');
    newState.mission = parseMission(raw);
    newState.progress = newState.mission.progress;
    
    if (newState.mission.started) {
      const start = new Date(newState.mission.started).getTime();
      newState.elapsed = Math.round((Date.now() - start) / 1000);
    }
  } catch { /* no active mission */ }
  
  // Read FEED.md
  try {
    const raw = await readFile(join(activeDir, 'FEED.md'), 'utf-8');
    newState.feed = parseFeed(raw);
  } catch { /* no feed */ }
  
  // Capture tmux panes
  newState.crew = captureAllPanes(activeSlug);
  
  // Read project config for crew info
  try {
    const configRaw = await readFile(join(projectDir, 'project.yaml'), 'utf-8');
    // Quick parse for crew names
    const crewMatches = configRaw.matchAll(/name: (Agent-\d+)\n\s+role: (.+)/g);
    for (const m of crewMatches) {
      if (!newState.crew[m[1]]) newState.crew[m[1]] = {};
      newState.crew[m[1]].role = m[2];
    }
  } catch { /* no config */ }
  
  // Match tasks to crew
  if (newState.mission) {
    for (const task of newState.mission.tasks) {
      const agentName = task.agent;
      if (newState.crew[agentName]) {
        if (task.state === 'IN_PROGRESS' || task.state === 'ACCEPTED') {
          newState.crew[agentName].currentTask = task;
        }
      }
    }
  }
  
  return newState;
}

// ============================================================
// WEBSOCKET (minimal implementation, no dependency)
// ============================================================
const wsClients = new Set();

function upgradeToWebSocket(req, socket) {
  const key = req.headers['sec-websocket-key'];
  const accept = createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-5AB5DC11650A')
    .digest('base64');
  
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n` +
    '\r\n'
  );
  
  const client = { socket, alive: true };
  wsClients.add(client);
  
  socket.on('data', (buf) => {
    // Decode WebSocket frame
    try {
      const msg = decodeWsFrame(buf);
      if (msg === null) { // close frame
        wsClients.delete(client);
        socket.end();
      }
      // We don't process incoming messages from the UI yet
      // (Lead chat will need this later)
    } catch { /* ignore malformed frames */ }
  });
  
  socket.on('close', () => wsClients.delete(client));
  socket.on('error', () => wsClients.delete(client));
  
  // Send current state immediately
  wsSend(client, JSON.stringify(state));
}

function decodeWsFrame(buf) {
  if (buf.length < 2) return '';
  const opcode = buf[0] & 0x0f;
  if (opcode === 0x08) return null; // close
  if (opcode === 0x09) return ''; // ping (ignore)
  
  const masked = (buf[1] & 0x80) !== 0;
  let payloadLen = buf[1] & 0x7f;
  let offset = 2;
  
  if (payloadLen === 126) {
    payloadLen = buf.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    payloadLen = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }
  
  let mask = null;
  if (masked) {
    mask = buf.slice(offset, offset + 4);
    offset += 4;
  }
  
  const data = buf.slice(offset, offset + payloadLen);
  if (mask) {
    for (let i = 0; i < data.length; i++) {
      data[i] ^= mask[i % 4];
    }
  }
  
  return data.toString('utf-8');
}

function wsSend(client, data) {
  try {
    const payload = Buffer.from(data, 'utf-8');
    const frame = [];
    frame.push(0x81); // text frame, final
    
    if (payload.length < 126) {
      frame.push(payload.length);
    } else if (payload.length < 65536) {
      frame.push(126);
      frame.push((payload.length >> 8) & 0xff);
      frame.push(payload.length & 0xff);
    } else {
      frame.push(127);
      const lenBuf = Buffer.alloc(8);
      lenBuf.writeBigUInt64BE(BigInt(payload.length));
      frame.push(...lenBuf);
    }
    
    client.socket.write(Buffer.concat([Buffer.from(frame), payload]));
  } catch { /* client disconnected */ }
}

function broadcast(data) {
  for (const client of wsClients) {
    wsSend(client, data);
  }
}

const FLEETURE_CREW_BLUEPRINT = [
  { name: 'Agent-1', role: 'Orchestration & Architecture', owns: [] },
  { name: 'Agent-2', role: 'Product & UX', owns: [] },
  { name: 'Agent-3', role: 'Backend & Integrations', owns: [] },
  { name: 'Agent-4', role: 'QA & Delivery', owns: [] },
];

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeProjectPayload(payload) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const name = String(source.name || '').trim();
  const slug = slugify(source.slug || name);

  return {
    name,
    slug,
    description: String(source.description || '').trim(),
    repo: String(source.repo || '').trim(),
    crewSize: FLEETURE_CREW_BLUEPRINT.length,
  };
}

function createInitialScopingState(projectData) {
  return {
    projectData,
    charterFields: {
      projectName: projectData.name,
      slug: projectData.slug,
      description: projectData.description,
      repo: projectData.repo,
      crewModel: `${FLEETURE_CREW_BLUEPRINT.length} specialist agents (orchestrator assigns who is active per mission)`,
      mainGoal: null,
      deliverables: [],
      successCriteria: [],
      stakeholders: [],
      inScope: [],
      outOfScope: [],
      techStack: null,
      currentState: null,
      endState: null,
      targetDate: null,
      budget: null,
      constraints: [],
      risks: [],
      assumptions: [],
    },
    acceptedFields: [],
    currentQuestionField: null,
    coherenceIssues: [],
    conversationHistory: [],
    progress: 0,
  };
}

// ============================================================
// MESSAGE WRITING — write to outbox with YAML frontmatter
// ============================================================
async function writeMessage(from, to, type, body, options = {}) {
  const timestamp = new Date().toISOString();
  const msgId = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const mission = options.mission || state.mission?.slug || 'standby';

  const envelope = {
    from,
    to,
    type,
    id: msgId,
    timestamp,
    mission,
  };

  if (options.priority) {
    envelope.priority = options.priority;
  }

  // Build YAML frontmatter + body
  const yaml = Object.entries(envelope)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');

  const content = `---\n${yaml}\n---\n\n${body}\n`;

  // Write to user-scoped outbox/from/
  const outboxPath = join(USER_HOME, 'outbox', from, `${msgId}.md`);
  await mkdir(join(USER_HOME, 'outbox', from), { recursive: true });
  await writeFile(outboxPath, content, 'utf-8');

  return { msgId, timestamp };
}

// Parse request body (simple JSON)
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk.toString(); });
    req.on('end', () => {
      try {
        const trimmed = body.trim();
        if (!trimmed) {
          resolve({});
          return;
        }
        resolve(JSON.parse(trimmed));
      } catch (err) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

// ============================================================
// POLL LOOP — rebuild state, push to clients if changed
// ============================================================
async function pollLoop() {
  try {
    const newState = await rebuildState();
    const hash = createHash('md5').update(JSON.stringify(newState)).digest('hex');
    
    if (hash !== lastStateHash) {
      state = newState;
      lastStateHash = hash;
      broadcast(JSON.stringify(state));
    }
  } catch (err) {
    console.error('[dashboard] Poll error:', err.message);
  }
}

// ============================================================
// HTTP SERVER
// ============================================================
const server = createServer(async (req, res) => {
  // API endpoints
  if (req.url === '/api/whoami') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ user: FLEETURE_USER }));
    return;
  }

  if (req.url === '/api/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(state));
    return;
  }

  if (req.url === '/api/feed') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(state.feed));
    return;
  }

  if (req.url?.startsWith('/api/crew/')) {
    const name = decodeURIComponent(req.url.slice(10));
    const crew = state.crew[name];
    if (crew) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(crew));
    } else {
      res.writeHead(404);
      res.end('Not found');
    }
    return;
  }

  // POST /api/send-message - send message from Human to agent
  if (req.method === 'POST' && req.url === '/api/send-message') {
    try {
      const payload = await parseBody(req);
      const { to, type, body, priority, mission } = payload;

      if (!to || !type || !body) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing required fields: to, type, body' }));
        return;
      }

      const normalizedPriority =
        priority || (type === 'directive' || type === 'broadcast' ? 'normal' : undefined);

      const result = await writeMessage('Human', to, type, body, {
        mission,
        priority: normalizedPriority,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, ...result }));
    } catch (err) {
      console.error('[dashboard] Send message error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // POST /api/create-project - create new project
  if (req.method === 'POST' && req.url === '/api/create-project') {
    try {
      const payload = await parseBody(req);
      const { name, slug, description, repo, crewSize } = normalizeProjectPayload(payload);

      if (!name || !slug) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Name and slug are required' }));
        return;
      }

      // Determine actual repo path
      // If no repo provided or repo is empty, create internal repo/ folder
      const projectDir = join(USER_HOME, 'projects', slug);
      let actualRepoPath;

      if (!repo || repo === '~') {
        // Use internal repo/ subfolder
        actualRepoPath = join(projectDir, 'repo');
        await mkdir(actualRepoPath, { recursive: true });
      } else {
        // Use external repo path provided by user
        actualRepoPath = repo;
      }

      const crewYaml = FLEETURE_CREW_BLUEPRINT.map((member) => `  - name: ${member.name}
    role: ${member.role}
    owns: []`).join('\n');

      // Build YAML config
      const yamlConfig = `name: ${name}
description: ${description || 'A new Fleeture project'}
repo: ${actualRepoPath}

crew:
${crewYaml}

coordination:
  direct_channels: []
`;

      // Create project structure
      await mkdir(projectDir, { recursive: true });
      await mkdir(join(projectDir, 'active'), { recursive: true });
      await mkdir(join(projectDir, 'lead'), { recursive: true });

      const configPath = join(projectDir, 'project.yaml');
      await writeFile(configPath, yamlConfig, 'utf-8');

      // Create lead ROLE.md
      const roleContent = `# Lead Agent Role

You are the Lead agent for the **${name}** project.

${description || 'No description provided.'}

## Responsibilities
- Coordinate the crew
- Break down objectives into tasks
- Monitor progress and unblock agents
- Report status to Human

## Getting Started
1. Review the project objective
2. Create a mission plan
3. Assign tasks to crew members
4. Monitor and adjust as needed
`;
      await writeFile(join(projectDir, 'lead', 'ROLE.md'), roleContent, 'utf-8');

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        slug,
        project: {
          name,
          slug,
          description,
          repo: actualRepoPath,
          crewSize,
        },
        message: `Project '${slug}' created successfully`,
      }));
    } catch (err) {
      console.error('[dashboard] Create project error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: err.message,
        code: err.code || 'CREATE_PROJECT_FAILED',
      }));
    }
    return;
  }

  // POST /api/start-project - start project runtime from homepage (no terminal needed)
  if (req.method === 'POST' && req.url === '/api/start-project') {
    try {
      const payload = await parseBody(req);
      const slug = slugify(payload?.slug);

      if (!slug) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Project slug is required' }));
        return;
      }

      const cliPath = join(__dirname, '..', 'cli', 'index.js');
      const cliCwd = join(__dirname, '..', '..');

      execSync(`node "${cliPath}" start "${slug}"`, {
        cwd: cliCwd,
        env: {
          ...process.env,
          FLEETURE_USER,
          SKIP_DASHBOARD_START: '1',
        },
        stdio: 'pipe',
      });

      await pollLoop();

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        slug,
        message: `Project '${slug}' started`,
      }));
    } catch (err) {
      const stderr = Buffer.isBuffer(err?.stderr)
        ? err.stderr.toString('utf-8').trim()
        : String(err?.stderr || '').trim();

      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: stderr || err?.message || 'Failed to start project',
        code: err?.code || 'START_PROJECT_FAILED',
      }));
    }
    return;
  }

  // POST /api/start-scoping - initialize scoping conversation
  if (req.method === 'POST' && req.url === '/api/start-scoping') {
    try {
      const payload = await parseBody(req);
      const projectData = normalizeProjectPayload(payload);
      const { name, slug } = projectData;

      if (!name || !slug) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Name and slug are required' }));
        return;
      }

      // Initialize scoping state file
      const projectDir = join(USER_HOME, 'projects', slug);
      const scopingStatePath = join(projectDir, 'scoping-state.json');

      // Ensure project directory exists
      await mkdir(projectDir, { recursive: true });

      const initialState = createInitialScopingState(projectData);
      hydrateScopingState(initialState);
      seedScopingFromProjectData(initialState);
      const initialResponse = await processScopingTurn(initialState, {
        trigger: 'bootstrap',
      });
      const initialMessage = initialResponse.message;
      initialState.conversationHistory.push({
        from: 'agent',
        message: initialMessage,
        timestamp: new Date().toISOString(),
      });

      await writeFile(scopingStatePath, JSON.stringify(initialState, null, 2), 'utf-8');

      const initialSnapshot = initialResponse.snapshot || recalculateScopingState(initialState);
      const initialSuggestions = buildSuggestedAnswerOptions(
        initialState,
        initialSnapshot,
        {
          trigger: 'bootstrap',
          fieldKeyHint: initialSnapshot.nextQuestionField,
        },
        initialResponse.suggestedAnswers || []
      );

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        slug,
        message: initialMessage,
        progress: initialState.progress,
        readyToProceed: initialResponse.readyToProceed || false,
        suggestedAnswers: initialSuggestions,
        snapshot: initialSnapshot,
      }));
    } catch (err) {
      console.error('[dashboard] Start scoping error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: err.message,
        code: err.code || 'START_SCOPING_FAILED',
      }));
    }
    return;
  }

  // POST /api/scoping-message - handle scoping conversation
  if (req.method === 'POST' && req.url === '/api/scoping-message') {
    try {
      const payload = await parseBody(req);
      const {
        projectSlug,
        fieldKey,
        projectName,
        projectDescription,
        repo,
        message,
      } = payload;

      if (!projectSlug || !message) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing projectSlug or message' }));
        return;
      }

      const projectDir = join(USER_HOME, 'projects', projectSlug);
      const scopingStatePath = join(projectDir, 'scoping-state.json');

      // Load current state
      let scopingState;
      let bootstrapped = false;
      try {
        const stateContent = await readFile(scopingStatePath, 'utf-8');
        scopingState = JSON.parse(stateContent);
      } catch (readErr) {
        if (readErr?.code !== 'ENOENT') {
          throw readErr;
        }

        // Recovery path: initialize scoping state if start-scoping was skipped/failed
        const projectData = normalizeProjectPayload({
          name: projectName || projectSlug,
          slug: projectSlug,
          description: projectDescription,
          repo,
        });
        scopingState = createInitialScopingState(projectData);
        hydrateScopingState(scopingState);
        seedScopingFromProjectData(scopingState);
        const initialResponse = await processScopingTurn(scopingState, {
          trigger: 'bootstrap',
        });
        const initialMessage = initialResponse.message;
        scopingState.conversationHistory.push({
          from: 'agent',
          message: initialMessage,
          timestamp: new Date().toISOString(),
        });
        await mkdir(projectDir, { recursive: true });
        await writeFile(scopingStatePath, JSON.stringify(scopingState, null, 2), 'utf-8');
        bootstrapped = true;
      }

      hydrateScopingState(scopingState);

      // Add user message to history
      scopingState.conversationHistory.push({
        from: 'user',
        message,
        timestamp: new Date().toISOString(),
      });

      const response = await processScopingMessage(scopingState, message, fieldKey);

      // Add agent response to history
      scopingState.conversationHistory.push({
        from: 'agent',
        message: response.message,
        timestamp: new Date().toISOString(),
      });

      // Save updated state
      await writeFile(scopingStatePath, JSON.stringify(scopingState, null, 2), 'utf-8');

      // If complete, generate final charter
      if (response.complete) {
        await generateProjectCharter(projectDir, scopingState.charterFields);
      }

      const responseSnapshot = response.snapshot || recalculateScopingState(scopingState);
      const responseSuggestions = buildSuggestedAnswerOptions(
        scopingState,
        responseSnapshot,
        {
          trigger: 'message',
          fieldKeyHint: responseSnapshot.nextQuestionField,
        },
        response.suggestedAnswers || []
      );

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        message: response.message,
        progress: response.progress,
        complete: response.complete || false,
        readyToProceed: response.readyToProceed || false,
        bootstrapped,
        suggestedAnswers: responseSuggestions,
        snapshot: responseSnapshot,
      }));
    } catch (err) {
      console.error('[dashboard] Scoping message error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: err.message,
        code: err.code || 'SCOPING_MESSAGE_FAILED',
      }));
    }
    return;
  }

  // POST /api/scoping-suggestions - get field-specific answer options
  if (req.method === 'POST' && req.url === '/api/scoping-suggestions') {
    try {
      const payload = await parseBody(req);
      const { projectSlug, fieldKey } = payload || {};

      if (!projectSlug || !fieldKey) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing projectSlug or fieldKey' }));
        return;
      }

      if (!SCOPING_FIELD_MAP[fieldKey]) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Unknown fieldKey: ${fieldKey}` }));
        return;
      }

      const projectDir = join(USER_HOME, 'projects', projectSlug);
      const scopingStatePath = join(projectDir, 'scoping-state.json');

      const stateContent = await readFile(scopingStatePath, 'utf-8');
      const scopingState = JSON.parse(stateContent);
      hydrateScopingState(scopingState);
      seedScopingFromProjectData(scopingState);

      const snapshot = recalculateScopingState(scopingState, {
        nextQuestionField: fieldKey,
      });
      const context = {
        trigger: 'suggestions',
        userMessage: '',
        fieldKeyHint: fieldKey,
      };

      let decision = null;
      if (SCOPING_CLIENT) {
        try {
          decision = await requestScopingDecision(scopingState, context, snapshot);
        } catch (err) {
          console.error('[dashboard] Scoping suggestions fallback:', err.message);
        }
      }

      const suggestedAnswers = buildSuggestedAnswerOptions(
        scopingState,
        snapshot,
        context,
        decision?.answerOptions || []
      );

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        fieldKey,
        suggestedAnswers,
      }));
    } catch (err) {
      console.error('[dashboard] Scoping suggestions error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: err.message,
        code: err.code || 'SCOPING_SUGGESTIONS_FAILED',
      }));
    }
    return;
  }

  // POST /api/scoping-finalize - finalize charter after all fields are complete
  if (req.method === 'POST' && req.url === '/api/scoping-finalize') {
    try {
      const payload = await parseBody(req);
      const { projectSlug } = payload || {};

      if (!projectSlug) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing projectSlug' }));
        return;
      }

      const projectDir = join(USER_HOME, 'projects', projectSlug);
      const scopingStatePath = join(projectDir, 'scoping-state.json');
      const stateContent = await readFile(scopingStatePath, 'utf-8');
      const scopingState = JSON.parse(stateContent);
      hydrateScopingState(scopingState);
      seedScopingFromProjectData(scopingState);

      const snapshot = recalculateScopingState(scopingState);
      if (!isSnapshotComplete(snapshot)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'Scoping is not complete yet',
          unresolvedFields: snapshot.unresolvedFields,
          snapshot,
          readyToProceed: false,
        }));
        return;
      }

      await generateProjectCharter(projectDir, scopingState.charterFields);
      scopingState.conversationHistory.push({
        from: 'system',
        message: 'Scoping finalized and PROJECT_CHARTER.md generated.',
        timestamp: new Date().toISOString(),
      });
      await writeFile(scopingStatePath, JSON.stringify(scopingState, null, 2), 'utf-8');

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        message: 'Charter finalized. Proceeding to project workspace.',
        progress: scopingState.progress,
        complete: true,
        readyToProceed: true,
        projectSlug,
        project: scopingState.projectData || { slug: projectSlug },
        suggestedAnswers: [],
        snapshot,
      }));
    } catch (err) {
      if (err?.code === 'ENOENT') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'Scoping session not found. Reopen project scoping and try again.',
          code: 'SCOPING_SESSION_MISSING',
        }));
        return;
      }
      console.error('[dashboard] Scoping finalize error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: err.message,
        code: err.code || 'SCOPING_FINALIZE_FAILED',
      }));
    }
    return;
  }

  // POST /api/scoping-approve-field - user confirms a field is acceptable
  if (req.method === 'POST' && req.url === '/api/scoping-approve-field') {
    try {
      const payload = await parseBody(req);
      const { projectSlug, fieldKey, approved } = payload;

      if (!projectSlug || !fieldKey) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing projectSlug or fieldKey' }));
        return;
      }

      const projectDir = join(USER_HOME, 'projects', projectSlug);
      const scopingStatePath = join(projectDir, 'scoping-state.json');

      const stateContent = await readFile(scopingStatePath, 'utf-8');
      const scopingState = JSON.parse(stateContent);
      hydrateScopingState(scopingState);
      seedScopingFromProjectData(scopingState);

      const response = await processFieldApproval(scopingState, fieldKey, approved !== false);
      scopingState.conversationHistory.push({
        from: 'system',
        message: `Field approval updated: ${fieldKey} -> ${approved !== false ? 'approved' : 'needs review'}`,
        timestamp: new Date().toISOString(),
      });
      if (response.message) {
        scopingState.conversationHistory.push({
          from: 'agent',
          message: response.message,
          timestamp: new Date().toISOString(),
        });
      }

      await writeFile(scopingStatePath, JSON.stringify(scopingState, null, 2), 'utf-8');

      if (response.complete) {
        await generateProjectCharter(projectDir, scopingState.charterFields);
      }

      const responseSnapshot = response.snapshot || recalculateScopingState(scopingState);
      const responseSuggestions = buildSuggestedAnswerOptions(
        scopingState,
        responseSnapshot,
        {
          trigger: 'approval',
          fieldKeyHint: responseSnapshot.nextQuestionField,
        },
        response.suggestedAnswers || []
      );

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        message: response.message,
        progress: response.progress,
        complete: response.complete || false,
        readyToProceed: response.readyToProceed || false,
        suggestedAnswers: responseSuggestions,
        snapshot: responseSnapshot,
      }));
    } catch (err) {
      console.error('[dashboard] Scoping approve field error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: err.message,
        code: err.code || 'SCOPING_APPROVAL_FAILED',
      }));
    }
    return;
  }

  // Serve bundled Command Center app
  if (req.url === '/command-center.js') {
    try {
      const js = await readFile(join(__dirname, 'command-center.bundle.js'), 'utf-8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(js);
    } catch {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Command Center bundle not found. Run: npm run build:dashboard-ui');
    }
    return;
  }

  if (req.url === '/command-center.js.map') {
    try {
      const map = await readFile(join(__dirname, 'command-center.bundle.js.map'), 'utf-8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(map);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
    return;
  }

  // Serve the War Room HTML
  if (req.url === '/' || req.url === '/index.html') {
    try {
      const html = await readFile(join(__dirname, 'warroom.html'), 'utf-8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } catch {
      res.writeHead(500);
      res.end('War Room HTML not found. Expected at: src/dashboard/warroom.html');
    }
    return;
  }
  
  res.writeHead(404);
  res.end('Not found');
});

// Handle WebSocket upgrade
server.on('upgrade', (req, socket, head) => {
  if (req.url === '/ws') {
    upgradeToWebSocket(req, socket);
  } else {
    socket.destroy();
  }
});

// ============================================================
// SCOPING AGENT LOGIC
// ============================================================

const SCOPING_FIELDS = [
  {
    key: 'mainGoal',
    label: 'Primary Objective',
    section: 'Objectives',
    type: 'text',
    question: 'What is the primary outcome this project must deliver?',
  },
  {
    key: 'successCriteria',
    label: 'Success Criteria',
    section: 'Objectives',
    type: 'list',
    question: 'How will success be measured? Share 3-5 specific outcomes.',
  },
  {
    key: 'deliverables',
    label: 'Key Deliverables',
    section: 'Scope',
    type: 'list',
    question: 'What concrete deliverables should exist at the end of this project?',
  },
  {
    key: 'inScope',
    label: 'In Scope',
    section: 'Scope',
    type: 'list',
    question: 'What should this project include?',
  },
  {
    key: 'outOfScope',
    label: 'Out of Scope',
    section: 'Scope',
    type: 'list',
    question: 'What should this project explicitly not include?',
  },
  {
    key: 'stakeholders',
    label: 'Stakeholders',
    section: 'People & Ownership',
    type: 'list',
    question: 'Who are the key stakeholders, owners, or decision-makers?',
  },
  {
    key: 'techStack',
    label: 'Tools & Systems',
    section: 'Current Context',
    type: 'text',
    question: 'What tools, systems, or platforms are involved right now?',
  },
  {
    key: 'currentState',
    label: 'Current State',
    section: 'Current Context',
    type: 'text',
    question: 'Where are things today, before this project starts?',
  },
  {
    key: 'endState',
    label: 'Desired End State',
    section: 'Current Context',
    type: 'text',
    question: 'What should the end result look like when this project is done?',
  },
  {
    key: 'targetDate',
    label: 'Target Completion',
    section: 'Timeline',
    type: 'text',
    question: 'When do you want this completed?',
  },
  {
    key: 'budget',
    label: 'Budget',
    section: 'Budget & Resources',
    type: 'text',
    question: 'What budget or resource level should this project stay within?',
  },
  {
    key: 'constraints',
    label: 'Constraints',
    section: 'Budget & Resources',
    type: 'list',
    question: 'What hard constraints should we respect (budget cap, legal, tooling, staffing, etc.)?',
  },
  {
    key: 'risks',
    label: 'Key Risks',
    section: 'Risks & Assumptions',
    type: 'list',
    question: 'What risks could slow this down or cause failure?',
  },
  {
    key: 'assumptions',
    label: 'Assumptions',
    section: 'Risks & Assumptions',
    type: 'list',
    question: 'What are we assuming to be true for this plan to work?',
  },
];

const SCOPING_FIELD_MAP = Object.fromEntries(
  SCOPING_FIELDS.map((field) => [field.key, field])
);

const SCOPING_AGENT_SYSTEM_PROMPT = `
You are Fleeture's project scoping assistant.

Audience:
- Non-technical users.
- Keep language plain, warm, and concrete.
- Avoid engineering jargon unless the user introduces it.

Your job:
- Turn free-form conversation into a complete project charter.
- Fill and refine structured fields.
- Detect contradictions across fields.
- Ask one clear follow-up question at a time for missing or conflicting details.
- Infer likely answers from existing context when confidence is high, then ask for confirmation.
- Respect the user's confirmed direction, unless new details create a contradiction.

Output format:
Return ONLY valid JSON with this shape:
{
  "assistantMessage": "string",
  "fieldUpdates": [{ "fieldKey": "mainGoal", "value": "string or string[]" }],
  "coherenceIssues": [{ "fieldKey": "mainGoal", "message": "clear plain-language issue" }],
  "answerOptions": ["option 1", "option 2", "option 3"],
  "nextQuestionField": "fieldKey or null",
  "status": "in_progress | complete"
}

Behavior:
- If user message answers multiple fields, update all relevant fields.
- Keep list fields concise bullet-style entries (array of strings).
- If scope conflicts exist, explain them plainly and ask for clarification.
- assistantMessage must be short: 2-4 sentences, no long dumps, no full charter restatement.
- Provide 2-5 useful answerOptions for the next question that users can click directly.
- If the target field is missing, answerOptions must be concrete candidate answers for that field.
- Never use meta options like "this is fine", "looks good", "move on", or "skip" for a missing field.
- answerOptions should still leave room for custom answers.
- status = "complete" only when all fields are filled and coherent.
`;

const SCOPING_ALLOWED_STATUSES = new Set([
  'in_progress',
  'complete',
]);

function splitListInput(value) {
  return String(value || '')
    .split(/\n|;|•|,/g)
    .map((entry) => entry.replace(/^[-*]\s*/, '').trim())
    .filter(Boolean);
}

function normalizeTextValue(value) {
  return String(value || '').trim();
}

function summarizeSeedText(value, max = 180) {
  const text = normalizeTextValue(value).replace(/\s+/g, ' ');
  if (!text) return '';
  if (text.length <= max) return text;

  const firstSentence = text.match(/(.+?[.!?])(\s|$)/)?.[1];
  if (firstSentence && firstSentence.length <= max) return firstSentence.trim();
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function clampAssistantMessage(value, max = 320) {
  let text = normalizeTextValue(value);
  if (!text) return '';

  text = text
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/`{1,3}/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const sentenceParts = text
    .replace(/\s+/g, ' ')
    .match(/[^.!?]+[.!?]?/g);

  if (Array.isArray(sentenceParts) && sentenceParts.length > 2) {
    text = sentenceParts.slice(0, 2).join(' ').trim();
  }

  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function ensureList(value) {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item || '').trim())
      .filter(Boolean);
  }
  return splitListInput(value);
}

function coerceFieldValue(fieldKey, value) {
  const field = SCOPING_FIELD_MAP[fieldKey];
  if (!field) return null;
  if (field.type === 'list') return ensureList(value);
  return normalizeTextValue(value);
}

function isFieldFilled(fieldKey, value) {
  const field = SCOPING_FIELD_MAP[fieldKey];
  if (!field) return false;
  if (field.type === 'list') return ensureList(value).length > 0;
  return normalizeTextValue(value).length > 0;
}

function seedScopingFromProjectData(scopingState) {
  const description = normalizeTextValue(scopingState.projectData?.description);
  const repo = normalizeTextValue(scopingState.projectData?.repo);
  const summarizedDescription = summarizeSeedText(description, 200);

  if (!isFieldFilled('mainGoal', scopingState.charterFields.mainGoal) && summarizedDescription) {
    scopingState.charterFields.mainGoal = summarizedDescription;
  }

  if (!isFieldFilled('currentState', scopingState.charterFields.currentState)) {
    scopingState.charterFields.currentState = repo
      ? `There is an existing codebase at ${repo}.`
      : 'This project is starting from scratch.';
  }

  if (!isFieldFilled('techStack', scopingState.charterFields.techStack) && repo) {
    scopingState.charterFields.techStack = `Use the current stack in ${repo}, unless the plan identifies a clear reason to add new tools.`;
  }
}

function normalizeCoherenceIssues(rawIssues) {
  if (!Array.isArray(rawIssues)) return [];

  const seen = new Set();
  const normalized = [];

  for (const issue of rawIssues) {
    const fieldKey = normalizeTextValue(issue?.fieldKey);
    const message = normalizeTextValue(issue?.message);
    if (!fieldKey || !SCOPING_FIELD_MAP[fieldKey] || !message) continue;

    const dedupeKey = `${fieldKey}:${message.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    normalized.push({ fieldKey, message });
  }

  return normalized;
}

function hydrateScopingState(scopingState) {
  if (!Array.isArray(scopingState.acceptedFields)) {
    scopingState.acceptedFields = [];
  }
  scopingState.acceptedFields = Array.from(
    new Set(
      scopingState.acceptedFields.filter(
        (fieldKey) => Boolean(SCOPING_FIELD_MAP[fieldKey])
      )
    )
  );

  if (!Array.isArray(scopingState.conversationHistory)) {
    scopingState.conversationHistory = [];
  }

  if (!scopingState.charterFields || typeof scopingState.charterFields !== 'object') {
    scopingState.charterFields = {};
  }

  for (const field of SCOPING_FIELDS) {
    if (!(field.key in scopingState.charterFields)) {
      scopingState.charterFields[field.key] = field.type === 'list' ? [] : null;
    }
    if (field.type === 'list') {
      scopingState.charterFields[field.key] = ensureList(scopingState.charterFields[field.key]);
    } else {
      const normalized = normalizeTextValue(scopingState.charterFields[field.key]);
      scopingState.charterFields[field.key] = normalized || null;
    }
  }

  if (typeof scopingState.currentQuestionField !== 'string' || !SCOPING_FIELD_MAP[scopingState.currentQuestionField]) {
    scopingState.currentQuestionField = null;
  }

  scopingState.coherenceIssues = normalizeCoherenceIssues(scopingState.coherenceIssues);
}

function buildScopingSnapshot(scopingState) {
  const issuesByField = {};
  for (const issue of scopingState.coherenceIssues || []) {
    if (!issuesByField[issue.fieldKey]) {
      issuesByField[issue.fieldKey] = [];
    }
    issuesByField[issue.fieldKey].push(issue.message);
  }

  const fields = SCOPING_FIELDS.map((field) => {
    const rawValue = scopingState.charterFields[field.key];
    const value = field.type === 'list'
      ? ensureList(rawValue)
      : normalizeTextValue(rawValue);
    const filled = isFieldFilled(field.key, value);
    const issues = issuesByField[field.key] || [];
    const accepted = scopingState.acceptedFields.includes(field.key);
    const needsInput = !filled || issues.length > 0;
    const resolved = filled && issues.length === 0;

    return {
      key: field.key,
      label: field.label,
      section: field.section,
      type: field.type,
      value,
      filled,
      accepted,
      needsInput,
      resolved,
      issues,
      question: field.question,
    };
  });

  const sections = [];
  const seenSections = new Set();
  for (const field of fields) {
    if (!seenSections.has(field.section)) {
      seenSections.add(field.section);
      sections.push(field.section);
    }
  }

  const unresolvedFields = fields
    .filter((field) => !field.resolved)
    .map((field) => field.key);
  const needsInputFields = fields
    .filter((field) => field.needsInput)
    .map((field) => field.key);
  const pendingApprovals = [];

  let nextQuestionField = null;
  if (scopingState.currentQuestionField && SCOPING_FIELD_MAP[scopingState.currentQuestionField]) {
    nextQuestionField = scopingState.currentQuestionField;
  } else if (needsInputFields[0]) {
    nextQuestionField = needsInputFields[0];
  }

  return {
    fields,
    sections,
    unresolvedFields,
    needsInputFields,
    pendingApprovals,
    nextQuestionField,
    coherenceIssues: scopingState.coherenceIssues || [],
  };
}

function recalculateScopingState(scopingState, options = {}) {
  hydrateScopingState(scopingState);

  if ('coherenceIssues' in options) {
    scopingState.coherenceIssues = normalizeCoherenceIssues(options.coherenceIssues);
  }

  const baselineSnapshot = buildScopingSnapshot(scopingState);
  const preferredField = normalizeTextValue(options.nextQuestionField);

  if (preferredField && SCOPING_FIELD_MAP[preferredField]) {
    scopingState.currentQuestionField = preferredField;
  } else if (
    !scopingState.currentQuestionField ||
    !baselineSnapshot.unresolvedFields.includes(scopingState.currentQuestionField)
  ) {
    scopingState.currentQuestionField = baselineSnapshot.needsInputFields[0] || null;
  }

  const snapshot = buildScopingSnapshot(scopingState);
  const resolvedCount = snapshot.fields.filter((field) => field.resolved).length;
  scopingState.progress = Math.round((resolvedCount / SCOPING_FIELDS.length) * 100);
  return snapshot;
}

function isSnapshotComplete(snapshot) {
  return snapshot.unresolvedFields.length === 0;
}

function extractAnthropicText(response) {
  if (!response || !Array.isArray(response.content)) return '';
  return response.content
    .filter((part) => part?.type === 'text')
    .map((part) => part.text || '')
    .join('\n')
    .trim();
}

function parseJsonObjectFromText(rawText) {
  const text = normalizeTextValue(rawText);
  if (!text) return null;

  const cleaned = text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/, '')
    .replace(/\s*```$/, '')
    .trim();

  const parseCandidate = (candidate) => {
    try {
      return JSON.parse(candidate);
    } catch {
      return null;
    }
  };

  const direct = parseCandidate(cleaned);
  if (direct) return direct;

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return parseCandidate(cleaned.slice(firstBrace, lastBrace + 1));
  }

  return null;
}

function normalizeAnswerOptions(rawOptions, limit = 5) {
  if (!Array.isArray(rawOptions)) return [];

  const dedupe = new Set();
  const options = [];

  for (const option of rawOptions) {
    const value = normalizeTextValue(option);
    if (!value) continue;
    const key = value.toLowerCase();
    if (dedupe.has(key)) continue;
    dedupe.add(key);
    options.push(value);
    if (options.length >= limit) break;
  }

  return options;
}

function resolveScopingTargetField(snapshot, context) {
  if (context?.fieldKeyHint && SCOPING_FIELD_MAP[context.fieldKeyHint]) {
    return context.fieldKeyHint;
  }

  if (snapshot?.nextQuestionField && SCOPING_FIELD_MAP[snapshot.nextQuestionField]) {
    return snapshot.nextQuestionField;
  }

  return null;
}

function isMetaNavigationAnswerOption(option) {
  const value = normalizeTextValue(option).toLowerCase();
  if (!value) return false;

  return (
    /\bthis\s+is\s+fine\b/.test(value) ||
    /\blooks?\s+good\b/.test(value) ||
    /\blet'?s\s+move\s+on\b/.test(value) ||
    /\bmove\s+on\b/.test(value) ||
    /\bskip\b/.test(value) ||
    /\bnext\s+question\b/.test(value) ||
    /\bno\s+changes?\s+needed\b/.test(value)
  );
}

function optionMatchesFieldIntent(option, fieldKey) {
  const value = normalizeTextValue(option).toLowerCase();
  if (!value) return false;
  if (!fieldKey || !SCOPING_FIELD_MAP[fieldKey]) return true;

  if (fieldKey === 'deliverables') {
    if (/(metric|kpi|benchmark|target|success\s*rate|latency|speed|uptime|budget\s*target|without\s+errors)/i.test(value)) {
      return false;
    }
    return /(app|service|dashboard|api|document|spec|specification|plan|roadmap|wireframe|prototype|test\s+plan|test\s+results|report|guide|handoff|runbook|workflow|integration)/i.test(value);
  }

  if (fieldKey === 'inScope') {
    if (/(metric|kpi|benchmark|target|budget\s*target|success\s*rate)/i.test(value)) {
      return false;
    }
    return true;
  }

  if (fieldKey === 'successCriteria') {
    if (/(wireframe|spec|document|roadmap|handoff|runbook|implementation\s+plan)/i.test(value)) {
      return false;
    }
    return true;
  }

  return true;
}

function buildSuggestedAnswerOptions(scopingState, snapshot, context, preferredOptions) {
  const targetField = resolveScopingTargetField(snapshot, context);
  const fieldNeedsValue = targetField
    ? !isFieldFilled(targetField, scopingState.charterFields[targetField])
    : false;

  const sanitize = (rawOptions) => {
    const normalized = normalizeAnswerOptions(rawOptions);
    if (!fieldNeedsValue) return normalized;
    return normalized.filter((option) => {
      if (isMetaNavigationAnswerOption(option)) return false;
      if (!optionMatchesFieldIntent(option, targetField)) return false;
      return true;
    });
  };

  const preferred = sanitize(preferredOptions);
  if (preferred.length > 0) return preferred;

  const fallback = sanitize(buildFallbackAnswerOptions(scopingState, snapshot, {
    ...context,
    fieldKeyHint: targetField || context?.fieldKeyHint || null,
  }));

  return fallback;
}

function buildFallbackAnswerOptions(scopingState, snapshot, context) {
  const targetField =
    (context?.fieldKeyHint && SCOPING_FIELD_MAP[context.fieldKeyHint] ? context.fieldKeyHint : null) ||
    snapshot.nextQuestionField;

  if (!targetField) return [];

  const projectName = normalizeTextValue(scopingState.projectData?.name) || 'this project';
  const repo = normalizeTextValue(scopingState.projectData?.repo);

  switch (targetField) {
    case 'mainGoal':
      return normalizeAnswerOptions([
        `Launch ${projectName} with a clear MVP and onboarding.`,
        `Improve reliability and speed for ${projectName} users.`,
        `Automate the manual workflow that ${projectName} currently depends on.`,
      ]);
    case 'successCriteria':
      return normalizeAnswerOptions([
        'Users can complete the main workflow without help.',
        'At least 80% of core tasks finish without errors.',
        'The team saves at least 30% of current manual effort.',
      ]);
    case 'deliverables':
      return normalizeAnswerOptions([
        'Project charter and delivery plan approved by stakeholders.',
        'Working application with the core workflow running end-to-end.',
        'Testing plan plus test results for the core workflow.',
      ]);
    case 'inScope':
      return normalizeAnswerOptions([
        'Scoping workflow, planning flow, and mission execution setup.',
        'War Room dashboard views required for launch.',
        'Validation and testing of core end-to-end flows.',
      ]);
    case 'outOfScope':
      return normalizeAnswerOptions([
        'Advanced analytics and custom reporting.',
        'Native mobile apps in this phase.',
        'Large-scale migration of historical data.',
      ]);
    case 'stakeholders':
      return normalizeAnswerOptions([
        'Project sponsor and final decision-maker.',
        'Primary business owner and operating team.',
        'Customer-facing team that will use the outcome.',
      ]);
    case 'techStack':
      return normalizeAnswerOptions([
        repo ? `Keep building on the existing codebase at ${repo}.` : '',
        'Use the current stack and only add tools when needed.',
        'Prefer simple, proven tools over new experimental frameworks.',
      ]);
    case 'currentState':
      return normalizeAnswerOptions([
        repo ? `There is already a codebase at ${repo}.` : 'No code exists yet.',
        'The process works manually but is slow and inconsistent.',
        'There is partial implementation, but key flows are missing.',
      ]);
    case 'endState':
      return normalizeAnswerOptions([
        'A stable version that users can run daily without support.',
        'A clear, repeatable workflow with measurable outcomes.',
        'A documented handoff-ready system the team can maintain.',
      ]);
    case 'targetDate':
      return normalizeAnswerOptions([
        'Within 2 weeks',
        'Within 1 month',
        'By end of quarter',
      ]);
    case 'budget':
      return normalizeAnswerOptions([
        'Use existing team capacity with no extra budget.',
        'Small budget for tools/services only.',
        'Fixed budget cap with staged delivery.',
      ]);
    case 'constraints':
      return normalizeAnswerOptions([
        'Must ship without increasing headcount.',
        'Must use approved tools and existing infrastructure.',
        'Must comply with legal/privacy requirements.',
      ]);
    case 'risks':
      return normalizeAnswerOptions([
        'Unclear requirements causing rework.',
        'Dependency delays from external systems.',
        'Limited team availability during delivery.',
      ]);
    case 'assumptions':
      return normalizeAnswerOptions([
        'Stakeholders can provide quick feedback each week.',
        'Current integrations remain available and stable.',
        'The team can focus on this scope without major interruptions.',
      ]);
    default:
      return [];
  }
}

function normalizeScopingDecision(rawDecision) {
  const updates = Array.isArray(rawDecision?.fieldUpdates)
    ? rawDecision.fieldUpdates
    : [];

  const fieldUpdates = [];
  for (const update of updates) {
    const fieldKey = normalizeTextValue(update?.fieldKey);
    if (!fieldKey || !SCOPING_FIELD_MAP[fieldKey]) continue;
    if (!('value' in (update || {}))) continue;
    fieldUpdates.push({
      fieldKey,
      value: update.value,
    });
  }

  const nextQuestionField = normalizeTextValue(rawDecision?.nextQuestionField);
  const status = normalizeTextValue(rawDecision?.status);

  return {
    assistantMessage: normalizeTextValue(rawDecision?.assistantMessage),
    fieldUpdates,
    coherenceIssues: normalizeCoherenceIssues(rawDecision?.coherenceIssues),
    answerOptions: normalizeAnswerOptions(rawDecision?.answerOptions),
    nextQuestionField: SCOPING_FIELD_MAP[nextQuestionField] ? nextQuestionField : null,
    status: SCOPING_ALLOWED_STATUSES.has(status) ? status : 'in_progress',
  };
}

function applyFieldUpdates(scopingState, updates) {
  if (!Array.isArray(updates) || updates.length === 0) return [];

  const changedFields = [];
  for (const update of updates) {
    const field = SCOPING_FIELD_MAP[update.fieldKey];
    if (!field) continue;

    const previous = field.type === 'list'
      ? ensureList(scopingState.charterFields[update.fieldKey])
      : normalizeTextValue(scopingState.charterFields[update.fieldKey]);
    const next = coerceFieldValue(update.fieldKey, update.value);

    if (field.type === 'list') {
      const nextList = ensureList(next);
      if (JSON.stringify(previous) === JSON.stringify(nextList)) continue;
      scopingState.charterFields[update.fieldKey] = nextList;
    } else {
      const nextText = normalizeTextValue(next);
      if (previous === nextText) continue;
      scopingState.charterFields[update.fieldKey] = nextText || null;
    }

    changedFields.push(update.fieldKey);
  }

  if (changedFields.length > 0) {
    scopingState.acceptedFields = scopingState.acceptedFields.filter(
      (fieldKey) => !changedFields.includes(fieldKey)
    );
  }

  return changedFields;
}

function buildScopingContext(scopingState, context, snapshot) {
  const charterFields = {};
  for (const field of SCOPING_FIELDS) {
    charterFields[field.key] = scopingState.charterFields[field.key];
  }

  return {
    trigger: context.trigger,
    focusFieldHint: context.fieldKeyHint || null,
    latestUserMessage: context.userMessage || '',
    project: {
      name: scopingState.projectData?.name || '',
      slug: scopingState.projectData?.slug || '',
      description: scopingState.projectData?.description || '',
      repo: scopingState.projectData?.repo || '',
      crewModel: scopingState.charterFields?.crewModel || `${FLEETURE_CREW_BLUEPRINT.length} specialist agents`,
    },
    fields: SCOPING_FIELDS,
    charterFields,
    acceptedFields: scopingState.acceptedFields,
    unresolvedFields: snapshot.unresolvedFields,
    needsInputFields: snapshot.needsInputFields,
    pendingApprovals: snapshot.pendingApprovals,
    coherenceIssues: snapshot.coherenceIssues,
    nextQuestionField: snapshot.nextQuestionField,
    recentConversation: scopingState.conversationHistory.slice(-12).map((entry) => ({
      from: entry.from,
      message: entry.message,
      timestamp: entry.timestamp,
    })),
  };
}

async function requestScopingDecision(scopingState, context, snapshot) {
  if (!SCOPING_CLIENT) return null;

  const promptPayload = buildScopingContext(scopingState, context, snapshot);

  const response = await Promise.race([
    SCOPING_CLIENT.messages.create({
      model: SCOPING_MODEL,
      temperature: 0.2,
      max_tokens: 1400,
      system: SCOPING_AGENT_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: `Scoping context:\n${JSON.stringify(promptPayload, null, 2)}\n\nReturn JSON only.`,
        },
      ],
    }),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Scoping model timeout')), 12000)
    ),
  ]);

  const text = extractAnthropicText(response);
  const parsed = parseJsonObjectFromText(text);
  if (!parsed) {
    throw new Error('Scoping assistant returned a non-JSON response');
  }

  return normalizeScopingDecision(parsed);
}

function buildFallbackScopingMessage(snapshot, context = {}) {
  if (isSnapshotComplete(snapshot)) {
    return 'Scoping is complete and coherent. Click Proceed to finalize your project charter.';
  }

  if (snapshot.needsInputFields.length > 0) {
    const nextField = snapshot.nextQuestionField || snapshot.needsInputFields[0];
    const question = SCOPING_FIELD_MAP[nextField]?.question || 'Please share a bit more detail.';
    return `Thanks. Let's keep going.\n\n${question}`;
  }

  return 'Tell me what you want to refine, and I will update the charter.';
}

function buildLocalFallbackDecision(scopingState, context, snapshot) {
  if (context.trigger !== 'message') {
    return {
      changedFields: [],
      coherenceIssues: scopingState.coherenceIssues || [],
      nextQuestionField: snapshot.nextQuestionField,
      status: isSnapshotComplete(snapshot) ? 'complete' : 'in_progress',
    };
  }

  const message = normalizeTextValue(context.userMessage);
  if (!message) {
    return {
      changedFields: [],
      coherenceIssues: scopingState.coherenceIssues || [],
      nextQuestionField: snapshot.nextQuestionField,
      status: 'in_progress',
    };
  }

  const targetField =
    (context.fieldKeyHint && SCOPING_FIELD_MAP[context.fieldKeyHint] ? context.fieldKeyHint : null) ||
    (scopingState.currentQuestionField && SCOPING_FIELD_MAP[scopingState.currentQuestionField]
      ? scopingState.currentQuestionField
      : null) ||
    snapshot.needsInputFields[0] ||
    null;

  if (!targetField) {
    return {
      changedFields: [],
      coherenceIssues: scopingState.coherenceIssues || [],
      nextQuestionField: null,
      status: isSnapshotComplete(snapshot) ? 'complete' : 'in_progress',
    };
  }

  const previous = scopingState.charterFields[targetField];
  scopingState.charterFields[targetField] = coerceFieldValue(targetField, message);
  const changed = JSON.stringify(previous) !== JSON.stringify(scopingState.charterFields[targetField]);
  if (changed) {
    scopingState.acceptedFields = scopingState.acceptedFields.filter((fieldKey) => fieldKey !== targetField);
  }

  return {
    changedFields: changed ? [targetField] : [],
    coherenceIssues: scopingState.coherenceIssues || [],
    nextQuestionField: targetField,
    status: 'in_progress',
  };
}

async function processScopingTurn(scopingState, options = {}) {
  hydrateScopingState(scopingState);
  seedScopingFromProjectData(scopingState);

  const context = {
    trigger: options.trigger || 'message',
    userMessage: normalizeTextValue(options.userMessage),
    fieldKeyHint:
      options.fieldKeyHint && SCOPING_FIELD_MAP[options.fieldKeyHint]
        ? options.fieldKeyHint
        : null,
  };

  let snapshot = recalculateScopingState(scopingState);

  if (context.trigger === 'message' && !context.userMessage) {
    return {
      message: 'Share your answer in plain language and I will update the scope.',
      progress: scopingState.progress,
      complete: false,
      readyToProceed: false,
      suggestedAnswers: buildSuggestedAnswerOptions(scopingState, snapshot, context),
      snapshot,
    };
  }

  let decision = null;
  let usedModel = false;

  if (context.trigger === 'bootstrap') {
    const nextField =
      snapshot.needsInputFields[0] ||
      snapshot.nextQuestionField ||
      null;
    const nextLabel = nextField ? SCOPING_FIELD_MAP[nextField]?.label : null;
    const nextQuestion = nextField ? SCOPING_FIELD_MAP[nextField]?.question : null;
    decision = {
      assistantMessage: nextField
        ? `I drafted the charter from your brief and filled what I can. Next, let's confirm "${nextLabel}". ${nextQuestion}`
        : 'I drafted the charter from your brief. Review the checklist and click Proceed when everything looks right.',
      fieldUpdates: [],
      coherenceIssues: snapshot.coherenceIssues || [],
      answerOptions: buildFallbackAnswerOptions(scopingState, snapshot, {
        ...context,
        fieldKeyHint: nextField,
      }),
      nextQuestionField: nextField,
      status: 'in_progress',
    };
  } else if (SCOPING_CLIENT) {
    try {
      decision = await requestScopingDecision(scopingState, context, snapshot);
      usedModel = true;
    } catch (err) {
      console.error('[dashboard] Scoping assistant fallback:', err.message);
    }
  }

  if (decision) {
    applyFieldUpdates(scopingState, decision.fieldUpdates);
    snapshot = recalculateScopingState(scopingState, {
      coherenceIssues: decision.coherenceIssues,
      nextQuestionField: decision.nextQuestionField || context.fieldKeyHint,
    });
  } else {
    const fallbackDecision = buildLocalFallbackDecision(scopingState, context, snapshot);
    snapshot = recalculateScopingState(scopingState, {
      coherenceIssues: fallbackDecision.coherenceIssues,
      nextQuestionField: fallbackDecision.nextQuestionField,
    });
  }

  const complete = isSnapshotComplete(snapshot);
  const readyToProceed = complete;
  const suggestedAnswers = buildSuggestedAnswerOptions(
    scopingState,
    snapshot,
    context,
    decision?.answerOptions || []
  );

  let agentMessage = decision?.assistantMessage;
  if (!agentMessage) {
    agentMessage = buildFallbackScopingMessage(snapshot, context);
  }

  if (!usedModel && !SCOPING_CLIENT && context.trigger === 'bootstrap') {
    agentMessage = `${agentMessage}\n\nNote: add ANTHROPIC_API_KEY to ${USER_CONFIG_ENV_PATH} and restart dashboard to enable natural scoping guidance.`;
  }

  agentMessage = clampAssistantMessage(agentMessage);

  return {
    message: agentMessage,
    progress: scopingState.progress,
    complete,
    readyToProceed,
    suggestedAnswers,
    snapshot,
  };
}

/**
 * Process user message during scoping conversation.
 * Returns next agent message and updates charter fields.
 */
async function processScopingMessage(scopingState, userMessage, fieldKeyHint) {
  return processScopingTurn(scopingState, {
    trigger: 'message',
    userMessage,
    fieldKeyHint,
  });
}

async function processFieldApproval(scopingState, fieldKey, approved) {
  if (!SCOPING_FIELD_MAP[fieldKey]) {
    throw new Error(`Unknown fieldKey: ${fieldKey}`);
  }

  if (approved) {
    if (!isFieldFilled(fieldKey, scopingState.charterFields[fieldKey])) {
      throw new Error(`Cannot approve "${SCOPING_FIELD_MAP[fieldKey].label}" before it has a value`);
    }
    if (!scopingState.acceptedFields.includes(fieldKey)) {
      scopingState.acceptedFields.push(fieldKey);
    }
  } else {
    scopingState.acceptedFields = scopingState.acceptedFields.filter((entry) => entry !== fieldKey);
  }

  return processScopingTurn(scopingState, {
    trigger: 'approval',
    fieldKeyHint: approved ? null : fieldKey,
  });
}

/**
 * Generate final PROJECT_CHARTER.md file
 */
async function generateProjectCharter(projectDir, charterFields) {
  const charterPath = join(projectDir, 'PROJECT_CHARTER.md');
  const deliverables = ensureList(charterFields.deliverables);
  const successCriteria = ensureList(charterFields.successCriteria);
  const stakeholders = ensureList(charterFields.stakeholders);
  const inScope = ensureList(charterFields.inScope);
  const outOfScope = ensureList(charterFields.outOfScope);
  const constraints = ensureList(charterFields.constraints);
  const assumptions = ensureList(charterFields.assumptions);
  const risks = ensureList(charterFields.risks);
  const primaryObjective = normalizeTextValue(charterFields.mainGoal) || 'Not yet specified';
  const budget = normalizeTextValue(charterFields.budget) || 'Not yet specified';
  const timeline = normalizeTextValue(charterFields.targetDate) || 'Not yet specified';
  const techStack = normalizeTextValue(charterFields.techStack) || 'Not yet specified';
  const currentState = normalizeTextValue(charterFields.currentState) || 'Not yet specified';
  const endState = normalizeTextValue(charterFields.endState) || 'Not yet specified';
  const crewModel = normalizeTextValue(charterFields.crewModel) || `${FLEETURE_CREW_BLUEPRINT.length} specialist agents`;
  const noItems = '- Not yet specified';

  const content = `# Project Charter: ${charterFields.projectName}

## Executive Summary
**Project Slug:** ${charterFields.slug}
**Created:** ${new Date().toISOString().split('T')[0]}
**Repository:** ${charterFields.repo || 'Not specified'}
**Crew Model:** ${crewModel}

## Project Description
${charterFields.description || 'No description provided.'}

## Objectives & Goals
**Primary Objective:**
${primaryObjective}

**Success Criteria:**
${successCriteria.length > 0 ? successCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n') : noItems}

## Deliverables
${deliverables.length > 0 ? deliverables.map((item) => `- ${item}`).join('\n') : noItems}

## Scope
**In Scope:**
${inScope.length > 0 ? inScope.map(item => `- ${item}`).join('\n') : noItems}

**Out of Scope:**
${outOfScope.length > 0 ? outOfScope.map(item => `- ${item}`).join('\n') : noItems}

## Stakeholders
${stakeholders.length > 0 ? stakeholders.map((item) => `- ${item}`).join('\n') : noItems}

## Budget & Constraints
**Budget:**
${budget}

**Constraints:**
${constraints.length > 0 ? constraints.map((item) => `- ${item}`).join('\n') : noItems}

## Technical Context
**Technology Stack:**
${techStack}

**Current State:**
${currentState}

**Desired End State:**
${endState}

## Timeline
**Target Completion:** ${timeline}

## Risks & Assumptions
**Key Assumptions:**
${assumptions.length > 0 ? assumptions.map(a => `- ${a}`).join('\n') : noItems}

**Potential Risks:**
${risks.length > 0 ? risks.map(r => `- ${r}`).join('\n') : noItems}

## Approval
**Charter Approved By:** Scoping Agent
**Date:** ${new Date().toISOString().split('T')[0]}
**Ready for Handoff to Orchestrator:** YES
`;

  await writeFile(charterPath, content, 'utf-8');

  return charterPath;
}

// ============================================================
// START
// ============================================================
export async function startDashboard(projectSlug, port) {
  const actualPort = port || PORT;
  
  // Start poll loop
  setInterval(pollLoop, POLL_INTERVAL);
  setTimeout(pollLoop, 200); // immediate first poll
  
  return new Promise((resolve, reject) => {
    server.listen(actualPort, () => {
      console.log(`[dashboard] War Room at http://localhost:${actualPort}`);
      console.log(`[dashboard] WebSocket at ws://localhost:${actualPort}/ws`);
      console.log(`[dashboard] Project: ${projectSlug || 'none'}`);
      resolve(server);
    });
    server.on('error', reject);
  });
}

// If run directly
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startDashboard(DASHBOARD_FIXED_SLUG, PORT).catch(err => {
    console.error('Failed to start dashboard:', err);
    process.exit(1);
  });
}
