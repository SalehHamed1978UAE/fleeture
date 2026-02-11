#!/usr/bin/env node

/**
 * Fleeture — CLI
 *
 * Usage:
 *   fleeture start <project>    Start a project (or resume)
 *   fleeture stop               Park current project
 *   fleeture switch <project>   Park current, start another
 *   fleeture list               Show all projects
 *   fleeture status             Show running project + mission
 *   fleeture init <project>     Create a new project from template
 */

import { start } from './start.js';
import { stop } from './stop.js';
import { list, status } from './info.js';
import { init } from './init.js';

const [,, command, ...args] = process.argv;

const HELP = `
Fleeture — Multi-Agent Orchestration

Commands:
  fleeture init <slug>          Create new project from template
  fleeture start <project>      Start project (launches tmux, agents, harness)
  fleeture stop                 Park current project gracefully
  fleeture switch <project>     Park current, start another
  fleeture list                 Show all projects
  fleeture status               Show running project + mission progress

Examples:
  fleeture init context-foundry
  fleeture start context-foundry
  fleeture status
  fleeture switch premisia
`;

async function main() {
  try {
    switch (command) {
      case 'start':
        if (!args[0]) die('Usage: fleeture start <project>');
        await start(args[0]);
        break;

      case 'stop':
        await stop();
        break;

      case 'switch':
        if (!args[0]) die('Usage: fleeture switch <project>');
        await stop();
        await start(args[0]);
        break;

      case 'list':
        await list();
        break;

      case 'status':
        await status();
        break;

      case 'init':
        if (!args[0]) die('Usage: fleeture init <project-slug>');
        await init(args[0]);
        break;

      case 'help':
      case '--help':
      case '-h':
      case undefined:
        console.log(HELP);
        break;

      default:
        console.error(`Unknown command: ${command}`);
        console.log(HELP);
        process.exit(1);
    }
  } catch (err) {
    console.error(`\x1b[31mError:\x1b[0m ${err.message}`);
    process.exit(1);
  }
}

function die(msg) {
  console.error(msg);
  process.exit(1);
}

main();
