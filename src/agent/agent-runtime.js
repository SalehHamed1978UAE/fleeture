#!/usr/bin/env node
/**
 * Fleeture Agent Runtime
 *
 * Autonomous agent that:
 * - Watches inbox for new messages
 * - Processes them via Claude API
 * - Writes responses to outbox
 * - Runs continuously in a loop
 */

import { watch } from 'node:fs';
import { readdir, readFile, writeFile, unlink, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import Anthropic from '@anthropic-ai/sdk';
import { loadConfigEnvIntoProcessEnv, USER_CONFIG_ENV_PATH } from '../config/loader.js';

const AGENT_NAME = process.argv[2];
const PROJECT_SLUG = process.argv[3] || 'default';

if (!AGENT_NAME) {
  console.error('Usage: node agent-runtime.js <agent-name> [project-slug]');
  process.exit(1);
}

const AGENT_BUS_HOME = join(homedir(), 'agent-bus-v2');
const INBOX = join(AGENT_BUS_HOME, 'inbox', AGENT_NAME);
const OUTBOX = join(AGENT_BUS_HOME, 'outbox', AGENT_NAME);
const PROJECT_DIR = join(AGENT_BUS_HOME, 'projects', PROJECT_SLUG);
const STATE_DIR = join(AGENT_BUS_HOME, '.state', AGENT_NAME);
const PROCESSED_LOG = join(STATE_DIR, 'processed.log');

// Create directories
await mkdir(STATE_DIR, { recursive: true });

// Track processed messages
const processedMessages = new Set();

// Load previously processed messages
try {
  const log = await readFile(PROCESSED_LOG, 'utf-8');
  log.split('\n').filter(Boolean).forEach(id => processedMessages.add(id));
} catch {
  // No previous log
}

// Initialize Anthropic client
loadConfigEnvIntoProcessEnv();
if (!process.env.ANTHROPIC_API_KEY) {
  console.warn(`[${AGENT_NAME}] ANTHROPIC_API_KEY not set. Add it to ${USER_CONFIG_ENV_PATH}.`);
}
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

console.log(`[${AGENT_NAME}] Agent runtime started`);
console.log(`[${AGENT_NAME}] Inbox: ${INBOX}`);
console.log(`[${AGENT_NAME}] Outbox: ${OUTBOX}`);
console.log(`[${AGENT_NAME}] Project: ${PROJECT_SLUG}`);
console.log('');

// Read role file if exists
let role = `You are ${AGENT_NAME}, an autonomous agent in the Fleeture multi-agent system.`;
try {
  const roleFile = AGENT_NAME === 'Lead'
    ? join(PROJECT_DIR, 'lead', 'ROLE.md')
    : join(PROJECT_DIR, `${AGENT_NAME}.md`);
  role = await readFile(roleFile, 'utf-8');
} catch {
  console.log(`[${AGENT_NAME}] No role file found, using default`);
}

// Parse message file (YAML frontmatter + body)
function parseMessage(content) {
  const lines = content.split('\n');
  let inFrontmatter = false;
  const frontmatter = {};
  const bodyLines = [];

  for (const line of lines) {
    if (line === '---') {
      inFrontmatter = !inFrontmatter;
      continue;
    }
    if (inFrontmatter) {
      const match = line.match(/^(\w+):\s*(.+)$/);
      if (match) {
        frontmatter[match[1]] = match[2];
      }
    } else if (!inFrontmatter && line.trim()) {
      bodyLines.push(line);
    }
  }

  return {
    ...frontmatter,
    body: bodyLines.join('\n').trim(),
  };
}

// Process a single message
async function processMessage(msgFile) {
  const msgId = msgFile.replace('.md', '');

  if (processedMessages.has(msgId)) {
    return;
  }

  console.log(`[${AGENT_NAME}] Processing: ${msgId}`);

  try {
    // Read message
    const content = await readFile(join(INBOX, msgFile), 'utf-8');
    const message = parseMessage(content);

    console.log(`[${AGENT_NAME}] From: ${message.from}`);
    console.log(`[${AGENT_NAME}] Type: ${message.type}`);
    console.log(`[${AGENT_NAME}] Body: ${message.body.slice(0, 100)}...`);
    console.log('');

    // Call Claude API to process message
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4096,
      system: `${role}\n\nYou are processing an incoming message. Respond appropriately based on your role and the message type.`,
      messages: [
        {
          role: 'user',
          content: `Message Type: ${message.type}\nFrom: ${message.from}\n\n${message.body}`,
        },
      ],
    });

    const responseText = response.content[0].text;

    // Write response to outbox
    const respId = `resp-${Date.now()}-${msgId}`;
    const timestamp = new Date().toISOString();

    const responseContent = `---
from: ${AGENT_NAME}
to: ${message.from}
type: answer
id: ${respId}
timestamp: ${timestamp}
in_reply_to: ${message.id || msgId}
---

${responseText}
`;

    await writeFile(join(OUTBOX, `${respId}.md`), responseContent, 'utf-8');

    console.log(`[${AGENT_NAME}] Response written: ${respId}.md`);
    console.log(`[${AGENT_NAME}] Response preview: ${responseText.slice(0, 150)}...`);
    console.log('');

    // Mark as processed
    processedMessages.add(msgId);
    await writeFile(PROCESSED_LOG, Array.from(processedMessages).join('\n'), 'utf-8');

    // Remove from inbox
    await unlink(join(INBOX, msgFile));

  } catch (err) {
    console.error(`[${AGENT_NAME}] Error processing ${msgId}:`, err.message);
  }
}

// Watch inbox for new messages
async function scanInbox() {
  try {
    const files = await readdir(INBOX);
    const messages = files.filter(f => f.endsWith('.md'));

    for (const msgFile of messages) {
      await processMessage(msgFile);
    }
  } catch (err) {
    console.error(`[${AGENT_NAME}] Error scanning inbox:`, err.message);
  }
}

// Main loop
console.log(`[${AGENT_NAME}] Starting autonomous loop...`);
console.log(`[${AGENT_NAME}] Waiting for messages...`);
console.log('');

// Initial scan
await scanInbox();

// Watch for new files
const watcher = watch(INBOX, { persistent: true }, async (eventType, filename) => {
  if (filename && filename.endsWith('.md')) {
    await scanInbox();
  }
});

// Periodic scan as backup
setInterval(scanInbox, 5000);

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log(`[${AGENT_NAME}] Shutting down...`);
  watcher.close();
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log(`[${AGENT_NAME}] Shutting down...`);
  watcher.close();
  process.exit(0);
});
