import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FACILITY_SETTINGS,
  addDaysKey,
  calendarCells,
  diffDays,
  dutyForDate,
  isValidDateKey,
  normalizeSettings,
  renderTemplate,
} from '../src/lib/facility.ts';

const s = DEFAULT_FACILITY_SETTINGS;

test('당직 순환: 2026-12-30 차도범 기준', () => {
  assert.equal(dutyForDate('2026-12-30', s), '차도범');
  assert.equal(dutyForDate('2026-12-31', s), '진과장');
  assert.equal(dutyForDate('2027-01-01', s), '장과장');
  assert.equal(dutyForDate('2027-01-02', s), '장주임');
  assert.equal(dutyForDate('2027-01-03', s), '차도범');
  // 기준일 이전도 거꾸로 돈다
  assert.equal(dutyForDate('2026-12-29', s), '장주임');
  assert.equal(dutyForDate('2026-12-28', s), '장과장');
  assert.equal(dutyForDate('2026-12-27', s), '진과장');
});

test('날짜 키 검증·연산', () => {
  assert.equal(isValidDateKey('2026-12-30'), true);
  assert.equal(isValidDateKey('2026-02-30'), false);
  assert.equal(isValidDateKey('2026-13-01'), false);
  assert.equal(isValidDateKey('garbage'), false);
  assert.equal(addDaysKey('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysKey('2027-01-01', -1), '2026-12-31');
  assert.equal(diffDays('2027-01-03', '2026-12-30'), 4);
  assert.equal(diffDays('2026-12-28', '2026-12-30'), -2);
});

test('템플릿 자리표시자', () => {
  const out = renderTemplate('{날짜} {요일} 당직 {당직}', '2026-12-30', '차도범');
  assert.equal(out, '12월 30일 (수) 수 당직 차도범');
});

test('설정 정규화: 깨진 값은 기본값으로', () => {
  const n = normalizeSettings({ dutyNames: [], dutyBaseDate: 'bad', template: 3 });
  assert.deepEqual(n.dutyNames, s.dutyNames);
  assert.equal(n.dutyBaseDate, s.dutyBaseDate);
  assert.equal(n.template, s.template);
  const ok = normalizeSettings({ dutyNames: ['A', 'B'], dutyBaseDate: '2027-01-01', dutyBaseIndex: 1, template: 'x' });
  assert.equal(dutyForDate('2027-01-01', ok), 'B');
  assert.equal(dutyForDate('2027-01-02', ok), 'A');
});

test('달력 셀: 2026년 12월', () => {
  const cells = calendarCells(2026, 11);
  assert.equal(cells.length % 7, 0);
  assert.ok(cells.includes('2026-12-01'));
  assert.ok(cells.includes('2026-12-31'));
  assert.ok(!cells.includes('2027-01-01'));
});

import { cardTitleFromFolder, isWorkFolderForDate, sortCards } from '../src/lib/facility.ts';

test('카드 정렬: 완료는 아래로, 그 안에서는 order 순', () => {
  const cards = [
    { title: 'b', done: true, order: 0 },
    { title: 'a', done: false, order: 2 },
    { title: 'c', done: false, order: 1 },
    { title: 'd', done: true, order: 1 },
  ];
  assert.deepEqual(sortCards(cards).map((c) => c.title), ['c', 'a', 'b', 'd']);
});

test('작업 폴더 날짜 판정·제목', () => {
  assert.equal(isWorkFolderForDate('30일 전기점검', '2026-12-30'), true);
  assert.equal(isWorkFolderForDate('30일_점검', '2026-12-30'), true);
  assert.equal(isWorkFolderForDate('29일 전기점검', '2026-12-30'), false);
  assert.equal(isWorkFolderForDate('전기점검', '2026-12-30'), false);
  assert.equal(cardTitleFromFolder('30일 전기점검', '2026-12-30'), '전기점검');
});
