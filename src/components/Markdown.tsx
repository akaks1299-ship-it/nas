import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  applyLineShortcut,
  parseEditorLine,
  parseMarkdown,
  serializeEditorLine,
  type EditorLine,
  type MarkdownBlock,
} from '../lib/markdown';

/**
 * 카드 내용 마크다운 표시 + 편집 버튼 (v97)
 * 제목/체크박스/글머리/번호/굵게/링크/인용/구분선/표/토글/콜아웃/코드.
 * 체크박스를 누르면 onToggleCheckbox(줄 번호)로 알려 저장하게 한다.
 */

const INLINE_RE = /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\[[^\]]*\]\([^)\s]+\)|https?:\/\/[^\s<]+|\*[^*\n]+\*|\\[\\`*_{}[\]()#+\-.!|])/g;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(INLINE_RE).filter((p) => p !== '');
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (/^\*\*[^*]+\*\*$/.test(part) || /^__[^_]+__$/.test(part)) {
      return <strong key={key} className="font-extrabold text-slate-900">{renderInline(part.slice(2, -2), key)}</strong>;
    }
    if (/^~~[^~]+~~$/.test(part)) return <s key={key}>{renderInline(part.slice(2, -2), key)}</s>;
    if (/^`[^`]+`$/.test(part)) {
      return <code key={key} className="px-1 py-0.5 rounded bg-slate-100 text-[0.9em] font-mono text-slate-800">{part.slice(1, -1)}</code>;
    }
    const link = part.match(/^\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (link) {
      const href = /^(https?:|mailto:|tel:)/i.test(link[2]) ? link[2] : `https://${link[2]}`;
      return (
        <a key={key} href={href} target="_blank" rel="noreferrer"
          className="text-blue-600 font-bold underline underline-offset-2 break-all">
          {link[1] || link[2]}
        </a>
      );
    }
    if (/^https?:\/\//.test(part)) {
      return (
        <a key={key} href={part} target="_blank" rel="noreferrer"
          className="text-blue-600 font-bold underline underline-offset-2 break-all">{part}</a>
      );
    }
    if (/^\*[^*\n]+\*$/.test(part)) return <em key={key}>{renderInline(part.slice(1, -1), key)}</em>;
    if (/^\\./.test(part)) return <Fragment key={key}>{part.slice(1)}</Fragment>;
    return <Fragment key={key}>{part}</Fragment>;
  });
}

const HEADING_CLASS: Record<number, string> = {
  1: 'text-xl sm:text-2xl font-extrabold text-slate-900 mt-2',
  2: 'text-lg sm:text-xl font-extrabold text-slate-900 mt-2',
  3: 'text-base sm:text-lg font-extrabold text-slate-900 mt-1.5',
};

function BlockView({
  block, canEdit, onToggleCheckbox,
}: {
  block: MarkdownBlock;
  canEdit: boolean;
  onToggleCheckbox?: (line: number) => void;
}) {
  const key = `b-${block.line}`;
  switch (block.type) {
    case 'heading': {
      const cls = HEADING_CLASS[Math.min(block.level, 3)];
      return <p className={cls}>{renderInline(block.text, key)}</p>;
    }
    case 'divider':
      return <hr className="border-slate-200 my-1" />;
    case 'checkbox':
      return (
        <label className="flex items-start gap-2 cursor-pointer"
          style={{ paddingLeft: `${Math.min(block.indent, 4) * 20}px` }}>
          <input type="checkbox" checked={block.checked} disabled={!canEdit || !onToggleCheckbox}
            onChange={() => onToggleCheckbox?.(block.line)}
            className="mt-1 w-5 h-5 shrink-0 accent-blue-600" />
          <span className={`flex-1 min-w-0 break-words ${block.checked ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
            {renderInline(block.text, key)}
          </span>
        </label>
      );
    case 'bullet':
      return (
        <div className="flex items-start gap-2" style={{ paddingLeft: `${Math.min(block.indent, 4) * 20}px` }}>
          <span className="shrink-0 text-slate-400" aria-hidden="true">•</span>
          <span className="flex-1 min-w-0 break-words text-slate-800">{renderInline(block.text, key)}</span>
        </div>
      );
    case 'numbered':
      return (
        <div className="flex items-start gap-2" style={{ paddingLeft: `${Math.min(block.indent, 4) * 20}px` }}>
          <span className="shrink-0 font-bold text-slate-500">{block.num}.</span>
          <span className="flex-1 min-w-0 break-words text-slate-800">{renderInline(block.text, key)}</span>
        </div>
      );
    case 'quote':
      return (
        <blockquote className="border-l-4 border-slate-300 pl-3 text-slate-600 break-words">
          {renderInline(block.text, key)}
        </blockquote>
      );
    case 'callout':
      return (
        <div className="rounded-xl bg-amber-50 px-3 py-2.5 text-slate-800 break-words">
          💡 {renderInline(block.text, key)}
        </div>
      );
    case 'code':
      return (
        <pre className="rounded-xl bg-slate-900 text-slate-100 px-3 py-2.5 text-sm overflow-x-auto whitespace-pre-wrap break-words">
          {block.text}
        </pre>
      );
    case 'table':
      return (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm sm:text-base">
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={`${key}-${r}`} className={r === 0 ? 'bg-slate-50 font-bold' : ''}>
                  {row.map((cell, c) => (
                    <td key={`${key}-${r}-${c}`} className="border-t border-slate-100 px-2.5 py-1.5 break-words">
                      {renderInline(cell, `${key}-${r}-${c}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'toggle':
      return (
        <details className="rounded-xl bg-slate-50 px-3 py-2">
          <summary className="font-bold text-slate-800 cursor-pointer break-words">
            {renderInline(block.title, key)}
          </summary>
          {block.body && (
            <div className="mt-1.5">
              <MarkdownText text={block.body} canEdit={false} />
            </div>
          )}
        </details>
      );
    default:
      return <p className="break-words text-slate-800">{renderInline(block.text, key)}</p>;
  }
}

export function MarkdownText({
  text, canEdit = false, onToggleCheckbox,
}: {
  text: string;
  canEdit?: boolean;
  onToggleCheckbox?: (line: number) => void;
}) {
  const blocks = parseMarkdown(text);
  if (blocks.length === 0) return null;
  return (
    <div className="space-y-1.5 text-base leading-relaxed">
      {blocks.map((block) => (
        <BlockView key={`b-${block.line}`} block={block} canEdit={canEdit}
          onToggleCheckbox={onToggleCheckbox} />
      ))}
    </div>
  );
}

const TOOLBAR: { kind: EditorLine['kind'] | 'bold' | 'link'; label: string }[] = [
  { kind: 'heading', label: '제목' },
  { kind: 'checkbox', label: '☑ 체크' },
  { kind: 'bullet', label: '• 글머리' },
  { kind: 'numbered', label: '1. 번호' },
  { kind: 'bold', label: '굵게' },
  { kind: 'link', label: '링크' },
];

const LINE_TEXT_CLASS: Record<EditorLine['kind'], string> = {
  plain: 'text-base text-slate-900',
  heading: 'text-xl sm:text-2xl font-extrabold text-slate-900',
  checkbox: 'text-base text-slate-900',
  bullet: 'text-base text-slate-900',
  numbered: 'text-base text-slate-900',
  quote: 'text-base text-slate-600',
  divider: 'text-base text-slate-900',
};

/**
 * 노션식 내용 편집기 (v105M2). 미리보기 없이 입력칸에서 바로 모습이 바뀐다.
 * [] 치면 체크박스, # 치면 제목, - 글머리, 1. 번호, > 인용, --- 구분선.
 * 엔터로 다음 줄, 빈 줄에서 백스페이스로 줄 삭제, 위/아래 화살표로 줄 이동.
 * 저장 형식은 기존 마크다운 그대로다.
 */
export function MarkdownEditor({
  value, onChange, placeholder, ariaLabel, readOnly = false, maxLength, className, rows = 6,
}: {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  placeholder?: string;
  ariaLabel?: string;
  readOnly?: boolean;
  maxLength?: number;
  className?: string;
  /** v105M2부터 미리보기 없음 (옛 호출 호환용) */
  showPreview?: boolean;
}) {
  const lines = (value ?? '').replace(/\r\n?/g, '\n').split('\n').map(parseEditorLine);
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const [focusLine, setFocusLine] = useState(0);
  const pendingFocus = useRef<{ line: number; caret: number } | null>(null);

  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    const el = refs.current[pending.line];
    if (el) {
      el.focus();
      const pos = Math.min(pending.caret, el.value.length);
      el.setSelectionRange(pos, pos);
    }
  });

  if (readOnly) {
    return value.trim()
      ? <div className="rounded-xl border border-slate-100 bg-white px-3 py-2.5"><MarkdownText text={value} /></div>
      : null;
  }

  const emit = (nextLines: EditorLine[]) => {
    const next = nextLines.map(serializeEditorLine).join('\n');
    if (maxLength && next.length > maxLength && next.length > value.length) return;
    onChange(next);
  };

  const setLineText = (index: number, text: string) => {
    const line = lines[index];
    // 일반 줄 맨 앞 단축 표기는 바로 종류로 바꾼다 ([] 체크, # 제목 등)
    if (line.kind === 'plain') {
      const converted = applyLineShortcut(text);
      if (converted) {
        const next = [...lines];
        next[index] = converted;
        pendingFocus.current = { line: index, caret: 0 };
        emit(next);
        return;
      }
    }
    const next = [...lines];
    next[index] = { ...line, text };
    emit(next);
  };

  const handleKeyDown = (index: number) => (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    const line = lines[index];
    const caret = el.selectionStart ?? 0;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      // 빈 체크/글머리/번호 줄에서 엔터면 일반 줄로 빠져나온다 (노션 방식)
      if (line.text.trim() === '' && line.kind !== 'plain' && line.kind !== 'heading') {
        const next = [...lines];
        next[index] = { ...line, kind: 'plain', checked: false, indent: 0 };
        pendingFocus.current = { line: index, caret: 0 };
        emit(next);
        return;
      }
      const before = line.text.slice(0, caret);
      const after = line.text.slice(el.selectionEnd ?? caret);
      const next = [...lines];
      next[index] = { ...line, text: before };
      const newLine: EditorLine = line.kind === 'checkbox' || line.kind === 'bullet'
        ? { ...line, text: after, checked: false }
        : line.kind === 'numbered'
          ? { ...line, text: after, num: line.num + 1 }
          : { kind: 'plain', text: after, level: 1, checked: false, num: 1, indent: 0 };
      next.splice(index + 1, 0, newLine);
      pendingFocus.current = { line: index + 1, caret: 0 };
      emit(next);
    } else if (e.key === 'Backspace' && caret === 0 && (el.selectionEnd ?? 0) === 0) {
      if (line.kind !== 'plain') {
        // 종류 있는 줄 맨 앞 백스페이스: 일반 줄로 되돌린다
        e.preventDefault();
        const next = [...lines];
        next[index] = { ...line, kind: 'plain', checked: false, indent: 0 };
        pendingFocus.current = { line: index, caret: 0 };
        emit(next);
      } else if (index > 0) {
        e.preventDefault();
        const prev = lines[index - 1];
        const next = [...lines];
        next[index - 1] = { ...prev, text: prev.text + line.text };
        next.splice(index, 1);
        pendingFocus.current = { line: index - 1, caret: prev.text.length };
        emit(next);
      }
    } else if (e.key === 'ArrowUp' && index > 0) {
      e.preventDefault();
      pendingFocus.current = { line: index - 1, caret };
      const elPrev = refs.current[index - 1];
      if (elPrev) { elPrev.focus(); const p = Math.min(caret, elPrev.value.length); elPrev.setSelectionRange(p, p); }
    } else if (e.key === 'ArrowDown' && index < lines.length - 1) {
      e.preventDefault();
      const elNext = refs.current[index + 1];
      if (elNext) { elNext.focus(); const p = Math.min(caret, elNext.value.length); elNext.setSelectionRange(p, p); }
    }
  };

  const applyToolbar = (kind: EditorLine['kind'] | 'bold' | 'link') => {
    const index = Math.min(focusLine, lines.length - 1);
    const line = lines[index];
    const el = refs.current[index];
    const start = el?.selectionStart ?? line.text.length;
    const end = el?.selectionEnd ?? line.text.length;
    const next = [...lines];
    if (kind === 'bold' || kind === 'link') {
      const sel = line.text.slice(start, end);
      const wrapped = kind === 'bold' ? `**${sel || '굵게'}**` : `[${sel || '링크'}](https://)`;
      next[index] = { ...line, text: line.text.slice(0, start) + wrapped + line.text.slice(end) };
      pendingFocus.current = { line: index, caret: start + wrapped.length };
    } else if (line.kind === kind) {
      next[index] = { ...line, kind: 'plain', checked: false, indent: 0 };
      pendingFocus.current = { line: index, caret: start };
    } else {
      next[index] = { ...line, kind, level: 1, checked: false, num: 1 };
      pendingFocus.current = { line: index, caret: start };
    }
    emit(next);
  };

  const autoGrow = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  return (
    <div className="space-y-1.5">
      <div className="flex gap-1.5 flex-wrap" role="toolbar" aria-label="내용 형식">
        {TOOLBAR.map(({ kind, label }) => (
          <button key={kind} type="button" onClick={() => applyToolbar(kind)}
            className={`h-9 px-3 rounded-lg bg-slate-100 text-slate-700 text-sm hover:bg-blue-100 hover:text-blue-700 ${kind === 'bold' ? 'font-extrabold' : 'font-bold'}`}>
            {label}
          </button>
        ))}
      </div>
      <div role="group" aria-label={ariaLabel}
        style={{ minHeight: `${Math.max(3, rows) * 28 + 16}px` }}
        className={className ?? 'rounded-2xl border border-slate-200 px-3 py-2 focus-within:ring-2 focus-within:ring-blue-500/40'}>
        {lines.map((line, index) => (
          <div key={index} className="flex items-start gap-2"
            style={{ paddingLeft: `${Math.min(line.indent, 4) * 20}px` }}>
            {line.kind === 'checkbox' && (
              <input type="checkbox" checked={line.checked} aria-label="체크"
                onChange={() => {
                  const next = [...lines];
                  next[index] = { ...line, checked: !line.checked };
                  emit(next);
                }}
                className="mt-1.5 w-5 h-5 shrink-0 accent-blue-600" />
            )}
            {line.kind === 'bullet' && <span className="mt-0.5 shrink-0 text-slate-400" aria-hidden="true">•</span>}
            {line.kind === 'numbered' && (
              <span className="mt-0.5 shrink-0 font-bold text-slate-500" aria-hidden="true">{line.num}.</span>
            )}
            {line.kind === 'quote' && <span className="self-stretch w-1 shrink-0 rounded bg-slate-300" aria-hidden="true" />}
            {line.kind === 'divider' ? (
              <div className="flex-1 flex items-center gap-2 py-2">
                <hr className="flex-1 border-slate-300" />
                <button type="button" aria-label="구분선 삭제"
                  onClick={() => {
                    const next = [...lines];
                    next[index] = { ...line, kind: 'plain', text: '' };
                    pendingFocus.current = { line: index, caret: 0 };
                    emit(next);
                  }}
                  className="text-xs font-bold text-slate-400 hover:text-red-600">✕</button>
              </div>
            ) : (
              <textarea
                ref={(el) => { refs.current[index] = el; autoGrow(el); }}
                value={line.text} rows={1}
                placeholder={index === 0 && lines.length === 1 ? placeholder : undefined}
                aria-label={index === 0 ? ariaLabel : undefined}
                onFocus={() => setFocusLine(index)}
                onChange={(e) => { setLineText(index, e.target.value); autoGrow(e.currentTarget); }}
                onKeyDown={handleKeyDown(index)}
                className={`flex-1 min-w-0 resize-none overflow-hidden bg-transparent py-0.5 leading-relaxed placeholder:text-slate-400 focus:outline-none ${LINE_TEXT_CLASS[line.kind]} ${line.kind === 'checkbox' && line.checked ? 'text-slate-400 line-through' : ''} ${line.kind === 'heading' && line.level >= 2 ? '!text-lg sm:!text-xl' : ''}`}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
