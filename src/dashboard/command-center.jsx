import { useState, useEffect, useRef, useCallback, useMemo } from "react";

// ═══════════════════════════════════════════════
// DEMO DATA
// ═══════════════════════════════════════════════
const PROJECTS = [
  {
    slug: "premisia",
    name: "Premisia",
    description: "AI-powered strategic consulting platform",
    status: "active",
    lastActive: "2 min ago",
    crewSize: 4,
    missions: { total: 3, completed: 2, active: 1 },
    health: "good",
    totalCost: 12.47,
    totalTokens: 1_240_000,
    progress: 62,
  },
  {
    slug: "context-foundry",
    name: "Context Foundry",
    description: "Organizational object permanence for AI",
    status: "parked",
    lastActive: "3 days ago",
    crewSize: 4,
    missions: { total: 5, completed: 4, active: 0 },
    health: "parked",
    totalCost: 34.12,
    totalTokens: 3_890_000,
    progress: 100,
  },
  {
    slug: "qayas",
    name: "Qayas",
    description: "Performance management with WBR rhythm",
    status: "idle",
    lastActive: "1 week ago",
    crewSize: 4,
    missions: { total: 1, completed: 1, active: 0 },
    health: "idle",
    totalCost: 4.20,
    totalTokens: 420_000,
    progress: 0,
  },
];

const DEMO_MISSION = {
  id: "m-003",
  title: "Ship PM Integrations",
  objective: "Connect EPM output to Monday.com, Asana, and Smartsheet so generated programs are directly actionable",
  status: "IN_PROGRESS",
  startedAt: Date.now() - 31 * 60 * 1000,
  estimatedMinutes: 55,
  successCriteria: [
    "Monday.com board auto-created from EPM workstreams",
    "Asana project synced with task dependencies",
    "Smartsheet hierarchical sheet with predecessors",
    "Settings UI for selecting integration target",
    "E2E test coverage for all 3 integrations",
  ],
  tasks: [
    { id: 1, title: "Monday.com API client", description: "Build REST client for Monday.com GraphQL API. Create boards from EPM workstreams, items from tasks, link dependencies via column values.", agent: "Agent-3", size: "L", state: "DONE", startedAt: Date.now() - 28 * 60000, completedAt: Date.now() - 18 * 60000, cost: 1.24, deps: [] },
    { id: 2, title: "Asana task sync", description: "Build Asana client using official SDK. Map EPM program → project, workstreams → sections, tasks → tasks with dependencies.", agent: "Agent-3", size: "L", state: "DONE", startedAt: Date.now() - 18 * 60000, completedAt: Date.now() - 10 * 60000, cost: 1.08, deps: [] },
    { id: 3, title: "Export pipeline refactor", description: "Refactor server/services/export-pipeline.ts to support multi-format output (DOCX, PDF, Monday, Asana, Smartsheet) through a unified interface.", agent: "Agent-1", size: "M", state: "DONE", startedAt: Date.now() - 25 * 60000, completedAt: Date.now() - 15 * 60000, cost: 0.72, deps: [] },
    { id: 4, title: "Integration settings UI", description: "Build IntegrationSettings.tsx page using Shadcn select + toggle components. Allow user to pick target platform and configure API keys.", agent: "Agent-2", size: "M", state: "IN_PROGRESS", startedAt: Date.now() - 8 * 60000, completedAt: null, cost: 0.45, deps: [3] },
    { id: 5, title: "Smartsheet connector", description: "Build Smartsheet API client. Create hierarchical sheets from EPM WBS, set predecessors for dependencies, use workspace-level permissions.", agent: "Agent-3", size: "L", state: "IN_PROGRESS", startedAt: Date.now() - 6 * 60000, completedAt: null, cost: 0.62, deps: [] },
    { id: 6, title: "E2E integration tests", description: "Write Playwright tests covering: Monday.com board creation, Asana sync, Smartsheet hierarchy. Use mock API responses.", agent: "Agent-4", size: "M", state: "QUEUED", startedAt: null, completedAt: null, cost: 0, deps: [4, 5] },
    { id: 7, title: "Auth flow hardening", description: "Add OAuth2 PKCE flow for Monday.com and Asana. Smartsheet uses API token. Store encrypted in session.", agent: "Agent-3", size: "S", state: "QUEUED", startedAt: null, completedAt: null, cost: 0, deps: [1, 2] },
    { id: 8, title: "Deployment pipeline", description: "Update CI/CD to include integration test suite. Add env vars for PM tool API keys. Staged rollout config.", agent: "Agent-4", size: "S", state: "BLOCKED", startedAt: null, completedAt: null, cost: 0, deps: [6, 7], blockedReason: "Waiting on tasks 6 & 7" },
  ],
};

const DEMO_CREW = [
  { name: "Agent-1", role: "Strategic Engine", status: "idle", currentTask: null, completedTasks: 1, tokensUsed: 72_000, cost: 0.72, lastLine: "Framework executor chain validated. All 16 executors healthy." },
  { name: "Agent-2", role: "Frontend & UX", status: "working", currentTask: 4, completedTasks: 0, tokensUsed: 45_000, cost: 0.45, lastLine: "Building IntegrationSettings.tsx — Shadcn select + toggle components..." },
  { name: "Agent-3", role: "Backend & Integrations", status: "working", currentTask: 5, completedTasks: 2, tokensUsed: 294_000, cost: 2.94, lastLine: "Smartsheet API: hierarchical sheet creation working. Testing predecessors..." },
  { name: "Agent-4", role: "Quality & DevOps", status: "waiting", currentTask: null, completedTasks: 0, tokensUsed: 0, cost: 0, lastLine: "Waiting for tasks 4,5 to complete before running E2E suite." },
];

const DEMO_FEED = [
  { time: Date.now() - 60000, agent: "Agent-3", text: "Started Smartsheet connector — building hierarchical sheet API", type: "start" },
  { time: Date.now() - 3 * 60000, agent: "Agent-1", text: "Completed export pipeline refactor — multi-format output interface ready", type: "done" },
  { time: Date.now() - 5 * 60000, agent: "Agent-2", text: "Started integration settings UI — Shadcn components initialized", type: "start" },
  { time: Date.now() - 8 * 60000, agent: "Agent-3", text: "Completed Asana task sync — project/section/task mapping verified", type: "done" },
  { time: Date.now() - 12 * 60000, agent: "Agent-4", text: "Flagged: deployment blocked — missing env vars for PM tool API keys", type: "blocked" },
  { time: Date.now() - 15 * 60000, agent: "Agent-3", text: "Completed Monday.com API client — board creation + dependency linking", type: "done" },
  { time: Date.now() - 20 * 60000, agent: "Lead", text: "Deployed mission: 8 tasks across 4 agents, estimated 55 min", type: "system" },
  { time: Date.now() - 22 * 60000, agent: "Lead", text: "Mission planned: Ship PM Integrations", type: "system" },
];

const DEMO_CHAT = [
  { from: "you", text: "We need to ship the PM tool integrations. Monday.com, Asana, and Smartsheet so EPM output is actually usable.", ts: Date.now() - 25 * 60000 },
  { from: "lead", text: "I've analyzed the codebase. The export pipeline in Agent-3's territory already generates structured WBS data — we just need API clients for each platform and a settings UI.\n\nHere's my plan: 8 tasks, 4 agents, estimated 55 minutes. The critical path runs through the Smartsheet connector and E2E tests.", ts: Date.now() - 23 * 60000 },
  { from: "you", text: "Go.", ts: Date.now() - 22 * 60000 },
  { from: "lead", text: "Mission deployed. Agent-1 is refactoring the export pipeline for multi-format output. Agent-3 is starting with Monday.com. I'll keep you posted.\n\nCurrent estimate: 55 min total. Agent-3 has the heaviest load — 3 integration clients back to back.", ts: Date.now() - 21 * 60000 },
  { from: "lead", text: "Update: Agent-3 finished Monday.com client in 10 min (estimated 15). Asana is next. Agent-1 is 60% through the export refactor. On track.", ts: Date.now() - 12 * 60000 },
];

const PAST_MISSIONS = [
  { id: "m-002", title: "Framework Executor Reliability", status: "COMPLETED", tasks: 6, duration: "42 min", cost: 3.80, completedAt: "Feb 10, 8:30 PM" },
  { id: "m-001", title: "Landing Page & Onboarding Flow", status: "COMPLETED", tasks: 5, duration: "38 min", cost: 2.90, completedAt: "Feb 10, 6:15 PM" },
];

// ═══════════════════════════════════════════════
// DESIGN TOKENS
// ═══════════════════════════════════════════════
const AGENT_COLORS = {
  "Agent-1": { accent: "#ff6b35", soft: "rgba(255,107,53,0.10)", glow: "rgba(255,107,53,0.25)" },
  "Agent-2": { accent: "#4da2ff", soft: "rgba(77,162,255,0.10)", glow: "rgba(77,162,255,0.25)" },
  "Agent-3": { accent: "#00c9a7", soft: "rgba(0,201,167,0.10)", glow: "rgba(0,201,167,0.25)" },
  "Agent-4": { accent: "#fbbf24", soft: "rgba(251,191,36,0.10)", glow: "rgba(251,191,36,0.25)" },
  "Lead":    { accent: "#a78bfa", soft: "rgba(167,139,250,0.10)", glow: "rgba(167,139,250,0.25)" },
};

const STATE_CONFIG = {
  DONE:        { icon: "✓", color: "#34d399", bg: "rgba(52,211,153,0.08)", label: "Done" },
  IN_PROGRESS: { icon: "●", color: "#4da2ff", bg: "rgba(77,162,255,0.08)", label: "Working" },
  QUEUED:      { icon: "○", color: "#525b6e", bg: "rgba(255,255,255,0.02)", label: "Queued" },
  BLOCKED:     { icon: "⏸", color: "#f87171", bg: "rgba(248,113,113,0.08)", label: "Blocked" },
  FAILED:      { icon: "✗", color: "#f87171", bg: "rgba(248,113,113,0.08)", label: "Failed" },
};

const HEALTH_CONFIG = {
  good:   { color: "#34d399", label: "Healthy", dot: "●" },
  warning:{ color: "#fbbf24", label: "Warning", dot: "●" },
  error:  { color: "#f87171", label: "Issues",  dot: "●" },
  parked: { color: "#525b6e", label: "Parked",  dot: "◆" },
  idle:   { color: "#525b6e", label: "Idle",    dot: "○" },
};

// ═══════════════════════════════════════════════
// UTILITY
// ═══════════════════════════════════════════════
const fmt = {
  time: (ms) => {
    const m = Math.floor(ms / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${m}:${String(s).padStart(2, "0")}`;
  },
  timeAgo: (ts) => {
    const diff = Date.now() - ts;
    if (diff < 60000) return "just now";
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    return `${Math.floor(diff / 3600000)}h ago`;
  },
  clock: (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  cost: (n) => `$${n.toFixed(2)}`,
  tokens: (n) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(0)}K` : String(n),
  pct: (n) => `${Math.round(n)}%`,
};

async function getApiErrorMessage(res, fallback) {
  try {
    const data = await res.json();
    if (data?.error) return data.error;
    if (data?.message) return data.message;
  } catch {
    // Ignore JSON parse errors and fall back to status text.
  }

  return `${fallback} (${res.status} ${res.statusText || 'request failed'})`;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 18000) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return response;
  } finally {
    window.clearTimeout(timeout);
  }
}

function titleFromSlug(slug = "") {
  return slug
    .split(/[-_]/g)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ") || "Active Project";
}

function safeStorageGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage failures (privacy mode, disabled storage, etc.)
  }
}

function safeStorageRemove(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage failures
  }
}

function truncate(value, max = 180) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function formatFieldPreview(field) {
  if (!field) return "Not captured yet.";
  if (field.type === "list") {
    const entries = Array.isArray(field.value) ? field.value : [];
    if (entries.length === 0) return "Not captured yet.";
    const preview = entries.slice(0, 2).map((entry) => truncate(entry, 100));
    if (entries.length > 2) preview.push(`+${entries.length - 2} more`);
    return preview.join(" • ");
  }
  const text = String(field.value || "").trim();
  return text ? truncate(text, 170) : "Not captured yet.";
}

function charterFieldStatus(field) {
  if (!field) {
    return { icon: "?", tone: "var(--warning)", label: "Needs answer" };
  }
  if (field.issues?.length) {
    return { icon: "!", tone: "var(--danger)", label: "Needs clarification" };
  }
  if (!field.filled) {
    return { icon: "?", tone: "var(--warning)", label: "Needs answer" };
  }
  return { icon: "✓", tone: "var(--success)", label: "Captured" };
}

function fallbackAnswerOptionsForField(fieldKey, projectName = "this project") {
  switch (fieldKey) {
    case "mainGoal":
      return [
        `Launch ${projectName} with a reliable first version.`,
        `Enable parallel agent execution with clear orchestration.`,
        `Reduce delivery time for complex projects.`,
      ];
    case "successCriteria":
      return [
        "A user can launch from one command and watch agents complete a mission.",
        "2-4 agents can execute in parallel with valid handoffs.",
        "Mission progress is visible in real time from the War Room.",
      ];
    case "deliverables":
      return [
        "Approved project charter and delivery plan.",
        "Working application with core workflow live.",
        "Testing plan and test results for core flows.",
      ];
    case "inScope":
      return [
        "Scoping flow, planning flow, and mission execution setup.",
        "War Room dashboard views needed for launch.",
        "Validation and testing of end-to-end core flows.",
      ];
    case "outOfScope":
      return [
        "Mobile app support in this phase.",
        "Non-coding workflows outside software delivery.",
        "Replacing external PM tools entirely.",
      ];
    case "stakeholders":
      return [
        "Product owner and technical lead.",
        "Developers using AI coding agents.",
        "Operations owner for deployment/runtime.",
      ];
    case "targetDate":
      return ["Within 2 weeks", "Within 1 month", "By end of quarter"];
    case "budget":
      return [
        "Use existing team capacity and infra.",
        "Small budget for API and tooling costs.",
        "Fixed cap with milestone-based rollout.",
      ];
    case "constraints":
      return [
        "Keep setup simple for non-technical users.",
        "Use deterministic validation before task completion.",
        "Keep runtime file-based and inspectable.",
      ];
    case "risks":
      return [
        "Unclear scoping can cause rework.",
        "Agent drift without strong guardrails.",
        "Slow feedback loops during execution.",
      ];
    case "assumptions":
      return [
        "Users can provide clear mission goals.",
        "Codebase access is available at project start.",
        "API keys and runtime permissions are configured.",
      ];
    default:
      return [];
  }
}

function parseFeedTimestamp(raw, idx = 0) {
  if (!raw) return Date.now() - idx * 60000;

  const asDate = Date.parse(raw);
  if (!Number.isNaN(asDate)) return asDate;

  const clock = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!clock) return Date.now() - idx * 60000;

  const now = new Date();
  const ts = new Date(now);
  ts.setHours(Number(clock[1]), Number(clock[2]), Number(clock[3] || "0"), 0);
  return ts.getTime();
}

function normalizeMission(liveMission) {
  if (!liveMission) return DEMO_MISSION;

  const tasks = (liveMission.tasks || []).map((task, idx) => {
    const state = task.state || (task.done ? "DONE" : "QUEUED");
    const description = task.notes?.trim() || task.description || "No details provided.";
    return {
      id: task.id ?? idx + 1,
      title: task.description || `Task ${idx + 1}`,
      description,
      agent: task.agent || "Agent-1",
      size: task.size || "M",
      state,
      startedAt: null,
      completedAt: null,
      cost: 0,
      deps: [],
      blockedReason: state === "BLOCKED" ? description : undefined,
    };
  });

  const started = Date.parse(liveMission.started || "");
  const startedAt = Number.isNaN(started)
    ? Date.now() - 10 * 60 * 1000
    : started;

  const objective = (liveMission.objective || "").trim() || "Mission is active.";
  const successCriteria = tasks.slice(0, 5).map(task => task.title);

  return {
    id: liveMission.slug || "live",
    title: liveMission.title || "Active Mission",
    objective,
    status: liveMission.status || "IN_PROGRESS",
    startedAt,
    estimatedMinutes: Math.max(30, Math.ceil((tasks.length || 1) * 8)),
    successCriteria: successCriteria.length > 0
      ? successCriteria
      : ["Crew is executing the mission plan."],
    tasks,
  };
}

function normalizeCrew(liveCrew, missionTasks) {
  if (!liveCrew || typeof liveCrew !== "object") return DEMO_CREW;

  const names = Object.keys(liveCrew).sort((a, b) => a.localeCompare(b));
  if (names.length === 0) return DEMO_CREW;

  return names.map(name => {
    const member = liveCrew[name] || {};
    const currentTask = member.currentTask || null;
    const currentState = currentTask?.state || "";
    const status = currentTask
      ? (currentState === "BLOCKED" ? "waiting" : "working")
      : "idle";
    const terminalLines = (member.terminal || "")
      .split("\n")
      .map(line => line.trim())
      .filter(Boolean);
    const lastLine = terminalLines.length > 0
      ? terminalLines[terminalLines.length - 1]
      : "No terminal output yet.";
    const completedTasks = missionTasks.filter(task => task.agent === name && task.state === "DONE").length;

    return {
      name,
      role: member.role || (name === "Lead" ? "Mission Lead" : "Crew"),
      status,
      currentTask: currentTask?.id ?? null,
      completedTasks,
      tokensUsed: 0,
      cost: 0,
      lastLine,
    };
  });
}

function normalizeFeed(liveFeed) {
  if (!Array.isArray(liveFeed) || liveFeed.length === 0) return DEMO_FEED;

  return liveFeed.map((entry, idx) => {
    const text = entry?.text || "";
    const agentMatch = text.match(/^([A-Za-z0-9-]+)\s+/);
    const agent = agentMatch ? agentMatch[1] : "System";
    const type = /complete|completed|done/i.test(text)
      ? "done"
      : /start|accept|assign|deploy/i.test(text)
      ? "start"
      : /block|failed|error|reject/i.test(text)
      ? "blocked"
      : "system";

    return {
      time: parseFeedTimestamp(entry?.time, idx),
      agent,
      text,
      type,
    };
  });
}

function normalizeProjects(liveState, mission, crew) {
  if (!liveState?.project) return PROJECTS;

  const done = mission.tasks.filter(task => task.state === "DONE").length;
  const total = mission.tasks.length;
  const progress = total > 0 ? (done / total) * 100 : 0;
  const slug = liveState.project;
  const activeCrewCount = crew.filter(member => member.name !== "Lead").length || 4;

  const liveProject = {
    slug,
    name: titleFromSlug(slug),
    description: "Live runtime project",
    status: "active",
    lastActive: "now",
    crewSize: activeCrewCount,
    missions: {
      total: 1,
      completed: mission.status === "DONE" ? 1 : 0,
      active: mission.status === "DONE" ? 0 : 1,
    },
    health: mission.status === "BLOCKED" ? "warning" : "good",
    totalCost: 0,
    totalTokens: 0,
    progress,
  };

  return [liveProject, ...PROJECTS.filter(project => project.slug !== slug)];
}

function useLiveWarRoomState() {
  const [liveState, setLiveState] = useState(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    let ws = null;
    let reconnectTimer = null;
    let pollTimer = null;
    let disposed = false;

    const applyState = (value) => {
      if (value && typeof value === "object") setLiveState(value);
    };

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new window.WebSocket(`${protocol}//${window.location.host}/ws`);

      ws.onopen = () => setIsConnected(true);
      ws.onmessage = (event) => {
        try {
          applyState(JSON.parse(event.data));
        } catch {
          // ignore malformed payloads
        }
      };
      ws.onclose = () => {
        setIsConnected(false);
        if (!disposed) reconnectTimer = window.setTimeout(connect, 3000);
      };
      ws.onerror = () => ws?.close();
    };

    const poll = async () => {
      if (ws && ws.readyState === window.WebSocket.OPEN) return;
      try {
        const res = await window.fetch("/api/state");
        if (!res.ok) return;
        applyState(await res.json());
      } catch {
        // keep current state on poll errors
      }
    };

    connect();
    poll();
    pollTimer = window.setInterval(poll, 5000);

    return () => {
      disposed = true;
      setIsConnected(false);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pollTimer) window.clearInterval(pollTimer);
      ws?.close();
    };
  }, []);

  return { liveState, isConnected };
}

// ═══════════════════════════════════════════════
// STYLES (CSS-in-JS object)
// ═══════════════════════════════════════════════
const base = {
  "--bg-void": "#06080c",
  "--bg-deep": "#0a0d14",
  "--bg-panel": "#0f1219",
  "--bg-surface": "#151a24",
  "--bg-hover": "#1a2030",
  "--border": "rgba(255,255,255,0.06)",
  "--border-active": "rgba(255,255,255,0.12)",
  "--text-primary": "#e8eaed",
  "--text-secondary": "#8b929e",
  "--text-muted": "#454d62",
  "--accent": "#4da2ff",
  "--accent-soft": "rgba(77,162,255,0.10)",
  "--success": "#34d399",
  "--warning": "#fbbf24",
  "--danger": "#f87171",
  "--mono": "'JetBrains Mono', 'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
  "--sans": "'DM Sans', 'Inter', -apple-system, sans-serif",
};

const s = {
  app: {
    ...base,
    minHeight: "100vh",
    background: "var(--bg-void)",
    color: "var(--text-primary)",
    fontFamily: "var(--sans)",
    fontSize: 13,
    display: "flex",
    flexDirection: "column",
    position: "relative",
    overflow: "hidden",
  },

  // ─── TOP BAR ───
  topBar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "0 20px",
    height: 48,
    borderBottom: "1px solid var(--border)",
    background: "var(--bg-deep)",
    flexShrink: 0,
    zIndex: 100,
  },
  topBarLeft: { display: "flex", alignItems: "center", gap: 12 },
  logo: {
    fontFamily: "var(--mono)",
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: 2,
    color: "var(--accent)",
    textTransform: "uppercase",
  },
  breadcrumb: {
    fontFamily: "var(--mono)",
    fontSize: 11,
    color: "var(--text-muted)",
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  breadcrumbActive: { color: "var(--text-secondary)" },
  breadcrumbSep: { color: "var(--text-muted)", fontSize: 10 },
  topBarRight: { display: "flex", alignItems: "center", gap: 16 },
  clock: { fontFamily: "var(--mono)", fontSize: 11, color: "var(--text-muted)" },
  connDot: (live) => ({
    width: 6, height: 6, borderRadius: "50%",
    background: live ? "var(--success)" : "var(--danger)",
    boxShadow: live ? "0 0 6px var(--success)" : "none",
  }),
  connLabel: { fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)", textTransform: "uppercase" },

  // ─── PROJECTS VIEW ───
  projectsPage: {
    flex: 1,
    padding: "40px 32px",
    overflow: "auto",
    background: "radial-gradient(ellipse at 50% 0%, rgba(77,162,255,0.03) 0%, transparent 70%)",
  },
  projectsHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 32,
  },
  projectsTitle: {
    fontFamily: "var(--mono)",
    fontSize: 20,
    fontWeight: 600,
    letterSpacing: 1,
  },
  addProjectBtn: {
    fontFamily: "var(--mono)",
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: 1,
    padding: "8px 20px",
    background: "var(--accent)",
    color: "var(--bg-void)",
    border: "none",
    borderRadius: 6,
    cursor: "pointer",
    textTransform: "uppercase",
    transition: "all 0.15s",
  },
  projectsGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))",
    gap: 16,
  },
  projectCard: (isActive) => ({
    background: "var(--bg-panel)",
    border: `1px solid ${isActive ? "var(--accent)" : "var(--border)"}`,
    borderRadius: 10,
    padding: 20,
    cursor: "pointer",
    transition: "all 0.2s",
    position: "relative",
    overflow: "hidden",
  }),
  projectCardGlow: (isActive) => ({
    position: "absolute",
    top: 0, left: 0, right: 0, height: 2,
    background: isActive ? "var(--accent)" : "transparent",
    opacity: 0.6,
  }),
  projectName: { fontWeight: 600, fontSize: 16, marginBottom: 4 },
  projectDesc: { fontSize: 12, color: "var(--text-secondary)", marginBottom: 16, lineHeight: 1.5 },
  projectStats: { display: "flex", gap: 20, flexWrap: "wrap" },
  projectStat: { display: "flex", flexDirection: "column", gap: 2 },
  projectStatLabel: { fontFamily: "var(--mono)", fontSize: 9, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 1 },
  projectStatValue: { fontFamily: "var(--mono)", fontSize: 14, fontWeight: 600 },
  projectHealth: (health) => ({
    position: "absolute",
    top: 16,
    right: 16,
    fontFamily: "var(--mono)",
    fontSize: 10,
    color: HEALTH_CONFIG[health]?.color || "#525b6e",
    display: "flex",
    alignItems: "center",
    gap: 4,
  }),

  // ─── INNER LAYOUT (War Room) ───
  innerLayout: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  tabBar: {
    display: "flex",
    alignItems: "center",
    gap: 0,
    padding: "0 20px",
    borderBottom: "1px solid var(--border)",
    background: "var(--bg-deep)",
    flexShrink: 0,
  },
  tab: (active) => ({
    fontFamily: "var(--mono)",
    fontSize: 10,
    letterSpacing: 1,
    textTransform: "uppercase",
    padding: "10px 16px",
    color: active ? "var(--accent)" : "var(--text-muted)",
    borderBottom: active ? "2px solid var(--accent)" : "2px solid transparent",
    cursor: "pointer",
    transition: "all 0.15s",
    whiteSpace: "nowrap",
  }),
  tabContent: {
    flex: 1,
    overflow: "auto",
    padding: 20,
  },

  // ─── DASHBOARD TAB ───
  dashGrid: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr 1fr 1fr",
    gap: 14,
    marginBottom: 24,
  },
  dashCard: {
    background: "var(--bg-panel)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    padding: "16px 18px",
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  dashCardLabel: { fontFamily: "var(--mono)", fontSize: 9, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 1 },
  dashCardValue: { fontFamily: "var(--mono)", fontSize: 22, fontWeight: 700 },
  dashCardSub: { fontSize: 11, color: "var(--text-secondary)" },

  progressRing: {
    position: "relative",
    width: 140,
    height: 140,
    margin: "0 auto",
  },
  progressRingCenter: {
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    textAlign: "center",
  },
  progressRingPct: { fontFamily: "var(--mono)", fontSize: 28, fontWeight: 700 },
  progressRingSub: { fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)" },

  dashSection: { marginBottom: 24 },
  dashSectionTitle: {
    fontFamily: "var(--mono)",
    fontSize: 10,
    color: "var(--text-muted)",
    textTransform: "uppercase",
    letterSpacing: 1.5,
    marginBottom: 12,
  },

  // ─── CREW CARDS IN DASHBOARD ───
  crewGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
    gap: 12,
  },
  crewCard: (agentName) => ({
    background: "var(--bg-panel)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    padding: 14,
    borderLeft: `3px solid ${AGENT_COLORS[agentName]?.accent || "#525b6e"}`,
    cursor: "pointer",
    transition: "all 0.15s",
  }),
  crewName: { fontWeight: 600, fontSize: 13, marginBottom: 2 },
  crewRole: { fontSize: 11, color: "var(--text-secondary)", marginBottom: 8 },
  crewStatus: (status) => ({
    fontFamily: "var(--mono)",
    fontSize: 10,
    color: status === "working" ? "#4da2ff" : status === "waiting" ? "#fbbf24" : "#525b6e",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  }),
  crewLastLine: {
    fontSize: 11,
    color: "var(--text-muted)",
    marginTop: 8,
    fontStyle: "italic",
    lineHeight: 1.4,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },

  // ─── MISSION BOARD TAB (Kanban) ───
  kanban: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr 1fr 1fr",
    gap: 14,
    minHeight: 400,
  },
  kanbanCol: {
    background: "var(--bg-deep)",
    borderRadius: 8,
    border: "1px solid var(--border)",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  kanbanColHeader: (color) => ({
    padding: "10px 14px",
    borderBottom: "1px solid var(--border)",
    fontFamily: "var(--mono)",
    fontSize: 10,
    textTransform: "uppercase",
    letterSpacing: 1,
    color,
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
  }),
  kanbanColCount: { fontSize: 10, opacity: 0.6 },
  kanbanCards: { padding: 8, display: "flex", flexDirection: "column", gap: 8, flex: 1, overflow: "auto" },
  kanbanCard: (agent) => ({
    background: "var(--bg-panel)",
    border: "1px solid var(--border)",
    borderRadius: 6,
    padding: 12,
    borderLeft: `3px solid ${AGENT_COLORS[agent]?.accent || "#525b6e"}`,
    cursor: "pointer",
    transition: "all 0.15s",
  }),
  kanbanCardTitle: { fontSize: 12, fontWeight: 500, marginBottom: 6, lineHeight: 1.4 },
  kanbanCardMeta: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 10,
    color: "var(--text-muted)",
    fontFamily: "var(--mono)",
  },
  kanbanCardAgent: (agent) => ({
    color: AGENT_COLORS[agent]?.accent || "var(--text-muted)",
  }),

  // ─── TIMELINE TAB ───
  timeline: { padding: "0" },
  timelineRow: (agent) => ({
    display: "flex",
    alignItems: "center",
    padding: "6px 0",
    borderBottom: "1px solid var(--border)",
  }),
  timelineLabel: {
    width: 180,
    flexShrink: 0,
    fontSize: 11,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    paddingRight: 12,
  },
  timelineBarContainer: {
    flex: 1,
    height: 24,
    position: "relative",
    background: "var(--bg-deep)",
    borderRadius: 4,
  },
  timelineBar: (agent, start, width, state) => ({
    position: "absolute",
    top: 2,
    bottom: 2,
    left: `${start}%`,
    width: `${width}%`,
    borderRadius: 3,
    background: state === "DONE"
      ? AGENT_COLORS[agent]?.accent || "#525b6e"
      : state === "IN_PROGRESS"
      ? `repeating-linear-gradient(90deg, ${AGENT_COLORS[agent]?.accent || "#525b6e"} 0px, ${AGENT_COLORS[agent]?.accent || "#525b6e"} 8px, transparent 8px, transparent 12px)`
      : "var(--bg-surface)",
    opacity: state === "QUEUED" || state === "BLOCKED" ? 0.3 : 0.85,
    transition: "all 0.3s",
  }),
  timelineNow: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 1,
    background: "var(--danger)",
    zIndex: 5,
  },

  // ─── CHAT TAB ───
  chatContainer: { display: "flex", flexDirection: "column", height: "100%", maxHeight: "calc(100vh - 160px)" },
  chatMessages: { flex: 1, overflow: "auto", display: "flex", flexDirection: "column", gap: 12, paddingBottom: 16 },
  chatMsg: (isYou) => ({
    display: "flex",
    flexDirection: "column",
    alignItems: isYou ? "flex-end" : "flex-start",
    maxWidth: "75%",
    alignSelf: isYou ? "flex-end" : "flex-start",
  }),
  chatSender: (isYou) => ({
    fontFamily: "var(--mono)",
    fontSize: 9,
    color: isYou ? "var(--text-muted)" : AGENT_COLORS["Lead"]?.accent,
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: 3,
  }),
  chatBubble: (isYou) => ({
    background: isYou ? "var(--accent-soft)" : "var(--bg-panel)",
    border: `1px solid ${isYou ? "rgba(77,162,255,0.15)" : "var(--border)"}`,
    borderRadius: 10,
    borderTopRightRadius: isYou ? 3 : 10,
    borderTopLeftRadius: isYou ? 10 : 3,
    padding: "10px 14px",
    fontSize: 13,
    lineHeight: 1.6,
    color: "var(--text-primary)",
    whiteSpace: "pre-wrap",
  }),
  chatTime: { fontFamily: "var(--mono)", fontSize: 9, color: "var(--text-muted)", marginTop: 3 },
  chatInputBar: {
    display: "flex",
    gap: 8,
    padding: "12px 0 0",
    borderTop: "1px solid var(--border)",
    marginTop: 8,
  },
  chatInput: {
    flex: 1,
    background: "var(--bg-surface)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    padding: "10px 14px",
    color: "var(--text-primary)",
    fontFamily: "var(--sans)",
    fontSize: 13,
    outline: "none",
  },
  chatSendBtn: {
    background: "var(--accent)",
    color: "var(--bg-void)",
    border: "none",
    borderRadius: 8,
    padding: "0 20px",
    fontFamily: "var(--mono)",
    fontSize: 11,
    fontWeight: 600,
    cursor: "pointer",
    letterSpacing: 1,
    textTransform: "uppercase",
  },

  // ─── FEED TAB ───
  feedItem: (type) => ({
    display: "flex",
    alignItems: "flex-start",
    gap: 12,
    padding: "10px 0",
    borderBottom: "1px solid var(--border)",
  }),
  feedDot: (type) => ({
    width: 8,
    height: 8,
    borderRadius: "50%",
    marginTop: 4,
    flexShrink: 0,
    background: type === "done" ? "var(--success)" : type === "start" ? "var(--accent)" : type === "blocked" ? "var(--danger)" : "var(--text-muted)",
  }),
  feedText: { fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 },
  feedAgent: (agent) => ({ fontWeight: 600, color: AGENT_COLORS[agent]?.accent || "var(--text-primary)" }),
  feedTime: { fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)", marginLeft: "auto", flexShrink: 0 },

  // ─── COST TAB ───
  costGrid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 },
  costBar: (pct, color) => ({
    height: 6,
    borderRadius: 3,
    background: "var(--bg-deep)",
    position: "relative",
    overflow: "hidden",
  }),
  costBarFill: (pct, color) => ({
    height: "100%",
    width: `${pct}%`,
    background: color,
    borderRadius: 3,
    transition: "width 0.5s",
  }),

  // ─── TASK DETAIL MODAL ───
  modal: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.7)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1000,
    backdropFilter: "blur(4px)",
  },
  modalContent: {
    background: "var(--bg-panel)",
    border: "1px solid var(--border)",
    borderRadius: 12,
    padding: 24,
    width: "90%",
    maxWidth: 560,
    maxHeight: "80vh",
    overflow: "auto",
    position: "relative",
  },
  modalClose: {
    position: "absolute",
    top: 12,
    right: 12,
    background: "none",
    border: "none",
    color: "var(--text-muted)",
    cursor: "pointer",
    fontSize: 18,
    fontFamily: "var(--mono)",
  },
  modalTitle: { fontSize: 16, fontWeight: 600, marginBottom: 4 },
  modalMeta: { display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" },
  modalBadge: (color) => ({
    fontFamily: "var(--mono)",
    fontSize: 10,
    padding: "3px 10px",
    borderRadius: 4,
    background: color ? `${color}15` : "var(--bg-surface)",
    color: color || "var(--text-secondary)",
    letterSpacing: 0.5,
  }),
  modalDesc: { fontSize: 13, lineHeight: 1.7, color: "var(--text-secondary)", marginBottom: 16 },
  modalSection: { marginBottom: 14 },
  modalSectionLabel: { fontFamily: "var(--mono)", fontSize: 9, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 6 },
};

// ═══════════════════════════════════════════════
// COMPONENTS
// ═══════════════════════════════════════════════

function ProgressRing({ progress, doneCount, total, size = 140, stroke = 8 }) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (progress / 100) * circ;
  const done = doneCount ?? DEMO_MISSION.tasks.filter(t => t.state === "DONE").length;
  const taskTotal = total ?? DEMO_MISSION.tasks.length;

  return (
    <div style={s.progressRing}>
      <svg width={size} height={size} style={{ transform: "rotate(-90deg)" }}>
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="var(--bg-surface)" strokeWidth={stroke} />
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="var(--accent)" strokeWidth={stroke}
          strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round"
          style={{ transition: "stroke-dashoffset 0.8s ease" }} />
      </svg>
      <div style={s.progressRingCenter}>
        <div style={s.progressRingPct}>{fmt.pct(progress)}</div>
        <div style={s.progressRingSub}>{done}/{taskTotal} tasks</div>
      </div>
    </div>
  );
}

function TaskModal({ task, onClose }) {
  if (!task) return null;
  const sc = STATE_CONFIG[task.state] || STATE_CONFIG.QUEUED;
  const ac = AGENT_COLORS[task.agent];

  return (
    <div style={s.modal} onClick={onClose}>
      <div style={s.modalContent} onClick={e => e.stopPropagation()}>
        <button style={s.modalClose} onClick={onClose}>✕</button>
        <div style={s.modalTitle}>Task #{task.id}: {task.title}</div>
        <div style={s.modalMeta}>
          <span style={s.modalBadge(sc.color)}>{sc.icon} {sc.label}</span>
          <span style={s.modalBadge(ac?.accent)}>{task.agent}</span>
          <span style={s.modalBadge(null)}>Size: {task.size}</span>
          {task.cost > 0 && <span style={s.modalBadge(null)}>{fmt.cost(task.cost)}</span>}
        </div>
        <div style={s.modalDesc}>{task.description}</div>
        {task.deps.length > 0 && (
          <div style={s.modalSection}>
            <div style={s.modalSectionLabel}>Dependencies</div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              Tasks: {task.deps.map(d => `#${d}`).join(", ")}
            </div>
          </div>
        )}
        {task.blockedReason && (
          <div style={s.modalSection}>
            <div style={s.modalSectionLabel}>Blocked Reason</div>
            <div style={{ fontSize: 12, color: "var(--danger)" }}>{task.blockedReason}</div>
          </div>
        )}
        <div style={s.modalSection}>
          <div style={s.modalSectionLabel}>Timing</div>
          <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            {task.startedAt ? `Started: ${fmt.clock(task.startedAt)}` : "Not started"}
            {task.completedAt ? ` · Completed: ${fmt.clock(task.completedAt)}` : ""}
            {task.startedAt && task.completedAt ? ` · Duration: ${fmt.time(task.completedAt - task.startedAt)}` : ""}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── SCOPING CONVERSATION COMPONENT ───
function ScopingConversation({ projectData, onComplete, onCancel }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [booting, setBooting] = useState(true);
  const [finalizing, setFinalizing] = useState(false);
  const [scopingError, setScopingError] = useState(null);
  const [readyToProceed, setReadyToProceed] = useState(false);
  const [charterProgress, setCharterProgress] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const [currentFieldKey, setCurrentFieldKey] = useState(null);
  const [suggestedAnswers, setSuggestedAnswers] = useState([]);
  const [suggestedAnswersFieldKey, setSuggestedAnswersFieldKey] = useState(null);
  const [selectedAnswerChoices, setSelectedAnswerChoices] = useState([]);
  const [showFullHistory, setShowFullHistory] = useState(false);
  const endRef = useRef(null);
  const suggestionRequestRef = useRef(0);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, currentFieldKey, showFullHistory]);

  const setScopedSuggestions = useCallback((fieldKey, options = []) => {
    setSuggestedAnswers(Array.isArray(options) ? options : []);
    setSuggestedAnswersFieldKey(fieldKey || null);
  }, []);

  const applyScopingResult = useCallback((result, options = {}) => {
    if (result?.snapshot) {
      setSnapshot(result.snapshot);
      setCurrentFieldKey(result.snapshot.nextQuestionField || null);
    }
    const unresolvedCount = result?.snapshot?.unresolvedFields?.length ?? Number.MAX_SAFE_INTEGER;
    setReadyToProceed(Boolean(result?.readyToProceed) || unresolvedCount === 0);
    const suggestionFieldKey = options.suggestionFieldKey
      ?? result?.snapshot?.nextQuestionField
      ?? options.messageFieldKey
      ?? null;
    setScopedSuggestions(suggestionFieldKey, result?.suggestedAnswers);
    setCharterProgress(result?.progress || 0);

    if (result?.message && options.appendMessage !== false) {
      const messageFieldKey = options.messageFieldKey
        ?? result?.snapshot?.nextQuestionField
        ?? null;
      setMessages(prev => [
        ...prev,
        { from: "scoping-agent", text: result.message, ts: Date.now(), fieldKey: messageFieldKey },
      ]);
    }
  }, [setScopedSuggestions]);

  // Initialize scoping conversation
  useEffect(() => {
    const startScoping = async () => {
      const bootStart = Date.now();
      setLoading(true);
      setBooting(true);
      setShowFullHistory(false);
      try {
        const res = await fetchJsonWithTimeout('/api/start-scoping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(projectData),
        }, 18000);

        if (!res.ok) {
          throw new Error(await getApiErrorMessage(res, 'Failed to start scoping'));
        }

        const result = await res.json();
        const initialMessage = result.message || "Scoping agent connected. I'll guide you through missing fields and consistency checks.";
        const initialFieldKey = result.snapshot?.nextQuestionField || null;
        setMessages([{ from: "scoping-agent", text: initialMessage, ts: Date.now(), fieldKey: initialFieldKey }]);
        setSnapshot(result.snapshot || null);
        setCurrentFieldKey(initialFieldKey);
        const initialUnresolved = result.snapshot?.unresolvedFields?.length ?? Number.MAX_SAFE_INTEGER;
        setReadyToProceed(Boolean(result?.readyToProceed) || initialUnresolved === 0);
        setScopedSuggestions(initialFieldKey, result?.suggestedAnswers);
        setCharterProgress(result.progress || 0);
      } catch (err) {
        const reason = err?.name === "AbortError"
          ? "The scoping request timed out. Retrying in recovery mode."
          : err.message;
        setMessages([{
          from: "system",
          text: `Scoping startup failed: ${reason}`,
          ts: Date.now(),
          fieldKey: null,
        }, {
          from: "scoping-agent",
          text: `Let's continue in recovery mode. I'll rebuild the charter state as we chat.`,
          ts: Date.now(),
          fieldKey: null,
        }]);
        setScopedSuggestions(null, []);
        setReadyToProceed(false);
        setCharterProgress(0);
      } finally {
        const elapsed = Date.now() - bootStart;
        const minBootDuration = 1200;
        if (elapsed < minBootDuration) {
          await new Promise(resolve => setTimeout(resolve, minBootDuration - elapsed));
        }
        setBooting(false);
        setLoading(false);
      }
    };

    startScoping();
  }, [projectData, setScopedSuggestions]);

  const finalizeScoping = useCallback(async () => {
    if (!projectData.slug || finalizing) return;

    setScopingError(null);
    setFinalizing(true);
    try {
      const res = await fetchJsonWithTimeout('/api/scoping-finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectSlug: projectData.slug,
        }),
      }, 18000);

      if (!res.ok) {
        throw new Error(await getApiErrorMessage(res, 'Unable to finalize scoping'));
      }

      const result = await res.json();
      applyScopingResult(result, {
        appendMessage: false,
        suggestionFieldKey: currentFieldKey,
      });
      onComplete(result);
    } catch (err) {
      const reason = err?.name === "AbortError"
        ? "Finalization timed out. Please retry."
        : err.message;
      setScopingError(reason);
    } finally {
      setFinalizing(false);
    }
  }, [applyScopingResult, currentFieldKey, finalizing, onComplete, projectData.slug]);

  const fetchFieldSuggestions = useCallback(async (fieldKey) => {
    if (!fieldKey || !projectData.slug) return;

    const requestId = suggestionRequestRef.current + 1;
    suggestionRequestRef.current = requestId;

    try {
      const res = await fetchJsonWithTimeout('/api/scoping-suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectSlug: projectData.slug,
          fieldKey,
        }),
      }, 12000);

      if (!res.ok) {
        throw new Error(await getApiErrorMessage(res, 'Failed to load suggestions'));
      }

      const payload = await res.json();
      if (suggestionRequestRef.current !== requestId) return;
      setScopedSuggestions(fieldKey, payload?.suggestedAnswers || []);
    } catch {
      if (suggestionRequestRef.current !== requestId) return;
      setScopedSuggestions(fieldKey, []);
    }
  }, [projectData.slug, setScopedSuggestions]);

  const toggleAnswerChoice = useCallback((choice) => {
    setSelectedAnswerChoices(prev => (
      prev.includes(choice)
        ? prev.filter(item => item !== choice)
        : [...prev, choice]
    ));
  }, []);

  const sendMessage = useCallback(async (overrideMessage = null) => {
    if (loading || finalizing) return;

    const queuedChoices = selectedAnswerChoices;
    const queuedChoiceLines = queuedChoices.map(choice => `- ${choice}`).join("\n");
    const typedMessage = input.trim();
    const composedMessage = [typedMessage, queuedChoiceLines]
      .filter(Boolean)
      .join(typedMessage && queuedChoiceLines ? "\n\nSelected options:\n" : "\n");

    const userMessage = (overrideMessage ?? composedMessage).trim();
    if (!userMessage) return;
    const activeFieldKey = currentFieldKey;
    setShowFullHistory(false);
    setSelectedAnswerChoices([]);
    setMessages(prev => [...prev, { from: "you", text: userMessage, ts: Date.now(), fieldKey: activeFieldKey }]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetchJsonWithTimeout('/api/scoping-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectSlug: projectData.slug,
          projectName: projectData.name,
          projectDescription: projectData.description,
          repo: projectData.repo,
          fieldKey: activeFieldKey,
          message: userMessage,
        }),
      }, 18000);

      if (!res.ok) {
        throw new Error(await getApiErrorMessage(res, 'Failed to send message'));
      }

      const result = await res.json();
      applyScopingResult(result, { messageFieldKey: activeFieldKey });
    } catch (err) {
      const reason = err?.name === "AbortError"
        ? "Request timed out. The assistant will keep working, then you can retry."
        : err.message;
      setMessages(prev => [...prev, {
        from: "system",
        text: `Error: ${reason}`,
        ts: Date.now(),
        fieldKey: activeFieldKey,
      }]);
    } finally {
      setLoading(false);
    }
  }, [applyScopingResult, currentFieldKey, finalizing, input, loading, projectData, selectedAnswerChoices]);

  const fields = snapshot?.fields || [];
  const sections = snapshot?.sections || [];
  const unresolvedCount = snapshot?.unresolvedFields?.length || 0;
  const activeField = fields.find(field => field.key === currentFieldKey);
  const activeFieldStatus = charterFieldStatus(activeField);
  const coherenceIssues = snapshot?.coherenceIssues || [];
  const quickFacts = [
    { label: "Project", value: projectData.name || "Not provided" },
    { label: "Repository", value: truncate(projectData.repo || "Internal Fleeture repo", 120) },
    { label: "Crew Model", value: "Fleeture default crew: 4 specialists, orchestrator decides who works each mission." },
    { label: "Summary", value: truncate(projectData.description || "The scoping agent will draft this from your chat.", 150) },
  ];
  const answerChoices = suggestedAnswersFieldKey === activeField?.key
    ? suggestedAnswers.slice(0, 5)
    : [];
  const fallbackChoices = fallbackAnswerOptionsForField(activeField?.key, projectData.name);
  const effectiveAnswerChoices = answerChoices.length > 0 ? answerChoices : fallbackChoices;
  const selectedChoiceCount = selectedAnswerChoices.length;
  const canSend = !loading && !finalizing && (input.trim().length > 0 || selectedChoiceCount > 0);
  const canProceed = readyToProceed && !loading && !finalizing;
  const completedFieldCount = fields.filter(field => field.resolved).length;
  const sectionGroups = sections.map((section) => {
    const scopedFields = fields.filter((field) => field.section === section);
    return {
      section,
      fields: scopedFields,
      resolved: scopedFields.filter((field) => field.resolved).length,
      total: scopedFields.length,
    };
  });
  const scopedMessages = currentFieldKey
    ? messages.filter(message => message.fieldKey === currentFieldKey)
    : messages;
  const collapsedMessageCount = Math.max(0, scopedMessages.length - 8);
  const visibleMessages = showFullHistory ? scopedMessages : scopedMessages.slice(-8);

  useEffect(() => {
    setShowFullHistory(false);
  }, [currentFieldKey]);

  useEffect(() => {
    setSelectedAnswerChoices([]);
  }, [currentFieldKey]);

  useEffect(() => {
    if (!currentFieldKey) return;
    if (suggestedAnswersFieldKey === currentFieldKey) return;
    fetchFieldSuggestions(currentFieldKey);
  }, [currentFieldKey, fetchFieldSuggestions, suggestedAnswersFieldKey]);

  useEffect(() => {
    if (currentFieldKey) return;
    if (!fields.length) return;
    const firstNeedingInput = fields.find((field) => !field.resolved) || fields[0];
    if (firstNeedingInput?.key) {
      setCurrentFieldKey(firstNeedingInput.key);
    }
  }, [currentFieldKey, fields]);

  if (booting) {
    return (
      <div style={s.modal}>
        <div style={{ ...s.modalContent, maxWidth: 640, textAlign: "center" }}>
          <div style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--accent)", textTransform: "uppercase", letterSpacing: 1.2 }}>
            Scoping Agent
          </div>
          <div style={{ marginTop: 10, fontSize: 24, fontWeight: 600 }}>
            Scoping Out Your Project
          </div>
          <div style={{ marginTop: 10, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.6 }}>
            Building the charter workspace, drafting initial fields, and preparing a coherent scoping conversation.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={s.modal}>
      <div style={{ ...s.modalContent, width: "min(1680px, calc(100vw - 32px))", maxWidth: "none", height: "92vh", maxHeight: "92vh", display: "flex", flexDirection: "column", padding: 18 }}>
        <button style={s.modalClose} onClick={onCancel} aria-label="Close scoping workspace">✕</button>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, marginBottom: 14 }}>
          <div>
            <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--accent)", textTransform: "uppercase", letterSpacing: 1.1 }}>
              Scoping Workspace
            </div>
            <div style={{ fontSize: 20, fontWeight: 600, marginTop: 6 }}>
              Scoping Out: {projectData.name}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 6 }}>
              Pick a suggested answer or type your own. The charter updates live on the left.
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
            <span style={s.modalBadge("var(--success)")}>
              Resolved: {completedFieldCount}/{fields.length || 10}
            </span>
            <span style={s.modalBadge(unresolvedCount === 0 ? "var(--success)" : "var(--warning)")}>
              Unresolved: {unresolvedCount}
            </span>
            <span style={s.modalBadge(null)}>
              Progress: {charterProgress}%
            </span>
            <button
              type="button"
              onClick={finalizeScoping}
              disabled={!canProceed}
              style={{
                border: "1px solid rgba(52, 211, 153, 0.45)",
                background: canProceed ? "rgba(52, 211, 153, 0.16)" : "rgba(148, 163, 184, 0.12)",
                color: "var(--text-primary)",
                borderRadius: 999,
                padding: "6px 12px",
                fontSize: 11,
                fontWeight: 600,
                cursor: canProceed ? "pointer" : "not-allowed",
                opacity: canProceed ? 1 : 0.6,
              }}
            >
              {finalizing ? "Proceeding..." : "Proceed"}
            </button>
          </div>
        </div>
        {scopingError && (
          <div style={{ marginBottom: 12, padding: "9px 11px", border: "1px solid rgba(248, 113, 113, 0.45)", borderRadius: 8, background: "rgba(248, 113, 113, 0.12)", fontSize: 12, color: "var(--danger)" }}>
            {scopingError}
          </div>
        )}

        <div style={{ marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
            <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>Charter Completion</span>
            <span style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--accent)" }}>{charterProgress}%</span>
          </div>
          <div style={{ height: 6, borderRadius: 3, background: "var(--bg-deep)", overflow: "hidden" }}>
            <div style={{
              height: "100%",
              width: `${charterProgress}%`,
              background: "linear-gradient(90deg, var(--accent), var(--success))",
              borderRadius: 3,
              transition: "width 0.4s ease",
            }} />
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 0, display: "flex", gap: 16 }}>
          <div style={{ flex: "1 1 0", minWidth: 0, border: "1px solid var(--border)", borderRadius: 10, background: "var(--bg-deep)", padding: 14, overflow: "auto" }}>
            <div style={{ position: "sticky", top: 0, zIndex: 2, background: "linear-gradient(180deg, rgba(10,13,20,0.98) 0%, rgba(10,13,20,0.88) 100%)", paddingBottom: 10, marginBottom: 10, backdropFilter: "blur(4px)" }}>
              <div style={s.dashSectionTitle}>Project Charter Checklist</div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                Each card is a required charter component. `?` means missing, `✓` means captured.
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, marginBottom: 14 }}>
              {quickFacts.map((fact) => (
                <div key={fact.label} style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 9, background: "linear-gradient(180deg, rgba(21,26,36,0.92) 0%, rgba(15,18,25,0.92) 100%)" }}>
                  <div style={{ fontFamily: "var(--mono)", fontSize: 9, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 1 }}>
                    {fact.label}
                  </div>
                  <div style={{ marginTop: 5, fontSize: 11, color: "var(--text-primary)", lineHeight: 1.5 }}>
                    {fact.value}
                  </div>
                </div>
              ))}
            </div>

            {coherenceIssues.length > 0 && (
              <div style={{ marginBottom: 14, background: "rgba(248, 113, 113, 0.08)", border: "1px solid rgba(248, 113, 113, 0.35)", borderRadius: 8, padding: 10 }}>
                <div style={{ fontSize: 11, color: "var(--danger)", fontWeight: 600, marginBottom: 6 }}>Coherence Alerts</div>
                {coherenceIssues.map((issue, index) => (
                  <div key={`${issue.fieldKey}-${index}`} style={{ fontSize: 11, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                    - {truncate(issue.message, 170)}
                  </div>
                ))}
              </div>
            )}

            {sections.length === 0 && (
              <div style={{ border: "1px dashed var(--border)", borderRadius: 8, padding: 12, fontSize: 12, color: "var(--text-secondary)" }}>
                Drafting your charter fields. Start by answering one question in chat.
              </div>
            )}

            {sectionGroups.map((group) => (
              <div key={group.section} style={{ marginBottom: 14 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
                  <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 1 }}>
                    {group.section}
                  </div>
                  <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-secondary)" }}>
                    {group.resolved}/{group.total} complete
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(235px, 1fr))", gap: 8 }}>
                  {group.fields.map((field) => {
                    const status = charterFieldStatus(field);
                    const selected = currentFieldKey === field.key;
                    const preview = formatFieldPreview(field);
                    return (
                      <div
                        key={field.key}
                        style={{
                          cursor: "pointer",
                          border: `1px solid ${field.issues.length ? "rgba(248, 113, 113, 0.45)" : field.accepted ? "rgba(52, 211, 153, 0.35)" : "var(--border)"}`,
                          borderRadius: 8,
                          background: selected
                            ? "linear-gradient(180deg, rgba(77,162,255,0.10) 0%, rgba(21,26,36,0.92) 100%)"
                            : "var(--bg-panel)",
                          padding: 10,
                          minHeight: 124,
                          display: "flex",
                          flexDirection: "column",
                          gap: 7,
                          boxShadow: selected ? "0 0 0 1px rgba(77,162,255,0.35) inset" : "none",
                          transition: "background 0.16s ease, box-shadow 0.16s ease",
                        }}
                        onClick={() => setCurrentFieldKey(field.key)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setCurrentFieldKey(field.key);
                          }
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                            <span style={{
                              width: 18,
                              height: 18,
                              borderRadius: 999,
                              background: `${status.tone}22`,
                              color: status.tone,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontFamily: "var(--mono)",
                              fontSize: 10,
                              fontWeight: 700,
                              flexShrink: 0,
                            }}>{status.icon}</span>
                            <div style={{ fontSize: 11, fontWeight: 600, whiteSpace: "nowrap", textOverflow: "ellipsis", overflow: "hidden" }}>
                              {field.label}
                            </div>
                          </div>
                          <div style={{ fontFamily: "var(--mono)", fontSize: 9, color: status.tone }}>
                            {status.label}
                          </div>
                        </div>

                        <div style={{
                          fontSize: 11,
                          color: field.filled ? "var(--text-primary)" : "var(--text-muted)",
                          lineHeight: 1.45,
                          minHeight: 48,
                          overflow: "hidden",
                          display: "-webkit-box",
                          WebkitLineClamp: 3,
                          WebkitBoxOrient: "vertical",
                        }}>
                          {preview}
                        </div>

                        {field.issues.length > 0 && (
                          <div style={{ fontSize: 10, color: "var(--danger)", lineHeight: 1.35 }}>
                            {truncate(field.issues[0], 120)}
                          </div>
                        )}

                        <div style={{ marginTop: "auto", fontSize: 10, color: "var(--text-muted)" }}>
                          {field.resolved ? "Ready for final proceed" : "Needs detail"}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div style={{ flex: "1 1 0", minWidth: 0, border: "1px solid var(--border)", borderRadius: 10, background: "var(--bg-deep)", padding: 14, display: "flex", flexDirection: "column", minHeight: 0 }}>
            <div style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 10, background: "var(--bg-panel)", marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 1 }}>
                  Focused Field
                </div>
                <span style={s.modalBadge(activeFieldStatus.tone)}>
                  {activeFieldStatus.icon} {activeFieldStatus.label}
                </span>
              </div>
              <div style={{ marginTop: 6, fontSize: 14, fontWeight: 600 }}>
                {activeField?.label || "Select a charter card"}
              </div>
              <div style={{ marginTop: 6, fontSize: 11, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                {activeField?.question || "Click any card on the left, then answer here."}
              </div>
              {activeField && (
                <div style={{ marginTop: 8, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                  <div style={{ fontFamily: "var(--mono)", fontSize: 9, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 5 }}>
                    Current Answer
                  </div>
                  <div style={{
                    fontSize: 11,
                    color: activeField.filled ? "var(--text-primary)" : "var(--text-muted)",
                    lineHeight: 1.5,
                    maxHeight: 58,
                    overflow: "auto",
                  }}>
                    {formatFieldPreview(activeField)}
                  </div>
                </div>
              )}
              {effectiveAnswerChoices.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ fontFamily: "var(--mono)", fontSize: 9, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 6 }}>
                    Pick one or more options, or type your own
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {effectiveAnswerChoices.map((choice, index) => {
                      const isSelected = selectedAnswerChoices.includes(choice);
                      return (
                        <button
                          key={`${choice}-${index}`}
                          type="button"
                          onClick={() => toggleAnswerChoice(choice)}
                          disabled={loading}
                          style={{
                            border: isSelected ? "1px solid rgba(77,162,255,0.85)" : "1px solid rgba(77,162,255,0.25)",
                            background: isSelected ? "rgba(77,162,255,0.22)" : "rgba(77,162,255,0.08)",
                            color: "var(--text-primary)",
                            padding: "6px 10px",
                            borderRadius: 999,
                            fontSize: 10,
                            cursor: loading ? "not-allowed" : "pointer",
                            opacity: loading ? 0.55 : 1,
                            maxWidth: "100%",
                            textOverflow: "ellipsis",
                            overflow: "hidden",
                            whiteSpace: "nowrap",
                          }}
                          title={choice}
                        >
                          {truncate(choice, 72)}
                        </button>
                      );
                    })}
                  </div>
                  {selectedChoiceCount > 0 && (
                    <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 10, color: "var(--text-secondary)" }}>
                        {selectedChoiceCount} option{selectedChoiceCount === 1 ? "" : "s"} selected
                      </span>
                      <button
                        type="button"
                        onClick={() => sendMessage()}
                        disabled={loading}
                        style={{
                          border: "1px solid rgba(52,211,153,0.5)",
                          background: "rgba(52,211,153,0.16)",
                          color: "var(--text-primary)",
                          padding: "5px 10px",
                          borderRadius: 999,
                          fontSize: 10,
                          cursor: loading ? "not-allowed" : "pointer",
                          opacity: loading ? 0.55 : 1,
                        }}
                      >
                        Send selected
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedAnswerChoices([])}
                        disabled={loading}
                        style={{
                          border: "1px solid var(--border)",
                          background: "transparent",
                          color: "var(--text-secondary)",
                          padding: "5px 10px",
                          borderRadius: 999,
                          fontSize: 10,
                          cursor: loading ? "not-allowed" : "pointer",
                          opacity: loading ? 0.55 : 1,
                        }}
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={s.dashSectionTitle}>Scoping Agent Chat</div>
              <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                {activeField ? `Now collecting: ${activeField.label}` : "Review charter"}
              </div>
            </div>

            <div style={{
              flex: 1,
              overflow: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 10,
              paddingBottom: 12,
            }}>
              {collapsedMessageCount > 0 && !showFullHistory && (
                <button
                  type="button"
                  onClick={() => setShowFullHistory(true)}
                  style={{
                    alignSelf: "center",
                    border: "1px solid var(--border)",
                    background: "var(--bg-panel)",
                    color: "var(--text-secondary)",
                    borderRadius: 999,
                    padding: "6px 12px",
                    fontSize: 11,
                    cursor: "pointer",
                  }}
                >
                  Show {collapsedMessageCount} earlier message{collapsedMessageCount === 1 ? "" : "s"}
                </button>
              )}
              {visibleMessages.map((m, i) => {
                const isYou = m.from === "you";
                const isSystem = m.from === "system";
                return (
                  <div key={`${m.ts}-${i}`} style={{ ...s.chatMsg(isYou), maxWidth: isYou ? "72%" : "96%" }}>
                    <div style={{
                      ...s.chatSender(isYou),
                      color: isSystem ? "var(--warning)" : (isYou ? "var(--text-muted)" : "var(--accent)"),
                    }}>
                      {isSystem ? "System" : (isYou ? "You" : "Scoping Agent")}
                    </div>
                    <div style={{
                      ...s.chatBubble(isYou),
                      maxHeight: isYou ? "none" : 220,
                      overflowY: isYou ? "visible" : "auto",
                    }}>{m.text}</div>
                    <div style={s.chatTime}>{fmt.clock(m.ts)}</div>
                  </div>
                );
              })}
              {visibleMessages.length === 0 && !loading && (
                <div style={{
                  fontSize: 11,
                  color: "var(--text-muted)",
                  border: "1px dashed var(--border)",
                  borderRadius: 8,
                  padding: 10,
                  background: "var(--bg-panel)",
                }}>
                  {activeField
                    ? `No chat yet for "${activeField.label}". Pick an option or type your answer to begin.`
                    : "Select a charter card to start the field-specific conversation."}
                </div>
              )}
              {collapsedMessageCount > 0 && showFullHistory && (
                <button
                  type="button"
                  onClick={() => setShowFullHistory(false)}
                  style={{
                    alignSelf: "center",
                    border: "1px solid var(--border)",
                    background: "var(--bg-panel)",
                    color: "var(--text-secondary)",
                    borderRadius: 999,
                    padding: "6px 12px",
                    fontSize: 11,
                    cursor: "pointer",
                  }}
                >
                  Collapse earlier messages
                </button>
              )}
              {loading && (
                <div style={{ fontSize: 11, color: "var(--text-muted)", fontStyle: "italic" }}>
                  Scoping Agent is validating your answer...
                </div>
              )}
              <div ref={endRef} />
            </div>

            <div style={s.chatInputBar}>
              <input
                style={s.chatInput}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => e.key === "Enter" && canSend && sendMessage()}
                placeholder={activeField ? `Type your own answer for "${activeField.label}"...` : "Type a clarification or additional detail..."}
                disabled={loading}
              />
              <button
                style={{
                  ...s.chatSendBtn,
                  opacity: canSend ? 1 : 0.5,
                  cursor: canSend ? "pointer" : "not-allowed",
                }}
                onClick={() => sendMessage()}
                disabled={!canSend}
              >
                {selectedChoiceCount > 0 && !input.trim() ? "Send Selected" : "Send"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── NEW PROJECT MODAL ───
function NewProjectModal({ onClose, onCreated }) {
  const [formData, setFormData] = useState({
    name: "",
    slug: "",
    description: "",
    repo: "",
  });
  const [creating, setCreating] = useState(false);
  const [showScoping, setShowScoping] = useState(false);
  const [scopingProjectData, setScopingProjectData] = useState(null);
  const [error, setError] = useState(null);

  const handleChange = (field, value) => {
    setFormData(prev => {
      const updated = { ...prev, [field]: value };
      // Always auto-generate slug from name
      if (field === "name") {
        updated.slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      }
      return updated;
    });
  };

  const handleCreate = async () => {
    if (!formData.name.trim()) {
      setError("Project name is required");
      return;
    }

    setCreating(true);
    setError(null);

    try {
      const res = await fetch('/api/create-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });

      if (!res.ok) {
        throw new Error(await getApiErrorMessage(res, 'Failed to create project'));
      }

      const result = await res.json();
      const normalizedProject = result?.project || formData;
      setScopingProjectData(normalizedProject);
      setCreating(false);

      // Transition to scoping conversation instead of closing
      setShowScoping(true);
    } catch (err) {
      setError(err.message);
      setCreating(false);
    }
  };

  const handleScopingComplete = (result) => {
    const finalizedProject = result?.project || scopingProjectData || formData;
    const finalizedSlug = result?.projectSlug || finalizedProject?.slug || formData.slug;
    setShowScoping(false);
    setScopingProjectData(null);
    onCreated({
      ...result,
      project: finalizedProject,
      projectSlug: finalizedSlug,
    });
  };

  const handleScopingCancel = () => {
    setShowScoping(false);
    setScopingProjectData(null);
    setCreating(false);
    onClose();
  };

  // Show scoping conversation if project was created
  if (showScoping) {
    return (
      <ScopingConversation
        projectData={scopingProjectData || formData}
        onComplete={handleScopingComplete}
        onCancel={handleScopingCancel}
      />
    );
  }

  return (
    <div style={s.modal} onClick={onClose}>
      <div style={{ ...s.modalContent, maxWidth: 520 }} onClick={e => e.stopPropagation()}>
        <button style={s.modalClose} onClick={onClose}>✕</button>
        <div style={s.modalTitle}>Create New Project</div>
        <div style={{ marginTop: 20 }}>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: "block", fontSize: 11, color: "var(--text-secondary)", marginBottom: 6 }}>
              Project Name <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input
              type="text"
              value={formData.name}
              onChange={e => handleChange("name", e.target.value)}
              placeholder="e.g., My Agent Fleet"
              style={{
                width: "100%",
                padding: "10px 12px",
                background: "var(--bg-deep)",
                border: `1px solid ${!formData.name.trim() && error ? "var(--danger)" : "var(--border)"}`,
                borderRadius: 6,
                color: "var(--text-primary)",
                fontSize: 13,
              }}
            />
          </div>
          {formData.slug && (
            <div style={{ marginBottom: 16, padding: "8px 12px", background: "var(--bg-deep)", border: "1px solid var(--border)", borderRadius: 6 }}>
              <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 4 }}>Project Slug (auto-generated)</div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", fontFamily: "var(--mono)" }}>{formData.slug}</div>
            </div>
          )}
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: "block", fontSize: 11, color: "var(--text-secondary)", marginBottom: 6 }}>Description</label>
            <textarea
              value={formData.description}
              onChange={e => handleChange("description", e.target.value)}
              placeholder="Brief description of what this project does..."
              rows={3}
              style={{
                width: "100%",
                padding: "10px 12px",
                background: "var(--bg-deep)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                color: "var(--text-primary)",
                fontSize: 13,
                resize: "vertical",
              }}
            />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: "block", fontSize: 11, color: "var(--text-secondary)", marginBottom: 6 }}>
              Repository Path (optional)
            </label>
            <input
              type="text"
              value={formData.repo}
              onChange={e => handleChange("repo", e.target.value)}
              placeholder="Leave empty for internal repo"
              style={{
                width: "100%",
                padding: "10px 12px",
                background: "var(--bg-deep)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                color: "var(--text-primary)",
                fontSize: 13,
                fontFamily: "var(--mono)",
              }}
            />
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 6 }}>
              {formData.repo && formData.repo.trim() !== ''
                ? `Agents will work in: ${formData.repo}`
                : `Default: Fleeture will create an internal repo/ folder for this project`}
            </div>
            <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 4, fontStyle: "italic" }}>
              Note: Fleeture artifacts (missions, charters, etc.) are always stored separately from your code
            </div>
          </div>
          <div style={{ marginBottom: 20, border: "1px solid var(--border)", borderRadius: 6, padding: "10px 12px", background: "var(--bg-deep)" }}>
            <div style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "var(--mono)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 5 }}>
              Crew Model
            </div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
              Fleeture uses a fixed 4-agent specialist crew. The orchestrator decides how many to engage for each mission.
            </div>
          </div>
          {error && (
            <div style={{ padding: "10px 12px", background: "rgba(248, 113, 113, 0.1)", border: "1px solid var(--danger)", borderRadius: 6, marginBottom: 16, fontSize: 12, color: "var(--danger)" }}>
              {error}
            </div>
          )}
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button
              onClick={onClose}
              disabled={creating}
              style={{
                padding: "10px 20px",
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                color: "var(--text-primary)",
                fontSize: 13,
                cursor: creating ? "not-allowed" : "pointer",
                opacity: creating ? 0.5 : 1,
              }}
            >
              Cancel
            </button>
            <button
              onClick={handleCreate}
              disabled={creating || !formData.name.trim()}
              style={{
                padding: "10px 20px",
                background: "var(--accent)",
                border: "none",
                borderRadius: 6,
                color: "#fff",
                fontSize: 13,
                fontWeight: 500,
                cursor: (creating || !formData.name.trim()) ? "not-allowed" : "pointer",
                opacity: (creating || !formData.name.trim()) ? 0.5 : 1,
              }}
            >
              {creating ? "Creating..." : "Create Project"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── PROJECTS PAGE ───
function ProjectsPage({ projects, onSelect, onStartProject }) {
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [startingSlug, setStartingSlug] = useState(null);
  const [startError, setStartError] = useState(null);

  const handleProjectCreated = async (result) => {
    setShowNewProjectModal(false);
    setStartError(null);
    const createdSlug = result?.projectSlug || result?.project?.slug || null;
    if (!createdSlug) return;
    const createdProject = projects.find(project => project.slug === createdSlug) || {
      slug: createdSlug,
      name: result?.project?.name || createdSlug,
      description: result?.project?.description || "Newly scoped project",
      status: "idle",
      health: "idle",
      missions: { total: 0, completed: 0, active: 0 },
      cost: 0,
      crew: 4,
      progress: 0,
      lastActive: "just now",
    };

    try {
      if (onStartProject) {
        setStartingSlug(createdSlug);
        await onStartProject(createdProject);
      }
    } catch (err) {
      setStartError(err?.message || "Project created, but failed to start automatically.");
    } finally {
      setStartingSlug(null);
    }

    onSelect(createdProject);
  };

  const handleStartProject = useCallback(async (event, project) => {
    event.stopPropagation();
    if (!onStartProject || !project?.slug) return;

    setStartError(null);
    setStartingSlug(project.slug);

    try {
      await onStartProject(project);
      onSelect(project);
    } catch (err) {
      setStartError(err?.message || "Failed to start project");
    } finally {
      setStartingSlug(null);
    }
  }, [onSelect, onStartProject]);

  return (
    <div style={s.projectsPage}>
      <div style={s.projectsHeader}>
        <div style={s.projectsTitle}>Projects</div>
        <button style={s.addProjectBtn}
          onClick={() => setShowNewProjectModal(true)}
          onMouseEnter={e => { e.target.style.opacity = 0.85; e.target.style.transform = "translateY(-1px)"; }}
          onMouseLeave={e => { e.target.style.opacity = 1; e.target.style.transform = "none"; }}
        >+ New Project</button>
      </div>
      {showNewProjectModal && (
        <NewProjectModal
          onClose={() => setShowNewProjectModal(false)}
          onCreated={handleProjectCreated}
        />
      )}
      {startError && (
        <div style={{ marginBottom: 12, padding: "10px 12px", background: "rgba(248, 113, 113, 0.10)", border: "1px solid rgba(248, 113, 113, 0.5)", borderRadius: 8, color: "var(--danger)", fontSize: 12 }}>
          {startError}
        </div>
      )}
      <div style={s.projectsGrid}>
        {projects.map(p => {
          const h = HEALTH_CONFIG[p.health] || HEALTH_CONFIG.idle;
          return (
            <div key={p.slug} style={s.projectCard(p.status === "active")}
              onClick={() => onSelect(p)}
              onMouseEnter={e => { e.currentTarget.style.borderColor = "var(--border-active)"; e.currentTarget.style.transform = "translateY(-2px)"; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = p.status === "active" ? "var(--accent)" : "var(--border)"; e.currentTarget.style.transform = "none"; }}
            >
              <div style={s.projectCardGlow(p.status === "active")} />
              <div style={s.projectHealth(p.health)}>
                <span>{h.dot}</span> {h.label}
              </div>
              <div style={s.projectName}>{p.name}</div>
              <div style={s.projectDesc}>{p.description}</div>
              <div style={s.projectStats}>
                <div style={s.projectStat}>
                  <div style={s.projectStatLabel}>Crew</div>
                  <div style={s.projectStatValue}>{p.crewSize}</div>
                </div>
                <div style={s.projectStat}>
                  <div style={s.projectStatLabel}>Missions</div>
                  <div style={s.projectStatValue}>{p.missions.completed}/{p.missions.total}</div>
                </div>
                <div style={s.projectStat}>
                  <div style={s.projectStatLabel}>Cost</div>
                  <div style={s.projectStatValue}>{fmt.cost(p.totalCost)}</div>
                </div>
                <div style={s.projectStat}>
                  <div style={s.projectStatLabel}>Last Active</div>
                  <div style={{ ...s.projectStatValue, fontSize: 12, color: "var(--text-secondary)" }}>{p.lastActive}</div>
                </div>
              </div>
              {p.status === "active" && p.progress > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                    <span style={{ fontFamily: "var(--mono)", fontSize: 9, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 1 }}>Active Mission</span>
                    <span style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--accent)" }}>{fmt.pct(p.progress)}</span>
                  </div>
                  <div style={{ height: 4, borderRadius: 2, background: "var(--bg-surface)", overflow: "hidden" }}>
                    <div style={{ height: "100%", width: `${p.progress}%`, background: "var(--accent)", borderRadius: 2, transition: "width 0.5s" }} />
                  </div>
                </div>
              )}
              <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={(event) => handleStartProject(event, p)}
                  disabled={startingSlug === p.slug}
                  style={{
                    border: "1px solid rgba(77,162,255,0.40)",
                    background: "rgba(77,162,255,0.12)",
                    color: "var(--text-primary)",
                    borderRadius: 6,
                    padding: "7px 12px",
                    fontSize: 11,
                    fontFamily: "var(--mono)",
                    letterSpacing: 0.6,
                    cursor: startingSlug === p.slug ? "not-allowed" : "pointer",
                    opacity: startingSlug === p.slug ? 0.6 : 1,
                  }}
                >
                  {startingSlug === p.slug ? "Starting..." : "Start From Home"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {/* Past missions summary */}
      <div style={{ marginTop: 40 }}>
        <div style={s.dashSectionTitle}>Recent Activity Across Projects</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {PAST_MISSIONS.map(m => (
            <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 16, padding: "10px 14px", background: "var(--bg-panel)", border: "1px solid var(--border)", borderRadius: 6 }}>
              <span style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--success)" }}>✓</span>
              <span style={{ flex: 1, fontSize: 13 }}>{m.title}</span>
              <span style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)" }}>{m.tasks} tasks · {m.duration} · {fmt.cost(m.cost)}</span>
              <span style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)" }}>{m.completedAt}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── DASHBOARD TAB ───
function DashboardTab({ mission, crew, elapsed }) {
  const doneCount = mission.tasks.filter(t => t.state === "DONE").length;
  const inProgress = mission.tasks.filter(t => t.state === "IN_PROGRESS").length;
  const blocked = mission.tasks.filter(t => t.state === "BLOCKED").length;
  const total = mission.tasks.length;
  const progress = Math.round((doneCount / total) * 100);
  const totalCost = mission.tasks.reduce((sum, t) => sum + t.cost, 0);
  const totalTokens = crew.reduce((sum, c) => sum + c.tokensUsed, 0);
  const estRemaining = Math.max(0, mission.estimatedMinutes * 60000 - elapsed);

  return (
    <div>
      {/* Top stats row */}
      <div style={s.dashGrid}>
        <div style={s.dashCard}>
          <div style={s.dashCardLabel}>Progress</div>
          <div style={{ ...s.dashCardValue, color: "var(--accent)" }}>{fmt.pct(progress)}</div>
          <div style={s.dashCardSub}>{doneCount} done · {inProgress} working · {blocked} blocked</div>
        </div>
        <div style={s.dashCard}>
          <div style={s.dashCardLabel}>Elapsed</div>
          <div style={s.dashCardValue}>{fmt.time(elapsed)}</div>
          <div style={s.dashCardSub}>Est. remaining: {fmt.time(estRemaining)}</div>
        </div>
        <div style={s.dashCard}>
          <div style={s.dashCardLabel}>Cost (this mission)</div>
          <div style={{ ...s.dashCardValue, color: "var(--success)" }}>{fmt.cost(totalCost)}</div>
          <div style={s.dashCardSub}>{fmt.tokens(totalTokens)} tokens</div>
        </div>
        <div style={s.dashCard}>
          <div style={s.dashCardLabel}>Tasks</div>
          <div style={s.dashCardValue}>{doneCount}<span style={{ color: "var(--text-muted)", fontWeight: 400 }}>/{total}</span></div>
          <div style={s.dashCardSub}>{mission.title}</div>
        </div>
      </div>

      {/* Progress ring + objective */}
      <div style={{ display: "flex", gap: 24, marginBottom: 24 }}>
        <div style={{ ...s.dashCard, flex: "0 0 auto", alignItems: "center", padding: 20 }}>
          <ProgressRing progress={progress} doneCount={doneCount} total={total} />
        </div>
        <div style={{ ...s.dashCard, flex: 1 }}>
          <div style={s.dashCardLabel}>Objective</div>
          <div style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 12 }}>{mission.objective}</div>
          <div style={s.dashCardLabel}>Success Criteria</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {mission.successCriteria.map((c, i) => (
              <div key={i} style={{ display: "flex", gap: 8, fontSize: 12, color: "var(--text-secondary)" }}>
                <span style={{ color: i < doneCount ? "var(--success)" : "var(--text-muted)" }}>{i < doneCount ? "✓" : "○"}</span>
                {c}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Crew status */}
      <div style={s.dashSection}>
        <div style={s.dashSectionTitle}>Crew Status</div>
        <div style={s.crewGrid}>
          {crew.map(c => (
            <div key={c.name} style={s.crewCard(c.name)}
              onMouseEnter={e => e.currentTarget.style.borderColor = AGENT_COLORS[c.name]?.accent || "var(--border)"}
              onMouseLeave={e => e.currentTarget.style.borderColor = "var(--border)"}
            >
              <div style={s.crewName}>{c.name}</div>
              <div style={s.crewRole}>{c.role}</div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={s.crewStatus(c.status)}>{c.status}</div>
                <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)" }}>
                  {fmt.cost(c.cost)} · {c.completedTasks} done
                </div>
              </div>
              <div style={s.crewLastLine}>{c.lastLine}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── MISSION BOARD TAB (Kanban) ───
function MissionBoardTab({ mission, onTaskClick }) {
  const cols = [
    { key: "QUEUED", label: "Queued", color: "var(--text-muted)", states: ["QUEUED"] },
    { key: "IN_PROGRESS", label: "In Progress", color: "var(--accent)", states: ["IN_PROGRESS"] },
    { key: "BLOCKED", label: "Blocked", color: "var(--danger)", states: ["BLOCKED"] },
    { key: "DONE", label: "Done", color: "var(--success)", states: ["DONE"] },
  ];

  return (
    <div>
      <div style={{ marginBottom: 14, fontFamily: "var(--mono)", fontSize: 11, color: "var(--text-secondary)" }}>
        Mission: <strong style={{ color: "var(--text-primary)" }}>{mission.title}</strong>
      </div>
      <div style={s.kanban}>
        {cols.map(col => {
          const tasks = mission.tasks.filter(t => col.states.includes(t.state));
          return (
            <div key={col.key} style={s.kanbanCol}>
              <div style={s.kanbanColHeader(col.color)}>
                <span>{col.label}</span>
                <span style={s.kanbanColCount}>{tasks.length}</span>
              </div>
              <div style={s.kanbanCards}>
                {tasks.map(t => (
                  <div key={t.id} style={s.kanbanCard(t.agent)} onClick={() => onTaskClick(t)}
                    onMouseEnter={e => e.currentTarget.style.borderColor = AGENT_COLORS[t.agent]?.accent || "var(--border)"}
                    onMouseLeave={e => e.currentTarget.style.borderColor = "var(--border)"}
                  >
                    <div style={s.kanbanCardTitle}>#{t.id} {t.title}</div>
                    <div style={s.kanbanCardMeta}>
                      <span style={s.kanbanCardAgent(t.agent)}>{t.agent}</span>
                      <span>·</span>
                      <span>{t.size}</span>
                      {t.cost > 0 && <><span>·</span><span>{fmt.cost(t.cost)}</span></>}
                      {t.deps.length > 0 && <><span>·</span><span>deps: {t.deps.join(",")}</span></>}
                    </div>
                  </div>
                ))}
                {tasks.length === 0 && (
                  <div style={{ padding: 16, textAlign: "center", fontSize: 11, color: "var(--text-muted)" }}>—</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── TIMELINE TAB ───
function TimelineTab({ mission }) {
  const start = mission.startedAt;
  const totalMs = mission.estimatedMinutes * 60000;
  const now = Date.now();

  const getBarPos = (task) => {
    if (!task.startedAt) {
      const idx = mission.tasks.indexOf(task);
      return { start: 60 + idx * 5, width: task.size === "L" ? 15 : task.size === "M" ? 10 : 6 };
    }
    const taskStart = ((task.startedAt - start) / totalMs) * 100;
    const taskEnd = task.completedAt
      ? ((task.completedAt - start) / totalMs) * 100
      : ((now - start) / totalMs) * 100;
    return { start: Math.max(0, taskStart), width: Math.max(3, taskEnd - taskStart) };
  };

  const nowPct = Math.min(100, ((now - start) / totalMs) * 100);

  return (
    <div>
      <div style={{ marginBottom: 14, display: "flex", justifyContent: "space-between" }}>
        <span style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)" }}>0:00</span>
        <span style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)" }}>EST. {mission.estimatedMinutes} MIN</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        {mission.tasks.map(task => {
          const pos = getBarPos(task);
          const sc = STATE_CONFIG[task.state];
          return (
            <div key={task.id} style={s.timelineRow(task.agent)}>
              <div style={s.timelineLabel}>
                <span style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)", marginRight: 6 }}>#{task.id}</span>
                <span style={{ color: sc.color }}>{sc.icon}</span>{" "}
                <span style={{ color: AGENT_COLORS[task.agent]?.accent, fontFamily: "var(--mono)", fontSize: 10 }}>{task.agent}</span>{" "}
                <span style={{ fontSize: 11 }}>{task.title}</span>
              </div>
              <div style={s.timelineBarContainer}>
                <div style={s.timelineBar(task.agent, pos.start, pos.width, task.state)} />
                <div style={{ ...s.timelineNow, left: `${nowPct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 12, display: "flex", gap: 16, justifyContent: "center" }}>
        {["DONE", "IN_PROGRESS", "QUEUED", "BLOCKED"].map(st => (
          <div key={st} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 10, color: "var(--text-muted)" }}>
            <span style={{ color: STATE_CONFIG[st].color }}>{STATE_CONFIG[st].icon}</span> {STATE_CONFIG[st].label}
          </div>
        ))}
        <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 10, color: "var(--text-muted)" }}>
          <span style={{ width: 8, height: 2, background: "var(--danger)", display: "inline-block" }} /> Now
        </div>
      </div>
    </div>
  );
}

// ─── CHAT TAB ───
function ChatTab() {
  const [messages, setMessages] = useState(DEMO_CHAT);
  const [input, setInput] = useState("");
  const endRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const send = useCallback(async () => {
    if (!input.trim()) return;
    const message = input.trim();
    setMessages(prev => [...prev, { from: "you", text: message, ts: Date.now() }]);
    setInput("");

    // Send message to Lead via API
    try {
      await fetch('/api/send-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: 'Lead',
          type: 'directive',
          priority: 'normal',
          body: message,
        }),
      });
    } catch (err) {
      console.error('Failed to send message:', err);
      setMessages(prev => [...prev, {
        from: "system",
        text: "⚠ Failed to send message. Check console for details.",
        ts: Date.now(),
      }]);
    }
  }, [input]);

  return (
    <div style={s.chatContainer}>
      <div style={s.chatMessages}>
        {messages.map((m, i) => {
          const isYou = m.from === "you";
          return (
            <div key={i} style={s.chatMsg(isYou)}>
              <div style={s.chatSender(isYou)}>{isYou ? "You" : "Lead"}</div>
              <div style={s.chatBubble(isYou)}>{m.text}</div>
              <div style={s.chatTime}>{fmt.clock(m.ts)}</div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <div style={s.chatInputBar}>
        <input style={s.chatInput} value={input} onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === "Enter" && send()} placeholder="Talk to the Lead..." />
        <button style={s.chatSendBtn} onClick={send}>Send</button>
      </div>
    </div>
  );
}

// ─── FEED TAB ───
function FeedTab({ feed }) {
  return (
    <div>
      {feed.map((f, i) => (
        <div key={i} style={s.feedItem(f.type)}>
          <div style={s.feedDot(f.type)} />
          <div style={s.feedText}>
            <span style={s.feedAgent(f.agent)}>{f.agent}</span> {f.text.replace(f.agent, "").trim()}
          </div>
          <div style={s.feedTime}>{fmt.clock(f.time)}</div>
        </div>
      ))}
    </div>
  );
}

// ─── COST & METRICS TAB ───
function CostTab({ mission, crew }) {
  const totalCost = mission.tasks.reduce((s, t) => s + t.cost, 0);
  const avgCostPerTask = mission.tasks.length > 0 ? totalCost / mission.tasks.length : 0;
  const maxCost = Math.max(...crew.map(c => c.cost), 0.01);

  return (
    <div>
      <div style={s.dashGrid}>
        <div style={s.dashCard}>
          <div style={s.dashCardLabel}>Mission Cost</div>
          <div style={{ ...s.dashCardValue, color: "var(--success)" }}>{fmt.cost(totalCost)}</div>
          <div style={s.dashCardSub}>8 tasks across 4 agents</div>
        </div>
        <div style={s.dashCard}>
          <div style={s.dashCardLabel}>Project Total</div>
          <div style={s.dashCardValue}>{fmt.cost(12.47)}</div>
          <div style={s.dashCardSub}>3 missions to date</div>
        </div>
        <div style={s.dashCard}>
          <div style={s.dashCardLabel}>Avg Cost/Task</div>
          <div style={s.dashCardValue}>{fmt.cost(avgCostPerTask)}</div>
          <div style={s.dashCardSub}>Across all task sizes</div>
        </div>
        <div style={s.dashCard}>
          <div style={s.dashCardLabel}>Total Tokens</div>
          <div style={s.dashCardValue}>{fmt.tokens(crew.reduce((s, c) => s + c.tokensUsed, 0))}</div>
          <div style={s.dashCardSub}>Input + output combined</div>
        </div>
      </div>

      <div style={s.dashSection}>
        <div style={s.dashSectionTitle}>Cost by Agent</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {crew.map(c => (
            <div key={c.name} style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div style={{ width: 80, fontFamily: "var(--mono)", fontSize: 11, color: AGENT_COLORS[c.name]?.accent }}>{c.name}</div>
              <div style={{ flex: 1 }}>
                <div style={s.costBar(0, "")}>
                  <div style={s.costBarFill((c.cost / maxCost) * 100, AGENT_COLORS[c.name]?.accent || "#525b6e")} />
                </div>
              </div>
              <div style={{ width: 50, fontFamily: "var(--mono)", fontSize: 11, textAlign: "right" }}>{fmt.cost(c.cost)}</div>
              <div style={{ width: 50, fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)", textAlign: "right" }}>{fmt.tokens(c.tokensUsed)}</div>
            </div>
          ))}
        </div>
      </div>

      <div style={s.dashSection}>
        <div style={s.dashSectionTitle}>Cost by Task</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {mission.tasks.filter(t => t.cost > 0).sort((a, b) => b.cost - a.cost).map(t => (
            <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "6px 0" }}>
              <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)", width: 24 }}>#{t.id}</div>
              <div style={{ flex: 1, fontSize: 12 }}>{t.title}</div>
              <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: AGENT_COLORS[t.agent]?.accent }}>{t.agent}</div>
              <div style={{ fontFamily: "var(--mono)", fontSize: 11, width: 50, textAlign: "right" }}>{fmt.cost(t.cost)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── CREW TAB ───
function CrewTab({ crew, mission }) {
  const [selected, setSelected] = useState(null);
  const [agentChats, setAgentChats] = useState({});
  const [chatInput, setChatInput] = useState("");
  const chatEndRef = useRef(null);
  const agent = crew.find(c => c.name === selected);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [agentChats]);

  const sendAgentMessage = useCallback(async (agentName) => {
    if (!chatInput.trim()) return;
    const message = chatInput.trim();

    setAgentChats(prev => ({
      ...prev,
      [agentName]: [
        ...(prev[agentName] || []),
        { from: "you", text: message, ts: Date.now() }
      ]
    }));
    setChatInput("");

    // Send message to agent via API
    try {
      await fetch('/api/send-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: agentName,
          type: 'directive',
          priority: 'normal',
          body: message,
        }),
      });
    } catch (err) {
      console.error('Failed to send message:', err);
      setAgentChats(prev => ({
        ...prev,
        [agentName]: [
          ...(prev[agentName] || []),
          { from: "system", text: "⚠ Failed to send message. Check console for details.", ts: Date.now() }
        ]
      }));
    }
  }, [chatInput]);

  if (agent) {
    const tasks = mission.tasks.filter(t => t.agent === agent.name);
    const messages = agentChats[agent.name] || [];

    return (
      <div>
        <button onClick={() => setSelected(null)} style={{
          background: "none", border: "none", color: "var(--accent)", fontFamily: "var(--mono)", fontSize: 11,
          cursor: "pointer", marginBottom: 16, padding: 0,
        }}>← Back to Crew</button>
        <div style={{ ...s.dashCard, borderLeft: `3px solid ${AGENT_COLORS[agent.name]?.accent}`, marginBottom: 16 }}>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 2 }}>{agent.name}</div>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 12 }}>{agent.role}</div>
          <div style={{ display: "flex", gap: 20 }}>
            <div style={s.projectStat}>
              <div style={s.projectStatLabel}>Status</div>
              <div style={s.crewStatus(agent.status)}>{agent.status}</div>
            </div>
            <div style={s.projectStat}>
              <div style={s.projectStatLabel}>Cost</div>
              <div style={s.projectStatValue}>{fmt.cost(agent.cost)}</div>
            </div>
            <div style={s.projectStat}>
              <div style={s.projectStatLabel}>Tokens</div>
              <div style={s.projectStatValue}>{fmt.tokens(agent.tokensUsed)}</div>
            </div>
            <div style={s.projectStat}>
              <div style={s.projectStatLabel}>Tasks Done</div>
              <div style={s.projectStatValue}>{agent.completedTasks}</div>
            </div>
          </div>
        </div>
        <div style={s.dashSectionTitle}>Assigned Tasks</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {tasks.map(t => {
            const sc = STATE_CONFIG[t.state];
            return (
              <div key={t.id} style={{ ...s.dashCard, borderLeft: `3px solid ${sc.color}` }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ fontWeight: 500 }}>#{t.id} {t.title}</span>
                  <span style={{ fontFamily: "var(--mono)", fontSize: 10, color: sc.color }}>{sc.icon} {sc.label}</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>{t.description}</div>
              </div>
            );
          })}
        </div>
        <div style={{ ...s.dashSectionTitle, marginTop: 20 }}>Terminal Output</div>
        <div style={{
          background: "var(--bg-deep)", border: "1px solid var(--border)", borderRadius: 6, padding: 14,
          fontFamily: "var(--mono)", fontSize: 11, color: "var(--text-secondary)", lineHeight: 1.8,
          minHeight: 120, whiteSpace: "pre-wrap",
        }}>
          {agent.lastLine}{"\n"}
          <span style={{ color: "var(--text-muted)" }}>{">"} Waiting for input...</span>
        </div>
        <div style={{ ...s.dashSectionTitle, marginTop: 20 }}>Direct Chat</div>
        <div style={s.chatContainer}>
          <div style={s.chatMessages}>
            {messages.map((m, i) => {
              const isYou = m.from === "you";
              return (
                <div key={i} style={s.chatMsg(isYou)}>
                  <div style={s.chatSender(isYou)}>{isYou ? "You" : agent.name}</div>
                  <div style={s.chatBubble(isYou)}>{m.text}</div>
                  <div style={s.chatTime}>{fmt.clock(m.ts)}</div>
                </div>
              );
            })}
            <div ref={chatEndRef} />
          </div>
          <div style={s.chatInputBar}>
            <input style={s.chatInput} value={chatInput} onChange={e => setChatInput(e.target.value)}
              onKeyDown={e => e.key === "Enter" && sendAgentMessage(agent.name)}
              placeholder={`Talk to ${agent.name}...`} />
            <button style={s.chatSendBtn} onClick={() => sendAgentMessage(agent.name)}>Send</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div style={s.crewGrid}>
        {crew.map(c => (
          <div key={c.name} style={s.crewCard(c.name)} onClick={() => setSelected(c.name)}
            onMouseEnter={e => { e.currentTarget.style.borderColor = AGENT_COLORS[c.name]?.accent || "var(--border)"; e.currentTarget.style.transform = "translateY(-1px)"; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.transform = "none"; }}
          >
            <div style={s.crewName}>{c.name}</div>
            <div style={s.crewRole}>{c.role}</div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
              <div style={s.crewStatus(c.status)}>{c.status}</div>
              <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--text-muted)" }}>
                {fmt.cost(c.cost)} · {fmt.tokens(c.tokensUsed)}
              </div>
            </div>
            <div style={s.crewLastLine}>{c.lastLine}</div>
            {c.currentTask && (
              <div style={{ marginTop: 8, fontFamily: "var(--mono)", fontSize: 10, color: "var(--accent)" }}>
                Working on: #{c.currentTask}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}


// ═══════════════════════════════════════════════
// MAIN APP
// ═══════════════════════════════════════════════
// ─── LOGIN SCREEN ───
function LoginScreen({ onLogin }) {
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Auto-login with system user
    fetch('/api/whoami')
      .then(res => res.json())
      .then(data => {
        const username = data.user || 'default';
        safeStorageSet('fleeture_user', username);
        onLogin(username);
      })
      .catch(() => {
        // Fallback - just let them in as 'default'
        safeStorageSet('fleeture_user', 'default');
        onLogin('default');
      });
  }, [onLogin]);

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "var(--bg-app)" }}>
      <div style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 40, maxWidth: 400, width: "100%", textAlign: "center" }}>
        <div style={{ fontSize: 24, fontWeight: 600, marginBottom: 16, color: "var(--text-primary)" }}>
          Loading Fleeture...
        </div>
        <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
          Signing you in
        </div>
      </div>
    </div>
  );
}

export default function CommandCenter() {
  const [user, setUser] = useState(() => safeStorageGet('fleeture_user'));
  const { liveState, isConnected } = useLiveWarRoomState();
  const [currentProject, setCurrentProject] = useState(null);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [selectedTask, setSelectedTask] = useState(null);
  const [now, setNow] = useState(new Date());

  const handleLogout = () => {
    safeStorageRemove('fleeture_user');
    setUser(null);
  };

  const mission = useMemo(() => normalizeMission(liveState?.mission), [liveState?.mission]);
  const crew = useMemo(() => normalizeCrew(liveState?.crew, mission.tasks), [liveState?.crew, mission.tasks]);
  const feed = useMemo(() => normalizeFeed(liveState?.feed), [liveState?.feed]);
  const projects = useMemo(() => normalizeProjects(liveState, mission, crew), [liveState, mission, crew]);
  const elapsedMs = Math.max(0, now.getTime() - mission.startedAt);

  useEffect(() => {
    const t = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const handleStartProjectFromHome = useCallback(async (project) => {
    const slug = project?.slug;
    if (!slug) {
      throw new Error("Project slug missing");
    }

    const res = await fetch("/api/start-project", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug }),
    });

    if (!res.ok) {
      throw new Error(await getApiErrorMessage(res, "Failed to start project"));
    }
  }, []);

  // Render guard must come after all hooks to preserve hook order across renders.
  if (!user) {
    return <LoginScreen onLogin={setUser} />;
  }

  const TABS = [
    { key: "dashboard", label: "Dashboard" },
    { key: "board", label: "Mission Board" },
    { key: "timeline", label: "Timeline" },
    { key: "chat", label: "Lead Chat" },
    { key: "crew", label: "Crew" },
    { key: "feed", label: "Feed" },
    { key: "cost", label: "Cost & Metrics" },
  ];

  return (
    <div style={s.app}>
      {/* ─── TOP BAR ─── */}
      <div style={s.topBar}>
        <div style={s.topBarLeft}>
          <div style={s.logo}>Fleeture</div>
          <div style={s.breadcrumb}>
            <span style={{ cursor: currentProject ? "pointer" : "default", ...(!currentProject ? s.breadcrumbActive : {}) }}
              onClick={() => { setCurrentProject(null); setActiveTab("dashboard"); }}
            >Projects</span>
            {currentProject && (
              <>
                <span style={s.breadcrumbSep}>›</span>
                <span style={s.breadcrumbActive}>{currentProject.name}</span>
              </>
            )}
          </div>
        </div>
        <div style={s.topBarRight}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, paddingRight: 12, borderRight: "1px solid var(--border)" }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>👤 {user}</span>
            <button
              onClick={handleLogout}
              style={{
                padding: "4px 12px",
                background: "transparent",
                border: "1px solid var(--border)",
                borderRadius: 4,
                color: "var(--text-secondary)",
                fontSize: 11,
                cursor: "pointer",
              }}
            >
              Logout
            </button>
          </div>
          <span style={s.clock}>{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div style={s.connDot(isConnected)} />
            <span style={s.connLabel}>{isConnected ? "Live" : "Offline"}</span>
          </div>
        </div>
      </div>

      {/* ─── CONTENT ─── */}
      {!currentProject ? (
        <ProjectsPage
          projects={projects}
          onSelect={(p) => { setCurrentProject(p); setActiveTab("dashboard"); }}
          onStartProject={handleStartProjectFromHome}
        />
      ) : (
        <div style={s.innerLayout}>
          {/* Tab bar */}
          <div style={s.tabBar}>
            {TABS.map(t => (
              <div key={t.key} style={s.tab(activeTab === t.key)}
                onClick={() => setActiveTab(t.key)}
                onMouseEnter={e => { if (activeTab !== t.key) e.currentTarget.style.color = "var(--text-secondary)"; }}
                onMouseLeave={e => { if (activeTab !== t.key) e.currentTarget.style.color = "var(--text-muted)"; }}
              >{t.label}</div>
            ))}
          </div>

          {/* Tab content */}
          <div style={s.tabContent}>
            {activeTab === "dashboard" && <DashboardTab mission={mission} crew={crew} elapsed={elapsedMs} />}
            {activeTab === "board" && <MissionBoardTab mission={mission} onTaskClick={setSelectedTask} />}
            {activeTab === "timeline" && <TimelineTab mission={mission} />}
            {activeTab === "chat" && <ChatTab />}
            {activeTab === "crew" && <CrewTab crew={crew} mission={mission} />}
            {activeTab === "feed" && <FeedTab feed={feed} />}
            {activeTab === "cost" && <CostTab mission={mission} crew={crew} />}
          </div>
        </div>
      )}

      {/* Task detail modal */}
      <TaskModal task={selectedTask} onClose={() => setSelectedTask(null)} />
    </div>
  );
}
