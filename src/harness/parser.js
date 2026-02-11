/**
 * Agent Bus v2 — Message Parser
 * 
 * Parses raw message files (YAML frontmatter + markdown body)
 * into structured message objects.
 * 
 * Message format:
 * ---
 * id: msg-20260210-014530-agent1-001
 * type: task:complete
 * from: Agent-1
 * to: Lead
 * timestamp: 2026-02-10T01:45:30Z
 * mission: fix-chunking
 * task_id: 5
 * result: All 55 entities mapped correctly
 * ---
 * 
 * Free text body goes here.
 */

/**
 * Parse a raw message file into envelope (frontmatter) and body.
 * 
 * @param {string} raw - Raw file content
 * @returns {{ envelope: Record<string, any>, body: string } | { error: string }}
 */
export function parseMessage(raw) {
  if (typeof raw !== 'string') {
    return { error: 'Message content must be a string' };
  }

  const trimmed = raw.trim();

  // Must start with ---
  if (!trimmed.startsWith('---')) {
    return { error: 'Message must start with YAML frontmatter (---)' };
  }

  // Find closing ---
  const secondDash = trimmed.indexOf('---', 3);
  if (secondDash === -1) {
    return { error: 'YAML frontmatter must be closed with ---' };
  }

  const yamlBlock = trimmed.slice(3, secondDash).trim();
  const body = trimmed.slice(secondDash + 3).trim();

  // Parse YAML (simple key: value parser — no dependency needed)
  const envelope = parseSimpleYaml(yamlBlock);
  if (envelope.error) {
    return { error: `YAML parse error: ${envelope.error}` };
  }

  // Coerce numeric fields
  if (envelope.task_id !== undefined) {
    envelope.task_id = Number(envelope.task_id);
  }
  if (envelope.percent !== undefined) {
    envelope.percent = Number(envelope.percent);
  }
  if (envelope.current_task_id !== undefined) {
    envelope.current_task_id = Number(envelope.current_task_id);
  }

  return { envelope, body };
}

/**
 * Simple YAML parser for flat key: value pairs.
 * Handles strings, numbers, and simple arrays [1, 2, 3].
 * Does NOT handle nested objects or multi-line values.
 * 
 * @param {string} yaml
 * @returns {Record<string, any> | { error: string }}
 */
function parseSimpleYaml(yaml) {
  const result = {};
  const lines = yaml.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      return { error: `Line ${i + 1}: no key:value pair found: "${line}"` };
    }

    const key = line.slice(0, colonIdx).trim();
    let value = line.slice(colonIdx + 1).trim();

    if (!key) {
      return { error: `Line ${i + 1}: empty key` };
    }

    // Parse value types
    if (value.startsWith('[') && value.endsWith(']')) {
      // Array: [1, 2, 3] or [task:assign, task:complete]
      const inner = value.slice(1, -1).trim();
      if (inner === '') {
        value = [];
      } else {
        value = inner.split(',').map(v => {
          const trimmed = v.trim();
          const num = Number(trimmed);
          return isNaN(num) ? trimmed : num;
        });
      }
    } else if (value === 'true') {
      value = true;
    } else if (value === 'false') {
      value = false;
    } else if (value === 'null' || value === '') {
      value = null;
    } else {
      // Try number, fall back to string
      const num = Number(value);
      if (!isNaN(num) && value !== '') {
        value = num;
      }
      // Otherwise keep as string
    }

    result[key] = value;
  }

  return result;
}

/**
 * Serialize a message envelope + body back to file format.
 * 
 * @param {Record<string, any>} envelope
 * @param {string} body
 * @returns {string}
 */
export function serializeMessage(envelope, body = '') {
  const lines = ['---'];

  for (const [key, value] of Object.entries(envelope)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      lines.push(`${key}: [${value.join(', ')}]`);
    } else {
      lines.push(`${key}: ${value}`);
    }
  }

  lines.push('---');
  if (body) {
    lines.push('');
    lines.push(body);
  }

  return lines.join('\n');
}
