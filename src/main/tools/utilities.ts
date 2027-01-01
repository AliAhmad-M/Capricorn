import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { guardedTool, UserError, type ToolConfirmFn, type ToolSpec } from './types';

// ---------------------------------------------------------------------------
// Safe recursive-descent math expression evaluator (no eval / new Function)
// ---------------------------------------------------------------------------

type Token =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
};

const MATH_FUNCS: Record<string, (...args: number[]) => number> = {
  sqrt: x => Math.sqrt(x),
  abs: x => Math.abs(x),
  round: (x, decimals = 0) => {
    const f = 10 ** decimals;
    return Math.round(x * f) / f;
  },
  floor: x => Math.floor(x),
  ceil: x => Math.ceil(x),
  sin: x => Math.sin(x),
  cos: x => Math.cos(x),
  tan: x => Math.tan(x),
  log: x => Math.log10(x),
  ln: x => Math.log(x),
  min: (...xs) => Math.min(...xs),
  max: (...xs) => Math.max(...xs),
  pow: (a, b) => a ** b,
};

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let dots = 0;
      while (i < expr.length && /[0-9._]/.test(expr[i]!)) {
        const c = expr[i]!;
        if (c === '.') {
          dots += 1;
          if (dots > 1) throw new UserError('Invalid number in expression.');
        }
        if (c !== '_') numStr += c;
        i += 1;
      }
      const value = Number(numStr);
      if (!Number.isFinite(value)) throw new UserError(`Invalid number: ${numStr}`);
      tokens.push({ type: 'num', value });
      continue;
    }

    if (/[a-zA-Z]/.test(ch)) {
      let id = '';
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i]!)) {
        id += expr[i]!;
        i += 1;
      }
      tokens.push({ type: 'id', value: id.toLowerCase() });
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i += 1;
      continue;
    }
    if (ch === '*' && expr[i + 1] === '*') {
      tokens.push({ type: 'op', value: '^' });
      i += 2;
      continue;
    }
    if ('+-*/%^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    throw new UserError(`Unsupported character "${ch}" in expression.`);
  }

  return tokens;
}

export function evaluateMathExpression(rawExpression: string): number {
  const cleaned = rawExpression.trim().replace(/×/g, '*').replace(/÷/g, '/');
  if (!cleaned) throw new UserError('Expression cannot be empty.');
  if (cleaned.length > 256) throw new UserError('Expression is too long.');

  const tokens = tokenize(cleaned);
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token | undefined => tokens[pos++];

  function parseExpression(): number {
    let left = parseTerm();
    while (peek()?.type === 'op' && /^[+-]$/.test((peek() as { value: string }).value)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (peek()?.type === 'op' && /^[*/%]$/.test((peek() as { value: string }).value)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') {
        if (right === 0) throw new UserError('Cannot divide by zero.');
        left /= right;
      } else {
        if (right === 0) throw new UserError('Cannot modulo by zero.');
        left %= right;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek()?.type === 'op' && (peek() as { value: string }).value === '^') {
      consume();
      const exp = parsePower();
      return base ** exp;
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.type === 'op' && (peek() as { value: string }).value === '+') {
      consume();
      return parseUnary();
    }
    if (peek()?.type === 'op' && (peek() as { value: string }).value === '-') {
      consume();
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new UserError('Unexpected end of expression.');

    if (tok.type === 'num') {
      consume();
      return tok.value;
    }

    if (tok.type === 'id') {
      consume();
      if (peek()?.type === 'lparen') {
        const fn = MATH_FUNCS[tok.value];
        if (!fn) throw new UserError(`Unknown function: ${tok.value}`);
        consume(); // '('
        const args: number[] = [];
        if (peek()?.type !== 'rparen') {
          args.push(parseExpression());
          while (peek()?.type === 'comma') {
            consume();
            args.push(parseExpression());
          }
        }
        if (peek()?.type !== 'rparen') throw new UserError('Missing closing parenthesis.');
        consume();
        return fn(...args);
      }

      if (tok.value in MATH_CONSTANTS) {
        return MATH_CONSTANTS[tok.value]!;
      }
      throw new UserError(`Unknown identifier: ${tok.value}`);
    }

    if (tok.type === 'lparen') {
      consume();
      const val = parseExpression();
      if (peek()?.type !== 'rparen') throw new UserError('Missing closing parenthesis.');
      consume();
      return val;
    }

    throw new UserError('Invalid expression syntax.');
  }

  const result = parseExpression();
  if (pos < tokens.length) {
    throw new UserError('Unexpected trailing tokens in expression.');
  }
  if (!Number.isFinite(result)) {
    throw new UserError('Result is not a finite number.');
  }
  return Math.round(result * 1e10) / 1e10;
}

// ---------------------------------------------------------------------------
// Unit conversion
// ---------------------------------------------------------------------------

type UnitCategory = 'length' | 'mass' | 'data' | 'time';

const UNIT_FACTORS: Record<string, { category: UnitCategory; toBase: number; canonical: string }> =
  {
    // Length (base: meter)
    mm: { category: 'length', toBase: 0.001, canonical: 'mm' },
    cm: { category: 'length', toBase: 0.01, canonical: 'cm' },
    m: { category: 'length', toBase: 1, canonical: 'm' },
    meter: { category: 'length', toBase: 1, canonical: 'm' },
    meters: { category: 'length', toBase: 1, canonical: 'm' },
    km: { category: 'length', toBase: 1000, canonical: 'km' },
    in: { category: 'length', toBase: 0.0254, canonical: 'in' },
    inch: { category: 'length', toBase: 0.0254, canonical: 'in' },
    inches: { category: 'length', toBase: 0.0254, canonical: 'in' },
    ft: { category: 'length', toBase: 0.3048, canonical: 'ft' },
    foot: { category: 'length', toBase: 0.3048, canonical: 'ft' },
    feet: { category: 'length', toBase: 0.3048, canonical: 'ft' },
    yd: { category: 'length', toBase: 0.9144, canonical: 'yd' },
    mi: { category: 'length', toBase: 1609.344, canonical: 'mi' },
    mile: { category: 'length', toBase: 1609.344, canonical: 'mi' },
    miles: { category: 'length', toBase: 1609.344, canonical: 'mi' },

    // Mass (base: gram)
    mg: { category: 'mass', toBase: 0.001, canonical: 'mg' },
    g: { category: 'mass', toBase: 1, canonical: 'g' },
    gram: { category: 'mass', toBase: 1, canonical: 'g' },
    grams: { category: 'mass', toBase: 1, canonical: 'g' },
    kg: { category: 'mass', toBase: 1000, canonical: 'kg' },
    oz: { category: 'mass', toBase: 28.349523125, canonical: 'oz' },
    lb: { category: 'mass', toBase: 453.59237, canonical: 'lb' },
    lbs: { category: 'mass', toBase: 453.59237, canonical: 'lb' },
    pound: { category: 'mass', toBase: 453.59237, canonical: 'lb' },
    pounds: { category: 'mass', toBase: 453.59237, canonical: 'lb' },

    // Data (base: byte, binary IEC/Windows convention 1024)
    b: { category: 'data', toBase: 1, canonical: 'B' },
    byte: { category: 'data', toBase: 1, canonical: 'B' },
    bytes: { category: 'data', toBase: 1, canonical: 'B' },
    kb: { category: 'data', toBase: 1024, canonical: 'KB' },
    mb: { category: 'data', toBase: 1024 ** 2, canonical: 'MB' },
    gb: { category: 'data', toBase: 1024 ** 3, canonical: 'GB' },
    tb: { category: 'data', toBase: 1024 ** 4, canonical: 'TB' },

    // Time (base: second)
    ms: { category: 'time', toBase: 0.001, canonical: 'ms' },
    s: { category: 'time', toBase: 1, canonical: 's' },
    sec: { category: 'time', toBase: 1, canonical: 's' },
    second: { category: 'time', toBase: 1, canonical: 's' },
    seconds: { category: 'time', toBase: 1, canonical: 's' },
    min: { category: 'time', toBase: 60, canonical: 'min' },
    minute: { category: 'time', toBase: 60, canonical: 'min' },
    minutes: { category: 'time', toBase: 60, canonical: 'min' },
    h: { category: 'time', toBase: 3600, canonical: 'h' },
    hr: { category: 'time', toBase: 3600, canonical: 'h' },
    hour: { category: 'time', toBase: 3600, canonical: 'h' },
    hours: { category: 'time', toBase: 3600, canonical: 'h' },
    d: { category: 'time', toBase: 86400, canonical: 'd' },
    day: { category: 'time', toBase: 86400, canonical: 'd' },
    days: { category: 'time', toBase: 86400, canonical: 'd' },
  };

function normalizeTempUnit(unit: string): 'C' | 'F' | 'K' | null {
  const u = unit.trim().toLowerCase().replace(/^°/, '');
  if (u === 'c' || u === 'celsius') return 'C';
  if (u === 'f' || u === 'fahrenheit') return 'F';
  if (u === 'k' || u === 'kelvin') return 'K';
  return null;
}

export function convertUnit(
  value: number,
  fromRaw: string,
  toRaw: string
): { result: number; formatted: string } {
  if (!Number.isFinite(value)) throw new UserError('Conversion value must be a finite number.');

  const fromTemp = normalizeTempUnit(fromRaw);
  const toTemp = normalizeTempUnit(toRaw);
  if (fromTemp && toTemp) {
    const celsius =
      fromTemp === 'C' ? value : fromTemp === 'F' ? ((value - 32) * 5) / 9 : value - 273.15;
    const rawOut =
      toTemp === 'C' ? celsius : toTemp === 'F' ? (celsius * 9) / 5 + 32 : celsius + 273.15;
    const result = Math.round(rawOut * 1e4) / 1e4;
    return { result, formatted: `${value} °${fromTemp} = ${result} °${toTemp}` };
  }

  const from = UNIT_FACTORS[fromRaw.trim().toLowerCase()];
  const to = UNIT_FACTORS[toRaw.trim().toLowerCase()];
  if (!from || !to) {
    throw new UserError(`Unsupported unit conversion: "${fromRaw}" to "${toRaw}".`);
  }
  if (from.category !== to.category) {
    throw new UserError(
      `Cannot convert ${from.category} (${fromRaw}) to ${to.category} (${toRaw}).`
    );
  }

  const result = Math.round(((value * from.toBase) / to.toBase) * 1e6) / 1e6;
  return { result, formatted: `${value} ${from.canonical} = ${result} ${to.canonical}` };
}

// ---------------------------------------------------------------------------
// Quick Markdown scratchpad notes in userData/notes/
// ---------------------------------------------------------------------------

function getElectronApp(): { getPath?: (name: string) => string } | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { getPath?: (name: string) => string } };
    return typeof electron === 'object' && electron?.app ? electron.app : null;
  } catch {
    return null;
  }
}

export function resolveNotesDir(): string {
  try {
    const electronApp = getElectronApp();
    if (electronApp?.getPath) {
      return path.join(electronApp.getPath('userData'), 'notes');
    }
  } catch {
    // fallback
  }
  return path.join(os.homedir(), '.capricorn', 'notes');
}

export function sanitizeNoteFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/\.md$/i, '')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);

  if (!cleaned) {
    throw new UserError('Provide a valid note title with letters or numbers.');
  }
  return `${cleaned}.md`;
}

export async function saveNote(
  title: string,
  content: string,
  append = false,
  notesDir = resolveNotesDir()
): Promise<string> {
  const filename = sanitizeNoteFilename(title);
  await fs.mkdir(notesDir, { recursive: true });
  const filePath = path.join(notesDir, filename);

  if (append) {
    let existing = '';
    try {
      existing = await fs.readFile(filePath, 'utf8');
    } catch {
      existing = '';
    }
    const next = existing ? `${existing.trimEnd()}\n\n${content}` : content;
    await fs.writeFile(filePath, next, 'utf8');
    return `Appended to note "${filename}" (${filePath}).`;
  }

  await fs.writeFile(filePath, content, 'utf8');
  return `Saved note "${filename}" (${filePath}).`;
}

export async function readNote(title: string, notesDir = resolveNotesDir()): Promise<string> {
  const filename = sanitizeNoteFilename(title);
  const filePath = path.join(notesDir, filename);
  try {
    const content = await fs.readFile(filePath, 'utf8');
    return `Note "${filename}":\n${content}`;
  } catch {
    return `No note named "${filename}" was found.`;
  }
}

export async function listNotes(notesDir = resolveNotesDir()): Promise<string> {
  try {
    const files = (await fs.readdir(notesDir)).filter(f => f.toLowerCase().endsWith('.md')).sort();
    if (files.length === 0) return 'You have no saved notes yet.';
    return `Saved notes (${files.length}):\n${files.map(f => `- ${f.replace(/\.md$/i, '')}`).join('\n')}`;
  } catch {
    return 'You have no saved notes yet.';
  }
}

export async function deleteNote(
  title: string,
  confirm?: ToolConfirmFn,
  notesDir = resolveNotesDir()
): Promise<string> {
  const filename = sanitizeNoteFilename(title);
  const filePath = path.join(notesDir, filename);
  try {
    await fs.access(filePath);
  } catch {
    return `No note named "${filename}" was found.`;
  }

  if (confirm) {
    const approved = await confirm({
      toolName: 'delete_note',
      title: `Delete note "${filename}"?`,
      detail: `Path: ${filePath}`,
      risk: 'destructive',
    });
    if (!approved) return `Kept note "${filename}".`;
  }

  await fs.unlink(filePath);
  return `Deleted note "${filename}".`;
}

export const utilityTools: ToolSpec[] = [
  {
    name: 'calculate',
    activityLabel: 'Calculating...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'calculate',
        description:
          'Evaluate a mathematical expression safely OR convert between units (length, mass/weight, temperature C/F/K, data B/KB/MB/GB/TB, and time).',
        parameters: {
          type: 'object',
          properties: {
            expression: {
              type: 'string',
              description:
                'Math expression to evaluate, e.g. "(145 * 1.15) / 3" or "sqrt(144) + 8".',
            },
            value: { type: 'number', description: 'Numeric value for unit conversion.' },
            from_unit: {
              type: 'string',
              description: 'Source unit (e.g. "km", "lbs", "F", "GB").',
            },
            to_unit: { type: 'string', description: 'Target unit (e.g. "mi", "kg", "C", "MB").' },
          },
          required: [],
        },
      },
    },
    execute: guardedTool(args => {
      if (
        typeof args['value'] === 'number' &&
        typeof args['from_unit'] === 'string' &&
        typeof args['to_unit'] === 'string'
      ) {
        return Promise.resolve(
          convertUnit(args['value'], args['from_unit'], args['to_unit']).formatted
        );
      }
      if (typeof args['expression'] === 'string' && args['expression'].trim()) {
        const result = evaluateMathExpression(args['expression']);
        return Promise.resolve(`${args['expression'].trim()} = ${result}`);
      }
      throw new UserError('Provide either an expression or value + from_unit + to_unit.');
    }),
  },
  {
    name: 'save_note',
    activityLabel: 'Saving note...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'save_note',
        description:
          'Save or append to a quick local Markdown note in Capricorn’s scratchpad notes folder.',
        parameters: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description: 'Short note title, e.g. "shopping-list" or "ideas".',
            },
            content: { type: 'string', description: 'Markdown text content of the note.' },
            append: { type: 'boolean', description: 'Set true to append instead of overwriting.' },
          },
          required: ['title', 'content'],
        },
      },
    },
    execute: guardedTool(args => {
      if (typeof args['title'] !== 'string' || typeof args['content'] !== 'string') {
        throw new UserError('Both title and content are required.');
      }
      return saveNote(args['title'], args['content'], args['append'] === true);
    }),
  },
  {
    name: 'read_note',
    activityLabel: 'Reading note...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'read_note',
        description: 'Read a saved Markdown note by title from Capricorn’s notes folder.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Title of the note to read.' },
          },
          required: ['title'],
        },
      },
    },
    execute: guardedTool(args => {
      if (typeof args['title'] !== 'string') throw new UserError('Note title is required.');
      return readNote(args['title']);
    }),
  },
  {
    name: 'list_notes',
    activityLabel: 'Listing notes...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'list_notes',
        description: 'List all saved Markdown scratchpad notes.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: guardedTool(() => listNotes()),
  },
  {
    name: 'delete_note',
    activityLabel: 'Deleting note...',
    riskLevel: 'destructive',
    definition: {
      type: 'function',
      function: {
        name: 'delete_note',
        description: 'Delete a saved scratchpad note by title (asks for confirmation first).',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Title of the note to delete.' },
          },
          required: ['title'],
        },
      },
    },
    execute: guardedTool((args, { confirm }) => {
      if (typeof args['title'] !== 'string') throw new UserError('Note title is required.');
      return deleteNote(args['title'], confirm);
    }),
  },
];
