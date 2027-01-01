import { Fragment, useRef, type ReactNode } from 'react';
import {
  insertMarkdown,
  parseMarkdown,
  toggleMarkdownCheckbox,
  type MarkdownBlock,
  type MarkdownInsertKind,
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

const TOOLBAR: { kind: MarkdownInsertKind; label: string }[] = [
  { kind: 'heading', label: '제목' },
  { kind: 'checkbox', label: '☑ 체크' },
  { kind: 'bullet', label: '• 글머리' },
  { kind: 'numbered', label: '1. 번호' },
  { kind: 'bold', label: '굵게' },
  { kind: 'link', label: '링크' },
];

/** 편집 버튼이 붙은 내용 입력칸. 버튼을 누르면 커서 자리에 형식이 들어간다. */
/** 마크다운 형식이 들어 있을 때만 실시간 미리보기를 보여준다 (일반 글 중복 방지). */
const MARKDOWN_SYNTAX_RE = /(^|\n)\s*(#{1,6}\s|[-*+]\s+\[[ xX]\]|[-*+]\s|\d+[.)]\s|>\s|---+\s*$|\|.+\|)|\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\[[^\]]*\]\([^)\s]+\)/;

export function MarkdownEditor({
  value, onChange, rows = 4, placeholder, ariaLabel, readOnly = false, maxLength, className,
  showPreview = false,
}: {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  placeholder?: string;
  ariaLabel?: string;
  readOnly?: boolean;
  maxLength?: number;
  className?: string;
  /** 입력 중 저장 없이 마크다운 모습을 바로 보여준다 (카드 생성/수정). */
  showPreview?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  const apply = (kind: MarkdownInsertKind) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = insertMarkdown(value, start, end, kind);
    onChange(maxLength ? next.value.slice(0, maxLength) : next.value);
    requestAnimationFrame(() => {
      if (!ref.current) return;
      ref.current.focus();
      ref.current.setSelectionRange(next.start, next.end);
    });
  };

  return (
    <div className="space-y-1.5">
      {!readOnly && (
        <div className="flex gap-1.5 flex-wrap" role="toolbar" aria-label="내용 형식">
          {TOOLBAR.map(({ kind, label }) => (
            <button key={kind} type="button" onClick={() => apply(kind)}
              className={`h-9 px-3 rounded-lg bg-slate-100 text-slate-700 text-sm hover:bg-blue-100 hover:text-blue-700 ${kind === 'bold' ? 'font-extrabold' : 'font-bold'}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      <textarea ref={ref} value={value} readOnly={readOnly} rows={rows}
        maxLength={maxLength} placeholder={placeholder} aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
        className={className ?? 'block w-full resize-y rounded-2xl border border-slate-200 px-4 py-3 text-base leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 read-only:bg-slate-50'} />
      {showPreview && !readOnly && value.trim() && MARKDOWN_SYNTAX_RE.test(value) && (
        <div className="rounded-xl border border-blue-100 bg-blue-50/50 px-3 py-2.5" aria-label="내용 미리보기">
          <p className="text-xs font-bold text-blue-500 mb-1">미리보기</p>
          <MarkdownText text={value} canEdit
            onToggleCheckbox={(line) => onChange(toggleMarkdownCheckbox(value, line))} />
        </div>
      )}
    </div>
  );
}
