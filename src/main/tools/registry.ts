import type { ChatCompletionTool } from 'groq-sdk/resources/chat/completions.js';

import type { AppSettings, ToolResult } from '../../shared/types';
import { appTools } from './apps';
import { datetimeTools } from './datetime';
import { fileTools } from './files';
import { historyTools } from './history';
import { systemTools } from './system';
import type { ToolConfirmFn, ToolContext, ToolSpec } from './types';
import { webTools } from './web';

export class ToolRegistry {
  private readonly tools = new Map<string, ToolSpec>();

  constructor(specs: readonly ToolSpec[] = []) {
    for (const spec of specs) {
      this.register(spec);
    }
  }

  register(spec: ToolSpec): void {
    if (this.tools.has(spec.name)) {
      throw new Error(`Duplicate tool registration: ${spec.name}`);
    }
    this.tools.set(spec.name, spec);
  }

  get(name: string): ToolSpec | undefined {
    return this.tools.get(name);
  }

  getActivityLabel(name: string): string {
    return this.tools.get(name)?.activityLabel ?? 'Working...';
  }

  getNames(): string[] {
    return Array.from(this.tools.keys());
  }

  getDefinitions(): ChatCompletionTool[] {
    return Array.from(this.tools.values(), tool => tool.definition);
  }

  async executeCall(
    toolCall: { function: { name: string; arguments: string } },
    settings: Partial<AppSettings> = {},
    options: { signal?: AbortSignal; confirm?: ToolConfirmFn } = {}
  ): Promise<ToolResult> {
    const name = toolCall.function.name;
    const spec = this.tools.get(name);

    if (!spec) {
      return { ok: false, error: `Unknown tool: ${name}` };
    }

    try {
      const rawArgs: unknown = toolCall.function.arguments;
      const parsedArgs: unknown =
        typeof rawArgs === 'string' ? JSON.parse(rawArgs || '{}') : (rawArgs ?? {});

      if (!parsedArgs || typeof parsedArgs !== 'object' || Array.isArray(parsedArgs)) {
        return { ok: false, error: 'Tool arguments must be a JSON object.' };
      }

      const context: ToolContext = {
        settings,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.confirm ? { confirm: options.confirm } : {}),
      };
      const result = await spec.execute(parsedArgs as Record<string, unknown>, context);
      return { ok: true, result };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

export const defaultToolRegistry = new ToolRegistry([
  ...webTools,
  ...datetimeTools,
  ...appTools,
  ...systemTools,
  ...fileTools,
  ...historyTools,
]);

export const toolDefinitions = defaultToolRegistry.getDefinitions();

export function executeToolCall(
  toolCall: { function: { name: string; arguments: string } },
  settings: Partial<AppSettings> = {}
): Promise<ToolResult> {
  return defaultToolRegistry.executeCall(toolCall, settings);
}
