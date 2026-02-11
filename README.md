# Agent Bus v2 — Multi-Agent Orchestration System

A system where a human works with coordinated AI agents to build software. A **Lead** agent plans missions, a **Crew** of specialist agents executes tasks, and a **Communication Harness** enforces structured messaging. A **DAG engine** computes safe parallel execution and prevents race conditions. A **War Room** dashboard shows everything in real time.

## Install

```bash
# Prerequisites: Node.js 20+, tmux
chmod +x install.sh
./install.sh
```

What install.sh does:
1. Checks Node 20+ and tmux are available
2. Creates `~/agent-bus-v2/` directory structure (v1 untouched)
3. Installs `agent-bus` CLI globally via `npm link`
4. Runs all 73 tests to verify

## Usage

```bash
agent-bus init context-foundry
# Edit ~/agent-bus-v2/projects/context-foundry/project.yaml
agent-bus start context-foundry      # tmux + agents + harness + dashboard
open http://localhost:4040           # War Room
tmux attach -t agentbus-context-foundry
agent-bus status
agent-bus stop                       # writes HANDOFF.md, archives mission
agent-bus switch premisia            # park → start another
agent-bus list
```

Fleeture uses a fixed 4-agent specialist crew by default.  
The orchestrator decides how many agents to engage per mission.

## API Key Setup

Fleeture auto-loads environment variables from:

1. `~/agent-bus-v2/users/<your-user>/config.env`
2. `~/.fleeture/config.env`
3. `./.fleeture.env` (current working directory)

The primary file `~/agent-bus-v2/users/<your-user>/config.env` is auto-created by `install.sh` and also ensured by `fleeture start`.

Set your Anthropic key in that file:

```bash
mkdir -p ~/agent-bus-v2/users/$USER
cat >> ~/agent-bus-v2/users/$USER/config.env <<'EOF'
ANTHROPIC_API_KEY=your_key_here
EOF
```

Then restart the project (`fleeture stop` → `fleeture start <project>`), or restart the dashboard process.

## How It Works

```
Human talks to Lead in War Room
    ↓
Lead plans mission → writes MISSION.md with DAG
    ↓
Harness validates DAG → computes execution waves
    ↓
Wave 1 tasks dispatched to crew inboxes
    ↓
Crew works → reports via structured messages to outbox
    ↓
Harness validates → routes → updates state → logs feed
    ↓
Wave N unlocked when dependencies met → dispatch
    ↓
Mission complete → HANDOFF.md written → mission archived
```

## Architecture

| Component | File | What It Does |
|-----------|------|-------------|
| Message Schema | `src/types/schema.js` | 12 verbs, required fields, state machine |
| Parser | `src/harness/parser.js` | YAML frontmatter extraction |
| Validator | `src/harness/validator.js` | 5-layer validation, error recovery |
| DAG Engine | `src/dag/engine.js` | Cycles, resource conflicts, waves, critical path |
| State Machine | `src/harness/state-machine.js` | Task lifecycle, auto-unblock, completion |
| Coordinator | `src/harness/coordinator.js` | Runtime loop: poll → validate → route → update |
| CLI | `src/cli/` | init, start, stop, switch, list, status |
| Config Loader | `src/config/loader.js` | YAML parser, project discovery |
| Dashboard | `src/dashboard/` | War Room UI + WebSocket server |
| Persistence | `src/persistence/index.js` | HANDOFF.md generation, mission archiving |

### Directory Structure

```
~/agent-bus-v2/                    # Runtime data (separate from v1)
├── outbox/{agent}/                # Agents write messages here
├── inbox/{agent}/                 # Harness delivers here
├── rejected/                      # Failed validation
├── users/{user}/config.env        # Runtime keys (ANTHROPIC_API_KEY, model overrides)
├── projects/
│   └── my-project/
│       ├── project.yaml           # Config (crew, repo, objectives)
│       ├── lead/
│       │   ├── ROLE.md            # Lead's instructions
│       │   └── PROTOCOL.md        # Communication rules
│       ├── crew/
│       │   ├── Agent-1.md         # Per-agent role + territory
│       │   └── ...
│       ├── active/                # Current mission
│       │   ├── MISSION.md         # Living plan with DAG
│       │   └── FEED.md            # Event log
│       ├── missions/              # Completed archive
│       └── HANDOFF.md             # Resume state
├── .running                       # Lock file (active project slug)
├── .harness.pid                   # Harness daemon PID
└── .dashboard.pid                 # Dashboard server PID
```

## War Room Dashboard

Open http://localhost:4040 after `agent-bus start`. Four panels:

- **Lead Chat** (top-left) — talk to the Lead agent, plan missions
- **Mission Board** (top-right) — task list with status icons, agents, sizes
- **Live Feed** (bottom-left) — chronological event stream from FEED.md
- **Crew** (bottom-right) — grid of agent cards with terminal capture, click to expand

Progress bar across the top tracks mission completion. WebSocket push for real-time updates.

## Persistence

On `agent-bus stop`:
1. HANDOFF.md generated (done/in-progress/blocked/queued tasks, crew notes, key decisions)
2. Active mission archived to `missions/{date}-{slug}/`
3. Runtime directories cleared

On `agent-bus start` (resume):
1. Lead reads HANDOFF.md for full context
2. Active mission restored
3. Ready to continue from where you left off

## Tests

```bash
node --test src/test/*.test.js          # All 73 tests
node --test src/test/harness.test.js    # Harness + DAG (54 tests)
node --test src/test/integration.test.js # Mission lifecycle (8 tests)
node --test src/test/dashboard.test.js   # Dashboard + persistence (11 tests)
```

Zero dependencies. Node.js built-in test runner.

## What's Next

- **Phase 3: Lead Agent** — Full briefing generation (scan repo → BRIEFING.md), exception notification
- **Phase 5: Planner** — Interactive AI conversation to generate project.yaml from repo scan

## Design Principles

1. Agents are probabilistic. The harness is deterministic.
2. 12 verbs, no more. Every message is typed and validated.
3. Invalid messages rejected with clear fix instructions.
4. Two graphs prevent race conditions (task DAG + resource map).
5. File-based everything. Debug with `cat` and `ls`.
6. Lead thinks, harness enforces.
