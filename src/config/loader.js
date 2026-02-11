/**
 * Agent Bus v2 — Config Loader
 * 
 * Parses project.yaml files. Uses a simple YAML parser
 * (no dependency) for the flat/simple structure we need.
 * 
 * For full YAML support, we use Node's built-in if available,
 * otherwise fall back to a simple parser.
 */

import { readFile, readdir, access, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

/** Base directory for all agent-bus v2 data — separate from v1 */
export const AGENT_BUS_HOME = join(homedir(), 'agent-bus-v2');

/** User system - get from env var or default to system username */
export const FLEETURE_USER = process.env.FLEETURE_USER || process.env.USER || 'default';

/** User home directory */
export const USER_HOME = join(AGENT_BUS_HOME, 'users', FLEETURE_USER);

/** Projects directory - now user-scoped */
export const PROJECTS_DIR = join(USER_HOME, 'projects');

/** Primary config env path for this user */
export const USER_CONFIG_ENV_PATH = join(USER_HOME, 'config.env');

/** Global fallback config env path */
export const GLOBAL_CONFIG_ENV_PATH = join(homedir(), '.fleeture', 'config.env');

/** Local project fallback config env path */
export const LOCAL_CONFIG_ENV_PATH = join(process.cwd(), '.fleeture.env');

const DEFAULT_CONFIG_ENV_TEMPLATE = `# Fleeture runtime configuration
# This file is loaded automatically by fleeture start and dashboard server.

# Required for natural AI scoping and autonomous agents:
# ANTHROPIC_API_KEY=your_api_key_here

# Optional:
# ANTHROPIC_SCOPING_MODEL=claude-sonnet-4-20250514
# FLEETURE_SCOPING_MODEL=claude-sonnet-4-20250514
`;

/**
 * Load and parse a project.yaml file.
 * @param {string} slug - Project slug
 * @returns {Promise<Object>} Parsed project config
 */
export async function loadProjectConfig(slug) {
  // Try JSON first, then YAML
  const jsonPath = join(PROJECTS_DIR, slug, 'project.json');
  const yamlPath = join(PROJECTS_DIR, slug, 'project.yaml');
  
  try {
    const jsonRaw = await readFile(jsonPath, 'utf-8');
    return JSON.parse(jsonRaw);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw new Error(`Invalid JSON in ${jsonPath}: ${err.message}`);
    }
  }
  
  // Fall back to YAML
  const yamlRaw = await readFile(yamlPath, 'utf-8');
  return parseYaml(yamlRaw);
}

/**
 * List all project slugs.
 * @returns {Promise<string[]>}
 */
export async function listProjects() {
  try {
    const entries = await readdir(PROJECTS_DIR, { withFileTypes: true });
    return entries
      .filter(e => e.isDirectory())
      .map(e => e.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Get the path to the lock file that tracks the running project.
 * Now user-scoped to support multiple users.
 */
export function getLockPath() {
  return join(USER_HOME, '.running');
}

function parseSimpleEnv(raw) {
  const values = {};

  for (const rawLine of String(raw || '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const index = line.indexOf('=');
    if (index <= 0) continue;

    const key = line.slice(0, index).trim();
    if (!key) continue;

    let value = line.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    values[key] = value;
  }

  return values;
}

/**
 * Load env vars from Fleeture config files into process.env (without overriding existing vars).
 * Precedence is highest-to-lowest based on load order below.
 * @returns {{loadedFiles: string[], injectedKeys: string[]}}
 */
export function loadConfigEnvIntoProcessEnv() {
  const candidatePaths = [
    process.env.FLEETURE_CONFIG_PATH,
    LOCAL_CONFIG_ENV_PATH,
    USER_CONFIG_ENV_PATH,
    GLOBAL_CONFIG_ENV_PATH,
  ].filter(Boolean);

  const loadedFiles = [];
  const injectedKeys = [];

  for (const filePath of candidatePaths) {
    try {
      if (!existsSync(filePath)) continue;
      const parsed = parseSimpleEnv(readFileSync(filePath, 'utf-8'));
      loadedFiles.push(filePath);
      for (const [key, value] of Object.entries(parsed)) {
        if (key in process.env) continue;
        process.env[key] = value;
        injectedKeys.push(key);
      }
    } catch (err) {
      console.error(`[config] Failed loading env file ${filePath}:`, err.message);
    }
  }

  return { loadedFiles, injectedKeys };
}

/**
 * Ensure a user-scoped config.env file exists with a template.
 * @returns {Promise<string>} Path to the config file
 */
export async function ensureUserConfigEnvTemplate() {
  await mkdir(USER_HOME, { recursive: true });

  try {
    await access(USER_CONFIG_ENV_PATH);
  } catch {
    await writeFile(USER_CONFIG_ENV_PATH, DEFAULT_CONFIG_ENV_TEMPLATE, 'utf-8');
  }

  return USER_CONFIG_ENV_PATH;
}

/**
 * Simple YAML parser — handles our project.yaml structure.
 * Supports: scalars, arrays (both inline and block), nested objects (2 levels).
 * Does NOT support: anchors, tags, multi-doc, complex nesting.
 */
function parseYaml(raw) {
  const result = {};
  const lines = raw.split('\n');
  let currentKey = null;
  let currentArray = null;
  let currentObj = null;
  let inMultiline = false;
  let multilineKey = null;
  let multilineContent = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimEnd();

    // Skip empty lines and comments (unless in multiline)
    if (!inMultiline && (trimmed === '' || trimmed.startsWith('#'))) {
      // If we were building an array, close it
      continue;
    }

    // Handle multiline (| indicator)
    if (inMultiline) {
      if (line.startsWith('  ') || line === '') {
        multilineContent.push(line.startsWith('  ') ? line.slice(2) : line);
        continue;
      } else {
        // End of multiline
        result[multilineKey] = multilineContent.join('\n').trimEnd();
        inMultiline = false;
        multilineKey = null;
        multilineContent = [];
        // Fall through to process current line
      }
    }

    const indent = line.length - line.trimStart().length;

    // Top-level key: value
    if (indent === 0 && trimmed.includes(':')) {
      // Close any pending array/object
      if (currentArray && currentKey) {
        result[currentKey] = currentArray;
        currentArray = null;
      }
      if (currentObj && currentKey) {
        result[currentKey] = currentObj;
        currentObj = null;
      }

      const colonIdx = trimmed.indexOf(':');
      const key = trimmed.slice(0, colonIdx).trim();
      const value = trimmed.slice(colonIdx + 1).trim();

      if (value === '' || value === '|') {
        // Could be start of array, object, or multiline
        currentKey = key;
        if (value === '|') {
          inMultiline = true;
          multilineKey = key;
          multilineContent = [];
        }
      } else if (value.startsWith('[') && value.endsWith(']')) {
        // Inline array
        result[key] = parseInlineArray(value);
        currentKey = null;
      } else {
        result[key] = parseScalar(value);
        currentKey = null;
      }
      continue;
    }

    // Indented line — part of array or nested object
    if (indent >= 2 && currentKey) {
      const content = trimmed;

      // Array item: "  - something" or "  - name: value"
      if (content.startsWith('- ')) {
        if (!currentArray) currentArray = [];
        const itemContent = content.slice(2).trim();

        // Check if array item is an object (has colons at this level)
        if (itemContent.includes(':') && !itemContent.startsWith('[')) {
          // Start a new object in the array
          const obj = parseInlineObject(itemContent);
          // Check next lines for more properties of this object
          while (i + 1 < lines.length) {
            const nextLine = lines[i + 1];
            const nextTrimmed = nextLine.trim();
            const nextIndent = nextLine.length - nextLine.trimStart().length;
            if (nextIndent >= 4 && !nextTrimmed.startsWith('- ') && nextTrimmed.includes(':')) {
              const nColonIdx = nextTrimmed.indexOf(':');
              const nKey = nextTrimmed.slice(0, nColonIdx).trim();
              const nVal = nextTrimmed.slice(nColonIdx + 1).trim();
              obj[nKey] = nVal.startsWith('[') && nVal.endsWith(']')
                ? parseInlineArray(nVal)
                : parseScalar(nVal);
              i++;
            } else {
              break;
            }
          }
          currentArray.push(obj);
        } else {
          currentArray.push(parseScalar(itemContent));
        }
        continue;
      }

      // Nested object key: value  (e.g., "  lead: claude-opus-4-6")
      if (content.includes(':') && !content.startsWith('- ')) {
        if (!currentObj) currentObj = {};
        const colonIdx = content.indexOf(':');
        const key = content.slice(0, colonIdx).trim();
        const value = content.slice(colonIdx + 1).trim();

        if (value === '' || value === '|') {
          // Deeper nesting — read sub-object
          const subObj = {};
          while (i + 1 < lines.length) {
            const nextLine = lines[i + 1];
            const nextTrimmed = nextLine.trim();
            const nextIndent = nextLine.length - nextLine.trimStart().length;
            if (nextIndent >= 4 && nextTrimmed.includes(':')) {
              const nColonIdx = nextTrimmed.indexOf(':');
              const nKey = nextTrimmed.slice(0, nColonIdx).trim();
              const nVal = nextTrimmed.slice(nColonIdx + 1).trim();
              subObj[nKey] = parseScalar(nVal);
              i++;
            } else if (nextIndent >= 4 && nextTrimmed.startsWith('- ')) {
              // Sub-array
              if (!subObj._items) subObj._items = [];
              subObj._items.push(parseScalar(nextTrimmed.slice(2).trim()));
              i++;
            } else {
              break;
            }
          }
          currentObj[key] = Object.keys(subObj).length > 0 ? subObj : value;
        } else if (value.startsWith('[') && value.endsWith(']')) {
          currentObj[key] = parseInlineArray(value);
        } else {
          currentObj[key] = parseScalar(value);
        }
        continue;
      }
    }
  }

  // Flush pending
  if (currentArray && currentKey) result[currentKey] = currentArray;
  if (currentObj && currentKey) result[currentKey] = currentObj;
  if (inMultiline && multilineKey) result[multilineKey] = multilineContent.join('\n').trimEnd();

  return result;
}

function parseScalar(val) {
  if (val === 'true') return true;
  if (val === 'false') return false;
  if (val === 'null' || val === '~') return null;
  const num = Number(val);
  if (!isNaN(num) && val !== '') return num;
  // Strip quotes
  if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
    return val.slice(1, -1);
  }
  return val;
}

function parseInlineArray(val) {
  const inner = val.slice(1, -1).trim();
  if (!inner) return [];
  return inner.split(',').map(v => parseScalar(v.trim()));
}

function parseInlineObject(line) {
  const obj = {};
  const colonIdx = line.indexOf(':');
  if (colonIdx > -1) {
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim();
    obj[key] = val.startsWith('[') && val.endsWith(']') ? parseInlineArray(val) : parseScalar(val);
  }
  return obj;
}
