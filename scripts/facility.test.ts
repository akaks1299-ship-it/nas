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
  const kinds = [
    { title: '추가작업', done: false, order: 0, kind: '추가' as const },
    { title: '클린', done: false, order: 1, kind: '클린데이' as const },
    { title: '일일작업', done: false, order: 2, kind: '일일' as const },
  ];
  assert.deepEqual(sortCards(kinds).map((c) => c.title), ['일일작업', '클린', '추가작업']);
});

test('작업 폴더 날짜 판정·제목', () => {
  assert.equal(isWorkFolderForDate('30일 전기점검', '2026-12-30'), true);
  assert.equal(isWorkFolderForDate('30일_점검', '2026-12-30'), true);
  assert.equal(isWorkFolderForDate('29일 전기점검', '2026-12-30'), false);
  assert.equal(isWorkFolderForDate('전기점검', '2026-12-30'), false);
  assert.equal(cardTitleFromFolder('30일 전기점검', '2026-12-30'), '전기점검');
});

import { normalizeCategory, normalizeKind, templateDueOn } from '../src/lib/facility.ts';
import { FACILITY_SEED } from '../src/lib/facilitySeed.ts';

test('분류 정규화: 1차 아이콘 분류 / 2차 색 분류', () => {
  assert.equal(normalizeCategory('전기'), '전기');
  assert.equal(normalizeCategory('설비'), '기타');
  assert.equal(normalizeKind('일일'), '일일');
  assert.equal(normalizeKind('정기점검'), '기타');
});

test('템플릿 자동화 주기', () => {
  const base = { enabled: true, cycleDay: 1 };
  assert.equal(templateDueOn({ ...base, cycle: 'daily' }, '2026-12-30'), true);
  assert.equal(templateDueOn({ ...base, cycle: 'weekly', cycleDay: 3 }, '2026-12-30'), true); // 수
  assert.equal(templateDueOn({ ...base, cycle: 'weekly', cycleDay: 1 }, '2026-12-30'), false);
  assert.equal(templateDueOn({ ...base, cycle: 'monthly', cycleDay: 31 }, '2027-02-28'), true);
  assert.equal(templateDueOn({ ...base, cycle: 'none' }, '2026-12-30'), false);
  assert.equal(templateDueOn({ cycle: 'daily', cycleDay: 1, enabled: false }, '2026-12-30'), false);
});

test('노션 시드: 2026년 카드와 템플릿, ID 중복 없음', () => {
  assert.equal(FACILITY_SEED.cards.length, 2108);
  assert.equal(FACILITY_SEED.templates.length, 32);
  const ids = [...FACILITY_SEED.cards.map((x) => x.id), ...FACILITY_SEED.templates.map((x) => x.id)];
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(FACILITY_SEED.cards.every((c) => c.date.startsWith('2026-')));
});

import { clampWaterQty, mondayOf, waterPeriod, waterTotals } from '../src/lib/facility.ts';
test('물 입고: 수량 0~2, 월요일, 2달 구간 합계', () => {
  assert.equal(clampWaterQty(5), 2); assert.equal(clampWaterQty(-1), 0);
  assert.equal(mondayOf('2026-12-30'), '2026-12-28');
  assert.equal(waterPeriod('2026-12-30').start, '2026-12-01');
  assert.equal(waterPeriod('2027-01-15').start, '2026-12-01');
  assert.equal(waterPeriod('2027-02-01').start, '2027-02-01');
  const rows = [
    { id:'a', date:'2026-12-07', qty:1, note:'' },
    { id:'b', date:'2026-12-28', qty:1, note:'' },
    { id:'c', date:'2026-12-28', qty:-9, note:'물값 정산' },
    { id:'d', date:'2026-11-30', qty:1, note:'' },
  ];
  const t = waterTotals(rows, '2026-12-30');
  assert.equal(t.qty, 2); assert.equal(t.amount, 13200);
  assert.equal(FACILITY_SEED.water.length, 49);
});

test('템플릿 주기: 홀수월/짝수월/격주', () => {
  const base = { enabled: true, cycleDay: 1 };
  assert.equal(templateDueOn({ ...base, cycle: 'oddMonth' }, '2027-01-01'), true);
  assert.equal(templateDueOn({ ...base, cycle: 'oddMonth' }, '2027-02-01'), false);
  assert.equal(templateDueOn({ ...base, cycle: 'evenMonth' }, '2027-02-01'), true);
  // 격주 금요일, 기준일 2027-01-01(금)
  const bi = { enabled: true, cycle: 'biweekly' as const, cycleDay: 5, cycleBaseDate: '2027-01-01' };
  assert.equal(templateDueOn(bi, '2027-01-01'), true);
  assert.equal(templateDueOn(bi, '2027-01-08'), false);
  assert.equal(templateDueOn(bi, '2027-01-15'), true);
  assert.equal(templateDueOn(bi, '2026-12-25'), false);
  assert.equal(templateDueOn(bi, '2026-12-18'), true);
});

test('템플릿 주기: 월초/월말', () => {
  const base = { enabled: true, cycleDay: 1 };
  assert.equal(templateDueOn({ ...base, cycle: 'monthStart' }, '2027-02-01'), true);
  assert.equal(templateDueOn({ ...base, cycle: 'monthStart' }, '2027-02-02'), false);
  assert.equal(templateDueOn({ ...base, cycle: 'monthEnd' }, '2027-02-28'), true);
  assert.equal(templateDueOn({ ...base, cycle: 'monthEnd' }, '2026-12-31'), true);
  assert.equal(templateDueOn({ ...base, cycle: 'monthEnd' }, '2026-12-30'), false);
});

import { gunchimDutyFor, holidayFor } from '../src/lib/facility.ts';
test('검침 연동 당직·공휴일', () => {
  assert.equal(gunchimDutyFor('2026-12-18'), '차주임');
  assert.equal(gunchimDutyFor('2026-12-30'), '차주임');
  assert.equal(gunchimDutyFor('2026-12-31'), '진과장');
  assert.equal(gunchimDutyFor('2027-01-01'), '장과장');
  assert.equal(holidayFor('2027-01-01'), '신정');
  assert.equal(holidayFor('2026-12-30'), '');
});

import { visibleCalendarCells, isMondayKey, continuousCalendarCells } from '../src/lib/facility.ts';
test('달력 토·일 숨기기 / 월요일 판정 (v56)', () => {
  const cells = calendarCells(2026, 11); // 2026-12
  assert.equal(visibleCalendarCells(cells, true).length, cells.length);
  const weekdays = visibleCalendarCells(cells, false);
  assert.equal(weekdays.length, (cells.length / 7) * 5);
  assert.ok(weekdays.every((k) => k === null || ![0, 6].includes(new Date(k + 'T00:00:00').getDay())));
  assert.equal(isMondayKey('2026-12-28'), true);
  assert.equal(isMondayKey('2026-12-30'), false);
});

import { chosungOf, dedupeTeamFunding, duplicateAutoFundingIds, expenseMonthTotals, expenseSuggestions, expenseYearStats, isTeamFundingRow, latestExpenseForVendor, type FacilityExpense } from '../src/lib/facility.ts';
import { FACILITY_EXPENSE_SEED } from '../src/lib/facilityExpenseSeed.ts';

const expRows: FacilityExpense[] = [
  { id: 'a', date: '2026-12-01', vendor: '매월 1일 팀운영비', item: '', purpose: '', amount: -175000, category: '팀운영비', note: '', source: 'auto' },
  { id: 'b', date: '2026-12-02', vendor: '세현유통', item: '간식, 음료', purpose: '직원 및 내방객 간식, 음료', amount: 39250, category: '팀운영비', note: '', source: 'manual' },
  { id: 'c', date: '2026-11-02', vendor: '세현유통', item: '간식, 음료', purpose: '직원 및 내방객 간식, 음료', amount: 30000, category: '팀운영비', note: '', source: 'notion' },
  { id: 'd', date: '2026-12-03', vendor: '동화유통', item: '생수', purpose: '직원 및 내방객 음료', amount: 59400, category: '기타', note: '', source: 'manual' },
];

test('지출 월 합계·남은돈·이월·기타 분리', () => {
  const t = expenseMonthTotals(expRows, '2026-12');
  assert.equal(t.count, 3);
  assert.equal(t.spend, 39250 + 59400);
  assert.equal(t.byCategory['팀운영비'], -175000 + 39250);
  // 11월 팀운영비 30,000 지출 → 이월 145,000, 추가된 팀운영비 320,000
  assert.equal(t.carryover, 145000);
  assert.equal(t.teamBudget, 320000);
  assert.equal(t.remaining, 320000 - 39250);
  assert.equal(t.otherSpend, 59400);
  // 해가 바뀌면 이월 없음
  assert.equal(expenseMonthTotals(expRows, '2027-01').carryover, 0);
  assert.equal(expenseMonthTotals(expRows, '2027-01').teamBudget, 175000);
});

test('팀운영비 중복(시드+자동) 정리와 가게 최근 기록', () => {
  const dup: FacilityExpense[] = [
    ...expRows,
    { id: 'expense-team-2026-12', date: '2026-12-01', vendor: '매월 1일 팀운영비', item: '', purpose: '', amount: -175000, category: '팀운영비', note: '', source: 'auto' },
    { id: 'notion-team', date: '2026-12-01', vendor: '매월 1일 팀운영비', item: '', purpose: '', amount: -175000, category: '팀운영비', note: '', source: 'notion' },
  ];
  assert.deepEqual(duplicateAutoFundingIds(dup).sort(), ['a', 'expense-team-2026-12']);
  assert.equal(dedupeTeamFunding(dup).filter((r) => r.amount === -175000).length, 1);
  assert.equal(latestExpenseForVendor(expRows, '세현유통')?.date, '2026-12-02');
  assert.equal(latestExpenseForVendor(expRows, '없는가게'), null);
});

test('초성 자동완성: 초성만 쳐도 후보, 자주 쓴 순', () => {
  assert.equal(chosungOf('세현유통'), 'ㅅㅎㅇㅌ');
  const sug = expenseSuggestions(expRows, 'vendor', 'ㅅㅎ');
  assert.equal(sug.length, 1);
  assert.equal(sug[0].vendor, '세현유통');
  assert.equal(sug[0].count, 2);
  assert.equal(sug[0].item, '간식, 음료');
  assert.equal(expenseSuggestions(expRows, 'item', 'ㅅㅅ')[0].vendor, '동화유통');
  assert.equal(expenseSuggestions(expRows, 'vendor', '').length, 0);
});

test('지출 시드 265건, 중복 ID 없음', () => {
  assert.equal(FACILITY_EXPENSE_SEED.length, 265);
  assert.equal(new Set(FACILITY_EXPENSE_SEED.map((e) => e.id)).size, 265);
  assert.ok(FACILITY_EXPENSE_SEED.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.vendor));
});

test('연도별 통계: 월별·분류별·사용청 횟수/금액 순위, 입금 제외', () => {
  const st = expenseYearStats(expRows, '2026');
  assert.equal(st.count, 3);
  assert.equal(st.total, 39250 + 30000 + 59400);
  assert.equal(st.monthly[11].total, 39250 + 59400);
  assert.equal(st.monthly[11].other, 59400);
  assert.equal(st.byCategory.find((c) => c.category === '기타')?.total, 59400);
  assert.equal(st.vendorsByCount[0].vendor, '세현유통');
  assert.equal(st.vendorsByCount[0].count, 2);
  assert.equal(st.vendorsByAmount[0].vendor, '세현유통');
  assert.equal(isTeamFundingRow(expRows[0]), true);
});

import { addMonthsKey, searchRangeForMonths, isWeeklyReportTitle, weeklyReportNextDate, weeklyTitleFromNodeName, weeklyDateFromNodePath, NOTION_TEMPLATE_CYCLES } from '../src/lib/facility.ts';

test('검색 기간 버튼 범위', () => {
  assert.deepEqual(searchRangeForMonths(1, '2026-12-31'), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(searchRangeForMonths(3, '2026-12-31'), { from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(searchRangeForMonths(6, '2026-12-31'), { from: '2026-07-01', to: '2026-12-31' });
  assert.deepEqual(searchRangeForMonths(12, '2026-12-31'), { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(addMonthsKey('2026-03-31', -1), '2026-02-28');
});

test('주간 보고 다음 주', () => {
  assert.equal(isWeeklyReportTitle('주간 보고'), true);
  assert.equal(isWeeklyReportTitle('주간보고'), true);
  assert.equal(isWeeklyReportTitle('주간 계획'), false);
  assert.equal(isWeeklyReportTitle('주간작업'), true);
  assert.equal(weeklyReportNextDate('2026-12-31'), '2027-01-07');
  assert.equal(isWeeklyReportTitle('31일 주간작업.xlsx'), true);
  assert.equal(isWeeklyReportTitle('주간업무보고'), true);
  assert.equal(weeklyTitleFromNodeName('31일 주간작업.xlsx'), '주간작업');
  assert.equal(weeklyDateFromNodePath(['일일작업','2026년 12월','31일 주간작업'], '2026-12-31'), '2026-12-31');
  assert.equal(weeklyDateFromNodePath(['주간작업'], '2026-12-30'), '2026-12-30');
});

test('4일마다 템플릿 주기 (당직)', () => {
  const t = { cycle: 'every4days' as const, cycleDay: 4, enabled: true, cycleBaseDate: '2026-12-29' };
  assert.equal(templateDueOn(t, '2026-12-29'), true);
  assert.equal(templateDueOn(t, '2026-12-30'), false);
  assert.equal(templateDueOn(t, '2027-01-02'), true);
  assert.equal(templateDueOn(t, '2026-12-25'), true);
  assert.ok(Object.keys(NOTION_TEMPLATE_CYCLES).length >= 10);
});


import { inferFacilityClassification, normalizeCardTitleKey, planDuplicateCardCleanup, type FacilityCard } from '../src/lib/facility.ts';

test('분류 바로잡기: 승강기·외등·시수조·작업계획서·월말 검침', () => {
  assert.deepEqual(inferFacilityClassification('- 승강기 정기점검(PKS)', '기타', '정기'), { category: '영선', kind: '정기' });
  assert.deepEqual(inferFacilityClassification('외등 및 간판등 시간 조절', '기계', '추가'), { category: '전기', kind: '추가' });
  assert.deepEqual(inferFacilityClassification('시수조 월 법정점검', '영선', '일일'), { category: '기계', kind: '일일' });
  assert.deepEqual(inferFacilityClassification('작업계획서 작성', '기타', '기타'), { category: '기타', kind: '일일' });
  assert.deepEqual(inferFacilityClassification('월말 검침', '전기', '기타'), { category: '전기', kind: '정기' });
  assert.deepEqual(inferFacilityClassification('진과장님 오후 휴가 (소방교육)', '기타', '기타'), { category: '기타', kind: '기타' });
});

test('중복 카드 정리: 사진 있는 카드 살리고 글·완료 합치기', () => {
  const base: FacilityCard = {
    id: 'a', date: '2026-12-30', title: '전기 점검', folderId: '', text: '메모', done: true,
    order: 2, source: 'manual', category: '전기', kind: '일일', notionId: '', templateId: '',
  };
  const photo: FacilityCard = { ...base, id: 'b', title: '전기점검', folderId: 'folder1', text: '', done: false, order: 5, source: 'workPhoto' };
  const otherDay: FacilityCard = { ...base, id: 'c', date: '2026-12-31' };
  const plan = planDuplicateCardCleanup([base, photo, otherDay], { folder1: { files: 3, photos: 3 } });
  assert.deepEqual(plan.deleteIds, ['a']);
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].id, 'b');
  assert.equal(plan.updates[0].patch.text, '메모');
  assert.equal(plan.updates[0].patch.done, true);
  assert.equal(plan.updates[0].patch.folderId, 'folder1');
  assert.equal(normalizeCardTitleKey('- 승강기 정기점검'), normalizeCardTitleKey('승강기정기점검'));
});

test('중복 카드 정리: 양쪽 폴더에 파일 있으면 건드리지 않음', () => {
  const base: FacilityCard = {
    id: 'a', date: '2026-12-30', title: '점검', folderId: 'f1', text: '', done: false,
    order: 0, source: 'manual', category: '기타', kind: '기타', notionId: '', templateId: '',
  };
  const plan = planDuplicateCardCleanup([base, { ...base, id: 'b', folderId: 'f2' }], {
    f1: { files: 1, photos: 1 }, f2: { files: 2, photos: 2 },
  });
  assert.deepEqual(plan.deleteIds, []);
  assert.equal(plan.skippedGroups, 1);
});

import { isCompanyWaiting, companyWaitingDays, companyReady } from '../src/lib/facility.ts';
test('회사 올리기 대기: 경과일·준비 완료', () => {
  assert.equal(isCompanyWaiting({ companyStatus: 'waiting' }), true);
  assert.equal(isCompanyWaiting({ companyStatus: 'uploaded' }), false);
  assert.equal(isCompanyWaiting({}), false);
  assert.equal(companyWaitingDays({ date: '2026-12-28' }, '2026-12-31'), 3);
  assert.equal(companyWaitingDays({ date: '2027-01-02' }, '2026-12-31'), 0);
  assert.equal(companyReady({ materialDone: true, paymentDone: true }), true);
  assert.equal(companyReady({ materialDone: true, paymentDone: false }), false);
  // 일일 아닌 일반 작업은 추가
  assert.deepEqual(inferFacilityClassification('펌프 교체', '기타', '기타'), { category: '기계', kind: '추가' });
  assert.deepEqual(inferFacilityClassification('작업계획서 작성', '기타', '기타'), { category: '기타', kind: '일일' });
});

test('연속 달력: 월 경계 빈칸 없이 31일 다음에 바로 1일 (v90)', () => {
  const cells = continuousCalendarCells(2026, 11, 3, true); // 2026-12부터 3개월
  assert.ok(cells.every((k) => typeof k === 'string'));
  assert.equal(new Set(cells).size, cells.length); // 중복 없음
  assert.equal(cells.length % 7, 0);
  const i = cells.indexOf('2026-12-31');
  assert.ok(i >= 0);
  assert.equal(cells[i + 1], '2027-01-01'); // 빈칸 없이 바로 다음 칸
  assert.equal(cells[cells.indexOf('2027-01-31') + 1], '2027-02-01');
  // 날짜가 하루씩 빠짐없이 이어진다
  for (let n = 1; n < cells.length; n++) assert.equal(addDaysKey(cells[n - 1], 1), cells[n]);
  // 토·일 숨김: 평일만, 그래도 12/31(목) 다음 칸이 1/1(금)
  const weekdays = continuousCalendarCells(2026, 11, 3, false);
  assert.equal(weekdays.length % 5, 0);
  assert.ok(weekdays.every((k) => ![0, 6].includes(new Date(k + 'T00:00:00').getDay())));
  assert.equal(weekdays[weekdays.indexOf('2026-12-31') + 1], '2027-01-01');
});

import { weeklyGoalProgress, type WeeklyGoalCard } from '../src/lib/facility.ts';
test('주간 목표 게이지: 사진 1개 → 작업 사진 2개 → 안전점검·클린데이 (v94)', () => {
  const daily = (date: string, title: string, extra: Partial<WeeklyGoalCard> = {}): WeeklyGoalCard => ({
    date, title, kind: '일일', hasPhoto: true, ...extra,
  });
  // 2027-01-04(월)~01-08(금) 주
  assert.equal(weeklyGoalProgress([], '2027-01-06').completedSteps, 0);
  assert.equal(weeklyGoalProgress([daily('2027-01-04', '화장실 점검')], '2027-01-06').percent, 33);
  const two = [daily('2027-01-04', '화장실 점검'), daily('2027-01-05', '등기구 점검')];
  assert.equal(weeklyGoalProgress(two, '2027-01-06').completedSteps, 2);
  const full = [...two, daily('2027-01-08', '안전점검 및 클린데이 : 승강기 기계실')];
  const done = weeklyGoalProgress(full, '2027-01-06');
  assert.equal(done.completedSteps, 3);
  assert.equal(done.percent, 100);
  assert.equal(done.cleanDate, '2027-01-08');
  // 안전점검·클린데이는 일일 사진 2개에 같이 세지 않는다
  assert.equal(weeklyGoalProgress([daily('2027-01-08', '안전점검 및 클린데이')], '2027-01-08').dailyPhotoCount, 0);
  // 사진 없음·미등록(미반영)·개인·휴지통·중복은 제외
  const excluded = [
    daily('2027-01-04', '사진 없음', { hasPhoto: false }),
    daily('2027-01-04', '미등록 작업', { companyStatus: 'waiting' }),
    daily('2027-01-05', '개인 작업', { isPrivate: true }),
    daily('2027-01-05', '삭제 작업', { trashedAt: '2027-01-05T00:00:00.000Z' }),
    daily('2027-01-06', '같은 작업'),
    daily('2027-01-06', '같은작업'),
  ];
  assert.equal(weeklyGoalProgress(excluded, '2027-01-06').dailyPhotoCount, 1);
  // 금요일이 공휴일이면 목요일 클린데이·안전점검 사진으로 완성 (2026-12-25 성탄절 금요일)
  const holidayWeek = [
    daily('2026-12-21', '점검 1'),
    daily('2026-12-22', '점검 2'),
    { date: '2026-12-24', title: '클린데이', kind: '클린데이' as const, hasPhoto: true },
  ];
  const holidayDone = weeklyGoalProgress(holidayWeek, '2026-12-23');
  assert.equal(holidayDone.cleanDate, '2026-12-24');
  assert.equal(holidayDone.completedSteps, 3);
  // 금요일이 공휴일이 아닌 주에 목요일 클린데이는 마지막 단계를 채우지 않는다
  assert.equal(weeklyGoalProgress([
    { date: '2027-01-07', title: '클린데이', kind: '클린데이' as const, hasPhoto: true },
  ], '2027-01-06').cleanDone, false);
});

import { calendarMonthKeys, facilityMonthQueryRange, mergeCardsById } from '../src/lib/facility.ts';
test('달력 읽기 줄이기: 처음엔 이번 달만, 다른 달은 그 달만 추가 (v98)', () => {
  // 처음 열 때 한 달만
  assert.deepEqual(calendarMonthKeys(2027, 0, 1), ['2027-01']);
  // 스크롤로 다음 달을 붙이면 그 달 키만 늘어난다 (해 넘김 포함)
  assert.deepEqual(calendarMonthKeys(2026, 11, 3), ['2026-12', '2027-01', '2027-02']);
  assert.deepEqual(calendarMonthKeys(2027, 0, 0), ['2027-01']);
  // 한 달 조회 범위: 이웃 달 칸까지만, 옛날 카드 전체를 읽지 않는다
  assert.deepEqual(facilityMonthQueryRange('2027-01'), { start: '2026-12-25', endExclusive: '2027-02-08' });
  assert.deepEqual(facilityMonthQueryRange('2026-12'), { start: '2026-11-24', endExclusive: '2027-01-08' });
  // 윤년 2월
  assert.deepEqual(facilityMonthQueryRange('2028-02'), { start: '2028-01-25', endExclusive: '2028-03-08' });
  // 이웃 달과 겹쳐 읽힌 카드는 한 번만, 최신 값으로 합친다
  const merged = mergeCardsById([
    [{ id: 'a', title: '옛 제목' }, { id: 'b', title: '둘' }],
    [{ id: 'a', title: '새 제목' }, { id: 'c', title: '셋' }],
  ]);
  assert.deepEqual(merged.map((c) => `${c.id}:${c.title}`), ['a:새 제목', 'b:둘', 'c:셋']);
});

import { searchFacilityFolders } from '../src/lib/facility.ts';

test('폴더 연결 검색: 빈 검색어면 전체 목록을 보여주지 않는다', () => {
  const folders = [
    { id: '1', name: '1일 안전점검 및 클린데이' },
    { id: '2', name: '2일 전관 소화기 점검' },
    { id: '3', name: '전기 폴더' },
  ];
  assert.deepEqual(searchFacilityFolders(folders, ''), []);
  assert.deepEqual(searchFacilityFolders(folders, '   '), []);
  // 공백을 지우고 비교한다
  assert.deepEqual(searchFacilityFolders(folders, '안전 점검').map((f) => f.id), ['1']);
  // 둘 다 포함이면 이름이 짧은 쪽이 먼저
  assert.deepEqual(searchFacilityFolders(folders, '점검').map((f) => f.id), ['2', '1']);
  assert.deepEqual(searchFacilityFolders(folders, '없는폴더'), []);
  // 시작이 맞는 폴더가 먼저, 개수 제한 적용
  const many = Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: `점검 ${i}` }));
  assert.equal(searchFacilityFolders(many, '점검').length, 20);
  assert.equal(searchFacilityFolders(many, '점검', 5).length, 5);
});

import {
  planTemplatePrecreate, futureTemplateCardsToTrash, groupTemplatesByCategory,
  weeklyReportDeletedId, templateDeletedId, isDeletedRecordId,
  autoFolderCardSuppressedByTrash, type FacilityTemplate,
} from '../src/lib/facility.ts';

const tpl = (over: Partial<FacilityTemplate>): FacilityTemplate => ({
  id: 't1', title: '주간보고', text: '', category: '기타', kind: '일일',
  cycle: 'weekly', cycleDay: 2, enabled: true, order: 0, ...over,
});

test('템플릿 2주 미리 생성: 켜진 것만, 오늘부터 14일 뒤까지 (v101M2)', () => {
  // 2027-01-01(금) 기준 화요일: 1/5, 1/12 (1/19는 18일 뒤라 제외)
  const plan = planTemplatePrecreate([tpl({})], [], '2027-01-01');
  assert.deepEqual(plan.map((p) => p.date), ['2027-01-05', '2027-01-12']);
  assert.deepEqual(plan.map((p) => p.id), ['tpl-t1-2027-01-05', 'tpl-t1-2027-01-12']);
  // 꺼진 템플릿·주기 없음·휴지통 템플릿은 만들지 않는다
  assert.deepEqual(planTemplatePrecreate([tpl({ enabled: false })], [], '2027-01-01'), []);
  assert.deepEqual(planTemplatePrecreate([tpl({ cycle: 'none' })], [], '2027-01-01'), []);
  assert.deepEqual(planTemplatePrecreate([tpl({ trashedAt: '2027-01-01T00:00:00Z' })], [], '2027-01-01'), []);
  // 매일 템플릿은 오늘 포함 15일치
  const daily = planTemplatePrecreate([tpl({ id: 'd', title: '매일점검', cycle: 'daily' })], [], '2027-01-01');
  assert.equal(daily.length, 15);
  assert.equal(daily[0].date, '2027-01-01');
  assert.equal(daily[14].date, '2027-01-15');
});

test('지운 카드 재생성 방지: 휴지통·삭제 기록이 있으면 다시 안 만든다 (v101M2)', () => {
  const existing = [
    // 휴지통에 있는 같은 제목 카드
    { id: 'x1', date: '2027-01-05', title: '주간 보고', trashedAt: '2027-01-01T00:00:00Z' },
    // 영구 삭제 뒤 남은 삭제 기록
    { id: weeklyReportDeletedId('2027-01-12'), date: '2027-01-12', title: '주간보고', trashedAt: '2027-01-01T00:00:00Z' },
  ];
  assert.deepEqual(planTemplatePrecreate([tpl({})], existing, '2027-01-01'), []);
  // 템플릿 삭제 기록만 있어도 막힌다
  const tplDeleted = [{ id: templateDeletedId('t1', '2027-01-05'), date: '2027-01-05', title: '주간보고', trashedAt: '2027-01-01T00:00:00Z' }];
  assert.deepEqual(planTemplatePrecreate([tpl({})], tplDeleted, '2027-01-01').map((p) => p.date), ['2027-01-12']);
  assert.equal(isDeletedRecordId(weeklyReportDeletedId('2027-01-05')), true);
  assert.equal(isDeletedRecordId(templateDeletedId('t1', '2027-01-05')), true);
  assert.equal(isDeletedRecordId('tpl-t1-2027-01-05'), false);
  // 폴더 자동 카드: 같은 제목/주간보고 카드를 지웠으면 되살리지 않는다
  assert.equal(autoFolderCardSuppressedByTrash(
    [{ title: '주간 보고', trashedAt: '2027-01-01T00:00:00Z' }], '주간작업'), true);
  assert.equal(autoFolderCardSuppressedByTrash(
    [{ title: '전기 점검', trashedAt: '2027-01-01T00:00:00Z' }], '전기점검'), true);
  assert.equal(autoFolderCardSuppressedByTrash(
    [{ title: '전기 점검' }], '전기점검'), false);
  assert.equal(autoFolderCardSuppressedByTrash(
    [{ title: '기계 점검', trashedAt: '2027-01-01T00:00:00Z' }], '전기점검'), false);
});

test('템플릿 끄면 미리 만든 미래 카드만 정리, 손댄 카드는 유지 (v101M2)', () => {
  const cards = [
    { id: 'a', date: '2027-01-05', text: '', done: false, folderId: '', templateId: 't1' },
    { id: 'b', date: '2027-01-01', text: '', done: false, folderId: '', templateId: 't1' },
    { id: 'c', date: '2027-01-12', text: '', done: true, folderId: '', templateId: 't1' },
    { id: 'd', date: '2027-01-12', text: '', done: false, folderId: 'f1', templateId: 't1' },
    { id: 'e', date: '2027-01-12', text: '고친 내용', done: false, folderId: '', templateId: 't1' },
    { id: 'f', date: '2027-01-12', text: '', done: false, folderId: '', templateId: 'other' },
  ];
  const off = tpl({ enabled: false });
  assert.deepEqual(
    futureTemplateCardsToTrash(cards, off, '2027-01-01', () => '').map((c) => c.id), ['a']);
  // 켜진 채 주기가 맞으면 정리하지 않는다
  assert.deepEqual(futureTemplateCardsToTrash(cards, tpl({}), '2027-01-01', () => ''), []);
});

test('템플릿 목록 분류 묶음·켜짐/꺼짐 골라 보기 (v101M2)', () => {
  const list = [
    tpl({ id: '1', title: '승강기', category: '영선' }),
    tpl({ id: '2', title: '소화기', category: '소방', enabled: false }),
    tpl({ id: '3', title: '펌프', category: '기계' }),
    tpl({ id: '4', title: '지운것', category: '기계', trashedAt: '2027-01-01T00:00:00Z' }),
  ];
  assert.deepEqual(groupTemplatesByCategory(list).map((g) => [g.category, g.templates.map((t) => t.id)]),
    [['기계', ['3']], ['소방', ['2']], ['영선', ['1']]]);
  assert.deepEqual(groupTemplatesByCategory(list, 'on').map((g) => g.category), ['기계', '영선']);
  assert.deepEqual(groupTemplatesByCategory(list, 'off').map((g) => g.category), ['소방']);
  // 분류 버튼은 켜짐/꺼짐 필터와 함께 적용된다 (v102M2)
  assert.deepEqual(groupTemplatesByCategory(list, 'all', '기계').map((g) => [g.category, g.templates.map((t) => t.id)]), [['기계', ['3']]]);
  assert.deepEqual(groupTemplatesByCategory(list, 'off', '기계'), []);
  assert.deepEqual(groupTemplatesByCategory(list, 'off', '소방').map((g) => g.category), ['소방']);
});

import { disabledTemplateCardsToTrash } from '../src/lib/facility.ts';

test('꺼진 템플릿의 미리 만든 오늘 이후 카드 정리 (v103M2)', () => {
  const cards = [
    { id: 'today', date: '2027-01-01', done: false, folderId: '', templateId: 'off1' },
    { id: 'future', date: '2027-01-09', done: false, folderId: '', templateId: 'off1' },
    { id: 'past', date: '2026-12-31', done: false, folderId: '', templateId: 'off1' },
    { id: 'done', date: '2027-01-09', done: true, folderId: '', templateId: 'off1' },
    { id: 'photo', date: '2027-01-09', done: false, folderId: 'f1', templateId: 'off1' },
    { id: 'trashed', date: '2027-01-09', done: false, folderId: '', templateId: 'off1', trashedAt: '2027-01-01T00:00:00Z' },
    { id: 'on', date: '2027-01-09', done: false, folderId: '', templateId: 'on1' },
    { id: 'orphan', date: '2027-01-09', done: false, folderId: '', templateId: 'gone' },
    { id: 'manual', date: '2027-01-09', done: false, folderId: '', templateId: '' },
    { id: templateDeletedId('off1', '2027-01-09'), date: '2027-01-09', done: false, folderId: '', templateId: 'off1', trashedAt: '2027-01-01T00:00:00Z' },
  ];
  const templates = [
    tpl({ id: 'off1', title: '진영우 과장님 당직', cycle: 'every4days', enabled: false }),
    tpl({ id: 'on1', title: '작업계획서 작성', cycle: 'weekly', enabled: true }),
  ];
  assert.deepEqual(
    disabledTemplateCardsToTrash(cards, templates, '2027-01-01').map((c) => c.id),
    ['today', 'future', 'orphan']);
  // 주기 없음으로 바꾼 템플릿도 정리 대상
  assert.deepEqual(
    disabledTemplateCardsToTrash(cards, [tpl({ id: 'off1', cycle: 'none', enabled: true }), tpl({ id: 'on1', cycle: 'weekly', enabled: true })], '2027-01-01')
      .map((c) => c.id),
    ['today', 'future', 'orphan']);
});


import { mergeFacilityLeaves, canMakeCardPrivate } from '../src/lib/facility.ts';

test('연차 합치기: NAS 추가·검침앱 삭제 기록·변경 (v104M2)', () => {
  const gunchim = {
    '2027-01-05': [{ who: '진과장', note: '연차' }, { who: '장과장', note: '연차(오전)' }],
    '2027-01-06': [{ who: '차주임', note: '공가' }],
  };
  const records = [
    // 진과장 1/5 삭제 기록 -> 가려짐
    { id: 'del1', date: '2027-01-05', who: '진과장', note: '연차', trashedAt: '2027-01-01T00:00:00Z' },
    // 장과장 1/5를 1/7 오후로 변경: 삭제 기록 + 새 NAS 기록
    { id: 'del2', date: '2027-01-05', who: '장과장', note: '연차(오전)', trashedAt: '2027-01-01T00:00:00Z' },
    { id: 'nas1', date: '2027-01-07', who: '장과장', note: '연차(오후)' },
    // 다른 사람 연차 대신 추가
    { id: 'nas2', date: '2027-01-06', who: '장주임', note: '연차' },
  ];
  const merged = mergeFacilityLeaves(gunchim, records);
  assert.deepEqual(merged['2027-01-05'] ?? [], []);
  assert.deepEqual(merged['2027-01-06'].map((l) => [l.who, l.note, l.source]),
    [['장주임', '연차', 'nas'], ['차주임', '공가', 'gunchim']]);
  assert.deepEqual(merged['2027-01-07'].map((l) => [l.id, l.who, l.note]),
    [['nas1', '장과장', '연차(오후)']]);
  // NAS 기록과 같은 검침앱 연차는 NAS 쪽만 보인다
  const dup = mergeFacilityLeaves(
    { '2027-01-08': [{ who: '소장', note: '연차' }] },
    [{ id: 'nas3', date: '2027-01-08', who: '소장', note: '연차' }]);
  assert.deepEqual(dup['2027-01-08'].map((l) => l.source), ['nas']);
});

test('개인 카드 전환은 본인이 작성한 카드만 (v104M2)', () => {
  const mine = { source: 'manual' as const, ownerUid: 'u1', createdBy: '차주임' };
  assert.equal(canMakeCardPrivate(mine, 'u1', '차주임'), true);
  assert.equal(canMakeCardPrivate(mine, 'u2', '진과장'), false);
  // 옛 카드: ownerUid 없으면 작성자 호칭으로 판단
  assert.equal(canMakeCardPrivate({ source: 'manual', createdBy: '차주임' }, 'u1', '차주임'), true);
  assert.equal(canMakeCardPrivate({ source: 'manual', createdBy: '진과장' }, 'u1', '차주임'), false);
  assert.equal(canMakeCardPrivate({ source: 'manual', createdBy: '' }, 'u1', '차주임'), false);
  // 템플릿·노션·폴더 자동 카드는 본인이 눌러 만든 것이라도 전환 불가
  assert.equal(canMakeCardPrivate({ source: 'template', ownerUid: 'u1', createdBy: '차주임' }, 'u1', '차주임'), false);
  assert.equal(canMakeCardPrivate({ source: 'notion', createdBy: '차주임' }, 'u1', '차주임'), false);
  assert.equal(canMakeCardPrivate({ source: 'manual', auto: true, createdBy: '차주임' }, 'u1', '차주임'), false);
  // 개인 카드 해제는 소유자만
  assert.equal(canMakeCardPrivate({ source: 'manual', isPrivate: true, ownerUid: 'u1' }, 'u1', '차주임'), true);
  assert.equal(canMakeCardPrivate({ source: 'manual', isPrivate: true, ownerUid: 'u1' }, 'u2', '진과장'), false);
});

import { DUTY_RECORD_TEMPLATE_ID, dutyNameFor, dutyOverrideMap, dutyRecordId } from '../src/lib/facility.ts';
test('당직 교체: 교체 기록이 있는 날짜만 바뀌고 나머지는 기본 순환 (v106M2)', () => {
  assert.equal(DUTY_RECORD_TEMPLATE_ID, '__duty__');
  assert.equal(dutyRecordId('2027-01-01'), 'duty-2027-01-01');
  const overrides = dutyOverrideMap([
    { id: 'duty-2027-01-01', date: '2027-01-01', who: '차주임' },
    { id: 'bad', date: '2027-13-01', who: '진과장' },
    { id: 'empty', date: '2027-01-02', who: '  ' },
  ]);
  assert.equal(dutyNameFor('2027-01-01', overrides), '차주임');
  assert.equal(dutyNameFor('2027-01-02', overrides), '장주임');
  assert.equal(dutyNameFor('2027-01-03', overrides), '차주임');
});
