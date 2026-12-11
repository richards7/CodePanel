import React from 'react';
import type { SpecialistDomain } from '../types/review';

const CONTROL_KEYWORDS = new Set([
  'if',
  'else',
  'elif',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'default',
  'break',
  'continue',
  'return',
  'try',
  'catch',
  'except',
  'finally',
  'throw',
  'throws',
  'raise',
  'import',
  'export',
  'from',
  'as',
  'await',
  'yield',
  'with',
  'pass',
  'in',
  'of',
  'defer',
  'go',
  'range',
  'select',
  'match',
  'loop',
  'using',
  'include',
  'require',
]);

const DECL_KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'async',
  'def',
  'fn',
  'func',
  'class',
  'struct',
  'interface',
  'trait',
  'impl',
  'type',
  'enum',
  'package',
  'namespace',
  'public',
  'private',
  'protected',
  'static',
  'final',
  'mut',
  'pub',
  'extends',
  'implements',
  'new',
  'typeof',
  'instanceof',
  'void',
  'int',
  'float',
  'double',
  'bool',
  'boolean',
  'string',
  'true',
  'false',
  'null',
  'nil',
  'undefined',
  'True',
  'False',
  'None',
  'this',
  'self',
  'super',
  'and',
  'or',
  'not',
  'is',
  'SELECT',
  'FROM',
  'WHERE',
  'AND',
  'OR',
  'INSERT',
  'UPDATE',
  'DELETE',
  'JOIN',
  'INTO',
  'VALUES',
]);

export type TokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'number'
  | 'control'
  | 'keyword'
  | 'function'
  | 'argument'
  | 'type'
  | 'property'
  | 'operator';

export interface CodeToken {
  kind: TokenKind;
  text: string;
}

const TOKEN_COLOR_CLASS: Record<TokenKind, string> = {
  plain: 'text-[#D4D4D4]',
  comment: 'text-[#6A9955] italic',
  string: 'text-[#CE9178]',
  number: 'text-[#B5CEA8]',
  control: 'text-[#C586C0]',
  keyword: 'text-[#569CD6]',
  function: 'text-[#DCDCAA]',
  argument: 'text-[#9CDCFE]',
  type: 'text-[#4EC9B0]',
  property: 'text-[#79C0FF]',
  operator: 'text-[#D4D4D4]',
};

const MASTER_TOKEN_REGEX =
  /(\/\/.*$|#(?![0-9a-fA-F]{3,6}\b).*$|`(?:\\.|[^`])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b|[=<>!+\-*/%&|^~?:]+|[()[\]{}.,;])/gm;

export function tokenizeLine(line: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  let lastIndex = 0;
  let prevNonSpace = '';

  MASTER_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = MASTER_TOKEN_REGEX.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: line.slice(lastIndex, match.index) });
    }

    const raw = match[0];
    const nextChar = line[match.index + raw.length] ?? '';
    let kind: TokenKind = 'plain';

    if (raw.startsWith('//') || raw.startsWith('#')) {
      kind = 'comment';
    } else if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith('`')) {
      kind = 'string';
    } else if (/^\d/.test(raw)) {
      kind = 'number';
    } else if (/^[A-Za-z_$]/.test(raw)) {
      if (CONTROL_KEYWORDS.has(raw)) {
        kind = 'control';
      } else if (DECL_KEYWORDS.has(raw)) {
        kind = 'keyword';
      } else if (nextChar === '(') {
        kind = 'function';
      } else if (prevNonSpace === '.') {
        kind = 'property';
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(raw)) {
        kind = 'type';
      } else {
        kind = 'argument';
      }
    } else {
      kind = 'operator';
    }

    tokens.push({ kind, text: raw });
    if (raw.trim()) {
      prevNonSpace = raw;
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < line.length) {
    tokens.push({ kind: 'plain', text: line.slice(lastIndex) });
  }

  return tokens;
}

export interface ConditionHighlight {
  targetCode: string;
  domain: SpecialistDomain;
}

export const CONDITION_HIGHLIGHT_CLASSES: Record<
  SpecialistDomain,
  { inline: string; chip: string; label: string }
> = {
  security: {
    inline: 'bg-[#F43F5E]/30 text-[#FFE4E6] ring-1 ring-[#FB7185]/80 rounded-[3px] px-0.5',
    chip: 'bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800/80',
    label: 'Security',
  },
  performance: {
    inline: 'bg-[#F59E0B]/30 text-[#FEF3C7] ring-1 ring-[#FBBF24]/80 rounded-[3px] px-0.5',
    chip: 'bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A] dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800/80',
    label: 'Performance',
  },
  readability: {
    inline: 'bg-[#38BDF8]/28 text-[#E0F2FE] ring-1 ring-[#38BDF8]/80 rounded-[3px] px-0.5',
    chip: 'bg-[#F0F9FF] text-[#0369A1] border border-[#BAE6FD] dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800/80',
    label: 'Readability',
  },
};

interface HighlightRange {
  start: number;
  end: number;
  domain: SpecialistDomain;
}

function findConditionRanges(
  line: string,
  highlights: ConditionHighlight[]
): HighlightRange[] {
  const ranges: HighlightRange[] = [];

  for (const h of highlights) {
    const needle = h.targetCode.trim();
    if (needle.length < 2) continue;

    let idx = line.indexOf(needle);
    if (idx === -1) {
      const shortNeedle = needle.split('\n')[0].trim().slice(0, 48);
      if (shortNeedle.length >= 3) {
        idx = line.indexOf(shortNeedle);
        if (idx !== -1) {
          ranges.push({ start: idx, end: idx + shortNeedle.length, domain: h.domain });
          continue;
        }
      }
      continue;
    }

    ranges.push({ start: idx, end: idx + needle.length, domain: h.domain });
  }

  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const nonOverlapping: HighlightRange[] = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.start >= cursor) {
      nonOverlapping.push(r);
      cursor = r.end;
    }
  }
  return nonOverlapping;
}

function renderTokens(text: string, keyPrefix: string): React.ReactNode[] {
  const tokens = tokenizeLine(text);
  return tokens.map((tok, i) =>
    React.createElement(
      'span',
      { key: `${keyPrefix}-${i}`, className: TOKEN_COLOR_CLASS[tok.kind] },
      tok.text
    )
  );
}

export function renderHighlightedCodeLine(
  line: string,
  highlights?: ConditionHighlight[]
): React.ReactNode {
  if (!line) return ' ';

  if (!highlights || highlights.length === 0) {
    return renderTokens(line, 't');
  }

  const ranges = findConditionRanges(line, highlights);
  if (ranges.length === 0) {
    return renderTokens(line, 't');
  }

  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  ranges.forEach((range, idx) => {
    if (range.start > cursor) {
      nodes.push(
        React.createElement(
          React.Fragment,
          { key: `pre-${idx}` },
          renderTokens(line.slice(cursor, range.start), `p${idx}`)
        )
      );
    }

    const segment = line.slice(range.start, range.end);
    const style = CONDITION_HIGHLIGHT_CLASSES[range.domain];
    nodes.push(
      React.createElement(
        'mark',
        {
          key: `hl-${idx}`,
          title: `${style.label} condition to change`,
          className: `${style.inline} font-medium`,
        },
        segment
      )
    );
    cursor = range.end;
  });

  if (cursor < line.length) {
    nodes.push(
      React.createElement(
        React.Fragment,
        { key: 'post' },
        renderTokens(line.slice(cursor), 'end')
      )
    );
  }

  return nodes;
}
