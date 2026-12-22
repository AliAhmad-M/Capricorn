import * as path from 'path';
import { pathToFileURL } from 'url';

import type * as StringMatchModule from 'string-match';

import type { StringMatchAlgorithm } from './types';

export type StringMatch = typeof StringMatchModule;

let cachedModule: Promise<StringMatch> | null = null;

// eslint-disable-next-line @typescript-eslint/no-implied-eval
const nativeImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<StringMatch>;

export function loadStringMatch(): Promise<StringMatch> {
  cachedModule ??= (async () => {
    try {
      return await import('string-match');
    } catch {
      try {
        return await nativeImport('string-match');
      } catch {
        const entryPath = path.resolve(
          __dirname,
          '../../node_modules/string-match/dist/src/index.js'
        );
        return await nativeImport(pathToFileURL(entryPath).href);
      }
    }
  })();

  return cachedModule;
}

// Lowercase ASCII A-Z bytes only so UTF-8 byte lengths
export function asciiLowercaseBytes(bytes: Uint8Array): Uint8Array {
  const lowered = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]!;
    lowered[i] = byte >= 0x41 && byte <= 0x5a ? byte + 0x20 : byte;
  }
  return lowered;
}

// Run string matching algorithm
export function searchBytes(
  sm: StringMatch,
  text: Uint8Array,
  pattern: Uint8Array,
  algorithm: StringMatchAlgorithm = 'naive'
): number[] {
  if (algorithm === 'kmp') {
    const prepared = sm.prepareKmp(pattern);
    return sm.kmpSearch(text, pattern, prepared);
  }

  return sm.naiveSearch(text, pattern);
}

// Pre-encode a substring pattern once
export async function createSubstringMatcher(
  query: string,
  options: { caseSensitive?: boolean; algorithm?: StringMatchAlgorithm } = {}
): Promise<(text: string) => boolean> {
  const sm = await loadStringMatch();
  const caseSensitive = options.caseSensitive ?? false;
  const algorithm = options.algorithm ?? 'naive';
  const rawPattern = sm.encodeUtf8(query);
  const pattern = caseSensitive ? rawPattern : asciiLowercaseBytes(rawPattern);

  if (pattern.length === 0) {
    return () => true;
  }

  const preparedKmp = algorithm === 'kmp' ? sm.prepareKmp(pattern) : null;

  return (text: string): boolean => {
    const rawText = sm.encodeUtf8(text);
    const haystack = caseSensitive ? rawText : asciiLowercaseBytes(rawText);
    const positions = preparedKmp
      ? sm.kmpSearch(haystack, pattern, preparedKmp)
      : sm.naiveSearch(haystack, pattern);
    return positions.length > 0;
  };
}
