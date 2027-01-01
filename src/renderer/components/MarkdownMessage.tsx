import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

interface MarkdownMessageProps {
  text: string;
  typing?: boolean;
}

const WINDOWS_PATH_RE = /^[a-zA-Z]:[\\/][^\r\n<>|"]+$/;

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div class="md-code-block">
      <div class="md-code-header">
        <span class="md-code-lang">{language || 'text'}</span>
        <button class="md-code-copy" type="button" onClick={() => void handleCopy()}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre class="md-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(line: string, keyPrefix: string): ComponentChildren[] {
  const nodes: ComponentChildren[] = [];
  // Matches: `code`, [label](https://url), bare https://url, **bold**, *italic*
  const tokenRe =
    /(`[^`]+`)|(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))|(https?:\/\/[^\s<>()]+)|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-${idx++}`;

    if (match[1]) {
      const codeText = match[1].slice(1, -1);
      if (WINDOWS_PATH_RE.test(codeText)) {
        nodes.push(
          <button
            key={key}
            type="button"
            class="md-path-link"
            title={`Open ${codeText}`}
            onClick={() => void window.capri?.openLocalPath(codeText)}
          >
            {codeText}
          </button>
        );
      } else {
        nodes.push(
          <code key={key} class="md-inline-code">
            {codeText}
          </code>
        );
      }
    } else if (match[2] && match[3] && match[4]) {
      const label = match[3];
      const href = match[4];
      nodes.push(
        <a
          key={key}
          href={href}
          class="md-link"
          onClick={e => {
            e.preventDefault();
            void window.capri?.openExternalUrl(href);
          }}
        >
          {label}
        </a>
      );
    } else if (match[5]) {
      const rawUrl = match[5].replace(/[.,!?;:]+$/, '');
      const trailing = match[5].slice(rawUrl.length);
      nodes.push(
        <a
          key={key}
          href={rawUrl}
          class="md-link"
          onClick={e => {
            e.preventDefault();
            void window.capri?.openExternalUrl(rawUrl);
          }}
        >
          {rawUrl}
        </a>
      );
      if (trailing) nodes.push(trailing);
    } else if (match[6] && match[7]) {
      nodes.push(<strong key={key}>{match[7]}</strong>);
    } else if (match[8] && match[9]) {
      nodes.push(<em key={key}>{match[9]}</em>);
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }

  return nodes;
}

function renderTextSegment(segment: string, baseKey: string): ComponentChildren[] {
  const blocks: ComponentChildren[] = [];
  const lines = segment.split(/\r?\n/);
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const content = renderInline(headingMatch[2]!, `${baseKey}-h-${i}`);
      if (level === 1) {
        blocks.push(
          <h3 key={`${baseKey}-h-${i}`} class="md-heading">
            {content}
          </h3>
        );
      } else {
        blocks.push(
          <h4 key={`${baseKey}-h-${i}`} class="md-heading md-heading--sub">
            {content}
          </h4>
        );
      }
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^[-*•]\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`${baseKey}-ul-${startIdx}`} class="md-list">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `${baseKey}-uli-${startIdx}-${idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`${baseKey}-ol-${startIdx}`} class="md-list md-list--ordered">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `${baseKey}-oli-${startIdx}-${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      const startIdx = i;
      while (i < lines.length && lines[i]!.trim().startsWith('> ')) {
        quoteLines.push(lines[i]!.trim().slice(2));
        i++;
      }
      blocks.push(
        <blockquote key={`${baseKey}-bq-${startIdx}`} class="md-quote">
          {renderInline(quoteLines.join(' '), `${baseKey}-bqi-${startIdx}`)}
        </blockquote>
      );
      continue;
    }

    // Regular paragraph (consume consecutive non-special lines)
    const paraLines: string[] = [];
    const startIdx = i;
    while (i < lines.length) {
      const current = lines[i]!;
      const currTrim = current.trim();
      if (
        !currTrim ||
        /^#{1,3}\s+/.test(currTrim) ||
        /^[-*•]\s+/.test(currTrim) ||
        /^\d+\.\s+/.test(currTrim) ||
        currTrim.startsWith('> ')
      ) {
        break;
      }
      paraLines.push(current);
      i++;
    }

    blocks.push(
      <p key={`${baseKey}-p-${startIdx}`} class="md-paragraph">
        {paraLines.map((pLine, idx) => (
          <>
            {idx > 0 && <br />}
            {renderInline(pLine, `${baseKey}-pl-${startIdx}-${idx}`)}
          </>
        ))}
      </p>
    );
  }

  return blocks;
}

export function MarkdownMessage({ text, typing = false }: MarkdownMessageProps) {
  const parts: ComponentChildren[] = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let segIndex = 0;

  while ((match = fenceRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(...renderTextSegment(text.slice(lastIndex, match.index), `seg-${segIndex++}`));
    }
    const language = match[1] ?? '';
    const code = (match[2] ?? '').replace(/\r?\n$/, '');
    parts.push(<CodeBlock key={`code-${segIndex++}`} language={language} code={code} />);
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(...renderTextSegment(text.slice(lastIndex), `seg-${segIndex++}`));
  }

  if (parts.length === 0) {
    return <span class={typing ? 'typing' : undefined}>{text}</span>;
  }

  return <div class={`md-body${typing ? ' typing' : ''}`}>{parts}</div>;
}
