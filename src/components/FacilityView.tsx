import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  FileUp,
  FolderOpen,
  Loader2,
  Plus,
  Settings,
} from 'lucide-react';
import type { GitHubStorageConfig, NasNode } from '../types/nas';
import { db } from '../lib/firebase';
import { createFolder, uploadNasFile } from '../lib/nasService';
import { compressImageForUpload, isCompressibleImage } from '../lib/imageCompression';
import {
  buildWorkFolderTitle,
  findDailyWorkFolder,
  findMonthFolder,
  monthFolderDefaultName,
  DAILY_WORK_FOLDER_DEFAULT,
} from '../lib/workPhotoPath';
import {
  DEFAULT_FACILITY_SETTINGS,
  addDaysKey,
  calendarCells,
  cardTitleFromFolder,
  dutyForDate,
  formatDateLabel,
  isWorkFolderForDate,
  normalizeSettings,
  parseDateKey,
  renderTemplate,
  sortCards,
  todayKey,
  type FacilityCard,
  type FacilitySettings,
} from '../lib/facility';
import { NodeThumbnail } from './NodeThumbnail';

/**
 * 시설관리 카드 (v51)
 * - 카드 하나 = NAS 폴더 하나 (일일작업/{연}년 {월}월/{일}일 {제목})
 * - 오늘 작업사진 폴더는 카드로 자동 표시. 카드 추가 시 폴더 동시 생성.
 * - 카드 누르면 폴더 안 사진·파일 + 글(text) 편집. 완료 카드는 아래로.
 * - 주간 계획서 기반 카드: facilityCards 문서(source:'plan', folderId:'')만
 *   추가하면 그 날짜를 열 때 폴더가 만들어져 연결된다.
 */

interface FacilityViewProps {
  workspaceId: string;
  user: User;
  nickname: string;
  canEdit: boolean;
  githubConfig: GitHubStorageConfig | null;
  nodes: NasNode[];
  onToast: (message: string, kind?: 'default' | 'error') => void;
  onOpenFolder?: (folderId: string) => void;
}

const MAX_TEXT_LENGTH = 20000;

function parseCard(id: string, data: Record<string, unknown>): FacilityCard | null {
  if (typeof data.date !== 'string' || typeof data.title !== 'string') return null;
  return {
    id,
    date: data.date,
    title: data.title,
    folderId: typeof data.folderId === 'string' ? data.folderId : '',
    text: typeof data.text === 'string' ? data.text : '',
    done: data.done === true,
    order: typeof data.order === 'number' ? data.order : 0,
    source: data.source === 'plan' || data.source === 'workPhoto' ? data.source : 'manual',
  };
}

export function FacilityView({
  workspaceId, user, nickname, canEdit, githubConfig, nodes, onToast, onOpenFolder,
}: FacilityViewProps) {
  const [settings, setSettings] = useState<FacilitySettings>(DEFAULT_FACILITY_SETTINGS);
  const [stored, setStored] = useState<FacilityCard[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<string>(() => todayKey());
  const [tab, setTab] = useState<'cards' | 'calendar' | 'settings'>('cards');
  const [calCursor, setCalCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const ensuringRef = useRef<Set<string>>(new Set());

  const duty = dutyForDate(selected, settings);
  const isToday = selected === todayKey();
  const dateObj = parseDateKey(selected) ?? new Date();

  useEffect(() => {
    const ref = doc(db, 'workspaces', workspaceId, 'facilitySettings', 'main');
    return onSnapshot(ref, (snap) => {
      setSettings(normalizeSettings(snap.exists() ? snap.data() : null));
    }, () => undefined);
  }, [workspaceId]);

  // 선택 날짜 카드 구독
  useEffect(() => {
    setLoaded(false);
    const q = query(
      collection(db, 'workspaces', workspaceId, 'facilityCards'),
      where('date', '==', selected),
      limit(200)
    );
    return onSnapshot(q, (snap) => {
      const next: FacilityCard[] = [];
      snap.forEach((d) => {
        const c = parseCard(d.id, d.data());
        if (c) next.push(c);
      });
      setStored(next);
      setLoaded(true);
      setLoadError(false);
    }, () => { setLoaded(true); setLoadError(true); });
  }, [workspaceId, selected]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // 오늘 작업사진 폴더 → 자동 카드 (문서 없는 것만)
  const cards = useMemo<FacilityCard[]>(() => {
    const linked = new Set(stored.map((c) => c.folderId).filter(Boolean));
    const daily = findDailyWorkFolder(nodes);
    const month = daily ? findMonthFolder(nodes, daily.id, dateObj) : null;
    const auto: FacilityCard[] = [];
    if (month) {
      for (const n of nodes) {
        if (n.type !== 'folder' || n.isTrashed || n.parentId !== month.id) continue;
        if (!isWorkFolderForDate(n.name, selected) || linked.has(n.id)) continue;
        auto.push({
          id: `auto:${n.id}`, date: selected,
          title: cardTitleFromFolder(n.name, selected),
          folderId: n.id, text: '', done: false, order: 1000, source: 'workPhoto', auto: true,
        });
      }
    }
    return sortCards([...stored, ...auto]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored, nodes, selected]);

  const childrenOf = (folderId: string) =>
    nodes.filter((n) => n.parentId === folderId && !n.isTrashed)
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));

  /** 일일작업/월 폴더 체인을 만들고 작업 폴더 ID 반환 */
  const ensureWorkFolder = async (title: string): Promise<string> => {
    const dailyId = await createFolder(workspaceId, 'root',
      findDailyWorkFolder(nodes)?.name ?? DAILY_WORK_FOLDER_DEFAULT, user, { getOrCreate: true });
    const monthId = await createFolder(workspaceId, dailyId,
      monthFolderDefaultName(dateObj), user, { getOrCreate: true });
    return createFolder(workspaceId, monthId,
      buildWorkFolderTitle(title, dateObj), user, { getOrCreate: true });
  };

  // folderId 없는 카드(주간 계획서 등)는 열 때 폴더 생성해 연결
  useEffect(() => {
    if (!canEdit || !loaded) return;
    for (const card of stored) {
      if (card.folderId || ensuringRef.current.has(card.id)) continue;
      ensuringRef.current.add(card.id);
      void ensureWorkFolder(card.title)
        .then((folderId) => updateDoc(
          doc(db, 'workspaces', workspaceId, 'facilityCards', card.id),
          { folderId, updatedBy: nickname || '팀원', updatedAt: serverTimestamp() }))
        .catch(() => ensuringRef.current.delete(card.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored, canEdit, loaded]);

  /** 자동 카드를 문서로 materialize 하고 실제 카드 반환 */
  const materialize = async (card: FacilityCard): Promise<FacilityCard> => {
    if (!card.auto) return card;
    const ref = await addDoc(collection(db, 'workspaces', workspaceId, 'facilityCards'), {
      date: card.date, title: card.title, folderId: card.folderId, text: card.text,
      done: card.done, order: card.order, source: 'workPhoto',
      createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return { ...card, id: ref.id, auto: false };
  };

  const patchCard = async (card: FacilityCard, patch: Partial<FacilityCard>) => {
    if (!canEdit) return;
    try {
      const real = await materialize({ ...card, ...patch });
      if (!card.auto) {
        await updateDoc(doc(db, 'workspaces', workspaceId, 'facilityCards', real.id), {
          ...patch, updatedBy: nickname || '팀원', updatedAt: serverTimestamp(),
        });
      }
      if (openId === card.id) setOpenId(real.id);
    } catch {
      onToast('카드를 저장하지 못했습니다.', 'error');
    }
  };

  const handleAddCard = async () => {
    const title = newTitle.trim();
    if (!title || busy) return;
    setBusy(true);
    try {
      const folderId = await ensureWorkFolder(title);
      const order = cards.filter((c) => !c.done).length;
      await addDoc(collection(db, 'workspaces', workspaceId, 'facilityCards'), {
        date: selected, title, folderId,
        text: renderTemplate(settings.template, selected, duty),
        done: false, order, source: 'manual',
        createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      setNewTitle('');
      onToast(`'${title}' 카드를 추가했습니다.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '카드 추가에 실패했습니다.', 'error');
    } finally { setBusy(false); }
  };

  const moveCard = async (index: number, delta: number) => {
    const target = cards[index + delta];
    const card = cards[index];
    if (!target || !card || card.done !== target.done) return;
    await patchCard(card, { order: target.order });
    await patchCard(target, { order: card.order });
  };

  const tabButton = (id: typeof tab, label: string, Icon: typeof ClipboardList) => (
    <button type="button" onClick={() => setTab(id)}
      className={`flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-bold transition-colors ${
        tab === id ? 'bg-blue-600 text-white'
          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
      <Icon className="w-3.5 h-3.5" />{label}
    </button>
  );

  return (
    <div className="flex-1 min-w-0 overflow-y-auto">
      <div className="max-w-3xl mx-auto px-3 sm:px-4 py-4 space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="text-base font-bold text-slate-900 mr-1">시설관리</h1>
          {tabButton('cards', '오늘 업무', ClipboardList)}
          {tabButton('calendar', '달력', CalendarDays)}
          {tabButton('settings', '설정', Settings)}
        </div>

        {loadError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            카드를 불러오지 못했습니다. 연결을 확인한 뒤 다시 열어 보세요.
          </p>
        )}

        {tab === 'cards' && (
          <>
            <section className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button type="button" aria-label="전날"
                  onClick={() => { setSelected(addDaysKey(selected, -1)); setOpenId(null); }}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md">
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900">
                    {formatDateLabel(selected)}
                    {isToday && <span className="ml-1.5 text-[11px] text-blue-600">오늘</span>}
                  </p>
                  <p className="text-[11px] text-slate-500">{selected} · 당직 {duty || '-'}</p>
                </div>
                <button type="button" aria-label="다음날"
                  onClick={() => { setSelected(addDaysKey(selected, 1)); setOpenId(null); }}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md">
                  <ChevronRight className="w-5 h-5" />
                </button>
                <input type="date" value={selected} aria-label="날짜 선택"
                  onChange={(e) => { if (parseDateKey(e.target.value)) { setSelected(e.target.value); setOpenId(null); } }}
                  className="ml-auto h-9 px-2 rounded-lg border border-slate-200 text-xs text-slate-700" />
                {!isToday && (
                  <button type="button" onClick={() => { setSelected(todayKey()); setOpenId(null); }}
                    className="h-9 px-3 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold hover:bg-blue-100">
                    오늘로
                  </button>
                )}
              </div>
            </section>

            {!loaded ? (
              <p className="flex items-center gap-2 text-xs text-slate-500 py-6">
                <Loader2 className="w-4 h-4 animate-spin" /> 불러오는 중…
              </p>
            ) : cards.length === 0 ? (
              <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-2xl px-4 py-6">
                이 날짜 카드가 없습니다. 아래에서 카드를 추가하거나 작업사진을 올리면 폴더 이름으로 카드가 생깁니다.
              </p>
            ) : (
              <div className="space-y-2">
                {cards.map((card, index) => {
                  const kids = card.folderId ? childrenOf(card.folderId) : [];
                  const photos = kids.filter((n) => n.type === 'file' && (n.mimeType ?? '').startsWith('image/'));
                  const open = openId === card.id;
                  return (
                    <section key={card.id}
                      className={`bg-white border rounded-2xl overflow-hidden ${card.done ? 'border-slate-100 opacity-70' : 'border-slate-200'}`}>
                      <div className="flex items-center gap-2 px-3 py-3">
                        <button type="button" disabled={!canEdit} aria-label="완료 체크"
                          onClick={() => void patchCard(card, { done: !card.done })}
                          className={`shrink-0 w-6 h-6 rounded-full border flex items-center justify-center ${
                            card.done ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 text-transparent hover:border-blue-500'}`}>
                          <Check className="w-4 h-4" />
                        </button>
                        <button type="button" className="flex-1 min-w-0 text-left"
                          onClick={() => setOpenId(open ? null : card.id)}>
                          <p className={`text-sm font-bold truncate ${card.done ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                            {card.title}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {card.source === 'plan' && '주간 계획서 · '}
                            사진 {photos.length}장 · 파일 {kids.length}개
                            {card.done && ' · 완료'}
                          </p>
                        </button>
                        {canEdit && (
                          <div className="flex flex-col shrink-0">
                            <button type="button" aria-label="위로" onClick={() => void moveCard(index, -1)}
                              className="p-0.5 text-slate-400 hover:text-slate-800"><ChevronUp className="w-4 h-4" /></button>
                            <button type="button" aria-label="아래로" onClick={() => void moveCard(index, 1)}
                              className="p-0.5 text-slate-400 hover:text-slate-800"><ChevronDown className="w-4 h-4" /></button>
                          </div>
                        )}
                      </div>
                      {open && (
                        <CardDetail
                          card={card} kids={kids} canEdit={canEdit}
                          workspaceId={workspaceId} user={user} githubConfig={githubConfig}
                          nodeById={nodeById} onToast={onToast}
                          onSaveText={(text) => void patchCard(card, { text })}
                          onOpenFolder={onOpenFolder}
                        />
                      )}
                    </section>
                  );
                })}
              </div>
            )}

            {canEdit && (
              <section className="flex gap-2">
                <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleAddCard(); }}
                  placeholder="새 카드 제목 (폴더도 같이 생깁니다)"
                  className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40" />
                <button type="button" disabled={busy || !newTitle.trim()} onClick={() => void handleAddCard()}
                  className="flex items-center gap-1.5 h-11 px-4 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  카드 추가
                </button>
              </section>
            )}
          </>
        )}

        {tab === 'calendar' && (
          <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-1.5">
              <button type="button" aria-label="이전 달"
                onClick={() => setCalCursor((p) => { const d = new Date(p.year, p.month - 1, 1); return { year: d.getFullYear(), month: d.getMonth() }; })}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"><ChevronLeft className="w-5 h-5" /></button>
              <p className="text-sm font-bold text-slate-900">{calCursor.year}년 {calCursor.month + 1}월</p>
              <button type="button" aria-label="다음 달"
                onClick={() => setCalCursor((p) => { const d = new Date(p.year, p.month + 1, 1); return { year: d.getFullYear(), month: d.getMonth() }; })}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"><ChevronRight className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-slate-400">
              {['일', '월', '화', '수', '목', '금', '토'].map((w) => <div key={w} className="py-1">{w}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calendarCells(calCursor.year, calCursor.month).map((key, i) => key === null
                ? <div key={`empty-${i}`} />
                : (
                  <button key={key} type="button"
                    onClick={() => { setSelected(key); setOpenId(null); setTab('cards'); }}
                    className={`rounded-lg border px-1 py-1.5 text-left min-h-[52px] transition-colors ${
                      key === selected ? 'border-blue-500 bg-blue-50' : 'border-slate-100 hover:bg-slate-50'}`}>
                    <span className={`text-xs font-bold ${key === todayKey() ? 'text-blue-600' : 'text-slate-800'}`}>
                      {Number(key.slice(8))}
                    </span>
                    <span className="block text-[10px] text-slate-500 truncate">{dutyForDate(key, settings)}</span>
                  </button>
                ))}
            </div>
          </section>
        )}

        {tab === 'settings' && (
          <FacilitySettingsForm workspaceId={workspaceId} nickname={nickname}
            canEdit={canEdit} settings={settings} onToast={onToast} />
        )}
      </div>
    </div>
  );
}

function CardDetail({
  card, kids, canEdit, workspaceId, user, githubConfig, nodeById, onToast, onSaveText, onOpenFolder,
}: {
  card: FacilityCard;
  kids: NasNode[];
  canEdit: boolean;
  workspaceId: string;
  user: User;
  githubConfig: GitHubStorageConfig | null;
  nodeById: Map<string, NasNode>;
  onToast: (message: string, kind?: 'default' | 'error') => void;
  onSaveText: (text: string) => void;
  onOpenFolder?: (folderId: string) => void;
}) {
  const [draft, setDraft] = useState(card.text);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => { setDraft(card.text); }, [card.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleText = (value: string) => {
    setDraft(value);
    if (!canEdit) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { timerRef.current = null; onSaveText(value); }, 700);
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0 || !card.folderId) return;
    setUploading(true);
    try {
      let count = 0;
      for (const original of Array.from(files)) {
        let file = original;
        if (isCompressibleImage(original)) {
          try { file = (await compressImageForUpload(original)).file; } catch { file = original; }
        }
        await uploadNasFile(workspaceId, card.folderId, file, user, githubConfig);
        count += 1;
      }
      onToast(`파일 ${count}개를 카드 폴더에 올렸습니다.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '업로드에 실패했습니다.', 'error');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const photos = kids.filter((n) => n.type === 'file' && (n.mimeType ?? '').startsWith('image/'));
  const others = kids.filter((n) => !photos.includes(n));

  return (
    <div className="border-t border-slate-100 px-3 py-3 space-y-3">
      <textarea value={draft} onChange={(e) => handleText(e.target.value)} readOnly={!canEdit}
        maxLength={MAX_TEXT_LENGTH} rows={5}
        placeholder="이 업무 내용을 입력하세요. 입력하면 자동 저장됩니다."
        className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 read-only:bg-slate-50" />

      {photos.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {photos.map((node) => (
            <div key={node.id} className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
              <NodeThumbnail workspaceId={workspaceId} node={nodeById.get(node.id) ?? node}
                githubConfig={githubConfig} variant="grid" />
              <p className="px-1.5 py-1 text-[10px] text-slate-500 truncate">{node.name}</p>
            </div>
          ))}
        </div>
      )}

      {others.length > 0 && (
        <ul className="space-y-1">
          {others.map((node) => (
            <li key={node.id} className="text-xs text-slate-700 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2 truncate">
              {node.type === 'folder' ? '📁 ' : '📄 '}{node.name}
            </li>
          ))}
        </ul>
      )}

      {kids.length === 0 && <p className="text-[11px] text-slate-400">폴더가 비어 있습니다.</p>}

      <div className="flex gap-2 flex-wrap">
        {canEdit && card.folderId && (
          <>
            <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 h-9 px-3 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50">
              {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
              사진·파일 올리기
            </button>
            <input ref={fileRef} type="file" multiple className="hidden"
              onChange={(e) => void handleUpload(e.target.files)} />
          </>
        )}
        {card.folderId && onOpenFolder && (
          <button type="button" onClick={() => onOpenFolder(card.folderId)}
            className="flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50">
            <FolderOpen className="w-3.5 h-3.5" /> NAS 폴더에서 열기
          </button>
        )}
      </div>
    </div>
  );
}

function FacilitySettingsForm({
  workspaceId, nickname, canEdit, settings, onToast,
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
  const [baseName, setBaseName] = useState(settings.dutyNames[settings.dutyBaseIndex] ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTemplate(settings.template);
    setNamesText(settings.dutyNames.join(', '));
    setBaseDate(settings.dutyBaseDate);
    setBaseName(settings.dutyNames[settings.dutyBaseIndex] ?? '');
  }, [settings]);

  const names = namesText.split(/[,\n]/).map((n) => n.trim()).filter(Boolean).slice(0, 12);

  const handleSave = async () => {
    if (names.length === 0 || !parseDateKey(baseDate)) {
      onToast('당직 순서와 기준 날짜를 확인해 주세요.', 'error');
      return;
    }
    setSaving(true);
    try {
      await setDoc(doc(db, 'workspaces', workspaceId, 'facilitySettings', 'main'), {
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
    } finally { setSaving(false); }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
      <div>
        <h2 className="text-sm font-bold text-slate-900">카드 템플릿</h2>
        <p className="text-[11px] text-slate-500 mt-0.5">
          새 카드를 만들 때 글 칸에 미리 들어갑니다. {'{날짜}'} {'{요일}'} {'{당직}'} 자리는 자동으로 채워집니다.
          주간 계획서를 NAS에 올려두면 Muse가 보고 날짜별 카드를 추가할 수 있습니다.
        </p>
        <textarea value={template} onChange={(e) => setTemplate(e.target.value)} readOnly={!canEdit}
          maxLength={10000} rows={8}
          className="mt-2 w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/40 read-only:bg-slate-50" />
      </div>
      <div className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">당직 순환</h2>
        <label className="block text-[11px] font-bold text-slate-500">
          순서 (쉼표로 구분)
          <input value={namesText} onChange={(e) => setNamesText(e.target.value)} readOnly={!canEdit}
            className="mt-1 w-full h-10 px-3 rounded-lg border border-slate-200 text-sm text-slate-900 read-only:bg-slate-50" />
        </label>
        <div className="flex gap-2 flex-wrap">
          <label className="text-[11px] font-bold text-slate-500">
            기준 날짜
            <input type="date" value={baseDate} onChange={(e) => setBaseDate(e.target.value)} readOnly={!canEdit}
              className="mt-1 block h-10 px-2 rounded-lg border border-slate-200 text-sm text-slate-900 read-only:bg-slate-50" />
          </label>
          <label className="text-[11px] font-bold text-slate-500">
            그날 당직
            <select value={baseName} onChange={(e) => setBaseName(e.target.value)} disabled={!canEdit}
              className="mt-1 block h-10 px-2 rounded-lg border border-slate-200 text-sm text-slate-900 bg-white">
              {names.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        </div>
      </div>
      {canEdit && (
        <button type="button" disabled={saving} onClick={() => void handleSave()}
          className="flex items-center gap-1.5 h-10 px-4 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50">
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} 설정 저장
        </button>
      )}
    </section>
  );
}
