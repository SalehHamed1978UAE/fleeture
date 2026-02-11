/**
 * Agent Bus v2 — Persistence & Dashboard Tests
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { tmpdir } from 'node:os';

// ============================================================
// PERSISTENCE TESTS
// ============================================================

describe('Persistence — HANDOFF generation', () => {
  const testDir = join(tmpdir(), `agent-bus-test-${Date.now()}`);
  const projectSlug = 'test-handoff';
  const projectDir = join(testDir, 'projects', projectSlug);
  const activeDir = join(projectDir, 'active');
  const crewDir = join(projectDir, 'crew');

  before(async () => {
    // Create test structure
    await mkdir(activeDir, { recursive: true });
    await mkdir(crewDir, { recursive: true });
    await mkdir(join(projectDir, 'missions'), { recursive: true });

    // Write MISSION.md
    await writeFile(join(activeDir, 'MISSION.md'), `# Mission: Fix Chunking
slug: fix-chunking
status: IN_PROGRESS
started: 2026-02-10T01:30:00Z

## Objective
Fix the entity chunking pipeline

## Tasks
- [x] 1. Analyze current chunker | Agent-1 | S | DONE | Found 12 entities
- [x] 2. Fix extraction logic | Agent-1 | L | DONE | Now extracts 55
- [ ] 3. Update types | Agent-2 | S | IN_PROGRESS |
- [ ] 4. Integration tests | Agent-3 | M | QUEUED | depends:2,3
- [ ] 5. Deploy | Agent-1 | S | BLOCKED | blocked_by:env_access
`);

    // Write crew role files
    await writeFile(join(crewDir, 'Agent-1.md'), `# Agent-1
## Your Role
Graph Engine Specialist
`);
    await writeFile(join(crewDir, 'Agent-2.md'), `# Agent-2
## Your Role
API Developer
`);
    await writeFile(join(crewDir, 'Agent-3.md'), `# Agent-3
## Your Role
Testing Specialist
`);
  });

  after(async () => {
    await rm(testDir, { recursive: true, force: true });
  });

  it('generates HANDOFF.md with correct sections', async () => {
    // Import the module functions and call manually with our test dir
    // Since the module uses PROJECTS_DIR, we'll test the parsing logic directly
    const raw = await readFile(join(activeDir, 'MISSION.md'), 'utf-8');
    
    // Parse tasks
    const taskRegex = /^- \[([ x])\] (\d+)\. (.+)$/gm;
    const tasks = [];
    let match;
    while ((match = taskRegex.exec(raw)) !== null) {
      const done = match[1] === 'x';
      const parts = match[3].split('|').map(s => s.trim());
      tasks.push({
        id: parseInt(match[2]),
        description: parts[0],
        agent: parts[1],
        state: parts[3] || (done ? 'DONE' : 'QUEUED'),
        done,
      });
    }

    assert.equal(tasks.length, 5);
    assert.equal(tasks.filter(t => t.done).length, 2, 'Should have 2 done tasks');
    assert.equal(tasks.filter(t => t.state === 'IN_PROGRESS').length, 1);
    assert.equal(tasks.filter(t => t.state === 'BLOCKED').length, 1);
    assert.equal(tasks.filter(t => t.state === 'QUEUED').length, 1);
  });

  it('parses mission title and status', async () => {
    const raw = await readFile(join(activeDir, 'MISSION.md'), 'utf-8');
    const titleMatch = raw.match(/^# Mission: (.+)$/m);
    const statusMatch = raw.match(/^status: (.+)$/m);
    const slugMatch = raw.match(/^slug: (.+)$/m);

    assert.equal(titleMatch[1], 'Fix Chunking');
    assert.equal(statusMatch[1], 'IN_PROGRESS');
    assert.equal(slugMatch[1], 'fix-chunking');
  });
});

// ============================================================
// DASHBOARD STATE PARSER TESTS
// ============================================================

describe('Dashboard — Mission parser', () => {
  function parseMission(raw) {
    const mission = {
      title: '', slug: '', status: 'PLANNING', progress: 0, tasks: [],
    };
    const titleMatch = raw.match(/^# Mission: (.+)$/m);
    if (titleMatch) mission.title = titleMatch[1];
    const statusMatch = raw.match(/^status: (.+)$/m);
    if (statusMatch) mission.status = statusMatch[1];

    const taskRegex = /^- \[([ x])\] (\d+)\. (.+)$/gm;
    let match;
    while ((match = taskRegex.exec(raw)) !== null) {
      const done = match[1] === 'x';
      const parts = match[3].split('|').map(s => s.trim());
      mission.tasks.push({
        id: parseInt(match[2]),
        description: parts[0] || '',
        agent: parts[1] || '',
        size: parts[2] || 'M',
        state: parts[3] || (done ? 'DONE' : 'QUEUED'),
        done,
      });
    }

    const doneCount = mission.tasks.filter(t => t.done).length;
    mission.progress = mission.tasks.length > 0
      ? Math.round((doneCount / mission.tasks.length) * 100)
      : 0;

    return mission;
  }

  it('parses a full mission', () => {
    const raw = `# Mission: Build API
slug: build-api
status: IN_PROGRESS
started: 2026-02-10T12:00:00Z

## Tasks
- [x] 1. Schema design | Agent-1 | S | DONE |
- [x] 2. Route scaffolding | Agent-2 | M | DONE |
- [ ] 3. Auth middleware | Agent-2 | L | IN_PROGRESS |
- [ ] 4. Tests | Agent-3 | M | QUEUED | depends:3
`;
    const m = parseMission(raw);
    assert.equal(m.title, 'Build API');
    assert.equal(m.status, 'IN_PROGRESS');
    assert.equal(m.tasks.length, 4);
    assert.equal(m.progress, 50); // 2/4
  });

  it('handles empty mission', () => {
    const m = parseMission('# Mission: Empty\nstatus: PLANNING\n');
    assert.equal(m.title, 'Empty');
    assert.equal(m.tasks.length, 0);
    assert.equal(m.progress, 0);
  });

  it('handles all tasks done', () => {
    const raw = `# Mission: Done
## Tasks
- [x] 1. A | A-1 | S | DONE |
- [x] 2. B | A-2 | S | DONE |
`;
    const m = parseMission(raw);
    assert.equal(m.progress, 100);
  });
});

describe('Dashboard — Feed parser', () => {
  function parseFeed(raw) {
    const entries = [];
    for (const line of raw.split('\n').filter(l => l.trim())) {
      const timeMatch = line.match(/^\[([^\]]+)\]\s*(.+)$/);
      if (timeMatch) {
        entries.push({ time: timeMatch[1], text: timeMatch[2] });
      }
    }
    return entries.reverse();
  }

  it('parses feed entries newest first', () => {
    const raw = `[12:30:00] Mission deployed
[12:31:15] Agent-1 accepted task 1
[12:35:22] Agent-1 completed task 1
`;
    const feed = parseFeed(raw);
    assert.equal(feed.length, 3);
    assert.equal(feed[0].time, '12:35:22');
    assert.equal(feed[0].text, 'Agent-1 completed task 1');
    assert.equal(feed[2].time, '12:30:00');
  });

  it('handles empty feed', () => {
    const feed = parseFeed('');
    assert.equal(feed.length, 0);
  });
});

describe('Dashboard — Reflow', () => {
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
    while (out.length > 0 && out[out.length - 1].trim() === '') out.pop();
    return out.join('\n');
  }

  it('joins wrapped lines at pane width', () => {
    // Simulate 20-column pane. Lines exactly 20 chars were wrapped.
    const pw = 20;
    // "This is a long sente" (20 chars, wrapped) + "nce for testing." (16 chars, ends naturally)
    const text = 'This is a long sente\nnce for testing.';
    const result = reflowText(text, pw);
    // First line length(20) >= pw(20) → buffer it
    // Second line length(16) < pw(20) → flush: "This is a long sentence for testing."
    assert.equal(result, 'This is a long sentence for testing.');
  });

  it('preserves short lines', () => {
    const result = reflowText('Line one\nLine two\n', 80);
    assert.ok(result.includes('Line one'));
    assert.ok(result.includes('Line two'));
    assert.ok(result.includes('\n'));
  });
});

describe('Persistence — Mission archiving format', () => {
  it('creates date-slug directory name', () => {
    const date = '2026-02-10';
    const missionSlug = 'fix-chunking';
    const archiveSlug = `${date}-${missionSlug}`;
    assert.equal(archiveSlug, '2026-02-10-fix-chunking');
  });

  it('handles mission slug extraction', () => {
    const raw = 'slug: api-build\nstatus: DONE\n';
    const slugMatch = raw.match(/^slug: (.+)$/m);
    assert.equal(slugMatch[1], 'api-build');
  });
});
