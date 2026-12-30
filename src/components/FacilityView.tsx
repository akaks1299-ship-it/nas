import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  ImagePlus,
  Loader2,
  Settings,
  X,
} from 'lucide-react';
import type { GitHubStorageConfig, NasNode } from '../types/nas';
import { db } from '../lib/firebase';
import { createFolder, uploadNasFile } from '../lib/nasService';
import { compressImageForUpload, isCompressibleImage } from '../lib/imageCompression';
import {
  DEFAULT_FACILITY_SETTINGS,
  addDaysKey,
  calendarCells,
  dutyForDate,
  formatDateLabel,
  normalizeSettings,
  parseDateKey,
  renderTemplate,
  todayKey,
  weekdayLabel,
  type FacilitySettings,
} from '../lib/facility';
import { NodeThumbnail } from './NodeThumbnail';

/**
 * 시설관리 일일업무
 *
 * - 날짜별 기록: workspaces/{id}/facilityDaily/{yyyy-mm-dd} 문서 하나가 하루치.
 *   날짜를 열 때 문서가 없으면 템플릿으로 자동 생성한다(트랜잭션이라 중복 없음).
 * - 설정: workspaces/{id}/facilitySettings/main — 템플릿과 당직 순환 기준.
 * - 사진 첨부: 기존 NAS 업로드로 「시설관리 사진」 폴더에 올리고
 *   기록 문서의 photos 배열에 파일 노드 ID를 연결한다.
 * - 멤버 전원이 같은 기록을 실시간으로 본다. editor 이상만 수정한다.
 */

interface FacilityPhoto {
  nodeId: string;
  name: string;
}

interface FacilityDay {
  date: string;
  text: string;
  photos: FacilityPhoto[];
  duty: string;
  updatedBy: string;
  updatedAt: Date | null;
}

interface FacilityViewProps {
  workspaceId: string;
  user: User;
  nickname: string;
  canEdit: boolean;
  githubConfig: GitHubStorageConfig | null;
  nodes: NasNode[];
  onToast: (message: string, kind?: 'default' | 'error') => void;
}

const MAX_TEXT_LENGTH = 20000;
const SAVE_DEBOUNCE_MS = 700;
const PHOTO_FOLDER_NAME = '시설관리 사진';

function parseDay(date: string, data: Record<string, unknown> | null): FacilityDay | null {
  if (!data) return null;
  const photos = Array.isArray(data.photos)
    ? data.photos
        .filter(
          (p): p is FacilityPhoto =>
            !!p &&
            typeof p === 'object' &&
            typeof (p as FacilityPhoto).nodeId === 'string' &&
            typeof (p as FacilityPhoto).name === 'string'
        )
        .slice(0, 50)
    : [];
  return {
    date,
    text: typeof data.text === 'string' ? data.text : '',
    photos,
    duty: typeof data.duty === 'string' ? data.duty : '',
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
    updatedAt: data.updatedAt instanceof Timestamp ? data.updatedAt.toDate() : null,
  };
}

export function FacilityView({
  workspaceId,
  user,
  nickname,
  canEdit,
  githubConfig,
  nodes,
  onToast,
}: FacilityViewProps) {
  const [settings, setSettings] = useState<FacilitySettings>(DEFAULT_FACILITY_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [days, setDays] = useState<Record<string, FacilityDay>>({});
  const [daysLoaded, setDaysLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<string>(() => todayKey());
  const [tab, setTab] = useState<'day' | 'calendar' | 'list' | 'settings'>('day');
  const [calCursor, setCalCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [draft, setDraft] = useState('');
  const [saveError, setSaveError] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const syncedTextRef = useRef('');
  const ensuredRef = useRef<Set<string>>(new Set());

  const day = days[selected] ?? null;
  const duty = dutyForDate(selected, settings);
  const isToday = selected === todayKey();

  // 설정 구독
  useEffect(() => {
    const ref = doc(db, 'workspaces', workspaceId, 'facilitySettings', 'main');
    return onSnapshot(
      ref,
      (snap) => {
        setSettings(normalizeSettings(snap.exists() ? snap.data() : null));
        setSettingsLoaded(true);
      },
      () => setSettingsLoaded(true)
    );
  }, [workspaceId]);

  // 일일업무 전체 구독 (달력·목록 표시용, 최근 400일치까지)
  useEffect(() => {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'facilityDaily'),
      limit(400)
    );
    return onSnapshot(
      q,
      (snap) => {
        const next: Record<string, FacilityDay> = {};
        snap.forEach((d) => {
          const parsed = parseDay(d.id, d.data());
          if (parsed) next[d.id] = parsed;
        });
        setDays(next);
        setDaysLoaded(true);
        setLoadError(false);
      },
      () => {
        setDaysLoaded(true);
        setLoadError(true);
      }
    );
  }, [workspaceId]);

  // 선택한 날짜 기록이 없으면 템플릿으로 자동 생성 (editor 이상만)
  useEffect(() => {
    if (!settingsLoaded || !daysLoaded || !canEdit) return;
    if (days[selected] || ensuredRef.current.has(selected)) return;
    ensuredRef.current.add(selected);
    const ref = doc(db, 'workspaces', workspaceId, 'facilityDaily', selected);
    const text = renderTemplate(settings.template, selected, duty);
    void runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists()) return; // 다른 멤버가 먼저 만들었으면 그대로 둔다
      tx.set(ref, {
        date: selected,
        text,
        photos: [],
        duty,
        createdBy: nickname || '팀원',
        updatedBy: nickname || '팀원',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }).catch(() => {
      ensuredRef.current.delete(selected);
      setSaveError(true);
    });
    // settings/duty는 생성 시점 값이면 충분하다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, settingsLoaded, daysLoaded, canEdit, workspaceId]);

  // 원격 기록을 편집창에 반영 (내가 입력 중이면 덮지 않는다)
  useEffect(() => {
    if (saveTimerRef.current !== null) return;
    const remote = day?.text ?? '';
    if (remote !== syncedTextRef.current) {
      syncedTextRef.current = remote;
      setDraft(remote);
    }
  }, [day?.text, selected]);

  // 날짜를 바꾸면 편집창 초기화
  useEffect(() => {
    syncedTextRef.current = '';
    setDraft(days[selected]?.text ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const saveText = (value: string) => {
    syncedTextRef.current = value;
    const ref = doc(db, 'workspaces', workspaceId, 'facilityDaily', selected);
    updateDoc(ref, {
      text: value,
      duty,
      updatedBy: nickname || '팀원',
      updatedAt: serverTimestamp(),
    })
      .then(() => setSaveError(false))
      .catch(() => setSaveError(true));
  };

  const handleTextChange = (value: string) => {
    setDraft(value);
    if (!canEdit || !day) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      saveText(value);
    }, SAVE_DEBOUNCE_MS);
  };

  const handleAttachPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0 || !day) return;
    setUploading(true);
    try {
      const folderId = await createFolder(workspaceId, 'root', PHOTO_FOLDER_NAME, user, {
        getOrCreate: true,
      });
      const added: FacilityPhoto[] = [];
      for (const original of Array.from(files)) {
        if (!original.type.startsWith('image/')) continue;
        let file = original;
        if (isCompressibleImage(original)) {
          try {
            file = (await compressImageForUpload(original)).file;
          } catch {
            file = original;
          }
        }
        const nodeId = await uploadNasFile(workspaceId, folderId, file, user, githubConfig);
        added.push({ nodeId, name: file.name });
      }
      if (added.length > 0) {
        const ref = doc(db, 'workspaces', workspaceId, 'facilityDaily', selected);
        await updateDoc(ref, {
          photos: [...day.photos, ...added].slice(0, 50),
          updatedBy: nickname || '팀원',
          updatedAt: serverTimestamp(),
        });
        onToast(`사진 ${added.length}장을 첨부했습니다.`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '사진 첨부에 실패했습니다.', 'error');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemovePhoto = async (photo: FacilityPhoto) => {
    if (!day || !canEdit) return;
    if (!window.confirm('이 사진을 기록에서 뺄까요? 파일 자체는 NAS에 남아 있습니다.')) return;
    const ref = doc(db, 'workspaces', workspaceId, 'facilityDaily', selected);
    await updateDoc(ref, {
      photos: day.photos.filter((p) => p.nodeId !== photo.nodeId),
      updatedBy: nickname || '팀원',
      updatedAt: serverTimestamp(),
    }).catch(() => onToast('사진을 빼지 못했습니다.', 'error'));
  };

  const nodeById = useMemo(() => {
    const map = new Map<string, NasNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const sortedDates = useMemo(
    () => Object.keys(days).sort((a, b) => (a < b ? 1 : -1)),
    [days]
  );

  const moveMonth = (delta: number) => {
    setCalCursor((prev) => {
      const d = new Date(prev.year, prev.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  const pickDate = (key: string) => {
    setSelected(key);
    setTab('day');
  };

  const tabButton = (id: typeof tab, label: string, Icon: typeof ClipboardList) => (
    <button
      type="button"
      onClick={() => setTab(id)}
      className={`flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-bold transition-colors ${
        tab === id
          ? 'bg-blue-600 text-white'
          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
      }`}
    >
      <Icon className="w-3.5 h-3.5" />
      {label}
    </button>
  );

  return (
    <div className="flex-1 min-w-0 overflow-y-auto">
      <div className="max-w-3xl mx-auto px-3 sm:px-4 py-4 space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="text-base font-bold text-slate-900 mr-1">시설관리 일일업무</h1>
          {tabButton('day', '오늘 업무', ClipboardList)}
          {tabButton('calendar', '달력', CalendarDays)}
          {tabButton('list', '목록', ClipboardList)}
          {tabButton('settings', '설정', Settings)}
        </div>

        {loadError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            기록을 불러오지 못했습니다. 연결을 확인한 뒤 다시 열어 보세요.
          </p>
        )}

        {tab === 'day' && (
          <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                aria-label="전날"
                onClick={() => setSelected(addDaysKey(selected, -1))}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">
                  {formatDateLabel(selected)}
                  {isToday && <span className="ml-1.5 text-[11px] text-blue-600">오늘</span>}
                </p>
                <p className="text-[11px] text-slate-500">
                  {selected} · 당직 {duty || '-'}
                  {day?.updatedBy && ` · 마지막 수정 ${day.updatedBy}`}
                </p>
              </div>
              <button
                type="button"
                aria-label="다음날"
                onClick={() => setSelected(addDaysKey(selected, 1))}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
              <input
                type="date"
                value={selected}
                onChange={(e) => {
                  if (parseDateKey(e.target.value)) setSelected(e.target.value);
                }}
                className="ml-auto h-9 px-2 rounded-lg border border-slate-200 text-xs text-slate-700"
                aria-label="날짜 선택"
              />
              {!isToday && (
                <button
                  type="button"
                  onClick={() => setSelected(todayKey())}
                  className="h-9 px-3 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold hover:bg-blue-100"
                >
                  오늘로
                </button>
              )}
            </div>

            {!daysLoaded ? (
              <p className="flex items-center gap-2 text-xs text-slate-500 py-6">
                <Loader2 className="w-4 h-4 animate-spin" /> 불러오는 중…
              </p>
            ) : !day ? (
              <p className="text-xs text-slate-500 py-6">
                {canEdit
                  ? '이 날짜 기록을 템플릿으로 만드는 중입니다…'
                  : '이 날짜 기록이 아직 없습니다.'}
              </p>
            ) : (
              <>
                <textarea
                  value={draft}
                  onChange={(e) => handleTextChange(e.target.value)}
                  readOnly={!canEdit}
                  maxLength={MAX_TEXT_LENGTH}
                  rows={14}
                  placeholder="점검·작업 내용을 입력하세요. 입력하면 자동 저장됩니다."
                  className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 read-only:bg-slate-50"
                />
                <p className="text-[11px] text-slate-500">
                  {saveError
                    ? '저장에 실패했습니다. 연결을 확인해 주세요.'
                    : canEdit
                      ? '멤버 전원이 함께 보는 기록입니다. 입력하면 자동 저장됩니다.'
                      : '열람 권한이라 수정할 수 없습니다.'}
                </p>

                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-bold text-slate-700">
                      작업 사진 {day.photos.length > 0 && `(${day.photos.length})`}
                    </h2>
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() => fileInputRef.current?.click()}
                          className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50"
                        >
                          {uploading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ImagePlus className="w-3.5 h-3.5" />
                          )}
                          사진 첨부
                        </button>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={(e) => void handleAttachPhotos(e.target.files)}
                        />
                      </>
                    )}
                  </div>
                  {day.photos.length === 0 ? (
                    <p className="text-[11px] text-slate-400">첨부된 사진이 없습니다.</p>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {day.photos.map((photo) => {
                        const node = nodeById.get(photo.nodeId);
                        return (
                          <div
                            key={photo.nodeId}
                            className="relative rounded-xl border border-slate-200 overflow-hidden bg-slate-50"
                          >
                            {node ? (
                              <NodeThumbnail
                                workspaceId={workspaceId}
                                node={node}
                                githubConfig={githubConfig}
                                variant="grid"
                              />
                            ) : (
                              <div className="h-28 flex items-center justify-center text-[11px] text-slate-400 px-2 text-center">
                                {photo.name}
                              </div>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                aria-label="사진 빼기"
                                onClick={() => void handleRemovePhoto(photo)}
                                className="absolute top-1 right-1 p-1 rounded-md bg-slate-900/60 text-white hover:bg-slate-900/80"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <p className="px-1.5 py-1 text-[10px] text-slate-500 truncate">
                              {photo.name}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {tab === 'calendar' && (
          <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="이전 달"
                onClick={() => moveMonth(-1)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <p className="text-sm font-bold text-slate-900">
                {calCursor.year}년 {calCursor.month + 1}월
              </p>
              <button
                type="button"
                aria-label="다음 달"
                onClick={() => moveMonth(1)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-slate-400">
              {['일', '월', '화', '수', '목', '금', '토'].map((w) => (
                <div key={w} className="py-1">
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calendarCells(calCursor.year, calCursor.month).map((key, i) =>
                key === null ? (
                  <div key={`empty-${i}`} />
                ) : (
                  <button
                    key={key}
                    type="button"
                    onClick={() => pickDate(key)}
                    className={`rounded-lg border px-1 py-1.5 text-left min-h-[52px] transition-colors ${
                      key === selected
                        ? 'border-blue-500 bg-blue-50'
                        : 'border-slate-100 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`text-xs font-bold ${
                        key === todayKey() ? 'text-blue-600' : 'text-slate-800'
                      }`}
                    >
                      {Number(key.slice(8))}
                    </span>
                    <span className="block text-[10px] text-slate-500 truncate">
                      {dutyForDate(key, settings)}
                    </span>
                    {days[key] && (
                      <span className="block text-[10px] text-blue-600 truncate">
                        기록 있음{days[key].photos.length > 0 && ` · 사진 ${days[key].photos.length}`}
                      </span>
                    )}
                  </button>
                )
              )}
            </div>
          </section>
        )}

        {tab === 'list' && (
          <section className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden">
            {sortedDates.length === 0 && (
              <p className="text-xs text-slate-500 px-4 py-6">아직 기록이 없습니다.</p>
            )}
            {sortedDates.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => pickDate(key)}
                className="w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors"
              >
                <p className="text-xs font-bold text-slate-900">
                  {key} ({weekdayLabel(key)}) · 당직 {dutyForDate(key, settings) || '-'}
                  {days[key].photos.length > 0 && ` · 사진 ${days[key].photos.length}장`}
                </p>
                <p className="text-[11px] text-slate-500 truncate mt-0.5">
                  {days[key].text.split('\n').find((line) => line.trim()) || '(내용 없음)'}
                </p>
              </button>
            ))}
          </section>
        )}

        {tab === 'settings' && (
          <FacilitySettingsForm
            workspaceId={workspaceId}
            nickname={nickname}
            canEdit={canEdit}
            settings={settings}
            onToast={onToast}
          />
        )}
      </div>
    </div>
  );
}

function FacilitySettingsForm({
  workspaceId,
  nickname,
  canEdit,
  settings,
  onToast,
}: {
  workspaceId: string;
  nickname: string;
  canEdit: boolean;
  settings: FacilitySettings;
  onToast: (message: string, kind?: 'default' | 'error') => void;
}) {
  const [template, setTemplate] = useState(settings.template);
  const [namesText, setNamesText] = useState(settings.dutyNames.join(', '));
  const [baseDate, setBaseDate] = useState(settings.dutyBaseDate);
  const [baseName, setBaseName] = useState(
    settings.dutyNames[settings.dutyBaseIndex] ?? settings.dutyNames[0] ?? ''
  );
  const [saving, setSaving] = useState(false);

  // 다른 멤버가 설정을 바꾸면 폼에도 반영
  useEffect(() => {
    setTemplate(settings.template);
    setNamesText(settings.dutyNames.join(', '));
    setBaseDate(settings.dutyBaseDate);
    setBaseName(settings.dutyNames[settings.dutyBaseIndex] ?? settings.dutyNames[0] ?? '');
  }, [settings]);

  const names = namesText
    .split(/[,\n]/)
    .map((n) => n.trim())
    .filter(Boolean)
    .slice(0, 12);

  const handleSave = async () => {
    if (names.length === 0) {
      onToast('당직 순서를 한 명 이상 입력해 주세요.', 'error');
      return;
    }
    if (!parseDateKey(baseDate)) {
      onToast('기준 날짜를 확인해 주세요.', 'error');
      return;
    }
    setSaving(true);
    try {
      const ref = doc(db, 'workspaces', workspaceId, 'facilitySettings', 'main');
      await setDoc(ref, {
        template: template.slice(0, 10000),
        dutyNames: names,
        dutyBaseDate: baseDate,
        dutyBaseIndex: Math.max(0, names.indexOf(baseName)),
        updatedBy: nickname || '팀원',
        updatedAt: serverTimestamp(),
      });
      onToast('시설관리 설정을 저장했습니다.');
    } catch {
      onToast('설정 저장에 실패했습니다.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
      <div>
        <h2 className="text-sm font-bold text-slate-900">템플릿 자동화 설정</h2>
        <p className="text-[11px] text-slate-500 mt-0.5">
          날짜를 열 때 기록이 없으면 이 템플릿으로 자동 생성됩니다. {'{날짜}'} {'{요일}'}{' '}
          {'{당직}'} 자리는 자동으로 채워집니다. 이미 만들어진 기록은 바뀌지 않습니다.
        </p>
        <textarea
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
          readOnly={!canEdit}
          maxLength={10000}
          rows={10}
          className="mt-2 w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/40 read-only:bg-slate-50"
        />
      </div>

      <div className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">당직 순환</h2>
        <label className="block text-[11px] font-bold text-slate-500">
          순서 (쉼표로 구분)
          <input
            value={namesText}
            onChange={(e) => setNamesText(e.target.value)}
            readOnly={!canEdit}
            className="mt-1 w-full h-10 px-3 rounded-lg border border-slate-200 text-sm text-slate-900 read-only:bg-slate-50"
          />
        </label>
        <div className="flex gap-2 flex-wrap">
          <label className="text-[11px] font-bold text-slate-500">
            기준 날짜
            <input
              type="date"
              value={baseDate}
              onChange={(e) => setBaseDate(e.target.value)}
              readOnly={!canEdit}
              className="mt-1 block h-10 px-2 rounded-lg border border-slate-200 text-sm text-slate-900 read-only:bg-slate-50"
            />
          </label>
          <label className="text-[11px] font-bold text-slate-500">
            그날 당직
            <select
              value={baseName}
              onChange={(e) => setBaseName(e.target.value)}
              disabled={!canEdit}
              className="mt-1 block h-10 px-2 rounded-lg border border-slate-200 text-sm text-slate-900 bg-white"
            >
              {names.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-[11px] text-slate-500">
          기준 날짜에 고른 사람이 당직이고, 하루씩 순서대로 돌아갑니다.
        </p>
      </div>

      {canEdit && (
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="flex items-center gap-1.5 h-10 px-4 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50"
        >
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          설정 저장
        </button>
      )}
    </section>
  );
}
