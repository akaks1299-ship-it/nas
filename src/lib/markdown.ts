/**
 * 카드 내용 마크다운 (v97)
 * 노션에서 가져온 내용이 이미 마크다운 형태(# 제목, - [ ] 체크, 1. 번호)라
 * 그대로 읽어 표시한다. 외부 라이브러리 없이 필요한 것만 파싱한다.
 */

export type MarkdownBlock =
  | { type: 'heading'; level: number; text: string; line: number }
  | { type: 'paragraph'; text: string; line: number }
  | { type: 'checkbox'; checked: boolean; text: string; indent: number; line: number }
  | { type: 'bullet'; text: string; indent: number; line: number }
  | { type: 'numbered'; num: string; text: string; indent: number; line: number }
  | { type: 'quote'; text: string; line: number }
  | { type: 'callout'; text: string; line: number }
  | { type: 'divider'; line: number }
  | { type: 'code'; text: string; line: number }
  | { type: 'table'; rows: string[][]; line: number }
  | { type: 'toggle'; title: string; body: string; line: number };

const CHECKBOX_RE = /^(\s*)[-*+]\s+\[( |x|X)\]\s?(.*)$/;
const BULLET_RE = /^(\s*)[-*+]\s+(.*)$/;
const NUMBERED_RE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const DIVIDER_RE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_SEP_RE = /^\s*\|?[\s:|-]+\|?\s*$/;

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

export function parseMarkdown(text: string): MarkdownBlock[] {
  const lines = (text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) { i += 1; continue; }

    // 코드 블록
    if (/^```/.test(trimmed)) {
      const start = i;
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) { body.push(lines[i]); i += 1; }
      i += 1; // 닫는 ```
      blocks.push({ type: 'code', text: body.join('\n'), line: start });
      continue;
    }

    // 토글 <details><summary>제목</summary> ... </details>
    const details = trimmed.match(/^<details>\s*(?:<summary>(.*?)<\/summary>)?\s*(.*)$/i);
    if (details) {
      const start = i;
      const title = (details[1] ?? '펼치기').trim();
      const body: string[] = details[2] ? [details[2]] : [];
      i += 1;
      while (i < lines.length && !/<\/details>/i.test(lines[i])) { body.push(lines[i]); i += 1; }
      i += 1;
      blocks.push({ type: 'toggle', title, body: body.join('\n').trim(), line: start });
      continue;
    }

    // 표: | a | b | 다음 줄이 구분선
    if (trimmed.includes('|') && i + 1 < lines.length
      && TABLE_SEP_RE.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const start = i;
      const rows: string[][] = [splitTableRow(line)];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', rows, line: start });
      continue;
    }

    const heading = trimmed.match(HEADING_RE);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim(), line: i });
      i += 1; continue;
    }
    if (DIVIDER_RE.test(line)) {
      blocks.push({ type: 'divider', line: i });
      i += 1; continue;
    }
    const checkbox = line.match(CHECKBOX_RE);
    if (checkbox) {
      blocks.push({
        type: 'checkbox', checked: checkbox[2].toLowerCase() === 'x',
        text: checkbox[3], indent: Math.floor(checkbox[1].length / 2), line: i,
      });
      i += 1; continue;
    }
    const bullet = line.match(BULLET_RE);
    if (bullet) {
      blocks.push({ type: 'bullet', text: bullet[2], indent: Math.floor(bullet[1].length / 2), line: i });
      i += 1; continue;
    }
    const numbered = line.match(NUMBERED_RE);
    if (numbered) {
      blocks.push({
        type: 'numbered', num: numbered[2], text: numbered[3],
        indent: Math.floor(numbered[1].length / 2), line: i,
      });
      i += 1; continue;
    }
    if (/^>\s?/.test(trimmed)) {
      const body = trimmed.replace(/^>\s?/, '');
      const callout = body.match(/^\[!(NOTE|TIP|WARNING|중요|주의)\]\s*(.*)$/i)
        ?? body.match(/^(💡|📌|⚠️|❗)\s*(.*)$/);
      if (callout) blocks.push({ type: 'callout', text: callout[2] || body, line: i });
      else blocks.push({ type: 'quote', text: body, line: i });
      i += 1; continue;
    }
    // 콜아웃 이모지로 시작하는 줄
    const calloutLine = trimmed.match(/^(💡|📌)\s+(.*)$/);
    if (calloutLine) {
      blocks.push({ type: 'callout', text: calloutLine[2], line: i });
      i += 1; continue;
    }
    blocks.push({ type: 'paragraph', text: trimmed, line: i });
    i += 1;
  }
  return blocks;
}

/** 체크박스 줄의 체크 상태를 뒤집은 전체 텍스트를 돌려준다. 해당 줄이 체크박스가 아니면 원본 그대로. */
export function toggleMarkdownCheckbox(text: string, lineIndex: number): string {
  const lines = (text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const target = lines[lineIndex];
  if (target === undefined) return text;
  const m = target.match(/^(\s*[-*+]\s+\[)( |x|X)(\]\s?.*)$/);
  if (!m) return text;
  lines[lineIndex] = `${m[1]}${m[2].toLowerCase() === 'x' ? ' ' : 'x'}${m[3]}`;
  return lines.join('\n');
}

export type MarkdownInsertKind = 'heading' | 'checkbox' | 'bullet' | 'numbered' | 'bold' | 'link';

/**
 * 편집 버튼: 커서 위치(선택 범위)에 형식을 넣은 결과와 새 커서 위치를 돌려준다.
 * 제목/체크/글머리/번호는 줄 맨 앞에 붙이고, 이미 붙어 있으면 뗀다(토글).
 */
export function insertMarkdown(
  value: string, start: number, end: number, kind: MarkdownInsertKind,
): { value: string; start: number; end: number } {
  const sel = value.slice(start, end);
  if (kind === 'bold') {
    const inner = sel || '굵게';
    const next = `${value.slice(0, start)}**${inner}**${value.slice(end)}`;
    return { value: next, start: start + 2, end: start + 2 + inner.length };
  }
  if (kind === 'link') {
    const inner = sel || '링크';
    const next = `${value.slice(0, start)}[${inner}](https://)${value.slice(end)}`;
    const urlStart = start + inner.length + 3;
    return { value: next, start: urlStart, end: urlStart + 'https://'.length };
  }
  const prefix = kind === 'heading' ? '# ' : kind === 'checkbox' ? '- [ ] ' : kind === 'bullet' ? '- ' : '1. ';
  const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const lineEndIdx = value.indexOf('\n', start);
  const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
  const currentLine = value.slice(lineStart, lineEnd);
  // 이미 같은 형식이 붙은 줄이면 떼기
  const stripRe = kind === 'heading' ? /^#{1,6}\s+/
    : kind === 'checkbox' ? /^[-*+]\s+\[( |x|X)\]\s?/
      : kind === 'bullet' ? /^[-*+]\s+/
        : /^\d+[.)]\s+/;
  const stripped = currentLine.replace(stripRe, '');
  if (stripped !== currentLine && (kind !== 'bullet' || !CHECKBOX_RE.test(currentLine))) {
    const next = value.slice(0, lineStart) + stripped + value.slice(lineEnd);
    const delta = stripped.length - currentLine.length;
    return { value: next, start: Math.max(lineStart, start + delta), end: Math.max(lineStart, end + delta) };
  }
  const next = value.slice(0, lineStart) + prefix + currentLine + value.slice(lineEnd);
  return { value: next, start: start + prefix.length, end: end + prefix.length };
}

/**
 * 노션식 줄 편집기 (v105M2)
 * 내용 한 줄을 종류(제목/체크/글머리/번호/인용/구분선/일반)로 나눠
 * 입력칸에서 바로 그 모습으로 편집하고, 저장할 때는 마크다운으로 되돌린다.
 */
export type EditorLineKind = 'plain' | 'heading' | 'checkbox' | 'bullet' | 'numbered' | 'quote' | 'divider';

export interface EditorLine {
  kind: EditorLineKind;
  text: string;
  level: number;
  checked: boolean;
  num: number;
  indent: number;
}

const plainLine = (text: string): EditorLine =>
  ({ kind: 'plain', text, level: 1, checked: false, num: 1, indent: 0 });

export function parseEditorLine(raw: string): EditorLine {
  const line = (raw ?? '').replace(/\r$/, '');
  const heading = line.match(/^(#{1,6})\s+(.*)$/);
  if (heading) return { ...plainLine(heading[2]), kind: 'heading', level: heading[1].length };
  if (DIVIDER_RE.test(line)) return { ...plainLine(''), kind: 'divider' };
  const checkbox = line.match(CHECKBOX_RE);
  if (checkbox) {
    return {
      ...plainLine(checkbox[3]), kind: 'checkbox',
      checked: checkbox[2].toLowerCase() === 'x',
      indent: Math.floor(checkbox[1].length / 2),
    };
  }
  const bullet = line.match(BULLET_RE);
  if (bullet) return { ...plainLine(bullet[2]), kind: 'bullet', indent: Math.floor(bullet[1].length / 2) };
  const numbered = line.match(NUMBERED_RE);
  if (numbered) {
    return {
      ...plainLine(numbered[3]), kind: 'numbered',
      num: Number(numbered[2]) || 1, indent: Math.floor(numbered[1].length / 2),
    };
  }
  const quote = line.match(/^>\s?(.*)$/);
  if (quote) return { ...plainLine(quote[1]), kind: 'quote' };
  return plainLine(line);
}

export function serializeEditorLine(line: EditorLine): string {
  const pad = '  '.repeat(Math.min(line.indent, 4));
  switch (line.kind) {
    case 'heading': return `${'#'.repeat(Math.min(Math.max(line.level, 1), 6))} ${line.text.trimStart()}`;
    case 'checkbox': return `${pad}- [${line.checked ? 'x' : ' '}] ${line.text}`;
    case 'bullet': return `${pad}- ${line.text}`;
    case 'numbered': return `${pad}${line.num}. ${line.text}`;
    case 'quote': return `> ${line.text}`;
    case 'divider': return '---';
    default: return line.text;
  }
}

/**
 * 일반 줄 맨 앞에서 입력한 단축 표기를 바로 종류로 바꾼다 (노션 방식).
 * [] → 체크박스, # → 제목, - → 글머리, 1. → 번호, > → 인용, --- → 구분선.
 * 바꿀 표기가 없으면 null.
 */
export function applyLineShortcut(text: string): EditorLine | null {
  let m = text.match(/^\[( |x|X)?\]\s?(.*)$/);
  if (m && (text.startsWith('[]') || /^\[[ xX]\]/.test(text))) {
    return { ...plainLine(m[2]), kind: 'checkbox', checked: (m[1] ?? '').toLowerCase() === 'x' };
  }
  m = text.match(/^(#{1,6})(\s(.*))?$/);
  if (m && (m[2] !== undefined || text === '#')) {
    return { ...plainLine(m[3] ?? ''), kind: 'heading', level: m[1].length };
  }
  if (/^-{3,}$/.test(text)) return { ...plainLine(''), kind: 'divider' };
  m = text.match(/^[-*+]\s+(.*)$/);
  if (m) {
    const inner = applyLineShortcut(m[1]);
    if (inner?.kind === 'checkbox') return inner;
    return { ...plainLine(m[1]), kind: 'bullet' };
  }
  m = text.match(/^(\d+)[.)]\s+(.*)$/);
  if (m) return { ...plainLine(m[2]), kind: 'numbered', num: Number(m[1]) || 1 };
  m = text.match(/^>\s(.*)$/);
  if (m) return { ...plainLine(m[1]), kind: 'quote' };
  return null;
}
