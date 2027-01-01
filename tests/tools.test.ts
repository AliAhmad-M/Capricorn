import * as os from 'os';
import * as path from 'path';

import { describe, expect, it } from 'vitest';

import {
  assertNotProtectedRoot,
  assertNotSystemPath,
  resetCurrentDirectory,
} from '../src/main/tools/files';
import { defaultToolRegistry } from '../src/main/tools/registry';
import { assertPublicUrl } from '../src/main/tools/web';

describe('ToolRegistry', () => {
  it('registers all core and desktop tools with unique names and activity labels', () => {
    const names = defaultToolRegistry.getNames();
    expect(names.length).toBe(45);
    expect(defaultToolRegistry.getActivityLabel('web_search')).toBe('Searching the web...');
    expect(defaultToolRegistry.getActivityLabel('unknown_tool')).toBe('Working...');
  });

  it('rejects unknown tools and malformed JSON arguments gracefully', async () => {
    const unknown = await defaultToolRegistry.executeCall({
      function: { name: 'does_not_exist', arguments: '{}' },
    });
    expect(unknown.ok).toBe(false);
    expect(unknown.error).toContain('Unknown tool');

    const nonObject = await defaultToolRegistry.executeCall({
      function: { name: 'get_current_datetime', arguments: '[1, 2, 3]' },
    });
    expect(nonObject.ok).toBe(false);
    expect(nonObject.error).toContain('JSON object');
  });

  it('executes get_current_datetime using configured timezone', async () => {
    const res = await defaultToolRegistry.executeCall(
      { function: { name: 'get_current_datetime', arguments: '{}' } },
      { timeZone: 'UTC' }
    );
    expect(res.ok).toBe(true);
    expect(res.result).toContain('UTC');
  });

  it('marks optional parameters nullable for Groq schema validation and strips null args', async () => {
    const defs = defaultToolRegistry.getDefinitions();
    const brightness = defs.find(d => d.function?.name === 'screen_brightness');
    const levelProp = (
      brightness?.function?.parameters as { properties?: Record<string, { type?: unknown }> }
    )?.properties?.['level'];
    expect(levelProp?.type).toEqual(['number', 'null']);

    const res = await defaultToolRegistry.executeCall({
      function: {
        name: 'calculate',
        arguments: JSON.stringify({
          expression: '2 + 2',
          value: null,
          from_unit: null,
          to_unit: null,
        }),
      },
    });
    expect(res.ok).toBe(true);
    expect(res.result).toBe('2 + 2 = 4');
  });
});

describe('Security guards', () => {
  it('blocks private, loopback, and non-HTTP URLs', () => {
    expect(() => assertPublicUrl(new URL('http://localhost:3000'))).toThrow();
    expect(() => assertPublicUrl(new URL('http://127.0.0.1/admin'))).toThrow();
    expect(() => assertPublicUrl(new URL('http://192.168.1.1/'))).toThrow();
    expect(() => assertPublicUrl(new URL('http://10.0.0.1/'))).toThrow();
    expect(() => assertPublicUrl(new URL('file:///C:/Windows/win.ini'))).toThrow();
    expect(() => assertPublicUrl(new URL('https://example.com'))).not.toThrow();
  });

  it('blocks modifications to system paths and protected root directories', () => {
    resetCurrentDirectory();
    const systemRoot = process.env['SystemRoot'];
    if (systemRoot) {
      expect(() => assertNotSystemPath(path.join(systemRoot, 'System32'))).toThrow(
        /system location/i
      );
    }

    expect(() => assertNotProtectedRoot(os.homedir())).toThrow(/top-level folder/i);
  });
});
