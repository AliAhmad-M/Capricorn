import * as cheerio from 'cheerio';

import type { AppSettings } from '../../shared/types';
import { resolveProxyAccess } from '../settings/proxy';
import type { ToolSpec } from './types';

const MAX_CONTENT_CHARS = 6000;
const FETCH_TIMEOUT_MS = 30_000;
const MAX_FETCH_BYTES = 5 * 1024 * 1024;
const MAX_SEARCH_RESULTS = 5;
const MAX_SNIPPET_CHARS = 200;

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

interface BraveSearchResponse {
  web?: {
    results?: Array<{
      title?: string;
      url?: string;
      description?: string;
    }>;
  };
}

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max).trim()}...` : text;

// Reject loopback, link-local, and private network hostnames
export function assertPublicUrl(parsedUrl: URL): void {
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error('Only HTTP and HTTPS URLs are supported.');
  }

  const host = parsedUrl.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/^::ffff:/i, '')
    .toLowerCase();

  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^f[cd][0-9a-f]{2}:/i.test(host) ||
    /^fe80:/i.test(host)
  ) {
    throw new Error('Refusing to fetch a local or private network address.');
  }
}

async function fetchUrl(url: string): Promise<string> {
  const parsedUrl = new URL(url);
  assertPublicUrl(parsedUrl);

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) CapriBot/1.0',
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (
    contentType &&
    !contentType.includes('text/html') &&
    !contentType.includes('application/xhtml+xml') &&
    !contentType.includes('text/plain')
  ) {
    throw new Error(`Unsupported content type: ${contentType.split(';')[0]}`);
  }

  const contentLength = Number(res.headers.get('content-length') ?? 0);
  if (contentLength > MAX_FETCH_BYTES) {
    throw new Error('Page is too large to read.');
  }

  const html = await res.text();
  if (contentType.includes('text/plain')) {
    const plain = html.replace(/\s+/g, ' ').trim();
    return plain.length > MAX_CONTENT_CHARS
      ? `${plain.slice(0, MAX_CONTENT_CHARS)}\n\n[Content truncated]`
      : plain || '(No readable text found on this page.)';
  }

  const $ = cheerio.load(html);
  $('script, style, nav, footer, header, aside, noscript, iframe, form').remove();

  let text = '';
  for (const selector of ['main', 'article', '.mw-parser-output', '#content', '.content']) {
    const content = $(selector).first().text().trim();
    if (content.length > 200) {
      text = content;
      break;
    }
  }

  if (!text) text = $('body').text();
  text = text.replace(/\s+/g, ' ').trim();

  if (text.length > MAX_CONTENT_CHARS) {
    text = text.slice(0, MAX_CONTENT_CHARS) + '\n\n[Content truncated]';
  }

  return text || '(No readable text found on this page.)';
}

function unwrapDuckDuckGoUrl(href: string): string {
  try {
    const url = new URL(href, 'https://duckduckgo.com');
    return url.searchParams.get('uddg') ?? url.href;
  } catch {
    return href;
  }
}

async function searchDuckDuckGo(query: string): Promise<SearchResult[]> {
  const res = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: 'https://html.duckduckgo.com/',
    },
    body: new URLSearchParams({
      q: query,
      b: '',
      kl: 'wt-wt',
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (res.status === 202) {
    throw new Error('Search Failed: DuckDuckGo returned a bot challenge.');
  }
  if (!res.ok) throw new Error(`Search Failed: HTTP ${res.status}`);

  const $ = cheerio.load(await res.text());
  const results: SearchResult[] = [];

  $('.result').each((_, el) => {
    const link = $(el).find('a.result__a').first();
    const href = link.attr('href');
    if (!href || href.includes('/y.js')) return;

    results.push({
      title: link.text().trim(),
      url: unwrapDuckDuckGoUrl(href),
      snippet: $(el).find('.result__snippet').text().trim(),
    });

    if (results.length >= MAX_SEARCH_RESULTS) return false;
    return;
  });

  return results;
}

async function searchBrave(query: string, apiKey: string): Promise<SearchResult[]> {
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.searchParams.set('q', query);
  url.searchParams.set('count', String(MAX_SEARCH_RESULTS));

  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!res.ok) throw new Error(`Search failed: HTTP ${res.status}`);

  const data = (await res.json()) as BraveSearchResponse;
  return (data.web?.results ?? [])
    .filter((item): item is { title?: string; url: string; description?: string } =>
      Boolean(item.url)
    )
    .map(item => ({
      title: item.title ?? '',
      url: item.url,
      snippet: String(item.description ?? '').replace(/<[^>]+>/g, ''),
    }));
}

async function searchBraveViaProxy(
  query: string,
  proxyUrl: string,
  inviteCode: string
): Promise<SearchResult[] | null> {
  const url = new URL(`${proxyUrl}/v1/brave/search`);
  url.searchParams.set('q', query);
  url.searchParams.set('count', String(MAX_SEARCH_RESULTS));

  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'X-Capricorn-Invite': inviteCode },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (res.status === 503 || res.status === 429) {
    return null;
  }
  if (!res.ok) throw new Error(`Search failed: HTTP ${res.status}`);

  const data = (await res.json()) as BraveSearchResponse;
  return (data.web?.results ?? [])
    .filter((item): item is { title?: string; url: string; description?: string } =>
      Boolean(item.url)
    )
    .map(item => ({
      title: item.title ?? '',
      url: item.url,
      snippet: String(item.description ?? '').replace(/<[^>]+>/g, ''),
    }));
}

async function webSearch(query: unknown, settings: Partial<AppSettings> = {}): Promise<string> {
  if (typeof query !== 'string' || !query.trim()) {
    throw new Error('A search query is required.');
  }

  const q = query.trim().slice(0, 200);
  const apiKey =
    (settings.braveApiKey?.trim() ?? '') || (process.env['BRAVE_API_KEY']?.trim() ?? '');

  let results: SearchResult[];
  if (apiKey) {
    results = await searchBrave(q, apiKey);
  } else {
    const proxy = resolveProxyAccess(settings);
    const proxied = proxy
      ? await searchBraveViaProxy(q, proxy.proxyUrl, proxy.inviteCode).catch(() => null)
      : null;
    results = proxied && proxied.length > 0 ? proxied : await searchDuckDuckGo(q);
  }

  if (results.length === 0) {
    throw new Error(
      `Search Failed: No results for "${q}". The search provider may be blocking requests.`
    );
  }

  return results
    .slice(0, MAX_SEARCH_RESULTS)
    .map(
      (result, index) =>
        `${index + 1}. ${clip(result.title, 80)}\n${result.url}\n${clip(result.snippet, MAX_SNIPPET_CHARS)}`
    )
    .join('\n\n');
}

export const webTools: ToolSpec[] = [
  {
    name: 'fetch_url',
    activityLabel: 'Reading webpage...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'fetch_url',
        description:
          'Fetch a URL and return its readable text content. ' +
          'Use this whenever the user shares a link or you need up-to-date info from the web.',
        parameters: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: 'The fully-qualified URL to fetch.',
            },
          },
          required: ['url'],
        },
      },
    },
    execute: async args => fetchUrl(typeof args['url'] === 'string' ? args['url'] : ''),
  },
  {
    name: 'web_search',
    activityLabel: 'Searching the web...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'web_search',
        description:
          'Search the web and return the top results (title, URL, snippet). ' +
          'Use if the user asks you about current events or something you are unsure of.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Short search query, 2 to 6 words.' },
          },
          required: ['query'],
        },
      },
    },
    execute: async (args, { settings }) => webSearch(args['query'], settings),
  },
];
