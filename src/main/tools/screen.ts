import { desktopCapturer } from 'electron';

import { guardedTool, UserError, type ToolSpec, type VisionAttachment } from './types';

export async function captureDesktopSnapshot(
  options: { target?: 'screen' | 'window'; windowTitle?: string } = {}
): Promise<VisionAttachment> {
  const target = options.target === 'window' ? 'window' : 'screen';
  const sources = await desktopCapturer.getSources({
    types: [target],
    thumbnailSize: { width: 1280, height: 720 },
    fetchWindowIcons: false,
  });

  if (sources.length === 0) {
    throw new UserError(`No ${target} sources are available to capture.`);
  }

  let chosen = sources[0]!;
  if (target === 'window') {
    const query = options.windowTitle?.trim().toLowerCase();
    const nonCapricorn = sources.filter(s => !/^capricorn$/i.test(s.name.trim()));
    if (query) {
      chosen =
        nonCapricorn.find(s => s.name.toLowerCase().includes(query)) ??
        sources.find(s => s.name.toLowerCase().includes(query)) ??
        nonCapricorn[0] ??
        sources[0]!;
    } else {
      chosen = nonCapricorn[0] ?? sources[0]!;
    }
  }

  const jpeg = chosen.thumbnail.toJPEG(78);
  if (!jpeg || jpeg.length === 0) {
    throw new UserError('Captured screen image was empty.');
  }

  return {
    dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
    label: target === 'window' ? `Window: ${chosen.name}` : chosen.name || 'Primary screen',
  };
}

export const screenTools: ToolSpec[] = [
  {
    name: 'capture_screen',
    activityLabel: 'Looking at your screen...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'capture_screen',
        description:
          'Opt-in screen capture: take a snapshot of the primary screen or a specific open window ONLY when the user explicitly asks you to look at their screen or inspect something visible.',
        parameters: {
          type: 'object',
          properties: {
            target: {
              type: 'string',
              enum: ['screen', 'window'],
              description: 'Capture the whole primary screen or a specific open window.',
            },
            window_title: {
              type: 'string',
              description: 'Optional window title substring when target is "window".',
            },
          },
          required: [],
        },
      },
    },
    execute: guardedTool(async (args, { onVisionCapture }) => {
      const target = args['target'] === 'window' ? 'window' : 'screen';
      const windowTitle =
        typeof args['window_title'] === 'string' ? args['window_title'] : undefined;
      const snapshot = await captureDesktopSnapshot({
        target,
        ...(windowTitle ? { windowTitle } : {}),
      });
      onVisionCapture?.(snapshot);
      return `Captured ${snapshot.label}. Analyze the attached screenshot to answer the user.`;
    }),
  },
];
