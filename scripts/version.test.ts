import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_VERSION, isFirstViewOfVersion } from '../src/lib/version.ts';

test('버전 표시: M2가 붙고 새 버전 처음 볼 때만 색이 바뀐다', () => {
  assert.equal(APP_VERSION, 'v100M2');
  // 본 적 없거나 옛 버전을 봤으면 처음 보는 새 버전
  assert.equal(isFirstViewOfVersion(null), true);
  assert.equal(isFirstViewOfVersion(undefined), true);
  assert.equal(isFirstViewOfVersion('v99'), true);
  // 이미 본 버전이면 원래 색
  assert.equal(isFirstViewOfVersion('v100M2'), false);
  assert.equal(isFirstViewOfVersion('v101M2', 'v101M2'), false);
  assert.equal(isFirstViewOfVersion('v100M2', 'v101M2'), true);
});
