import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DAILY_WORK_FOLDER_DEFAULT,
  buildWorkFolderTitle,
  buildWorkFolderTitleForDateKey,
  findDailyWorkFolder,
  findMonthFolder,
  formatWorkPhotoPathLabel,
  hasWorkDatePrefix,
  monthFolderDefaultName,
  monthFolderNameKeys,
  normalizeFolderKey,
  resolveWorkPhotoPathPreview,
  workDatePrefix,
} from '../src/lib/workPhotoPath';
import type { NasNode } from '../src/types/nas';

const TODAY = new Date(2026, 11, 21, 10, 30); // 2026-12-21(월) 로컬 기준
const DAY5 = new Date(2026, 11, 5, 9, 0);

function folder(id: string, name: string, parentId: string | null = 'root', extra: Partial<NasNode> = {}): NasNode {
  return {
    id,
    workspaceId: 'ws_test',
    name,
    type: 'folder',
    parentId: parentId as string,
    isTrashed: false,
    ...extra,
  } as NasNode;
}

function file(id: string, name: string, parentId = 'root'): NasNode {
  return {
    id,
    workspaceId: 'ws_test',
    name,
    type: 'file',
    parentId,
    isTrashed: false,
  } as NasNode;
}

test('날짜 접두사: 오늘 날짜가 없으면 「21일 」를 붙인다', () => {
  assert.equal(workDatePrefix(TODAY), '21일');
  assert.equal(buildWorkFolderTitle('변압기 점검', TODAY), '21일 변압기 점검');
  assert.equal(buildWorkFolderTitle('  변압기 점검  ', TODAY), '21일 변압기 점검');
  assert.equal(buildWorkFolderTitle('', TODAY), '');
});

test('날짜 접두사: 한 자리 수 날짜는 5일로 붙이고, 이미 05일/5일로 시작하면 그대로 둔다', () => {
  assert.equal(buildWorkFolderTitle('점검', DAY5), '5일 점검');
  assert.equal(buildWorkFolderTitle('5일 점검', DAY5), '5일 점검');
  assert.equal(buildWorkFolderTitle('05일 점검', DAY5), '05일 점검');
  assert.equal(buildWorkFolderTitle('21일 점검', DAY5), '5일 21일 점검');
});

test('날짜 접두사: 이미 오늘 날짜로 시작하면 중복 부착하지 않는다', () => {
  for (const title of [
    '21일',
    '21일 점검',
    '21일_변압기',
    '21일-점검',
    '21일점검',
    '2026-12-21',
    '2026-12-21 변압기 점검',
    '2026.12.21_점검',
    '2026_12_21',
    '2026년 12월 21일 점검',
  ]) {
    assert.equal(hasWorkDatePrefix(title, TODAY), true, `이미 접두사 있음: ${title}`);
    assert.equal(buildWorkFolderTitle(title, TODAY), title, `그대로 유지: ${title}`);
  }
});

test('날짜 접두사: 다른 날짜로 시작하면 오늘 날짜 접두사를 붙인다', () => {
  for (const title of ['20일 점검', '2026-12-20 점검', '2025-12-21 점검', '2026년 11월 21일 점검']) {
    assert.equal(hasWorkDatePrefix(title, TODAY), false, `접두사 아님: ${title}`);
    assert.ok(buildWorkFolderTitle(title, TODAY).startsWith('21일 '), `21일 접두사 부착: ${title}`);
  }
});

test('일일작업 폴더 매칭: 루트의 「일일작업」·「1일작업」을 재사용한다', () => {
  assert.equal(findDailyWorkFolder([]), null);
  const a = folder('d1', '일일작업');
  assert.equal(findDailyWorkFolder([a])?.id, 'd1');

  const b = folder('d2', '1일 작업', 'root'); // 공백 제거 후 1일작업
  assert.equal(findDailyWorkFolder([b])?.id, 'd2');

  const legacy = folder('d3', '1일작업', null); // 예전 루트 표현(null)
  assert.equal(findDailyWorkFolder([legacy])?.id, 'd3');

  const emptyParent = folder('d4', '일일작업', '');
  assert.equal(findDailyWorkFolder([emptyParent])?.id, 'd4');
});

test('일일작업 폴더 매칭: 휴지통·하위 폴더·파일은 제외한다', () => {
  const trashed = folder('t1', '일일작업', 'root', { isTrashed: true });
  assert.equal(findDailyWorkFolder([trashed]), null);

  const nested = folder('n1', '일일작업', 'other-folder');
  assert.equal(findDailyWorkFolder([nested]), null);

  const namedFile = file('f1', '일일작업');
  assert.equal(findDailyWorkFolder([namedFile]), null);

  const other = folder('o1', '일일작업2');
  assert.equal(findDailyWorkFolder([other]), null);

  // 휴지통 항목 다음에 정상 항목이 있으면 정상 항목을 고른다
  const valid = folder('d1', '일일작업');
  assert.equal(findDailyWorkFolder([trashed, valid])?.id, 'd1');
});

test('월 폴더 매칭: 「2026년 12월」·「2026-12」·「2026.12」·「12월」 등을 재사용한다', () => {
  const keys = monthFolderNameKeys(TODAY);
  for (const name of ['2026년 12월', '2026년12월', '2026-12', '2026.12', '2026_12', '12월', '2026년 12월']) {
    assert.equal(keys.has(normalizeFolderKey(name)), true, `월 폴더로 인정: ${name}`);
    const node = folder('m1', name, 'd1');
    assert.equal(findMonthFolder([node], 'd1', TODAY)?.id, 'm1', `매칭: ${name}`);
  }
  assert.equal(monthFolderDefaultName(TODAY), '2026년 12월');
});

test('월 폴더 매칭: 다른 달·다른 해·휴지통·다른 부모는 제외한다', () => {
  for (const name of ['2026년 11월', '2025년 12월', '11월', '2026-11']) {
    assert.equal(findMonthFolder([folder('m1', name, 'd1')], 'd1', TODAY), null, `제외: ${name}`);
  }
  assert.equal(
    findMonthFolder([folder('m1', '2026년 12월', 'd1', { isTrashed: true })], 'd1', TODAY),
    null
  );
  assert.equal(findMonthFolder([folder('m1', '2026년 12월', 'other')], 'd1', TODAY), null);
  assert.equal(findMonthFolder([file('m1', '2026년 12월', 'd1')], 'd1', TODAY), null);
});

test('미리보기 경로: 기존 폴더가 있으면 그 이름을, 없으면 기본 이름을 보여 준다', () => {
  const empty = resolveWorkPhotoPathPreview([], TODAY);
  assert.deepEqual(empty, {
    dailyFolderId: null,
    dailyFolderName: DAILY_WORK_FOLDER_DEFAULT,
    monthFolderId: null,
    monthFolderName: '2026년 12월',
    datePrefix: '21일',
  });

  const nodes = [folder('d1', '1일작업'), folder('m1', '2026-12', 'd1'), folder('w1', '21일 변압기 점검', 'm1')];
  const preview = resolveWorkPhotoPathPreview(nodes, TODAY);
  assert.equal(preview.dailyFolderId, 'd1');
  assert.equal(preview.dailyFolderName, '1일작업');
  assert.equal(preview.monthFolderId, 'm1');
  assert.equal(preview.monthFolderName, '2026-12');

  assert.equal(
    formatWorkPhotoPathLabel({
      dailyFolderName: preview.dailyFolderName,
      monthFolderName: preview.monthFolderName,
      workFolderTitle: buildWorkFolderTitle('변압기 점검', TODAY),
    }),
    '1일작업 / 2026-12 / 21일 변압기 점검'
  );
});


test('카드 제목 변경 시 폴더 이름: 날짜 접두사와 금지 문자 정리', () => {
  assert.equal(buildWorkFolderTitleForDateKey('새 제목', '2027-01-04'), '4일 새 제목');
  assert.equal(buildWorkFolderTitleForDateKey('점검/수리:완료', '2026-12-31'), '31일 점검 수리 완료');
  assert.equal(buildWorkFolderTitleForDateKey('31일 새 제목', '2026-12-31'), '31일 새 제목');
});
