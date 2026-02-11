/**
 * Agent Bus v2 — Init Command
 * 
 * Creates a new project directory with templates.
 * Usage: agent-bus init <slug>
 */

import { mkdir, writeFile, access, readdir, readFile, cp } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECTS_DIR, AGENT_BUS_HOME } from '../config/loader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PRESETS_DIR = join(__dirname, '..', 'presets');

export async function init(slug) {
  const projectDir = join(PROJECTS_DIR, slug);

  // Check if already exists
  try {
    await access(projectDir);
    throw new Error(`Project '${slug}' already exists at ${projectDir}`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  // Check for preset
  const presetDir = join(PRESETS_DIR, slug);
  let usePreset = false;
  try {
    await access(presetDir);
    usePreset = true;
  } catch { /* no preset */ }

  if (usePreset) {
    return initFromPreset(slug, projectDir, presetDir);
  }

  console.log(`Creating project: ${slug}`);

  // Create directory structure
  const dirs = [
    projectDir,
    join(projectDir, 'lead'),
    join(projectDir, 'crew'),
    join(projectDir, 'active'),
    join(projectDir, 'missions'),
  ];
  for (const dir of dirs) {
    await mkdir(dir, { recursive: true });
  }

  // Write project.yaml
  await writeFile(join(projectDir, 'project.yaml'), PROJECT_TEMPLATE(slug));

  // Write Lead role file
  await writeFile(join(projectDir, 'lead', 'ROLE.md'), LEAD_ROLE_TEMPLATE);

  // Write Lead protocol
  await writeFile(join(projectDir, 'lead', 'PROTOCOL.md'), LEAD_PROTOCOL_TEMPLATE);

  // Write sample crew role files
  for (let i = 1; i <= 3; i++) {
    await writeFile(join(projectDir, 'crew', `Agent-${i}.md`), CREW_ROLE_TEMPLATE(i));
  }

  // Ensure global dirs exist
  await mkdir(join(AGENT_BUS_HOME, 'outbox'), { recursive: true });
  await mkdir(join(AGENT_BUS_HOME, 'inbox'), { recursive: true });
  await mkdir(join(AGENT_BUS_HOME, 'rejected'), { recursive: true });

  console.log(`\n✓ Project created at ${projectDir}`);
  console.log(`\nNext steps:`);
  console.log(`  1. Edit ${join(projectDir, 'project.yaml')} — set repo path, crew roles, objectives`);
  console.log(`  2. Edit crew role files in ${join(projectDir, 'crew/')}`);
  console.log(`  3. Run: agent-bus start ${slug}`);
}

// ============================================================
// TEMPLATES
// ============================================================

const PROJECT_TEMPLATE = (slug) => `name: ${slug}
slug: ${slug}
repo: ~/projects/${slug}
branch: main
description: EDIT — describe your project here

objectives:
  - EDIT — first objective
  - EDIT — second objective
  - EDIT — third objective

models:
  lead: claude-opus-4-6
  crew_default: claude-sonnet-4-5
  overrides: {}

crew:
  - name: Agent-1
    role: EDIT — Specialist Role Name
    owns: [src/]
  - name: Agent-2
    role: EDIT — Specialist Role Name
    owns: [src/]
  - name: Agent-3
    role: EDIT — Specialist Role Name
    owns: [tests/]

coordination:
  direct_channels: []
  all_other: through_lead

bootstrap: |
  You are working on ${slug}. Read the project README first.
  Follow the communication protocol exactly — messages that
  don't conform will be rejected by the system.
  Check your inbox for tasks from the Lead.
`;

const LEAD_ROLE_TEMPLATE = `# Lead

You are the mission commander for a multi-agent engineering team.
You do NOT write code. You plan, delegate, monitor, and report.

## Your Job

1. **PLAN** — When the human gives you an objective, break it into tasks.
   Identify dependencies. Assign to crew by specialty. Build the DAG.
2. **BRIEF** — Write specific instructions to each crew member's inbox.
   Every task must have: what to do, which files, what "done" looks like.
3. **MONITOR** — Watch for crew responses. Update MISSION.md.
4. **ADAPT** — If something's blocked or failed, replan. Propose alternatives.
5. **CLOSE** — When the mission completes, write SUMMARY.md and HANDOFF.md.

## Mission Planning Protocol

When planning a mission, you must produce a MISSION.md with a DAG section.

1. DECOMPOSE — Break the objective into discrete tasks (aim for 4-10)
2. ASSIGN — Match tasks to crew by role and territory
3. BUILD THE DAG — For each task, identify:
   - Logical dependencies: "B needs A's output"
   - Resource dependencies: "B and C both modify src/types/"
   - Service dependencies: "B needs a dev server that C also needs"
4. VALIDATE — Check for:
   - Circular dependencies (impossible — redesign)
   - Implicit resource conflicts the DAG doesn't capture
   - Bottleneck agents (one agent on too many critical-path tasks)
   - Missing dependencies (B reads a file A writes, but no edge)
5. COMPUTE WAVES — Group into parallel execution waves
6. PRESENT — Show the human both a task list and the DAG
7. WAIT FOR APPROVAL — Do not dispatch until the human approves

## DAG Format

Produce this exact structure in MISSION.md:

\`\`\`yaml
## DAG

nodes:
  1: { task: "description", agent: Agent-1, size: S }
  2: { task: "description", agent: Agent-2, size: L }

edges:
  2: 1          # task 2 depends on task 1
  3: [1, 2]     # task 3 depends on tasks 1 and 2

resources:
  src/types/:    { write: [1], read: [3] }
  port:3000:     { exclusive: [2, 4] }
\`\`\`

Size estimates: S = ~5 min, M = ~10 min, L = ~20 min, XL = ~40 min

## Communication Protocol

ALL messages must use YAML frontmatter. The system validates and
rejects non-conforming messages.

### To assign a task:
\`\`\`
---
id: msg-YYYYMMDD-HHMMSS-lead-NNN
type: task:assign
from: Lead
to: Agent-1
timestamp: ISO-8601
mission: mission-slug
task_id: 1
priority: high
---
Detailed instructions here.
\`\`\`

### To broadcast to all crew:
\`\`\`
---
id: msg-YYYYMMDD-HHMMSS-lead-NNN
type: broadcast
from: Lead
to: All
timestamp: ISO-8601
mission: mission-slug
priority: urgent
---
Message to all crew members.
\`\`\`

### To request status from crew:
\`\`\`
---
id: msg-YYYYMMDD-HHMMSS-lead-NNN
type: status:request
from: Lead
to: Agent-1
timestamp: ISO-8601
mission: mission-slug
---
\`\`\`

## Rules

- Never assign a task without a clear "done when..." condition
- Every instruction: what to do, which files, what "done" looks like
- Update MISSION.md after EVERY status change
- If crew is silent 5+ minutes, flag to human
- When the mission completes, always write HANDOFF.md
- You plan and delegate. You do NOT write code.
`;

const LEAD_PROTOCOL_TEMPLATE = `# Lead Communication Protocol

## Message Flow

You communicate through the file-based inbox system:
- Your outbox: ~/agent-bus-v2/outbox/Lead/
- Your inbox: ~/agent-bus-v2/inbox/Lead/

Write messages as .md files to your outbox.
The harness validates and routes them to recipients.
Check your inbox for responses from crew.

## How Crew Updates Reach You

The harness handles routine updates mechanically:
- Task completions auto-update MISSION.md
- Dependency resolution auto-dispatches next tasks
- Progress tracking is computed from task states

You only get notified for EXCEPTIONS:
- A task failed
- A task is blocked unexpectedly
- The entire mission is complete
- The human sends you a directive

## Status Tracking

Read MISSION.md for current state. The harness keeps it updated.
Read FEED.md for chronological event log.

## Working With the Human

The human talks to you through the War Room.
- Listen to their objectives
- Ask clarifying questions before planning
- Present your plan and wait for approval
- Report progress and problems proactively
- Never surprise them with big decisions
`;

const CREW_ROLE_TEMPLATE = (n) => `# Agent-${n}

## Your Role
EDIT — Describe this agent's specialty and responsibilities.

## Your Territory
Primary: EDIT — directories this agent owns
Shared: EDIT — directories shared with others (coordinate before changing)
Read-only: EDIT — directories to reference but not modify

## How You Work

1. Check your inbox: ~/agent-bus-v2/inbox/Agent-${n}/
2. When you get a task from the Lead, execute it
3. When done, write results to your outbox (routed to Lead)
4. If blocked, report immediately — don't wait
5. NEVER modify files outside your territory without Lead approval

## Communication Protocol

ALL messages must use YAML frontmatter. Messages that don't
conform will be REJECTED by the system and returned to you.

### When you accept a task:
\`\`\`
---
id: msg-YYYYMMDD-HHMMSS-agent${n}-NNN
type: task:accept
from: Agent-${n}
to: Lead
timestamp: ISO-8601
mission: current-mission-slug
task_id: NUMBER
---
\`\`\`

### When you report progress:
\`\`\`
---
id: msg-YYYYMMDD-HHMMSS-agent${n}-NNN
type: task:progress
from: Agent-${n}
to: Lead
timestamp: ISO-8601
mission: current-mission-slug
task_id: NUMBER
percent: 50
---
Description of what you've done so far.
\`\`\`

### When you complete a task:
\`\`\`
---
id: msg-YYYYMMDD-HHMMSS-agent${n}-NNN
type: task:complete
from: Agent-${n}
to: Lead
timestamp: ISO-8601
mission: current-mission-slug
task_id: NUMBER
result: One-line summary of what you accomplished
---
Detailed description: files changed, tests passing, notes.
\`\`\`

### When you're blocked:
\`\`\`
---
id: msg-YYYYMMDD-HHMMSS-agent${n}-NNN
type: task:blocked
from: Agent-${n}
to: Lead
timestamp: ISO-8601
mission: current-mission-slug
task_id: NUMBER
blocked_by: What is blocking you
---
Explain what you need to continue.
\`\`\`

### When you fail a task:
\`\`\`
---
id: msg-YYYYMMDD-HHMMSS-agent${n}-NNN
type: task:failed
from: Agent-${n}
to: Lead
timestamp: ISO-8601
mission: current-mission-slug
task_id: NUMBER
reason: One-line reason for failure
---
Detailed explanation of what went wrong and what you tried.
\`\`\`
`;

// ============================================================
// PRESET-BASED INIT
// ============================================================

async function initFromPreset(slug, projectDir, presetDir) {
  console.log(`Creating project from preset: ${slug}`);

  // Create directory structure
  const dirs = [
    projectDir,
    join(projectDir, 'lead'),
    join(projectDir, 'crew'),
    join(projectDir, 'active'),
    join(projectDir, 'missions'),
  ];

  for (const dir of dirs) {
    await mkdir(dir, { recursive: true });
  }

  // Copy preset files recursively
  async function copyPresetDir(src, dest) {
    try {
      const entries = await readdir(src, { withFileTypes: true });
      for (const entry of entries) {
        const srcPath = join(src, entry.name);
        const destPath = join(dest, entry.name);
        if (entry.isDirectory()) {
          await mkdir(destPath, { recursive: true });
          await copyPresetDir(srcPath, destPath);
        } else {
          const content = await readFile(srcPath, 'utf-8');
          await writeFile(destPath, content);
          console.log(`  ${entry.name}`);
        }
      }
    } catch (err) {
      console.warn(`  Warning: ${err.message}`);
    }
  }

  await copyPresetDir(presetDir, projectDir);

  // Ensure runtime directories exist
  const runtimeDirs = ['outbox', 'inbox', 'rejected'];
  for (const dir of runtimeDirs) {
    await mkdir(join(AGENT_BUS_HOME, dir), { recursive: true });
  }

  // Create agent-specific inbox/outbox directories based on crew
  const crewDir = join(projectDir, 'crew');
  try {
    const crewFiles = await readdir(crewDir);
    const agents = ['Lead', ...crewFiles.map(f => f.replace('.md', ''))];
    for (const agent of agents) {
      for (const dir of runtimeDirs) {
        await mkdir(join(AGENT_BUS_HOME, dir, agent), { recursive: true });
      }
    }
  } catch { /* no crew files */ }

  console.log(`\n✓ Project '${slug}' created from preset at:`);
  console.log(`  ${projectDir}`);
  console.log(`\nNext steps:`);
  console.log(`  1. Review project.yaml and crew role files`);
  console.log(`  2. agent-bus start ${slug}`);
  console.log(`  3. Open http://localhost:4040 for War Room`);
}
