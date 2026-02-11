/**
 * Agent Bus v2 — Persistence
 * 
 * Handles project state persistence:
 * - HANDOFF.md generation when parking a project
 * - Mission archiving (active/ → missions/{date-slug}/)
 * - Resume detection and state loading on start
 */

import { readFile, writeFile, readdir, mkdir, cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AGENT_BUS_HOME, PROJECTS_DIR } from '../config/loader.js';

/**
 * Generate a HANDOFF.md for the current project state.
 * This is the critical file for project resumption — written for a
 * cold-start version of the Lead to read and immediately understand.
 */
export async function generateHandoff(slug) {
  const projectDir = join(PROJECTS_DIR, slug);
  const activeDir = join(projectDir, 'active');

  const now = new Date().toISOString();
  const sections = [];

  sections.push(`# ${slug} — Handoff`);
  sections.push(`\n## Last Session: ${now.split('T')[0]}`);

  // Read MISSION.md for current state
  let mission = null;
  try {
    const raw = await readFile(join(activeDir, 'MISSION.md'), 'utf-8');
    mission = parseMissionForHandoff(raw);
  } catch { /* no active mission */ }

  if (mission) {
    sections.push(`\n## Mission: ${mission.title}`);
    sections.push(`## Status: ${mission.status}`);
    sections.push(`## Progress: ${mission.progress}`);

    // Tasks summary
    const done = mission.tasks.filter(t => t.done);
    const inProgress = mission.tasks.filter(t => t.state === 'IN_PROGRESS');
    const blocked = mission.tasks.filter(t => t.state === 'BLOCKED');
    const queued = mission.tasks.filter(t => t.state === 'QUEUED');
    const failed = mission.tasks.filter(t => t.state === 'FAILED');

    if (done.length > 0) {
      sections.push(`\n## What's Done`);
      for (const t of done) {
        sections.push(`- Task ${t.id}: ${t.description} [${t.agent}]${t.result ? ' — ' + t.result : ''}`);
      }
    }

    if (inProgress.length > 0) {
      sections.push(`\n## What's In Progress`);
      for (const t of inProgress) {
        sections.push(`- Task ${t.id}: ${t.description} [${t.agent}] ${t.percent || ''}%`);
      }
    }

    if (blocked.length > 0) {
      sections.push(`\n## What's Blocked`);
      for (const t of blocked) {
        sections.push(`- Task ${t.id}: ${t.description} [${t.agent}] — ${t.blockedBy || 'unknown'}`);
      }
    }

    if (failed.length > 0) {
      sections.push(`\n## What Failed`);
      for (const t of failed) {
        sections.push(`- Task ${t.id}: ${t.description} [${t.agent}] — ${t.reason || 'unknown'}`);
      }
    }

    if (queued.length > 0) {
      sections.push(`\n## What's Queued`);
      for (const t of queued) {
        sections.push(`- Task ${t.id}: ${t.description} [${t.agent}] — waiting on dependencies`);
      }
    }
  } else {
    sections.push(`\n## Project State: NO ACTIVE MISSION`);
    sections.push(`No mission was running when this project was parked.`);
  }

  // Read crew role files for crew notes
  try {
    const crewDir = join(projectDir, 'crew');
    const crewFiles = await readdir(crewDir);
    if (crewFiles.length > 0) {
      sections.push(`\n## Crew Notes`);
      for (const file of crewFiles.sort()) {
        const name = file.replace('.md', '');
        const content = await readFile(join(crewDir, file), 'utf-8');
        const roleMatch = content.match(/^## Your Role\n(.*)/m);
        const role = roleMatch ? roleMatch[1].trim() : 'unknown role';

        // Find their current task
        let taskNote = 'No active task';
        if (mission) {
          const activeTask = mission.tasks.find(t =>
            t.agent === name && (t.state === 'IN_PROGRESS' || t.state === 'ACCEPTED')
          );
          if (activeTask) {
            taskNote = `Working on Task ${activeTask.id}: ${activeTask.description}`;
          }
        }
        sections.push(`- ${name} (${role}): ${taskNote}`);
      }
    }
  } catch { /* no crew files */ }

  // Read DECISIONS.md if it exists
  try {
    const decisions = await readFile(join(activeDir, 'DECISIONS.md'), 'utf-8');
    if (decisions.trim()) {
      sections.push(`\n## Key Decisions`);
      // Extract just the decision summaries (first line of each entry)
      const entries = decisions.split(/\n(?=### )/);
      for (const entry of entries.slice(-5)) { // Last 5 decisions
        const titleMatch = entry.match(/^### (.+)/m);
        if (titleMatch) sections.push(`- ${titleMatch[1]}`);
      }
    }
  } catch { /* no decisions */ }

  // Next steps suggestion
  sections.push(`\n## Next Steps`);
  if (mission) {
    if (blocked.length > 0) {
      sections.push(`1. Resolve blocked tasks first`);
    }
    if (inProgress.length > 0) {
      sections.push(`1. Continue in-progress tasks`);
    }
    if (queued.length > 0) {
      sections.push(`1. Deploy queued tasks once dependencies clear`);
    }
    if (done.length === mission.tasks.length) {
      sections.push(`1. Mission complete — consider next objective`);
    }
  } else {
    sections.push(`1. Define next mission objective`);
  }

  const handoff = sections.join('\n');
  await writeFile(join(projectDir, 'HANDOFF.md'), handoff);
  return handoff;
}

/**
 * Archive the current active mission to missions/{date-slug}/.
 */
export async function archiveMission(slug) {
  const projectDir = join(PROJECTS_DIR, slug);
  const activeDir = join(projectDir, 'active');
  const missionsDir = join(projectDir, 'missions');

  // Check if there's an active mission
  let missionSlug = 'unnamed';
  try {
    const raw = await readFile(join(activeDir, 'MISSION.md'), 'utf-8');
    const slugMatch = raw.match(/^slug: (.+)$/m);
    if (slugMatch) missionSlug = slugMatch[1];
  } catch {
    return null; // Nothing to archive
  }

  // Create archive directory
  const date = new Date().toISOString().split('T')[0];
  const archiveSlug = `${date}-${missionSlug}`;
  const archiveDir = join(missionsDir, archiveSlug);
  await mkdir(archiveDir, { recursive: true });

  // Copy active files to archive
  try {
    const files = await readdir(activeDir);
    for (const file of files) {
      await cp(join(activeDir, file), join(archiveDir, file));
    }
  } catch { /* empty active dir */ }

  console.log(`  Mission archived to missions/${archiveSlug}/`);
  return archiveSlug;
}

/**
 * Clear the active mission directory.
 */
export async function clearActive(slug) {
  const activeDir = join(PROJECTS_DIR, slug, 'active');
  try {
    const files = await readdir(activeDir);
    for (const file of files) {
      await rm(join(activeDir, file), { force: true });
    }
  } catch { /* already empty */ }
}

/**
 * Clear all runtime inboxes and outboxes.
 */
export async function clearRuntime() {
  const dirs = ['inbox', 'outbox', 'rejected'];
  for (const dir of dirs) {
    try {
      const base = join(AGENT_BUS_HOME, dir);
      const agents = await readdir(base);
      for (const agent of agents) {
        const agentDir = join(base, agent);
        try {
          const files = await readdir(agentDir);
          for (const file of files) {
            await rm(join(agentDir, file), { force: true });
          }
        } catch { /* not a directory */ }
      }
    } catch { /* dir doesn't exist */ }
  }
}

/**
 * Check if a project has a HANDOFF.md (indicates resume).
 */
export async function hasHandoff(slug) {
  try {
    await readFile(join(PROJECTS_DIR, slug, 'HANDOFF.md'), 'utf-8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Read HANDOFF.md for a project.
 */
export async function readHandoff(slug) {
  try {
    return await readFile(join(PROJECTS_DIR, slug, 'HANDOFF.md'), 'utf-8');
  } catch {
    return null;
  }
}

/**
 * List archived missions for a project.
 */
export async function listMissions(slug) {
  try {
    const missionsDir = join(PROJECTS_DIR, slug, 'missions');
    const entries = await readdir(missionsDir, { withFileTypes: true });
    return entries
      .filter(e => e.isDirectory())
      .map(e => e.name)
      .sort()
      .reverse(); // newest first
  } catch {
    return [];
  }
}

// ============================================================
// INTERNAL HELPERS
// ============================================================

function parseMissionForHandoff(raw) {
  const mission = {
    title: '',
    status: 'UNKNOWN',
    progress: '0%',
    tasks: [],
  };

  const titleMatch = raw.match(/^# Mission: (.+)$/m);
  if (titleMatch) mission.title = titleMatch[1];

  const statusMatch = raw.match(/^status: (.+)$/m);
  if (statusMatch) mission.status = statusMatch[1];

  // Parse tasks
  const taskRegex = /^- \[([ x])\] (\d+)\. (.+)$/gm;
  let match;
  while ((match = taskRegex.exec(raw)) !== null) {
    const done = match[1] === 'x';
    const id = parseInt(match[2]);
    const rest = match[3];
    const parts = rest.split('|').map(s => s.trim());

    mission.tasks.push({
      id,
      description: parts[0] || '',
      agent: parts[1] || '',
      size: parts[2] || 'M',
      state: parts[3] || (done ? 'DONE' : 'QUEUED'),
      result: parts[4] || '',
      done,
    });
  }

  const doneCount = mission.tasks.filter(t => t.done).length;
  mission.progress = mission.tasks.length > 0
    ? `${doneCount}/${mission.tasks.length} (${Math.round((doneCount / mission.tasks.length) * 100)}%)`
    : 'No tasks';

  return mission;
}
