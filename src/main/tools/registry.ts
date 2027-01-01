import type { ChatCompletionTool } from 'groq-sdk/resources/chat/completions.js';

import type { AppSettings, ToolResult } from '../../shared/types';
import { appTools } from './apps';
import { clipboardTools } from './clipboard';
import { datetimeTools } from './datetime';
import { fileTools } from './files';
import { historyTools } from './history';
import { osControlTools } from './osControl';
import { schedulerTools } from './scheduler';
import { screenTools } from './screen';
import { shellTools } from './shell';
import { systemTools } from './system';
import type { ToolConfirmFn, ToolContext, ToolSpec, VisionAttachment } from './types';
import { utilityTools } from './utilities';
import { webTools } from './web';

function makeOptionalParamsNullable(definition: ChatCompletionTool): ChatCompletionTool {
  const fn = definition.function;
  if (!fn) return definition;
  const params = fn.parameters as
    | {
        type?: string;
        properties?: Record<string, Record<string, unknown>>;
        required?: string[];
      }
    | undefined;
  if (!params?.properties) return definition;

  const required = new Set(Array.isArray(params.required) ? params.required : []);
  const nextProps: Record<string, Record<string, unknown>> = {};

  for (const [key, prop] of Object.entries(params.properties)) {
    if (required.has(key) || !prop || typeof prop !== 'object') {
      nextProps[key] = prop;
      continue;
    }

    const updated: Record<string, unknown> = { ...prop };
    if (typeof updated['type'] === 'string' && updated['type'] !== 'null') {
      updated['type'] = [updated['type'], 'null'];
    } else if (Array.isArray(updated['type']) && !updated['type'].includes('null')) {
      updated['type'] = [...(updated['type'] as unknown[]), 'null'];
    }
    if (Array.isArray(updated['enum']) && !updated['enum'].includes(null)) {
      updated['enum'] = [...(updated['enum'] as unknown[]), null];
    }
    nextProps[key] = updated;
  }

  return {
    ...definition,
    function: {
      ...fn,
      parameters: {
        ...params,
        properties: nextProps,
      },
    },
  };
}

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
    return Array.from(this.tools.values(), tool => makeOptionalParamsNullable(tool.definition));
  }

  async executeCall(
    toolCall: { function: { name: string; arguments: string } },
    settings: Partial<AppSettings> = {},
    options: {
      signal?: AbortSignal;
      confirm?: ToolConfirmFn;
      onVisionCapture?: (attachment: VisionAttachment) => void;
    } = {}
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

      // Strip explicit nulls emitted by LLMs for omitted optional parameters
      const cleanedArgs = Object.fromEntries(
        Object.entries(parsedArgs as Record<string, unknown>).filter(([, v]) => v !== null)
      );

      const context: ToolContext = {
        settings,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.confirm ? { confirm: options.confirm } : {}),
        ...(options.onVisionCapture ? { onVisionCapture: options.onVisionCapture } : {}),
      };
      const result = await spec.execute(cleanedArgs, context);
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
  ...osControlTools,
  ...clipboardTools,
  ...screenTools,
  ...schedulerTools,
  ...shellTools,
  ...utilityTools,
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
