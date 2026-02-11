# Agent Bus v2 — Multi-Agent Orchestration Architecture

## What This Document Is

A design document for the next version of Agent Bus — a system where a human (Saleh) works with coordinated AI agents to build software. This document defines the layers, naming conventions, memory architecture, and workflow based on research into CrewAI, Claude Code Agent Teams, AWS Agent Squad, LangGraph, AgentOrchestra, and community patterns.

---

## The Problem We're Solving

Building real software requires more than one agent typing code. It requires:

- **Planning** — understanding a codebase, breaking work into tasks, assigning specialists
- **Coordination** — agents working in parallel without stepping on each other
- **Memory** — picking up a project weeks later without losing context
- **Isolation** — switching between projects cleanly, no context bleed
- **Observability** — seeing what every agent is doing, progress tracking, blockers

Current Agent Bus gave us valuable lessons: terminal capture works, file-based inboxes are debuggable, a web dashboard makes agents observable, and tmux provides cheap parallelism. But the system lacked intelligent orchestration, project-scoped context, mission planning, progress tracking, and — critically — structured communication enforcement. Agent Bus v2 is a new system built on those lessons.

---

## The Four Layers

After researching how CrewAI, Claude Code Agent Teams, and others structure multi-agent systems, we arrived at four distinct layers. Each has a clear job, a consistent name, and a defined lifecycle.

### Naming Convention: The Mission Operations Metaphor

Every name comes from the same domain — a team executing a mission. This makes it immediately clear what each component does.

| Layer | Name | What It Is | Intelligence | Lifecycle |
|-------|------|------------|-------------|-----------|
| 1 | **Planner** | AI conversation that designs the project setup | AI (Claude) | Temporary — runs once per project, or when restructuring |
| 2 | **Launchpad** | CLI/script that spins up the environment | Code (bash/node) | Mechanical — runs on `agent-bus start <project>` |
| 3 | **Lead** | AI agent that commands missions from the War Room | AI agent (persistent) | Lives for the duration of a project session |
| 4 | **Crew** | AI agents that execute tasks | AI agents (ephemeral) | Spun up per mission, shut down when done |

And the **War Room** is the UI — the single screen where the human interacts with the Lead and monitors everything.

---

## Layer 1: The Planner

**What it is:** An AI conversation (could be Claude in chat, or a dedicated agent) that you talk to ONCE when setting up a new project. It's the "casting director" — it figures out who you need and writes their scripts.

**What it does:**

1. You point it at a repo: "Here's Context Foundry. It's a TypeScript knowledge graph system. Our goals are to fix chunking, build the API, and ship a demo."
2. It scans the repo structure — reads README, ARCHITECTURE.md, package.json, directory tree
3. It asks clarifying questions: "I see you have Neo4j and a REST API. Should one agent own the graph layer and another the API? What about testing?"
4. It **designs the team** — decides how many crew members, what each one specializes in
5. It **writes all the config files**:
   - `project.yaml` — project metadata, repo path, objectives
   - `crew/agent-1.md` through `crew/agent-N.md` — role files for each crew member
   - `lead/ROLE.md` — the Lead's instructions for this project
   - `lead/BRIEFING.md` — what the Lead needs to know about the codebase

**What it produces:**

```yaml
# ~/agent-bus/projects/context-foundry/project.yaml
name: Context Foundry
slug: context-foundry
repo: ~/projects/context-foundry
branch: main
description: >
  Organizational object permanence for AI. Knowledge graph system
  that refuses to hallucinate and admits uncertainty.
  TypeScript, Neo4j, REST API.

objectives:
  - Fix entity chunking pipeline (current: 12 entities, target: 55+)
  - Build REST API for graph queries
  - Ship browser demo with real document ingestion

crew_size: 4
crew:
  - name: Agent-1
    role: Graph Engine Specialist
    owns: src/graph/, src/chunker/
    tools: [neo4j, typescript]

  - name: Agent-2
    role: API & Integration
    owns: src/api/, src/routes/
    tools: [typescript, express]

  - name: Agent-3
    role: Frontend & Demo
    owns: src/ui/, public/
    tools: [react, typescript]

  - name: Agent-4
    role: Testing & Quality
    owns: tests/, scripts/
    tools: [jest, typescript]

bootstrap: |
  You are working on Context Foundry. Read ARCHITECTURE.md first.
  The codebase is TypeScript with Neo4j for the graph store.
  Key directories: src/graph/, src/chunker/, src/api/, src/ui/
  NEVER modify files outside your assigned directories without
  coordinating through the Lead first.
```

**Inspired by:** CrewAI's "role, goal, backstory" pattern for agent definition; Dream Team plugin's 5-phase workflow (Scope → Team-Plan → Assemble → Train → Execute); the "80% planning, 20% execution" philosophy from Addy Osmani.

**Key insight from research:** CrewAI found that "more specific role = better response." Our Planner should generate detailed, specific role files — not generic "you are a coder" descriptions. Each crew member gets a backstory, a specialty, specific directories they own, and patterns they should follow.

---

## Layer 2: The Launchpad

**What it is:** A CLI command. No AI, no intelligence. It reads the files the Planner created and mechanically boots everything up.

```bash
agent-bus start context-foundry
```

**What it does:**

1. Reads `projects/context-foundry/project.yaml`
2. Creates a tmux session with the right number of panes
3. Bootstraps each crew member with their role file and project context
4. Starts the Lead agent with the project's Lead config
5. Starts the daemon (inbox watcher)
6. Starts the dashboard server
7. Opens the War Room in the browser

**What it also handles:**

- `agent-bus stop` — parks the current project (see Memory Architecture below)
- `agent-bus switch premisia` — parks current, launches Premisia
- `agent-bus list` — shows all configured projects
- `agent-bus status` — shows what's running

**Inspired by:** The mechanical nature of Claude Code's tmux pane spawning; CrewAI's "Flow" concept (deterministic backbone that invokes intelligent agents at specific steps).

**Key design decision:** The Launchpad is NOT an agent. This is deliberate. Research from CrewAI's architecture paper says: "Putting everything in agents when some of it should be code — you can't debug it appropriately, costs spiral, behavior is somewhat unpredictable." The Launchpad is infrastructure. It should be reliable, fast, and dumb.

---

## Layer 3: The Lead

**What it is:** A dedicated AI agent that lives in the War Room. It's your partner for planning and executing missions. You never talk directly to the crew — you talk to the Lead, and the Lead manages the crew.

**What it does:**

### Planning Phase (with you)
- You describe what you want: "We need to fix the chunking pipeline. It's only extracting 12 entities from test documents, should be 55+."
- The Lead asks clarifying questions, proposes a plan
- The Lead produces a **Mission Brief** — a structured plan with tasks, assignments, dependencies, and success criteria
- You review, adjust, approve

### Execution Phase (managing crew)
- Writes tailored instructions to each crew member's inbox — not the same message, but specific context per agent
- Monitors crew inboxes for responses
- Updates the Mission Board (MISSION.md) after every status change
- Detects blockers: "Agent-3 hasn't responded in 5 minutes"
- Handles dependencies: "Agent-2 can't start the API routes until Agent-1 finishes the schema"
- Reports to you: structured status updates, not raw terminal noise

### Resolution Phase
- When all tasks are done, produces a **Mission Summary**
- Updates project memory for future sessions

**The Lead's ROLE.md:**

```markdown
# Lead

You are the mission commander for a multi-agent engineering team.
You do NOT write code. You plan, delegate, monitor, and report.

## Your Crew
Read the crew roster in ~/agent-bus/projects/{active}/crew/
Each crew member has an inbox at ~/agent-bus/inboxes/{name}.md

## Communication Protocol
To assign a task, write to a crew member's inbox:
---
from: Lead
type: task
task_id: 3
priority: high
depends_on: [1]
---
[Detailed instructions here]

## How You Work
1. PLAN — Break objectives into tasks with clear deliverables
2. BRIEF — Write to crew inboxes with specific instructions
3. MONITOR — Check inboxes for responses, update MISSION.md
4. ADAPT — If blocked, propose a replan to the human
5. CLOSE — When done, write SUMMARY.md and HANDOFF.md

## Rules
- Never assign a task without a clear "done when..." condition
- Every instruction must include: what to do, which files, what "done" looks like
- Update MISSION.md after EVERY status change
- If a crew member is silent for 5+ minutes, flag it to the human
- If a task is blocked, propose alternatives — don't just wait
- When a mission completes, always write HANDOFF.md for future sessions
```

**Inspired by:** Claude Code's "Team Lead" pattern; CrewAI's hierarchical process with a manager agent; AWS Agent Squad's "Supervisor Agent" pattern.

**Key insight from research:** Anthropic's own data shows "a multi-agent system with Claude Opus 4 as the lead agent and Claude Sonnet 4 subagents outperformed single-agent Claude Opus 4 by 90.2%." The Lead should run the most capable model (Opus). Crew can run Sonnet or even Haiku for cost efficiency.

---

## Layer 4: The Crew

**What they are:** Specialized AI agents that do the actual work. Each one has a defined role, owns specific parts of the codebase, and communicates only through the inbox protocol.

**Key properties:**

- **Scoped context** — each crew member boots with ONLY their role file and the project bootstrap. They don't see other crew members' contexts.
- **Owned directories** — each crew member knows which files they're responsible for. If they need to touch something outside their area, they coordinate through the Lead.
- **Ephemeral per mission** — crew members can be shut down and respawned. Their work persists in the codebase and in the Lead's mission logs, not in their own memory.
- **Model-flexible** — different crew members can run different models based on task complexity. The Graph Engine Specialist might need Opus for complex architectural decisions. The Testing agent might run fine on Sonnet.

**Crew member role file example:**

```markdown
# Agent-1: Graph Engine Specialist

## Your Role
You own the knowledge graph engine for Context Foundry.
Your expertise: entity extraction, relationship mapping, Neo4j queries,
chunking algorithms.

## Your Territory
Primary: src/graph/, src/chunker/
Shared: src/types/ (coordinate with API agent before changing)
Read-only: src/api/ (reference only, don't modify)

## Current State
Read ARCHITECTURE.md for system overview.
Last session: Fixed chunking pipeline, improved from 12 to 55 entities.
Known issues: Relationship wiring has edge cases with nested entities.

## How You Work
- Check your inbox at ~/agent-bus/inboxes/Agent-1.md
- When you receive a task from the Lead, execute it
- When done, write your results to the Lead's inbox
- If blocked, write to the Lead explaining what you need
- NEVER modify files outside your territory without Lead approval
```

**Inspired by:** CrewAI's role-based agent design with "role, goal, backstory"; Claude Code Agent Teams' teammate pattern where each teammate gets their own context window; the "context isolation" principle found across ALL frameworks researched.

**Key insight from research:** Context isolation is the single most important pattern. From MongoDB's multi-agent memory research: "Session boundaries isolate memory by project, user, or task domain. This prevents information leakage between unrelated workstreams." Every crew member gets scoped context. Period.

---

## Memory Architecture

This is where our system differs from most frameworks. We need **project persistence** — the ability to park a project, switch to something else, and come back weeks later with full context.

### Three Types of Memory

| Type | What | Where | Lifespan |
|------|------|-------|----------|
| **Project Memory** | Everything about a project across all sessions | `projects/{name}/` | Permanent until deleted |
| **Mission Memory** | Plan, progress, decisions for one mission | `projects/{name}/active/` | One mission lifecycle |
| **Crew Memory** | Role files, territory, current state | `projects/{name}/crew/` | Updated by Planner, read by crew |

### File Structure

```
~/agent-bus/
├── config.yaml                     # Global settings
├── launchpad.sh                    # The startup script
├── daemon.sh                       # Inbox watcher
│
├── projects/                       # One folder per project
│   ├── context-foundry/
│   │   ├── project.yaml            # Project config (from Planner)
│   │   │
│   │   ├── lead/                   # Lead's project-specific memory
│   │   │   ├── ROLE.md             # Lead's permanent instructions
│   │   │   ├── BRIEFING.md         # Project overview for the Lead
│   │   │   └── PROTOCOL.md         # Communication protocol
│   │   │
│   │   ├── crew/                   # Crew role files (from Planner)
│   │   │   ├── Agent-1.md          # Graph Engine Specialist
│   │   │   ├── Agent-2.md          # API & Integration
│   │   │   ├── Agent-3.md          # Frontend & Demo
│   │   │   └── Agent-4.md          # Testing & Quality
│   │   │
│   │   ├── active/                 # Current mission (only ONE)
│   │   │   ├── MISSION.md          # Living plan — tasks, status, progress
│   │   │   ├── DECISIONS.md        # Why we chose X over Y
│   │   │   └── FEED.md             # Chronological event log
│   │   │
│   │   ├── missions/               # Completed mission archive
│   │   │   ├── 2026-02-10-chunking-fix/
│   │   │   │   ├── MISSION.md      # Final state
│   │   │   │   ├── DECISIONS.md
│   │   │   │   ├── FEED.md
│   │   │   │   └── SUMMARY.md      # What was accomplished
│   │   │   └── 2026-02-15-api-build/
│   │   │       └── ...
│   │   │
│   │   └── HANDOFF.md              # Always-current project state
│   │                                # (updated when parking project)
│   │
│   ├── premisia/
│   │   └── ...                     # Same structure
│   │
│   └── qayas/
│       └── ...
│
├── inboxes/                        # Active inboxes (runtime only)
│   ├── Lead.md
│   ├── Agent-1.md
│   ├── Agent-2.md
│   └── ...
│
├── templates/                      # Blank templates
│   ├── MISSION.template.md
│   ├── HANDOFF.template.md
│   └── project.template.yaml
│
└── dashboard/                      # War Room UI
    ├── server.js
    └── app.html
```

### The HANDOFF.md Pattern

This is the critical file for project resumption. When you park a project, the Lead writes HANDOFF.md — a concise brief designed for a **cold-start version of itself** to read and immediately understand where things stand.

```markdown
# Context Foundry — Handoff

## Last Session: 2026-02-10

## Project State: IN PROGRESS

## What's Done
- Chunking pipeline fixed: 12 → 55 entities (validated)
- Relationship wiring bug resolved for nested entities
- A/B evaluation complete: CF won 12-3 vs GraphRAG

## What's In Progress
- REST API for graph queries (Agent-2 had routes scaffolded)
- Browser demo (Agent-3 had React shell, needs API integration)

## What's Blocked
- Nothing currently blocked

## Key Decisions Made
- Using Neo4j over property graph (see DECISIONS.md in mission archive)
- Dual schema approach: IT Ops for eval, Core Foundation for real docs
- DO NOT re-run A/B evaluation — results are final

## Next Steps
1. Finish REST API endpoints
2. Connect frontend to API
3. Build document ingestion demo
4. Write deployment guide

## Crew Notes
- Agent-1 (Graph): Had deep context on chunking algorithm. May need briefing on relationship edge cases.
- Agent-2 (API): Was mid-implementation of /query endpoint. Check src/api/routes/
- Agent-3 (Frontend): React shell exists at src/ui/. Needs API client.
- Agent-4 (Testing): Test fixtures exist. Need integration tests once API is live.
```

**Inspired by:** Google ADK's separation of "Session" (durable log) vs "Memory" (long-lived knowledge) vs "Artifacts" (large data); Manus team's discovery that agents naturally create todo.md files as an offloading pattern; the research finding that "reversibility" is key — you should always be able to recover full context from compressed state.

---

## The War Room UI

The War Room is the primary interface — the single screen for the entire mission lifecycle.

### Layout

```
┌──────────────────────────────────────────────────────────────┐
│ WAR ROOM                    Project: Context Foundry    LIVE │
│ ████████████████░░░░░░░░ 5/8 tasks · 62% · 18m elapsed      │
├────────────────────────┬─────────────────────────────────────┤
│                        │                                     │
│  LEAD CHAT             │  MISSION BOARD                      │
│                        │                                     │
│  You: Let's fix the    │  ✅ 1. Analyze chunker   [A-1] S   │
│  chunking pipeline     │  ✅ 2. Fix extraction    [A-1] L   │
│                        │  ✅ 3. Update types      [A-2] S   │
│  Lead: I've analyzed   │  ✅ 4. Write unit tests  [A-4] M   │
│  the codebase. Here's  │  🔄 5. Wire relations   [A-1] M   │
│  my plan: 8 tasks...   │  🔄 6. API endpoints    [A-2] L   │
│                        │  ⏳ 7. Frontend hooks   [A-3] M   │
│  You: Looks good. Go.  │  ⏸️  8. Integration     [A-4] L   │
│                        │     (needs 5,6,7)                   │
│  Lead: Mission         │                                     │
│  deployed. Agent-1     │  ─────────────────────────────      │
│  starting analysis...  │                                     │
│                        │  LIVE FEED                           │
│                        │  12:41 A-1 wiring relationships     │
│                        │  12:40 A-4 tests passing ✓          │
│                        │  12:38 A-2 finished types ✓         │
│                        │  12:33 Mission deployed              │
│                        │                                     │
├────────────────────────┴─────────────────────────────────────┤
│ [Talk to the Lead...]                                 [Send] │
└──────────────────────────────────────────────────────────────┘
```

### War Room Features

**Mission Board** — Parsed from MISSION.md. Shows every task with:
- Status icon: ✅ Done, 🔄 In Progress, ⏳ Queued, ⏸️ Blocked, ❌ Failed
- Assigned crew member
- Size estimate (S/M/L)
- Dependencies
- Click to expand: see the actual task description and crew member's response

**Progress Bar** — Overall mission completion. Calculated from task statuses.

**Live Feed** — Structured status updates from the Lead, not raw terminal output. Parsed from FEED.md.

**Lead Chat** — Your 1:1 conversation with the Lead. This is where planning happens, where you issue commands, where you get updates.

**Crew Panels** — Accessible from the sidebar. Click any crew member to see their terminal output, their current task, their last message to the Lead.

**Manual Override** — Click any task on the Mission Board to send a direct message to that crew member, bypassing the Lead. For emergencies.

**Mission History** — Past missions stored and browsable. "Show me what we did on Feb 10."

**DAG Timeline** — Visual representation of execution waves and critical path. Shows which tasks are parallel, which are waiting, and which chain determines the total mission duration. Highlights the critical path so you know where to focus if you want to speed things up.

---

## Workflow: End to End

### First Time Setup (Project Creation)

```
1. Human talks to the Planner
   "Here's the Context Foundry repo. It's a TypeScript knowledge
   graph system. Our goals are: fix chunking, build API, ship demo."

2. Planner scans repo, asks questions, designs team

3. Planner writes:
   - projects/context-foundry/project.yaml
   - projects/context-foundry/crew/Agent-1.md through Agent-4.md
   - projects/context-foundry/lead/BRIEFING.md
   - projects/context-foundry/lead/ROLE.md

4. Human reviews, adjusts if needed
```

### Starting a Session

```
$ agent-bus start context-foundry

Launchpad:
  ✓ Read project.yaml
  ✓ Created tmux session (4 crew + 1 lead)
  ✓ Bootstrapped Agent-1 (Graph Engine Specialist)
  ✓ Bootstrapped Agent-2 (API & Integration)
  ✓ Bootstrapped Agent-3 (Frontend & Demo)
  ✓ Bootstrapped Agent-4 (Testing & Quality)
  ✓ Started Lead with project briefing
  ✓ Started inbox daemon
  ✓ Dashboard at http://localhost:4040

War Room is ready. The Lead is reading the project briefing...
```

### Running a Mission

```
1. Human (in War Room): "We need to finish the REST API and connect
   the frontend to it."

2. Lead: "I'll plan this. Based on the HANDOFF.md, Agent-2 had
   routes scaffolded. Let me check what exists..."
   [Lead reads codebase context, previous mission archive]

3. Lead presents Mission Brief:
   - 6 tasks, assigned to 3 crew members
   - Agent-4 on standby for integration tests
   - Estimated 30 minutes
   - Dependencies mapped

4. Human: "Looks good. Deploy it."

5. Lead writes to each crew member's inbox with specific instructions

6. Crew executes. Lead monitors. War Room shows progress.

7. Lead reports: "All tasks complete. Agent-4 found 2 failing
   integration tests. Agent-2 is fixing."

8. Mission completes. Lead writes SUMMARY.md, updates HANDOFF.md.
```

### Switching Projects

```
$ agent-bus switch premisia

Launchpad:
  ✓ Parking context-foundry...
  ✓ Lead wrote HANDOFF.md
  ✓ Mission archived to missions/2026-02-10-api-build/
  ✓ Cleared active/ and inboxes/
  ✓ Tearing down tmux session...

  ✓ Starting premisia...
  ✓ Read project.yaml (6 crew members)
  ✓ Bootstrapped crew...
  ✓ Lead reading HANDOFF.md for Premisia...
  ✓ War Room ready.
```

### Resuming a Project

```
$ agent-bus start context-foundry

Lead reads:
  1. lead/BRIEFING.md (project overview)
  2. HANDOFF.md (where we left off)
  3. missions/ (past mission summaries if needed)

Lead: "Welcome back. Last session we finished the REST API
and connected the frontend. 2 integration tests were failing.
Want me to pick up from there?"
```

---

## How This Compares to Existing Frameworks

| Feature | Agent Bus v2 | Claude Code Teams | CrewAI | LangGraph |
|---------|-------------|-------------------|--------|-----------|
| **Communication harness** | ✅ Strict schema, 12 verbs, validation, rejection | ❌ Free-form send_message | ⚠️ Delegation protocol but no validation | ⚠️ State objects, no output validation |
| **DAG + resource locking** | ✅ Formal DAG with resource map, wave execution | ⚠️ Task dependencies but no resource model | ⚠️ Sequential/hierarchical process | ✅ Graph-based but no file-level resource tracking |
| Project persistence | ✅ HANDOFF.md + mission archive | ❌ No session resume with teammates | ⚠️ Mem0 add-on for cross-session | ❌ Checkpoint within session only |
| Project switching | ✅ Park → switch → resume | ❌ One team per session | ❌ One crew at a time | ❌ One graph at a time |
| Team design | ✅ Planner scans repo, designs roles | ⚠️ Human describes in prompt | ✅ YAML config per agent | ⚠️ Manual graph definition |
| Human-in-the-loop | ✅ War Room with Lead chat | ⚠️ Can talk to teammates directly | ⚠️ Interrupt/resume | ✅ Built-in |
| Cross-tool agents | ✅ Claude Code + Codex + any CLI | ❌ Claude Code only | ❌ Python only | ❌ Python only |
| Observability | ✅ War Room + Mission Board + Feed | ⚠️ tmux panes only | ✅ CrewAI Studio | ✅ LangSmith |
| Cost control | ✅ Lead=Opus, Crew=Sonnet/Haiku | ⚠️ Same model for all | ✅ Different models per agent | ✅ Different models per node |
| Communication protocol | ✅ File-based outbox/inbox (debuggable, auditable) | ✅ Built-in send_message | ✅ Built-in delegation | ✅ State-based message passing |
| Drift prevention | ✅ Schema validation + rejection + error recovery | ❌ None | ❌ None | ❌ None |

### What We Take From Each

**From CrewAI:** Role-based agent design (role + goal + backstory). The insight that "adding specialized agents often proves more effective than burdening a single agent." The separation of Flows (deterministic) from Crews (intelligent).

**From Claude Code Agent Teams:** The team lifecycle pattern (create → assign → work → delete). The "Lead + Teammates" naming. The insight that teammates should finish and shut down rather than persist. The task dependency system.

**From AWS Agent Squad:** The "Supervisor Agent" pattern where a central coordinator routes to specialists. The modular architecture where you install only what you need.

**From AgentOrchestra (TEA Protocol):** Explicit lifecycle management for agents. The idea that agents, tools, and environments are all first-class resources with versioned interfaces.

**From MongoDB's Memory Research:** Session boundary isolation. The three-tier memory model (working, short-term, long-term). The insight that "multi-agent systems use 15× more tokens than single chats" — making memory efficiency critical.

**From Google ADK:** The separation of Working Context (ephemeral, rebuilt each call) from Session (durable log) from Memory (long-lived knowledge) from Artifacts (large data). The "handle pattern" — reference large data by name, don't paste it into context.

**From Manus Team:** The file system as unlimited external memory. The insight that agents naturally create todo.md for state offloading. The 100:1 compression ratio for context management.

---

## What's Unique About Our Approach

1. **The Communication Harness** — No other framework we researched has a strict validation layer between agents and the messaging system. CrewAI lets agents delegate freely. Claude Code Teams uses a built-in send_message with no schema enforcement. LangGraph passes state objects but doesn't validate agent output structure. Our harness treats agent communication like an API — fixed verbs, required fields, schema validation, rejection with error messages. This is what prevents drift at scale.

2. **DAG + Resource Map execution model** — Most frameworks handle task dependencies but ignore resource conflicts. Claude Code Teams has task dependencies but no file-level resource tracking. CrewAI sequences tasks but doesn't model which files each task touches. Our dual-graph approach (Task DAG for logical deps + Resource Map for file/port conflicts) computes true safe parallelism and prevents race conditions that other frameworks leave to luck.

3. **The Planner layer** — No other framework has an AI that designs the team by scanning the actual repo. CrewAI requires manual YAML config. Claude Code Teams requires the human to describe the team structure in a prompt. Our Planner automates the "casting" process.

4. **Project persistence with clean switching** — This is the gap in every framework we researched. Claude Code Teams explicitly say "no session resumption with in-process teammates." CrewAI has no native cross-session memory. Our HANDOFF.md + mission archive pattern solves this.

5. **Cross-tool agents** — We're not locked to Claude Code. Our inbox/outbox protocol works with any agent that can read and write files. Codex, Claude Code, custom scripts, even human collaborators could be crew members.

6. **The War Room** — A unified UI that combines Lead chat, Mission Board, DAG timeline with critical path, progress tracking, and crew observability. Other frameworks either have no UI (Claude Code Teams = tmux panes) or separate UIs for different concerns (CrewAI Studio for tracing, separate dashboard for progress).

7. **File-based everything** — Every piece of state is a readable file. MISSION.md is human-readable markdown with a machine-parseable DAG. Inboxes are markdown. Project configs are YAML. No databases, no proprietary state stores. You can debug the entire system with `cat` and `ls`. The harness's rejected/ folder gives you a complete record of every communication failure.

---

## Resolved Design Decisions

### 1. How the Lead Receives Crew Updates (The Monitoring Problem)

The Lead should NOT be interrupted by the daemon every time a crew member reports back. That would break your conversation with the Lead and waste tokens on bookkeeping.

**Solution: The server handles status tracking mechanically. The Lead handles decisions.**

The inbox protocol uses structured YAML frontmatter for crew responses:

```yaml
---
from: Agent-1
to: Lead
type: task_complete
task_id: 3
status: done
---
Finished wiring relationships for nested entities.
All 55 entities now have correct parent-child mappings.
Tests passing: 12/12.
```

The server (not the Lead) parses this:
- Reads YAML frontmatter from Lead's inbox
- Updates MISSION.md task status automatically
- Recalculates progress percentage
- Checks dependencies — if task 5 is done and task 8 was blocked on 5,6,7, check if 6 and 7 are also done
- Pushes update to War Room UI (Live Feed, Mission Board, progress bar)

The Lead only gets involved for decisions:
- A task failed → Lead proposes fix or reassignment
- A task is blocked unexpectedly → Lead replans
- All tasks complete → Lead writes SUMMARY.md and HANDOFF.md
- Human asks a question → Lead consults MISSION.md state

This means the Lead's context stays clean. It's not burning tokens processing "task done, task done, task done." The server does the bookkeeping. The Lead spends its intelligence on planning and problem-solving.

**The notification flow:**

```
Crew writes to Lead's inbox (structured YAML)
    ↓
Daemon detects file change (polls every 2s)
    ↓
Server parses YAML frontmatter
    ↓
Server updates MISSION.md → recalculates progress → updates UI
    ↓
If routine (task done, next task unblocked):
    Server auto-sends next task to crew member's inbox
    (using task instructions from MISSION.md)
    ↓
If exceptional (failed, blocked, all complete):
    Server notifies Lead via tmux send-keys
    Lead engages, makes decision, reports to human
```

For routine status updates, the Lead never even knows. The system just works. For exceptions, the Lead is brought in to think.

### 2. The Planner Is a Mode, Not an Agent

The Planner doesn't need to be a persistent agent. It's a conversation that happens:
- Once when setting up a new project: `agent-bus plan <repo-path>`
- Occasionally when restructuring: `agent-bus replan context-foundry`

On replan, it reads the existing project.yaml and crew files, so it has full context of the current setup. It could even be the Lead agent in "planning mode" — same underlying model, different system prompt.

The Planner's output is just files. Once the files exist, the Planner's job is done.

### 3. Crew Lifecycle: Panes Persist, Context Resets

Crew panes stay open for the duration of a project session (you can always scroll back for debugging). But context gets reset between missions:

- **Mission starts:** Each crew member receives a fresh task brief from the Lead. Their role file is constant, but the task instructions are new.
- **Mission ends:** Lead tells crew to stand down. They sit idle.
- **New mission:** Fresh task briefs. Previous terminal history is visible but not in the agent's active context.

This gives you observability (scroll back in any pane) without context contamination (stale state from previous missions).

Between projects (when you `agent-bus switch`), panes are destroyed and recreated. Full reset.

### 4. Model Allocation

The Launchpad should configure which model each agent runs:

```yaml
# In project.yaml
models:
  lead: claude-opus-4-6          # Best reasoning for planning/coordination
  crew_default: claude-sonnet-4-5  # Good balance for most coding tasks
  overrides:
    Agent-1: claude-opus-4-6     # Complex graph architecture needs Opus
    Agent-4: claude-haiku-4-5    # Test writing is more mechanical
```

The bootstrap command for each pane sets the model via environment variable or CLI flag, depending on whether we're launching Claude Code (`--model`) or Codex.

### 5. Crew Size: 4-6 Optimal for Inbox Protocol

Based on research:
- Anthropic's C compiler used 16 agents but with git-based file locking (different coordination model)
- Claude Code Agent Teams documentation recommends matching team size to genuinely independent work tracks
- CrewAI guidance: "Adding specialized agents often proves more effective than burdening a single agent" but coordination overhead grows quadratically

For file-based inbox communication, 4-6 crew members is the sweet spot. Beyond 6, the Lead's coordination burden increases and inbox polling lag becomes noticeable.

The Planner should design teams of 3-6 crew members based on how many genuinely independent domains the codebase has. If the repo only has 2 main areas, use 2 agents. Don't inflate for the sake of parallelism.

### 6. One Mission at a Time (With Emergency Broadcast)

The War Room runs one active mission. This keeps the MISSION.md clean and the progress bar meaningful. If you need to pivot ("drop everything, there's a critical bug"), you tell the Lead to abort the current mission and start a new one. The aborted mission gets archived with its partial state.

**But broadcast is still built in** as an emergency tool:

- **Through the Lead:** "Tell everyone to stop and pull latest from main." The Lead writes tailored messages to each crew member's inbox.
- **Emergency broadcast button:** Bypasses the Lead entirely. Writes the same message to ALL inboxes at once. For when the Lead itself is stuck or when you need instant action.

The War Room UI has both: the Lead chat for normal operations, and a red "Broadcast" button for emergencies.

---

## Task DAG and Race Condition Prevention

Agents working in parallel will create race conditions if the system doesn't formally model and enforce dependencies. Flat "needs: 5,6" annotations aren't enough — they're suggestions, not enforcement. The system needs a formal graph that the harness understands, validates, and enforces as law.

### Why a DAG Alone Isn't Enough

A DAG (Directed Acyclic Graph) models task sequencing: "don't start B until A finishes." But race conditions in a multi-agent coding system come from sources a task DAG is blind to:

**File conflicts.** Agent-1 modifies `src/types/entity.ts` while Agent-2 reads it for API type generation. The DAG says their tasks are independent — no logical dependency — but they're accessing the same resource simultaneously.

**State conflicts.** Agent-1 installs a new npm package. Agent-2 runs `npm install` for a different package. Both write to `package.json` and `node_modules`. Logically independent. Physically conflicting.

**Port/service conflicts.** Agent-3 starts a dev server on port 3000. Agent-4 starts a test server on the same port. Neither task depends on the other, but they can't coexist.

### Two Graphs: Task DAG + Resource Map

The solution is two complementary models:

**Task DAG** — logical dependencies between tasks.
"Task B needs Task A's output to begin."

**Resource Map** — which tasks touch which files, ports, and services.
"Tasks 3 and 6 both write to src/types/ — they can't run simultaneously."

Combined, these produce the true execution schedule:

```
Task DAG says:     Tasks 2, 3, 4 can run in parallel (no logical deps)
Resource Map says: Tasks 2 and 3 both modify src/types/
Execution plan:    Run 2 and 4 in parallel. Run 3 after 2 finishes.
```

This is how build systems like Bazel work — they model both task dependencies AND file inputs/outputs to determine real parallelism.

### DAG Schema in MISSION.md

The DAG is a first-class, machine-readable section of MISSION.md. The harness parses it. No prose, no ambiguity.

```yaml
## DAG

nodes:
  1: { task: "Analyze chunker", agent: Agent-1, size: S }
  2: { task: "Fix extraction", agent: Agent-1, size: L }
  3: { task: "Update shared types", agent: Agent-2, size: S }
  4: { task: "Write unit tests", agent: Agent-4, size: M }
  5: { task: "Wire relations", agent: Agent-1, size: M }
  6: { task: "API endpoints", agent: Agent-2, size: L }
  7: { task: "Frontend hooks", agent: Agent-3, size: M }
  8: { task: "Integration tests", agent: Agent-4, size: L }

edges:
  2 -> 1          # Fix extraction needs analysis done
  5 -> 2          # Wire relations needs extraction fixed
  6 -> 3          # API needs shared types updated
  7 -> 6          # Frontend needs API endpoints
  8 -> [5, 6, 7]  # Integration needs all three

resources:
  src/types/:     { write: [3], read: [6] }
  src/graph/:     { write: [1, 2, 5] }
  src/api/:       { write: [6], read: [7] }
  src/ui/:        { write: [7] }
  tests/:         { write: [4, 8] }
  port:3000:      { exclusive: [6, 8] }
```

### How the Harness Uses the DAG

**Step 1: Validate the graph.** At mission deployment time, the harness:
- Checks for cycles (reject: circular dependencies are impossible to execute)
- Checks that every referenced task_id exists
- Checks that agent assignments match crew roster
- Checks for resource conflicts between tasks the DAG says are parallel

**Step 2: Compute execution waves.** The harness performs a topological sort of the DAG, then layers in resource constraints to compute parallel groups:

```
Topological sort: 1 → [2, 3, 4] → 5 → 6 → 7 → 8

Resource conflict analysis:
  - Tasks 3 and 6: 3 writes src/types/, 6 reads src/types/
    → Add implicit edge: 6 must wait for 3 (read-after-write)
  - Tasks 6 and 8: both use port:3000 as exclusive
    → Already serialized by DAG edges ✓
  - Tasks 1, 2, 5: all write src/graph/ but all assigned to Agent-1
    → Already serialized by DAG edges ✓

Final execution waves:
  Wave 1: [1, 3, 4]     ← independent, no resource conflicts
  Wave 2: [2]            ← needs 1
  Wave 3: [5, 6]         ← 5 needs 2, 6 needs 3 (and types written), no conflict
  Wave 4: [7]            ← needs 6
  Wave 5: [8]            ← needs 5, 6, 7
```

**Step 3: Enforce during execution.** The harness only dispatches tasks whose:
- ALL predecessor tasks in the DAG are in DONE state
- ALL resource conflicts with currently-running tasks are clear
- The assigned agent is not already working on another task

An agent physically cannot receive a task that violates these rules. This isn't advisory — the harness will not deliver the `task:assign` message until all conditions are met.

**Step 4: Handle exceptions.** When a task fails or is blocked:
- The harness identifies all downstream tasks (everything reachable from the failed node)
- Those tasks are marked BLOCKED automatically
- The Lead is notified with the full impact: "Task 5 failed. This blocks tasks 8."
- The Lead can replan: remove the failed task, find an alternative path, or reassign

### Resource Conflict Rules

The resource map uses three access modes:

| Mode | Rule |
|------|------|
| `write` | Only one writer at a time. No readers while writing. |
| `read` | Multiple readers OK. No writers while reading. |
| `exclusive` | Only one task can use this resource at a time (ports, services). |

These follow standard read-write lock semantics:
- Two read tasks on the same resource → parallel OK
- A write task and ANY other task on the same resource → serialize
- Two exclusive tasks on the same resource → serialize

### Critical Path Visibility

The DAG enables critical path analysis — the longest chain of dependent tasks that determines the minimum mission duration. The War Room can display this:

```
MISSION TIMELINE (critical path highlighted)

Wave 1  ██ Analyze(3m)  ██ Types(4m)  ████ Tests(8m)
Wave 2  ████████ Fix extraction(12m)
Wave 3  ██████ Wire relations(8m)  ████████████ API endpoints(15m) ←
Wave 4  ████████ Frontend hooks(10m) ←
Wave 5  ████████████ Integration tests(12m) ←

Critical path: Types(3) → API(6) → Frontend(7) → Integration(8) = ~41 min
Total wall time with parallelism: ~41 min
Without parallelism (sequential): ~72 min
Parallelism savings: 43%
```

This tells you where to focus. The critical path is the constraint. Adding agents to non-critical tasks doesn't help. But splitting a critical-path task into subtasks, or finding a way to decouple a dependency, does.

### Who Builds the DAG?

**The Lead builds it during mission planning.** The Lead's ROLE.md includes explicit instructions for DAG construction:

```markdown
## Mission Planning Protocol

When planning a mission, you must:

1. DECOMPOSE — Break the objective into discrete tasks
2. ASSIGN — Match tasks to crew by role and territory
3. BUILD THE DAG — For each task, identify:
   - Logical dependencies: "B needs A's output"
   - Resource dependencies: "B and C both modify src/types/"
   - Service dependencies: "B needs a dev server that C also needs"
4. VALIDATE — Check for:
   - Circular dependencies (impossible — reject and redesign)
   - Implicit resource conflicts the DAG doesn't capture
   - Bottleneck agents (one agent on too many critical-path tasks)
   - Missing dependencies (B reads a file A writes, but no edge)
5. COMPUTE WAVES — Group into parallel execution waves
6. PRESENT — Show the human both a task list and the DAG

You must produce the DAG section of MISSION.md in the exact
schema format. The harness validates the DAG at deployment.
A malformed or conflicting DAG will be rejected.
```

The Lead constructs the plan. The human reviews and approves. The harness validates the graph structure and enforces it during execution. Three layers: intelligence proposes, judgment approves, mechanism enforces.

**Not a separate planner agent.** The Lead already has the context — it knows the crew's roles, the codebase structure, the project objectives. Adding a separate planning agent creates a handoff problem (the planner designs a DAG, the Lead has to interpret it and might misunderstand). The planning capability is a mode of the Lead, not a separate entity.

This is the most critical engineering layer in the entire system. Agents are probabilistic — left alone, they will drift in how they format messages, report status, and describe work. Agent-1 will say "Done! Fixed it 🎉" and Agent-4 will write a 3-paragraph essay with no clear status. The system can't parse either. Everything collapses.

The harness is the solution: a deterministic code layer that validates, routes, logs, and enforces structure on ALL agent communication. No message enters or leaves without passing through it. Think of it like HTTP — fixed verbs, fixed headers, validation at every boundary.

### Design Principles

1. **Agents are contained.** They write to their own outbox. They never touch another agent's inbox directly. The harness mediates everything.
2. **The envelope is rigid, the body is free.** YAML frontmatter is strictly validated. The markdown body below is for humans and the Lead to read — the system never parses it for routing or status.
3. **Invalid messages are rejected, not guessed at.** If a message is missing a required field, it bounces back with a clear error. The agent fixes and resends.
4. **Every message is logged.** Complete audit trail. Nothing happens off the record.
5. **State transitions are enforced.** A task can't go from QUEUED to DONE. The state machine is law.

### Message Types (12 Verbs)

Every communication in the system is exactly one of these:

| Verb | Direction | Purpose | Required Fields |
|------|-----------|---------|-----------------|
| `task:assign` | Lead → Crew | Assign a task | `task_id`, `priority` |
| `task:accept` | Crew → Lead | Acknowledge assignment | `task_id` |
| `task:progress` | Crew → Lead | Interim progress update | `task_id`, `percent` |
| `task:complete` | Crew → Lead | Task finished | `task_id`, `result` |
| `task:blocked` | Crew → Lead | Can't continue | `task_id`, `blocked_by` |
| `task:failed` | Crew → Lead | Tried and failed | `task_id`, `reason` |
| `query` | Any → Any | Request information | `ref` |
| `answer` | Any → Any | Respond to query | `ref`, `re` |
| `broadcast` | Lead → All | Message to all crew | `priority` |
| `directive` | Human → Any | Human override | `priority` |
| `status:request` | Lead → Crew | Request current state | — |
| `status:report` | Crew → Lead | Report current state | `current_task_id`, `state`, `percent` |

That's it. If a communication doesn't fit one of these, it's malformed.

### Message Envelope (Universal Schema)

Every message has the same structure. No exceptions.

```yaml
---
id: msg-20260210-014530-agent1-001
type: task:complete
from: Agent-1
to: Lead
timestamp: 2026-02-10T01:45:30Z
mission: fix-chunking
task_id: 5
result: All 55 entities have correct parent-child mappings
---

Detailed explanation goes here. What files were changed,
what tests pass, any issues the Lead should know about.
The system NEVER parses this body for routing or status.
It only reads the YAML frontmatter above the ---.
```

### The Outbox Pattern

Agents do NOT write to each other's inboxes. They write to their own outbox.

```
~/agent-bus/
├── outbox/          # Agents write here (each to their own folder)
│   ├── Lead/
│   ├── Agent-1/
│   ├── Agent-2/
│   └── ...
│
├── inbox/           # Harness delivers here (agents read from here)
│   ├── Lead/
│   ├── Agent-1/
│   ├── Agent-2/
│   └── ...
│
└── rejected/        # Failed validation (for debugging)
    └── ...
```

**Flow:**
```
Agent-1 writes message to outbox/Agent-1/msg-001.md
    ↓
Harness file watcher detects new file
    ↓
Validator parses YAML frontmatter
    ↓
Is type valid? Are required fields present?
Is from == the outbox owner? Is to a valid agent?
Does task_id exist in MISSION.md? Is state transition valid?
    ↓
VALID:                          INVALID:
  → Move to inbox/Lead/          → Move to rejected/
  → Append to FEED.md            → Write error to inbox/Agent-1/
  → Update MISSION.md state      → Error includes what was wrong
  → Push to War Room UI            and the exact format expected
  → Notify recipient
```

### Validation Rules

**Schema validation** (is the message well-formed?):
- `type` must be one of the 12 verbs
- `from` must match the outbox directory (Agent-1 can't claim to be Agent-2)
- `to` must be a valid agent name or "All" for broadcasts
- `timestamp` must be valid ISO 8601
- `mission` must match the active mission slug
- All required fields for the given `type` must be present
- `id` must be unique (no duplicate processing)

**State validation** (is this transition allowed?):
- `task:accept` only valid if task is in ASSIGNED state
- `task:progress` only valid if task is in ACCEPTED or IN_PROGRESS state
- `task:complete` only valid if task is in IN_PROGRESS state
- `task:blocked` only valid if task is in ACCEPTED or IN_PROGRESS state
- `task:assign` only valid from the Lead
- `task:assign` only dispatched if ALL DAG predecessors are DONE and no resource conflicts with running tasks
- `broadcast` only valid from the Lead or Human
- `directive` only valid from Human

**Routing validation** (is this agent allowed to send this?):
- Crew can only send to Lead (or to approved direct channels)
- Direct agent-to-agent queries only allowed on pre-approved channels
- The Lead gets copied on all direct channel messages via FEED

### Error Messages

When a message fails validation, the agent receives a structured error in its inbox:

```yaml
---
id: sys-error-20260210-014600-001
type: system:error
from: System
to: Agent-1
timestamp: 2026-02-10T01:46:00Z
re: msg-20260210-014530-agent1-001
error_code: MISSING_FIELD
---
Your message was rejected.

Problem: Missing required field 'result' for message type 'task:complete'
Your message type: task:complete
Required fields: task_id, result

Expected format:
---
type: task:complete
from: Agent-1
to: Lead
task_id: [number]
result: [one-line summary of what you accomplished]
---
[detailed explanation]

Please resend with the correct format.
```

The error tells the agent EXACTLY what was wrong and EXACTLY what the correct format is. No ambiguity.

### Task State Machine

The harness enforces valid state transitions for both missions and individual tasks.

**Mission lifecycle:**
```
PLANNING → DEPLOYED → IN_PROGRESS → COMPLETED
               ↓                        ↓
            ABORTED                  ARCHIVED
```

**Task lifecycle:**
```
QUEUED → ASSIGNED → ACCEPTED → IN_PROGRESS → DONE
              ↓         ↓           ↓
          REJECTED    BLOCKED     FAILED
                        ↓
                    IN_PROGRESS (when unblocked)
```

Invalid transitions are rejected. An agent can't report `task:complete` for a task in `QUEUED` state. An agent can't accept a task assigned to a different agent. These are hard rules in code.

### Agent-Side Templates (Injected Into Every Role File)

Agents don't guess the format. Their bootstrap includes exact templates:

```markdown
## Communication Protocol

ALL messages must use the following format. Messages that don't
conform will be REJECTED by the system and returned to you.

### When you accept a task:
---
id: msg-YYYYMMDD-HHMMSS-{your-id}-NNN
type: task:accept
from: {your-name}
to: Lead
timestamp: {ISO 8601}
mission: {active mission slug}
task_id: {assigned task number}
---

### When you complete a task:
---
id: msg-YYYYMMDD-HHMMSS-{your-id}-NNN
type: task:complete
from: {your-name}
to: Lead
timestamp: {ISO 8601}
mission: {active mission slug}
task_id: {task number}
result: {ONE LINE summary of what you accomplished}
---
{Detailed description: files changed, tests passing, notes}

### When you're blocked:
---
id: msg-YYYYMMDD-HHMMSS-{your-id}-NNN
type: task:blocked
from: {your-name}
to: Lead
timestamp: {ISO 8601}
mission: {active mission slug}
task_id: {task number}
blocked_by: {what is blocking you - task ID, missing info, etc.}
---
{Explain what you need to continue}

### When you need information from another agent:
---
id: msg-YYYYMMDD-HHMMSS-{your-id}-NNN
type: query
from: {your-name}
to: {agent name}
timestamp: {ISO 8601}
mission: {active mission slug}
ref: {what you're asking about}
---
{Your question}
```

These templates are non-negotiable. The role file explicitly states: "The system will reject any message that doesn't follow these templates exactly."

### Direct Channels (Agent-to-Agent Communication)

By default, all crew communication goes through the Lead. But the Planner can pre-approve direct channels for agents that need to coordinate tightly:

```yaml
# In project.yaml
coordination:
  direct_channels:
    - agents: [Agent-1, Agent-2]
      reason: Share type definitions between graph engine and API
    - agents: [Agent-2, Agent-3]
      reason: API contract between backend and frontend
  all_other: through_lead
```

Direct channel rules:
- Only `query` and `answer` types are allowed on direct channels
- The Lead is automatically copied via FEED (awareness, not action required)
- If an agent tries to send a task-related message directly, it's rejected with instructions to go through the Lead

### The Harness Components

```
┌─────────────────────────────────────────────────────┐
│                  COMMUNICATION HARNESS               │
│                                                      │
│  ┌──────────┐  ┌───────────┐  ┌──────────────────┐  │
│  │  Watcher  │→│ Validator  │→│     Router        │  │
│  │ (outbox   │  │ (schema + │  │ (inbox delivery + │  │
│  │  polling) │  │  state)   │  │  direct channels) │  │
│  └──────────┘  └───────────┘  └──────────────────┘  │
│       ↓              ↓               ↓               │
│  ┌──────────┐  ┌───────────┐  ┌──────────────────┐  │
│  │  Logger   │  │   State   │  │    Notifier      │  │
│  │ (FEED.md  │  │  Machine  │  │ (alerts agents + │  │
│  │  append)  │  │ (MISSION  │  │  pushes to UI)   │  │
│  │           │  │  .md      │  │                  │  │
│  └──────────┘  └───────────┘  └──────────────────┘  │
└─────────────────────────────────────────────────────┘
```

All deterministic code. No AI. The harness is infrastructure — reliable, fast, debuggable.

This is the central artifact that both the server and the Lead read/write. It must be parseable by the server (for UI rendering) and readable by humans (for debugging).

```markdown
# Mission: Fix Chunking Pipeline

## Meta
status: IN_PROGRESS
started: 2026-02-10T01:30:00Z
progress: 5/8

## Objective
Fix the entity chunking pipeline. Current extraction yields 12 entities
from test documents. Target: 55+ with correct relationship wiring.

## Success Criteria
- Entity count from test documents >= 55
- All parent-child relationships correctly mapped
- Zero regression in existing tests
- New integration tests covering edge cases

## Tasks
- [x] 1 | Analyze chunker code | Agent-1 | S | DONE | 3m
- [x] 2 | Fix extraction logic | Agent-1 | L | DONE | 12m
- [x] 3 | Update shared types | Agent-2 | S | DONE | 4m
- [x] 4 | Write unit tests | Agent-4 | M | DONE | 8m
- [ ] 5 | Wire entity relations | Agent-1 | M | IN_PROGRESS | needs:2
- [ ] 6 | Build API endpoints | Agent-2 | L | IN_PROGRESS | needs:3
- [ ] 7 | Frontend query hooks | Agent-3 | M | QUEUED | needs:6
- [ ] 8 | Integration tests | Agent-4 | L | BLOCKED | needs:5,6,7

## Task Details

### Task 5: Wire entity relations
Assigned: Agent-1
Depends on: Task 2 (extraction logic)
Instructions: |
  Now that extraction yields 55 entities, wire the parent-child
  relationships. Focus on nested entities — the edge case where
  an entity contains sub-entities that also appear at the top level.
  Files: src/graph/relations.ts, src/chunker/linker.ts
  Done when: All entities have correct parent-child mappings in Neo4j.
  Run: npm test -- --grep "relations" to verify.

### Task 6: Build API endpoints
Assigned: Agent-2
Depends on: Task 3 (shared types)
Instructions: |
  Build REST endpoints for querying the knowledge graph.
  Endpoints needed: GET /entities, GET /entities/:id/relations,
  POST /query (accepts natural language, returns graph subsets).
  Files: src/api/routes/entities.ts, src/api/routes/query.ts
  Done when: All 3 endpoints return correct data from Neo4j.
  Run: npm test -- --grep "api" to verify.

[... more task details ...]

## Feed
- 01:48 | Agent-4 | task:4 | DONE | 12/12 unit tests passing
- 01:45 | Agent-2 | task:3 | DONE | Updated EntityType and RelationType
- 01:42 | Agent-1 | task:2 | DONE | Extraction now yields 55 entities
- 01:38 | Agent-1 | task:1 | DONE | Identified 3 bugs in tokenizer
- 01:33 | Lead | system | Tasks 1-4 dispatched to crew
- 01:30 | Lead | system | Mission planned and approved by human
```

**Parsing rules for the server:**
- Task line format: `- [x|space] N | description | agent | size | status | extras`
- `[x]` = checked = DONE
- `[ ]` + `IN_PROGRESS` = currently being worked on
- `[ ]` + `QUEUED` = waiting for dependencies
- `[ ]` + `BLOCKED` = dependencies not met
- Progress = count of `[x]` / total tasks
- Feed lines: `- timestamp | agent | event | status | message`

### Structured Inbox Messages

The inbox protocol evolves to support typed messages with YAML frontmatter:

**Lead → Crew (task assignment):**
```yaml
---
from: Lead
type: task
task_id: 5
mission: fix-chunking
priority: high
depends_on: [2]
---
Wire the parent-child relationships for extracted entities.
[Full instructions from Task Details section of MISSION.md]
```

**Crew → Lead (task completion):**
```yaml
---
from: Agent-1
to: Lead
type: task_complete
task_id: 5
status: done
---
All entities now have correct parent-child mappings.
Edge case with nested entities resolved by deduplication at link time.
Tests passing: 15/15 (3 new tests added).
```

**Crew → Lead (blocked):**
```yaml
---
from: Agent-3
to: Lead
type: task_blocked
task_id: 7
blocked_by: Agent-2 task 6
---
I need the API endpoints to exist before I can build the frontend hooks.
Agent-2's task 6 isn't done yet. Standing by.
```

**Lead → Crew (broadcast):**
```yaml
---
from: Lead
type: broadcast
priority: urgent
---
Stop current work. Pull latest from main: `git pull origin main`
Priority change from human. Stand by for new instructions.
```

The server can parse ALL of these mechanically from the YAML frontmatter. No AI needed for routing or status tracking.

---

## Implementation Phases

### Phase 1: Communication Harness + DAG Engine
This is the foundation everything else depends on. Build first.
- Define message schemas (12 verbs, required fields, validation rules)
- Build the outbox watcher + validator
- Build the router (inbox delivery)
- Build the logger (FEED.md)
- Build the state machine (MISSION.md task state transitions)
- Build the DAG parser (read DAG section from MISSION.md)
- Build the DAG validator (cycle detection, resource conflict analysis)
- Build the wave computer (topological sort + resource constraints → execution waves)
- Build the dispatcher (auto-dispatch tasks when wave conditions are met)
- Build error response generation
- Test: manually write a MISSION.md with DAG, verify wave computation, write messages to outbox, verify validation/routing/rejection/dispatch gating

### Phase 2: Project Structure + Launchpad
- Design the `projects/` directory structure
- Write `project.template.yaml` and crew role templates (including communication templates)
- Build `agent-bus start <project>` — reads project.yaml, creates agent environment, starts harness
- Build `agent-bus stop`, `agent-bus switch`, `agent-bus list`
- Test: `agent-bus start` launches agents with correct role files and harness running

### Phase 3: The Lead Agent
- Write the Lead's ROLE.md with DAG construction protocol and PROTOCOL.md
- Implement MISSION.md creation including DAG section (nodes, edges, resources)
- Build the Lead's decision notification (harness alerts Lead on exceptions)
- Test: Lead receives a goal, produces a mission plan with valid DAG, harness validates and computes waves, tasks dispatch correctly

### Phase 4: War Room UI
- Lead Chat panel (conversation with human)
- Mission Board (parsed from MISSION.md — task cards, status, dependencies)
- Progress bar (driven by harness state machine)
- Live Feed (driven by FEED.md — structured, not raw terminal)
- Task detail expansion (click to see full instructions and crew response)
- Emergency broadcast button
- Crew terminal panels (accessible from sidebar)
- Test: full mission lifecycle visible in UI without touching the terminal

### Phase 5: The Planner
- Write the Planner system prompt (repo scanning + team design)
- Implement `agent-bus plan <repo-path>` — interactive conversation that outputs project files
- Implement `agent-bus replan <project>` for restructuring
- Test: Planner scans a real repo, produces project.yaml and all crew role files

### Phase 6: Persistence (Park/Resume)
- HANDOFF.md writing when parking a project
- Lead cold-start from HANDOFF.md when resuming
- Mission archiving to `missions/` folder
- Test: Park a project, switch to another, switch back, Lead picks up where it left off

### End-to-End Validation
- Plan a real project → Launch → Lead plans a mission → Crew executes via harness → Mission completes → Park → Resume
