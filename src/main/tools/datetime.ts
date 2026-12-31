import { DEFAULT_TIME_ZONE } from '../../shared/constants';
import type { ToolSpec } from './types';

function getCurrentDateTime(timeZone = DEFAULT_TIME_ZONE): string {
  const now = new Date();
  const localTime = new Intl.DateTimeFormat('en-US', {
    timeZone,
    dateStyle: 'full',
    timeStyle: 'long',
  }).format(now);

  return `Current date and time: ${localTime}\nUTC: ${now.toISOString()}`;
}

export const datetimeTools: ToolSpec[] = [
  {
    name: 'get_current_datetime',
    activityLabel: 'Checking the date and time...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'get_current_datetime',
        description:
          'Get the current date and time. Use for questions about today, ' +
          'tomorrow, yesterday, or the current time. Defaults to the saved timezone setting.',
        parameters: {
          type: 'object',
          properties: {
            timeZone: {
              type: 'string',
              description: 'IANA timezone, e.g. Asia/Karachi or Europe/London.',
            },
          },
          required: [],
        },
      },
    },
    execute: (args, { settings }) => {
      const requested = typeof args['timeZone'] === 'string' ? args['timeZone'].trim() : '';
      const configured = settings.timeZone?.trim() ?? '';
      const timeZone = requested || configured || DEFAULT_TIME_ZONE;
      return Promise.resolve(getCurrentDateTime(timeZone));
    },
  },
];
