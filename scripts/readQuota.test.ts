import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_READ_LIMIT,
  isReadQuotaWarning,
  quotaDayKey,
  readQuotaPercent,
  snapshotReadEstimate,
} from '../src/lib/readQuota.ts';

test('한도 기준: 하루 50,000번, 80%부터 경고', () => {
  assert.equal(DAILY_READ_LIMIT, 50000);
  assert.equal(isReadQuotaWarning(39999), false);
  assert.equal(isReadQuotaWarning(40000), true);
  assert.equal(isReadQuotaWarning(50000), true);
  assert.equal(readQuotaPercent(0), 0);
  assert.equal(readQuotaPercent(25000), 50);
  assert.equal(readQuotaPercent(50000), 100);
});

test('초기화 날짜 키: 태평양 시간 자정 기준', () => {
  // 한국 시간 2027-01-01 16:59 = 태평양 시간 2026-12-31 23:59 (겨울, UTC-8)
  assert.equal(quotaDayKey(new Date('2027-01-01T16:59:00+09:00')), '2026-12-31');
  // 한국 시간 2027-01-01 17:00 = 태평양 시간 2027-01-01 00:00 → 새 한도 시작
  assert.equal(quotaDayKey(new Date('2027-01-01T17:00:00+09:00')), '2027-01-01');
  // 여름(UTC-7)에는 한국 시간 16시에 초기화
  assert.equal(quotaDayKey(new Date('2027-07-01T15:59:00+09:00')), '2027-06-30');
  assert.equal(quotaDayKey(new Date('2027-07-01T16:00:00+09:00')), '2027-07-01');
});

test('스냅샷 읽기 추정: 캐시는 0, 바뀐 문서 수만큼', () => {
  // 캐시에서 온 결과는 서버 읽기가 아님
  assert.equal(
    snapshotReadEstimate({ metadata: { fromCache: true }, size: 100, docChanges: () => new Array(100) }),
    0
  );
  // 처음 열 때 결과 전체가 들어옴
  assert.equal(
    snapshotReadEstimate({ metadata: { fromCache: false }, size: 2113, docChanges: () => new Array(2113) }),
    2113
  );
  // 그 뒤에는 바뀐 문서만
  assert.equal(
    snapshotReadEstimate({ metadata: { fromCache: false }, size: 2113, docChanges: () => [{}] }),
    1
  );
  // 빈 결과 조회는 1번
  assert.equal(
    snapshotReadEstimate({ metadata: { fromCache: false }, size: 0, docChanges: () => [] }),
    1
  );
  // 문서 하나 스냅샷은 1번
  assert.equal(snapshotReadEstimate({ metadata: { fromCache: false } }), 1);
});
