import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PULL_REFRESH_MAX_DISTANCE,
  PULL_REFRESH_THRESHOLD,
  classifyPullGesture,
  dampedPullDistance,
  shouldTriggerPullRefresh,
} from '../src/lib/pullToRefresh';

test('dampedPullDistance: 아래로 당긴 거리에 저항을 주고 최대치를 넘지 않는다', () => {
  assert.equal(dampedPullDistance(0), 0);
  assert.equal(dampedPullDistance(-40), 0);
  assert.equal(dampedPullDistance(Number.NaN), 0);
  assert.ok(Math.abs(dampedPullDistance(100) - 62) < 1e-9);
  assert.equal(dampedPullDistance(10_000), PULL_REFRESH_MAX_DISTANCE);
});

test('shouldTriggerPullRefresh: 72px 이상 당겨야 새로고침을 실행한다', () => {
  assert.equal(shouldTriggerPullRefresh(PULL_REFRESH_THRESHOLD - 0.01), false);
  assert.equal(shouldTriggerPullRefresh(PULL_REFRESH_THRESHOLD), true);
  assert.equal(shouldTriggerPullRefresh(110), true);
  // 손가락 100px → 화면 이동 약 62px: 아직 미달
  assert.equal(shouldTriggerPullRefresh(dampedPullDistance(100)), false);
  // 손가락 120px → 화면 이동 약 74.4px: 발동
  assert.equal(shouldTriggerPullRefresh(dampedPullDistance(120)), true);
});

test('classifyPullGesture: 가로 스와이프·위로 스크롤은 취소, 세로 아래 당김만 pull', () => {
  assert.equal(classifyPullGesture(30, 5), 'cancel'); // 가로 스와이프
  assert.equal(classifyPullGesture(-30, 20), 'cancel'); // 왼쪽 가로 스와이프
  assert.equal(classifyPullGesture(2, -20), 'cancel'); // 위로 스크롤
  assert.equal(classifyPullGesture(3, 40), 'pull'); // 세로 아래 당김
  assert.equal(classifyPullGesture(4, 4), 'pending'); // 작은 흔들림은 판정 보류
  assert.equal(classifyPullGesture(0, 0), 'pending');
  // 대각선이라도 세로가 뚜렷하게 우세하면 pull
  assert.equal(classifyPullGesture(20, 40), 'pull');
  // 대각선에서 좌우가 더 크면 취소
  assert.equal(classifyPullGesture(40, 20), 'cancel');
});
