import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertMarkdown, parseMarkdown, toggleMarkdownCheckbox } from '../src/lib/markdown.ts';

test('마크다운 파싱: 제목·체크·글머리·번호·인용·구분선', () => {
  const blocks = parseMarkdown('# 제목\n- [ ] 할 일\n- [x] 끝난 일\n- 글머리\n1. 첫째\n> 인용\n---\n본문');
  assert.deepEqual(blocks.map((b) => b.type),
    ['heading', 'checkbox', 'checkbox', 'bullet', 'numbered', 'quote', 'divider', 'paragraph']);
  assert.equal(blocks[0].type === 'heading' && blocks[0].level, 1);
  assert.equal(blocks[1].type === 'checkbox' && blocks[1].checked, false);
  assert.equal(blocks[2].type === 'checkbox' && blocks[2].checked, true);
});

test('마크다운 파싱: 표·토글·콜아웃·코드·들여쓰기', () => {
  const blocks = parseMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\n\n> 💡 주의\n\n```\ncode\n```\n   1. 하위');
  assert.equal(blocks[0].type, 'table');
  assert.equal(blocks[0].type === 'table' && blocks[0].rows.length, 2);
  assert.equal(blocks[1].type, 'callout');
  assert.equal(blocks[2].type, 'code');
  assert.equal(blocks[3].type === 'numbered' && blocks[3].indent, 1);
  const toggle = parseMarkdown('<details><summary>펼치기</summary>\n안쪽 내용\n</details>');
  assert.equal(toggle[0].type, 'toggle');
});

test('체크박스 토글 저장', () => {
  const text = '# 제목\n- [ ] 할 일\n- [x] 끝난 일';
  assert.equal(toggleMarkdownCheckbox(text, 1), '# 제목\n- [x] 할 일\n- [x] 끝난 일');
  assert.equal(toggleMarkdownCheckbox(text, 2), '# 제목\n- [ ] 할 일\n- [ ] 끝난 일');
  assert.equal(toggleMarkdownCheckbox(text, 0), text);
});

test('편집 버튼 삽입: 제목·체크·굵게·링크, 다시 누르면 떼기', () => {
  assert.equal(insertMarkdown('제목', 0, 0, 'heading').value, '# 제목');
  assert.equal(insertMarkdown('# 제목', 2, 2, 'heading').value, '제목');
  assert.equal(insertMarkdown('할 일', 0, 0, 'checkbox').value, '- [ ] 할 일');
  assert.equal(insertMarkdown('- [ ] 할 일', 6, 6, 'checkbox').value, '할 일');
  assert.equal(insertMarkdown('중요', 0, 2, 'bold').value, '**중요**');
  assert.equal(insertMarkdown('', 0, 0, 'link').value, '[링크](https://)');
  assert.equal(insertMarkdown('첫 줄\n둘째 줄', 4, 4, 'bullet').value, '첫 줄\n- 둘째 줄');
});

import { applyLineShortcut, parseEditorLine, serializeEditorLine } from '../src/lib/markdown.ts';

test('노션식 단축 표기: [] 체크, # 제목, - 글머리, 1. 번호 (v105M2)', () => {
  assert.deepEqual(
    (({ kind, checked, text }) => ({ kind, checked, text }))(applyLineShortcut('[]')!),
    { kind: 'checkbox', checked: false, text: '' });
  assert.equal(applyLineShortcut('[] 할 일')?.kind, 'checkbox');
  assert.equal(applyLineShortcut('[] 할 일')?.text, '할 일');
  assert.equal(applyLineShortcut('[x] 끝난 일')?.checked, true);
  assert.equal(applyLineShortcut('#')?.kind, 'heading');
  assert.equal(applyLineShortcut('# 제목')?.text, '제목');
  assert.equal(applyLineShortcut('- 글머리')?.kind, 'bullet');
  assert.equal(applyLineShortcut('- [] 할 일')?.kind, 'checkbox');
  assert.equal(applyLineShortcut('2. 둘째')?.num, 2);
  assert.equal(applyLineShortcut('> 인용')?.kind, 'quote');
  assert.equal(applyLineShortcut('---')?.kind, 'divider');
  assert.equal(applyLineShortcut('그냥 글'), null);
  assert.equal(applyLineShortcut('[링크](https://example.com)'), null);
});

test('줄 편집기 왕복: 마크다운 → 줄 → 마크다운 (v105M2)', () => {
  const text = '# 제목\n- [ ] 할 일\n- [x] 끝난 일\n- 글머리\n3. 셋째\n> 인용\n---\n본문';
  assert.equal(text.split('\n').map((l) => serializeEditorLine(parseEditorLine(l))).join('\n'), text);
});
