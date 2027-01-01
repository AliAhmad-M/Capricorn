import { clipboard } from 'electron';

import { guardedTool, UserError, type ToolSpec } from './types';

const MAX_CLIPBOARD_TEXT = 12_000;

function readClipboard(
  includeImage: boolean,
  onVisionCapture?: (attachment: { dataUrl: string; label: string }) => void
): Promise<string> {
  const text = clipboard.readText();
  const image = clipboard.readImage();
  const hasImage = !image.isEmpty();

  if (!text && !hasImage) {
    return Promise.resolve('The clipboard is currently empty.');
  }

  const parts: string[] = [];
  if (text) {
    const truncated = text.length > MAX_CLIPBOARD_TEXT;
    const snippet = truncated ? `${text.slice(0, MAX_CLIPBOARD_TEXT)}\n...[truncated]` : text;
    parts.push(`Clipboard text (${text.length} chars):\n${snippet}`);
  }

  if (hasImage) {
    const size = image.getSize();
    parts.push(`Clipboard image: ${size.width}x${size.height} px.`);
    if (includeImage && onVisionCapture) {
      const resized =
        size.width > 1280 || size.height > 720
          ? image.resize({ width: Math.min(1280, size.width) })
          : image;
      const jpeg = resized.toJPEG(78);
      onVisionCapture({
        dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
        label: `Clipboard image (${size.width}x${size.height})`,
      });
      parts.push('Attached the clipboard image for visual inspection.');
    }
  }

  return Promise.resolve(parts.join('\n\n'));
}

function writeClipboard(text: unknown): Promise<string> {
  if (typeof text !== 'string') {
    throw new UserError('Provide text to copy to the clipboard.');
  }
  clipboard.writeText(text);
  return Promise.resolve(
    `Copied ${text.length} character${text.length === 1 ? '' : 's'} to the clipboard.`
  );
}

export const clipboardTools: ToolSpec[] = [
  {
    name: 'read_clipboard',
    activityLabel: 'Reading clipboard...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'read_clipboard',
        description:
          'Read the current text (and optionally inspect any copied image) from the Windows clipboard.',
        parameters: {
          type: 'object',
          properties: {
            include_image: {
              type: 'boolean',
              description: 'Set true to visually inspect an image currently on the clipboard.',
            },
          },
          required: [],
        },
      },
    },
    execute: guardedTool((args, { onVisionCapture }) =>
      readClipboard(args['include_image'] === true, onVisionCapture)
    ),
  },
  {
    name: 'write_clipboard',
    activityLabel: 'Copying to clipboard...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'write_clipboard',
        description: 'Copy text to the Windows clipboard so the user can paste it anywhere.',
        parameters: {
          type: 'object',
          properties: {
            text: {
              type: 'string',
              description: 'Exact text to place onto the clipboard.',
            },
          },
          required: ['text'],
        },
      },
    },
    execute: guardedTool(args => writeClipboard(args['text'])),
  },
];
