import { getChatHistoryStore } from '../history/store';
import { guardedTool, UserError, type ToolSpec } from './types';

async function searchChatHistory(args: Record<string, unknown>): Promise<string> {
  const query = args['query'];
  const caseSensitive = args['caseSensitive'] === true;
  const limit = args['limit'];

  if (typeof query !== 'string' || !query.trim()) {
    throw new UserError('A non-empty search query is required.');
  }
  if (query.includes('\0')) {
    throw new UserError('Search query cannot contain null bytes.');
  }

  const boundedLimit =
    typeof limit === 'number' && Number.isInteger(limit) ? Math.min(20, Math.max(1, limit)) : 15;
  const searchResult = await getChatHistoryStore().search(query.trim(), {
    caseSensitive,
    limit: boundedLimit,
  });

  if (searchResult.matches.length === 0) {
    return `No matching messages found in chat history for "${searchResult.query}".`;
  }

  return JSON.stringify(
    {
      query: searchResult.query,
      caseSensitive: searchResult.caseSensitive,
      totalMatches: searchResult.totalMatches,
      shownMatches: searchResult.matches.length,
      matches: searchResult.matches.map(match => ({
        id: match.id,
        timestamp: match.timestamp,
        role: match.role,
        snippet: match.snippet,
        matchCount: match.matchCount,
      })),
    },
    null,
    2
  );
}

export const historyTools: ToolSpec[] = [
  {
    name: 'search_chat_history',
    activityLabel: 'Searching chat history...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'search_chat_history',
        description:
          'Search past chat history messages with the user for an exact keyword or phrase. ' +
          'Use this when the user asks what was discussed earlier, mentions a past conversation, ' +
          'or wants to recall something said previously.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Exact keyword or phrase to search for in past chat history.',
            },
            caseSensitive: {
              type: 'boolean',
              description: 'Whether ASCII letter case must match exactly. Defaults to false.',
            },
            limit: {
              type: 'integer',
              description: 'Maximum number of recent matching messages to return, from 1 to 20.',
            },
          },
          required: ['query'],
        },
      },
    },
    execute: guardedTool(args => searchChatHistory(args)),
  },
];
