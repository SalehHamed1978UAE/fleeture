/**
 * Agent Bus v2 — Info Commands
 * 
 * list: Show all projects
 * status: Show running project + mission progress
 */

import { readFile, readdir, access } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { AGENT_BUS_HOME, PROJECTS_DIR, getLockPath, listProjects, loadProjectConfig } from '../config/loader.js';

export async function list() {
  const projects = await listProjects();

  if (projects.length === 0) {
    console.log('No projects found. Create one with: agent-bus init <slug>');
    return;
  }

  // Check which is running
  let running = '';
  try {
    running = (await readFile(getLockPath(), 'utf-8')).trim();
  } catch { /* none running */ }

  console.log('Projects:\n');
  for (const slug of projects) {
    const indicator = slug === running ? ' ← RUNNING' : '';
    let desc = '';
    try {
      const config = await loadProjectConfig(slug);
      desc = config.description || '';
      if (desc.length > 60) desc = desc.slice(0, 57) + '...';
    } catch { /* no config */ }

    console.log(`  ${slug}${indicator}`);
    if (desc) console.log(`    ${desc}`);
  }
  console.log('');
}

export async function status() {
  // Check what's running
  let slug;
  try {
    slug = (await readFile(getLockPath(), 'utf-8')).trim();
  } catch { /* none */ }

  if (!slug) {
    console.log('No project is currently running.');
    console.log('Start one with: agent-bus start <project>');
    return;
  }

  console.log(`\n  Project: ${slug}`);

  // Load config
  try {
    const config = await loadProjectConfig(slug);
    console.log(`  Name: ${config.name || slug}`);
    console.log(`  Repo: ${config.repo || 'not set'}`);
    console.log(`  Crew: ${(config.crew || []).length} agents`);
    if (config.crew) {
      for (const c of config.crew) {
        console.log(`    ${c.name}: ${c.role || 'unassigned'}`);
      }
    }
  } catch (err) {
    console.log(`  Config: error loading (${err.message})`);
  }

  // Check harness
  const pidPath = join(AGENT_BUS_HOME, '.harness.pid');
  try {
    const pid = (await readFile(pidPath, 'utf-8')).trim();
    try {
      process.kill(Number(pid), 0);  // Signal 0 = check if alive
      console.log(`  Harness: running (PID ${pid})`);
    } catch {
      console.log(`  Harness: dead (stale PID ${pid})`);
    }
  } catch {
    console.log(`  Harness: not running`);
  }

  // Check tmux session
  const sessionName = `agentbus-${slug}`;
  try {
    const result = execSync(
      `tmux list-panes -t ${sessionName} -F "#{pane_index}: #{pane_title}" 2>/dev/null`,
      { encoding: 'utf-8' }
    );
    console.log(`  tmux session: ${sessionName}`);
    console.log(`  Panes:`);
    for (const line of result.trim().split('\n')) {
      console.log(`    ${line}`);
    }
  } catch {
    console.log(`  tmux session: not found`);
  }

  // Check active mission
  const missionPath = join(PROJECTS_DIR, slug, 'active', 'MISSION.md');
  try {
    const mission = await readFile(missionPath, 'utf-8');
    const titleMatch = mission.match(/^# Mission: (.+)$/m);
    const statusMatch = mission.match(/^status: (.+)$/m);
    const progressMatch = mission.match(/^progress: (.+)$/m);

    console.log(`\n  Mission: ${titleMatch ? titleMatch[1] : 'unknown'}`);
    console.log(`  Status: ${statusMatch ? statusMatch[1] : 'unknown'}`);
    if (progressMatch) console.log(`  Progress: ${progressMatch[1]}`);

    // Count task states
    const doneCount = (mission.match(/\[x\]/g) || []).length;
    const totalMatch = mission.match(/- \[[ x]\]/g) || [];
    if (totalMatch.length > 0) {
      console.log(`  Tasks: ${doneCount}/${totalMatch.length} complete`);
    }
  } catch {
    console.log(`\n  Mission: none active`);
  }

  console.log('');
}
