import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SWIPE_NAV_MIN_DISTANCE,
  resolveSwipeNavCandidate,
  resolveSwipeNavDirection,
} from '../src/lib/swipeNav';

test('resolveSwipeNavDirection: 70px 초과이고 세로의 1.5배 이상인 가로 스와이프만 전환한다', () => {
  assert.equal(resolveSwipeNavDirection(-120, 10), 'next'); // 왼쪽으로 밀면 다음 파일
  assert.equal(resolveSwipeNavDirection(120, -10), 'prev'); // 오른쪽으로 밀면 이전 파일
  assert.equal(resolveSwipeNavDirection(SWIPE_NAV_MIN_DISTANCE, 0), null); // 70px는 미달
  assert.equal(resolveSwipeNavDirection(SWIPE_NAV_MIN_DISTANCE + 1, 0), 'prev');
  assert.equal(resolveSwipeNavDirection(-(SWIPE_NAV_MIN_DISTANCE + 1), 0), 'next');
  assert.equal(resolveSwipeNavDirection(-100, 80), null); // |dx| 100 <= |dy|*1.5=120 → 세로 스크롤
  assert.equal(resolveSwipeNavDirection(100, -70), null);
  assert.equal(resolveSwipeNavDirection(0, 0), null);
  assert.equal(resolveSwipeNavDirection(20, 5), null); // 짧은 이동
});

test('resolveSwipeNavCandidate: 폴더를 제외한 파일 목록에서 이전/다음과 현재 순서를 구한다', () => {
  const folders = { id: 'f1', type: 'folder' };
  const a = { id: 'a', type: 'file' };
  const b = { id: 'b', type: 'file' };
  const c = { id: 'c', type: 'file' };

  const middle = resolveSwipeNavCandidate([folders, a, b, c], 'b');
  assert.deepEqual(middle.files.map((n) => n.id), ['a', 'b', 'c']);
  assert.equal(middle.index, 1);
  assert.equal(middle.prev?.id, 'a');
  assert.equal(middle.next?.id, 'c');

  const first = resolveSwipeNavCandidate([a, b], 'a');
  assert.equal(first.index, 0);
  assert.equal(first.prev, null);
  assert.equal(first.next?.id, 'b');

  const last = resolveSwipeNavCandidate([a, b], 'b');
  assert.equal(last.next, null);
  assert.equal(last.prev?.id, 'a');

  // 폴더를 선택했거나 목록에 없으면 인덱스 -1, 이전/다음 없음
  const folder = resolveSwipeNavCandidate([folders, a], 'f1');
  assert.equal(folder.index, -1);
  assert.equal(folder.prev, null);
  assert.equal(folder.next, null);

  const missing = resolveSwipeNavCandidate(undefined, 'a');
  assert.equal(missing.index, -1);
  assert.equal(missing.files.length, 0);
});
