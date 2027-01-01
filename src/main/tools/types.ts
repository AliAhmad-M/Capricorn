import type { ChatCompletionTool } from 'groq-sdk/resources/chat/completions.js';

import type { AppSettings, ConfirmationRisk } from '../../shared/types';

export type ToolRiskLevel = 'read' | 'launch' | 'write' | 'destructive';

export type ToolConfirmFn = (params: {
  toolName: string;
  title: string;
  detail: string;
  risk: ConfirmationRisk;
}) => Promise<boolean>;

export interface VisionAttachment {
  dataUrl: string;
  label: string;
}

export interface ToolContext {
  settings: Partial<AppSettings>;
  signal?: AbortSignal;
  confirm?: ToolConfirmFn;
  onVisionCapture?: (attachment: VisionAttachment) => void;
}

export interface ToolSpec {
  name: string;
  activityLabel: string;
  riskLevel: ToolRiskLevel;
  definition: ChatCompletionTool;
  execute: (args: Record<string, unknown>, context: ToolContext) => Promise<string>;
}

export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserError';
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  ENOENT: 'That path does not exist.',
  EACCES: 'Permission denied.',
  EPERM: 'Permission denied. The item may be in use or protected.',
  EBUSY: 'The item is in use by another program.',
  ENOTEMPTY: 'That folder is not empty.',
  EEXIST: 'Something with that name already exists.',
  EISDIR: 'That is a folder, not a file.',
  ENOTDIR: 'Part of that path is not a folder.',
};

export function describeToolError(error: unknown): string {
  if (error instanceof UserError) return `Error: ${error.message}`;
  const code = (error as { code?: string })?.code ?? '';
  const message = (error as { message?: string })?.message ?? 'Unknown error.';
  return `Error: ${ERROR_MESSAGES[code] ?? message}`;
}

export function guardedTool(
  fn: (args: Record<string, unknown>, context: ToolContext) => Promise<string>
): (args: Record<string, unknown>, context: ToolContext) => Promise<string> {
  return async (args, context) => {
    try {
      return await fn(args, context);
    } catch (error) {
      return describeToolError(error);
    }
  };
}
