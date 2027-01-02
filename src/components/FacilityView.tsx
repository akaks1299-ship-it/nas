import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDoc, getDocs, onSnapshot } from '../lib/readQuota';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Copy,
  Lock,
  LockOpen,
  Trash2,
  CalendarClock,
  FileDown,
  FileUp,
  FolderOpen,
  LayoutTemplate,
  Loader2,
  Pencil,
  Plus,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import type { FacilityTab, GitHubStorageConfig, NasNode } from '../types/nas';
import { db } from '../lib/firebase';
import { createFolder, fetchNasNodeBlob, trashOrRestoreNode, updateNasNodeMeta, uploadNasFile } from '../lib/nasService';
import {
  buildCompanyExpenseWorkbook,
  companyExpenseFileName,
  findLatestCompanyExpenseNode,
  splitExpenseRowsForExcel,
} from '../lib/expenseExcel';
import { compressImageForUpload, isCompressibleImage } from '../lib/imageCompression';
import {
  DAILY_WORK_FOLDER_DEFAULT,
  buildWorkFolderTitleForDateKey,
  findDailyWorkFolder,
  findMonthFolder,
  monthFolderDefaultName,
  normalizeFolderKey,
} from '../lib/workPhotoPath';
import { FACILITY_SEED } from '../lib/facilitySeed';
import { FACILITY_EXPENSE_SEED } from '../lib/facilityExpenseSeed';
import {
  CATEGORY_ICONS,
  DEFAULT_FACILITY_SETTINGS,
  FACILITY_CATEGORIES,
  FACILITY_KINDS,
  addDaysKey,
  calendarMonthKeys,
  facilityMonthQueryRange,
  mergeCardsById,
  continuousCalendarCells,
  isMondayKey,
  cardTitleFromFolder,
  dutyForDate,
  GUNCHIM_DUTY_LEAVES_URL,
  gunchimDutyFor,
  DUTY_RECORD_TEMPLATE_ID,
  dutyRecordId,
  dutyOverrideMap,
  dutyNameFor,
  type DutyRecord,
  dutyColorClass,
  holidayFor,
  NOTION_TEMPLATE_CYCLES,
  type DutyLeave,
  LEAVE_RECORD_TEMPLATE_ID,
  LEAVE_PEOPLE,
  LEAVE_NOTES,
  mergeFacilityLeaves,
  canMakeCardPrivate,
  type FacilityLeave,
  type LeaveRecord,
  formatDateLabel,
  isWorkFolderForDate,
  normalizeCategory,
  normalizeKind,
  normalizeSettings,
  parseDateKey,
  renderTemplate,
  searchRangeForMonths,
  searchFacilityFolders,
  isWeeklyReportTitle,
  weeklyReportDeletedId,
  isWeeklyReportDeletedId,
  autoFolderCardSuppressedByTrash,
  inferFacilityClassification,
  normalizeCardTitleKey,
  planDuplicateCardCleanup,
  isCompanyWaiting,
  weeklyGoalProgress,
  type WeeklyGoalCard,
  sortCards,
  templateDueOn,
  planTemplatePrecreate,
  futureTemplateCardsToTrash,
  disabledTemplateCardsToTrash,
  groupTemplatesByCategory,
  templateDeletedId,
  isDeletedRecordId,
  TEMPLATE_PRECREATE_DAYS,
  todayKey,
  WATER_UNIT_PRICE,
  clampWaterQty,
  isWaterSettlement,
  mondayOf,
  waterTotals,
  type WaterRow,
  type FacilityCard,
  type FacilityCategory,
  type FacilityCycle,
  type FacilityKind,
  type FacilitySettings,
  type FacilityTemplate,
  EXPENSE_CATEGORIES,
  TEAM_MONTHLY_AMOUNT,
  expenseMonthTotals,
  expenseYearStats,
  isTeamFundingRow,
  expenseSuggestions,
  dedupeTeamFunding,
  duplicateAutoFundingIds,
  latestExpenseForVendor,
  normalizeExpenseCategory,
  type ExpenseCategory,
  type ExpenseSuggestion,
  type FacilityExpense,
} from '../lib/facility';
import { NodeThumbnail } from './NodeThumbnail';
import type { ToastOptions } from './ToastNotification';
import { MarkdownEditor } from './Markdown';

/**
 * 시설관리 카드 (v52)
 * - 카드 만들 때 폴더는 만들지 않는다. 작업사진 폴더가 생기면 그 이름이 카드로 뜬다.
 * - 1차 분류(기계·소방·전기·영선·기타)는 제목 앞 아이콘, 2차 분류는 색으로 구분하고
 *   2차 '일일'(주간계획)은 연한 노랑 파스텔 배경.
 * - 템플릿은 여러 개, 켜기/끄기와 자동화 주기(매일/매주/매월/매년)로 날짜 열 때 카드 자동 생성.
 * - 노션 12월 카드·템플릿 시드는 없는 문서만 한 번 넣는다(결정적 ID로 중복 방지).
 */

function ToggleSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2 h-10 px-2 rounded-lg text-sm font-bold text-slate-700 hover:bg-slate-50">
      <span className={`relative shrink-0 w-11 h-6 rounded-full transition-colors ${checked ? 'bg-blue-600' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
      {label}
    </button>
  );
}

interface PhotoUploadResult {
  folderId: string;
  successCount: number;
  failedFiles: File[];
}

/** 사진 여러 장 선택 + 미리보기. 선택만 하고, 실제 업로드는 카드 등록/상세 버튼에서 한다. */
function PhotoAttachPicker({
  files, onChange, disabled = false, label = '사진 여러 장 첨부', accept = 'image/*',
}: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
  label?: string;
  accept?: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previews = useMemo(() => files.map((file) => ({
    file,
    url: file.type.startsWith('image/') ? URL.createObjectURL(file) : '',
  })), [files]);
  useEffect(() => () => {
    previews.forEach((item) => { if (item.url) URL.revokeObjectURL(item.url); });
  }, [previews]);

  const addFiles = (picked: FileList | null) => {
    if (!picked || picked.length === 0) return;
    const next = [...files];
    for (const file of Array.from(picked)) {
      if (!next.some((f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)) {
        next.push(file);
      }
    }
    onChange(next);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" disabled={disabled} onClick={() => inputRef.current?.click()}
          className="flex items-center gap-1.5 h-11 px-4 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold hover:bg-blue-100 hover:text-blue-700 disabled:opacity-50">
          <FileUp className="w-4 h-4" /> {label}
        </button>
        <span className="text-sm text-slate-500">
          {files.length > 0 ? `${files.length}장 선택됨` : '여러 장을 한 번에 고를 수 있습니다'}
        </span>
        <input ref={inputRef} type="file" accept={accept} multiple className="hidden"
          aria-label={label} onChange={(e) => addFiles(e.target.files)} />
      </div>
      {previews.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {previews.map(({ file, url }, index) => (
            <div key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
              className="relative rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
              {url ? (
                <img src={url} alt={file.name} className="w-full h-24 object-cover" />
              ) : (
                <div className="h-24 flex items-center justify-center text-3xl" aria-hidden="true">📄</div>
              )}
              <p className="px-1.5 py-1 text-xs text-slate-600 truncate">{file.name}</p>
              <button type="button" disabled={disabled} aria-label={`${file.name} 선택 취소`}
                onClick={() => onChange(files.filter((_, i) => i !== index))}
                className="absolute top-1 right-1 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center disabled:opacity-50">
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface FacilityViewProps {
  workspaceId: string;
  user: User;
  nickname: string;
  canEdit: boolean;
  githubConfig: GitHubStorageConfig | null;
  nodes: NasNode[];
  onToast: (message: string, kind?: 'default' | 'error', options?: ToastOptions) => void;
  onOpenFolder?: (folderId: string) => void;
  tab: FacilityTab;
  onTabChange: (tab: FacilityTab) => void;
}

const MAX_TEXT_LENGTH = 20000;

function parseCard(id: string, data: Record<string, unknown>, isPrivate = false): FacilityCard | null {
  if (typeof data.date !== 'string' || typeof data.title !== 'string') return null;
  // 연차·당직 교체 기록(v104M2·v106M2)은 카드가 아니므로 카드 목록·달력·검색·휴지통에 안 뜬다.
  if (data.templateId === LEAVE_RECORD_TEMPLATE_ID || data.templateId === DUTY_RECORD_TEMPLATE_ID) return null;
  return {
    id,
    date: data.date,
    title: data.title,
    folderId: typeof data.folderId === 'string' ? data.folderId : '',
    text: typeof data.text === 'string' ? data.text : '',
    done: data.done === true,
    order: typeof data.order === 'number' ? data.order : 0,
    source: data.source === 'plan' || data.source === 'workPhoto' || data.source === 'notion' || data.source === 'template'
      ? data.source : 'manual',
    category: normalizeCategory(data.category),
    kind: normalizeKind(data.kind),
    notionId: typeof data.notionId === 'string' ? data.notionId : '',
    templateId: typeof data.templateId === 'string' ? data.templateId : '',
    companyStatus: data.companyStatus === 'waiting' || data.companyStatus === 'uploaded' ? data.companyStatus : '',
    materialDone: data.materialDone === true,
    paymentDone: data.paymentDone === true,
    companyUploadedDate: typeof data.companyUploadedDate === 'string' ? data.companyUploadedDate : '',
    isPrivate,
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : '',
    trashedAt: typeof data.trashedAt === 'string' ? data.trashedAt : '',
    trashedBy: typeof data.trashedBy === 'string' ? data.trashedBy : '',
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
  };
}

// 분류 색은 전부 연한 파스텔 배경으로만 구분한다 (테두리 색 없음, 추가는 연보라, 기타만 무채색)
const KIND_STYLES: Record<FacilityKind, string> = {
  일일: 'bg-yellow-100 text-yellow-900',
  클린데이: 'bg-teal-50 text-teal-800',
  민원: 'bg-rose-50 text-rose-800',
  추가: 'bg-violet-100 text-violet-800',
  공사: 'bg-orange-50 text-orange-800',
  정기: 'bg-blue-50 text-blue-800',
  기타: 'bg-slate-100 text-slate-600',
};

// 달력 카드 (v80 시안 3번): 흰 배경 + 왼쪽 색 띠로만 구분.
// 당직·연차·일일만 아주 연한 배경을 함께 쓰고 나머지는 흰 배경, 추가는 보라 띠, 기타만 회색 띠.
const CALENDAR_STYLE: Record<FacilityKind, string> = {
  일일: 'bg-amber-50 border-l-4 border-amber-500 text-slate-900',
  클린데이: 'bg-white border-l-4 border-teal-500 text-slate-900',
  민원: 'bg-white border-l-4 border-rose-500 text-slate-900',
  추가: 'bg-violet-50 border-l-4 border-violet-500 text-slate-900',
  공사: 'bg-white border-l-4 border-orange-500 text-slate-900',
  정기: 'bg-white border-l-4 border-indigo-500 text-slate-900',
  기타: 'bg-white border-l-4 border-slate-300 text-slate-700',
};

// 달력 당직: 사람별 왼쪽 색 띠 + 아주 연한 배경 (시안 3번)
const DUTY_CALENDAR_STYLE: Record<string, string> = {
  '차주임': 'bg-blue-50 border-l-4 border-blue-500 text-slate-800',
  '진과장': 'bg-emerald-50 border-l-4 border-emerald-500 text-slate-800',
  '장과장': 'bg-violet-50 border-l-4 border-violet-500 text-slate-800',
  '장주임': 'bg-orange-50 border-l-4 border-orange-500 text-slate-800',
};
function dutyCalendarClass(name: string): string {
  return DUTY_CALENDAR_STYLE[name] ?? 'bg-white border-l-4 border-slate-300 text-slate-700';
}

const CYCLE_LABELS: Record<FacilityCycle, string> = {
  none: '자동화 없음', daily: '매일', weekly: '매주', biweekly: '격주', every4days: '4일마다',
  monthly: '매월', monthStart: '월초', monthEnd: '월말', oddMonth: '홀수월', evenMonth: '짝수월', yearly: '매년',
};

function parseTemplate(id: string, data: Record<string, unknown>): FacilityTemplate | null {
  if (typeof data.title !== 'string') return null;
  const cycles: FacilityCycle[] = ['none', 'daily', 'weekly', 'biweekly', 'every4days', 'monthly', 'monthStart', 'monthEnd', 'oddMonth', 'evenMonth', 'yearly'];
  return {
    id, title: data.title,
    text: typeof data.text === 'string' ? data.text : '',
    category: normalizeCategory(data.category), kind: normalizeKind(data.kind),
    cycle: cycles.includes(data.cycle as FacilityCycle) ? (data.cycle as FacilityCycle) : 'none',
    cycleDay: typeof data.cycleDay === 'number' ? data.cycleDay : 1,
    cycleBaseDate: typeof data.cycleBaseDate === 'string' ? data.cycleBaseDate : '',
    enabled: data.enabled === true,
    order: typeof data.order === 'number' ? data.order : 0,
    notionId: typeof data.notionId === 'string' ? data.notionId : '',
    trashedAt: typeof data.trashedAt === 'string' ? data.trashedAt : '',
    trashedBy: typeof data.trashedBy === 'string' ? data.trashedBy : '',
  };
}

export function FacilityView({
  workspaceId, user, nickname, canEdit, githubConfig, nodes, onToast, onOpenFolder, tab, onTabChange,
}: FacilityViewProps) {
  const [settings, setSettings] = useState<FacilitySettings>(DEFAULT_FACILITY_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  // 선택 날짜 카드는 그 주(월~일) 조회에서 골라 쓴다. 같은 카드를 날짜·주 두 번 읽지 않는다 (v98).
  const [weekCards, setWeekCards] = useState<FacilityCard[]>([]);
  const [loadedWeekStart, setLoadedWeekStart] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<string>(() => todayKey());
  const setTab = onTabChange;
  const [calCursor, setCalCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  // 달력은 연속 스크롤: calCursor 달부터 calMonthCount 개월을 이어서 보여주고
  // 아래로 스크롤하면 다음 달을 계속 붙인다 (v88).
  // 읽기는 처음에 이번 달 한 달만 하고, 붙는 달은 그 달만 추가로 읽는다 (v98).
  const [calMonthCount, setCalMonthCount] = useState(1);
  const [calVisible, setCalVisible] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const facilityScrollRef = useRef<HTMLDivElement | null>(null);
  const pendingCalScrollRef = useRef<{ date: string; until: number } | null>(null);
  const calAppendLockRef = useRef(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<FacilityCategory>('기타');
  const [newKind, setNewKind] = useState<FacilityKind>('추가');
  const [newText, setNewText] = useState('');
  const [newAsTemplate, setNewAsTemplate] = useState(false);
  const [newCompanyWaiting, setNewCompanyWaiting] = useState(false);
  const [newPrivate, setNewPrivate] = useState(false);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [calAddPrivate, setCalAddPrivate] = useState(false);
  const [privateCards, setPrivateCards] = useState<FacilityCard[]>([]);
  const [waitingCards, setWaitingCards] = useState<FacilityCard[]>([]);
  const [trashCards, setTrashCards] = useState<FacilityCard[]>([]);
  // 휴지통은 열어볼 때만 읽는다. 시설관리를 열 때마다 휴지통 카드까지 읽지 않는다 (v98).
  const [trashOpened, setTrashOpened] = useState(false);
  const [trashLoaded, setTrashLoaded] = useState(false);
  const [showUnregistered, setShowUnregistered] = useState(false);
  const suppressChipClickRef = useRef(0);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [moveModeCard, setMoveModeCard] = useState<FacilityCard | null>(null);
  const [newCycle, setNewCycle] = useState<FacilityCycle>('weekly');
  const [showTemplates, setShowTemplates] = useState(false);
  // 오늘 업무 카드 추가는 하단 고정 버튼을 눌렀을 때만 팝업으로 연다 (v106M2 팝업, v107M2 하단 이동)
  const [addCardOpen, setAddCardOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<FacilityCard[] | null>(null);
  const [searchFrom, setSearchFrom] = useState('');
  const [searchTo, setSearchTo] = useState('');
  const [editCard, setEditCard] = useState<FacilityCard | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editCategory, setEditCategory] = useState<FacilityCategory>('기타');
  const [editKind, setEditKind] = useState<FacilityKind>('추가');
  const [editPrivate, setEditPrivate] = useState(false);
  const [templates, setTemplates] = useState<FacilityTemplate[]>([]);
  const [busy, setBusy] = useState(false);
  const seededRef = useRef(false);
  const [seedDone, setSeedDone] = useState(false);
  const [gunchimLeaves, setGunchimLeaves] = useState<Record<string, DutyLeave[]>>({});
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const leaves = useMemo(
    () => mergeFacilityLeaves(gunchimLeaves, leaveRecords),
    [gunchimLeaves, leaveRecords],
  );
  // 연차 추가/수정 팝업 (v104M2). leaveEdit이 있으면 수정, 없으면 추가.
  const [leaveModal, setLeaveModal] = useState<{ date: string; edit: FacilityLeave | null } | null>(null);
  const [leaveWho, setLeaveWho] = useState(LEAVE_PEOPLE[0]);
  const [leaveNote, setLeaveNote] = useState('연차');
  const [leaveDate, setLeaveDate] = useState(todayKey());
  const openLeaveAdd = (date: string) => {
    setLeaveWho(LEAVE_PEOPLE[0]); setLeaveNote('연차'); setLeaveDate(date);
    setLeaveModal({ date, edit: null });
  };
  const openLeaveEdit = (leave: FacilityLeave) => {
    setLeaveWho(leave.who); setLeaveNote(leave.note || '연차'); setLeaveDate(leave.date);
    setLeaveModal({ date: leave.date, edit: leave });
  };
  // 당직 교체 기록 (v106M2): 날짜별 교체 당직자만 따로 읽는다.
  const [dutyRecords, setDutyRecords] = useState<DutyRecord[]>([]);
  const dutyOverrides = useMemo(() => dutyOverrideMap(dutyRecords), [dutyRecords]);
  const dutyName = (date: string) => dutyNameFor(date, dutyOverrides);
  const [dutyModalDate, setDutyModalDate] = useState<string | null>(null);
  const [dutyWho, setDutyWho] = useState('');
  // 달력 카드는 달별로 나눠 보관한다. 이미 읽은 달은 범위가 넓어져도 다시 읽지 않는다 (v98).
  const [calCardsByMonth, setCalCardsByMonth] = useState<Record<string, FacilityCard[]>>({});
  const monthCards = useMemo(
    () => mergeCardsById(Object.values(calCardsByMonth)),
    [calCardsByMonth],
  );
  const [showWeekend, setShowWeekend] = useState<boolean>(() => { const v = localStorage.getItem('facility-show-weekend-v69'); return v === null ? window.innerWidth >= 640 : v === '1'; });
  const [privateOnly, setPrivateOnly] = useState(false);
  const [cardMenu, setCardMenu] = useState<{ card: FacilityCard; x: number; y: number } | null>(null);
  const longPressRef = useRef<{ timer: number; x: number; y: number } | null>(null);
  const suppressCardClickRef = useRef(0);
  const [modalCard, setModalCard] = useState<FacilityCard | null>(null);
  const [modalWaterDate, setModalWaterDate] = useState<string | null>(null);
  const [dayListDate, setDayListDate] = useState<string | null>(null);
  const [calAddDate, setCalAddDate] = useState<string | null>(null);
  const [calAddTitle, setCalAddTitle] = useState('');
  const [calAddCategory, setCalAddCategory] = useState<FacilityCategory>('기타');
  const [calAddKind, setCalAddKind] = useState<FacilityKind>('추가');
  const [calAddText, setCalAddText] = useState('');
  const [calAddFiles, setCalAddFiles] = useState<File[]>([]);
  useEffect(() => { localStorage.setItem('facility-show-weekend-v69', showWeekend ? '1' : '0'); }, [showWeekend]);
  const closeModal = () => { setModalCard(null); setModalWaterDate(null); setDayListDate(null); setCalAddDate(null); setCalAddFiles([]); setEditCard(null); setLeaveModal(null); setAddCardOpen(false); setDutyModalDate(null); };
  const openEditCard = (card: FacilityCard) => { setEditCard(card); setEditTitle(card.title); setEditDate(card.date); setEditCategory(card.category ?? '기타'); setEditKind(card.kind ?? '기타'); setEditPrivate(card.isPrivate === true); };
  const saveEditCard = async () => {
    if (!editCard || !editTitle.trim() || !parseDateKey(editDate) || busy) return;
    const title = editTitle.trim();
    const patch = { title, date: editDate, category: editCategory, kind: editKind };
    const folder = editCard.folderId ? nodes.find((n) => n.id === editCard.folderId && n.type === 'folder' && !n.isTrashed) : undefined;
    const parentFolder = folder ? nodes.find((n) => n.id === folder.parentId && n.type === 'folder' && !n.isTrashed) : undefined;
    const grandParentFolder = parentFolder ? nodes.find((n) => n.id === parentFolder.parentId && n.type === 'folder' && !n.isTrashed) : undefined;
    const dailyFolder = findDailyWorkFolder(nodes);
    const isWorkPhotoFolder = !!folder && (
      (!!dailyFolder && grandParentFolder?.id === dailyFolder.id)
      || (isWorkFolderForDate(folder.name, editCard.date)
        && normalizeCardTitleKey(cardTitleFromFolder(folder.name, editCard.date)) === normalizeCardTitleKey(editCard.title))
    );
    let renamedFolder = false;
    let oldFolderName = '';
    let oldFolderParentId = '';
    setBusy(true);
    try {
      if (folder && isWorkPhotoFolder && (title !== editCard.title || editDate !== editCard.date)) {
        const desiredName = buildWorkFolderTitleForDateKey(title, editDate);
        let desiredParentId = folder.parentId;
        if (editDate !== editCard.date) {
          // 날짜가 바뀌면 새 날짜의 월 폴더 아래로 폴더도 함께 옮긴다.
          const dateObj = parseDateKey(editDate) ?? new Date();
          let dailyFolderId = dailyFolder?.id ?? null;
          if (!dailyFolderId) {
            dailyFolderId = await createFolder(workspaceId, 'root', DAILY_WORK_FOLDER_DEFAULT, user, { getOrCreate: true });
          }
          desiredParentId = findMonthFolder(nodes, dailyFolderId, dateObj)?.id
            ?? await createFolder(workspaceId, dailyFolderId, monthFolderDefaultName(dateObj), user, { getOrCreate: true });
        }
        if (folder.name !== desiredName || folder.parentId !== desiredParentId) {
          oldFolderName = folder.name;
          oldFolderParentId = folder.parentId;
          await updateNasNodeMeta(workspaceId, folder.id, { name: desiredName, parentId: desiredParentId }, user);
          renamedFolder = true;
        }
      }
      const saved = await patchCard(editCard, patch);
      if (!saved) {
        if (renamedFolder && folder) {
          try {
            await updateNasNodeMeta(workspaceId, folder.id, { name: oldFolderName, parentId: oldFolderParentId }, user);
          } catch { /* 카드 저장 실패 안내를 우선한다 */ }
        }
        return;
      }
      if (modalCard?.id === editCard.id) setModalCard({ ...modalCard, ...patch });
      setEditCard(null);
      // 작성 후 개인 카드 체크 변경 (v104M2): 본인 카드만 가능
      if (editPrivate !== (editCard.isPrivate === true)) {
        await togglePrivateCard({ ...editCard, ...patch }, true);
        return;
      }
      onToast(renamedFolder ? '카드 제목과 연결 폴더 이름을 함께 수정했습니다.' : '카드를 수정했습니다.');
    } catch (err) {
      console.error('saveEditCard folder rename failed', err);
      onToast('연결 폴더 이름을 바꾸지 못해 카드 수정도 중단했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setCardMenu(null); closeModal(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // 검침 앱 휴가 읽기 연동 (원본은 읽기 전용, NAS 수정은 연차 기록으로 덮는다 v104M2)
  useEffect(() => {
    let alive = true;
    fetch(GUNCHIM_DUTY_LEAVES_URL).then((r) => (r.ok ? r.json() : null)).then((data) => {
      if (!alive || !data || typeof data !== 'object') return;
      const map: Record<string, DutyLeave[]> = {};
      for (const [ymd, val] of Object.entries(data as Record<string, { items?: unknown }>)) {
        if (Array.isArray(val?.items)) {
          map[ymd] = val.items.filter((it): it is DutyLeave =>
            !!it && typeof it === 'object' && typeof (it as DutyLeave).who === 'string')
            .map((it) => ({ who: it.who, note: typeof it.note === 'string' ? it.note : '' }));
        }
      }
      setGunchimLeaves(map);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  // 달력 카드: 달별로 나눠 구독한다 (v98).
  // 처음엔 이번 달만 읽고, 스크롤로 다음 달이 붙거나 이전 달로 넘기면
  // 그 달만 새로 구독한다. 이미 구독한 달은 범위가 넓어져도 다시 읽지 않는다.
  const calSubsRef = useRef<Map<string, () => void>>(new Map());
  const calWorkspaceRef = useRef(workspaceId);
  useEffect(() => {
    if (calWorkspaceRef.current !== workspaceId) {
      calWorkspaceRef.current = workspaceId;
      calSubsRef.current.forEach((unsub) => unsub());
      calSubsRef.current.clear();
      setCalCardsByMonth({});
    }
    if (tab !== 'calendar') return;
    for (const monthKey of calendarMonthKeys(calCursor.year, calCursor.month, calMonthCount)) {
      if (calSubsRef.current.has(monthKey)) continue;
      // 월 경계 빈칸 없이 이웃 달 날짜까지 이어 붙이므로 조회 범위도 앞뒤로 넓힌다 (v90)
      const { start, endExclusive } = facilityMonthQueryRange(monthKey);
      const q = query(collection(db, 'workspaces', workspaceId, 'facilityCards'),
        where('date', '>=', start), where('date', '<', endExclusive), limit(1000));
      const unsub = onSnapshot(q, (snap) => {
        const list: FacilityCard[] = [];
        snap.forEach((d) => { const c = parseCard(d.id, d.data()); if (c && !c.trashedAt) list.push(c); });
        setCalCardsByMonth((prev) => ({ ...prev, [monthKey]: list }));
      }, () => undefined);
      calSubsRef.current.set(monthKey, unsub);
    }
    // 너무 많은 달을 붙잡지 않게, 화면 밖 오래된 달 구독은 정리한다.
    // 다시 그 달로 가면 그 달만 다시 읽는다.
    if (calSubsRef.current.size > 24) {
      const wanted = new Set(calendarMonthKeys(calCursor.year, calCursor.month, calMonthCount));
      for (const [monthKey, unsub] of [...calSubsRef.current]) {
        if (calSubsRef.current.size <= 24) break;
        if (wanted.has(monthKey)) continue;
        unsub();
        calSubsRef.current.delete(monthKey);
        setCalCardsByMonth((prev) => {
          const next = { ...prev };
          delete next[monthKey];
          return next;
        });
      }
    }
  }, [tab, calCursor, calMonthCount, workspaceId]);
  useEffect(() => () => {
    calSubsRef.current.forEach((unsub) => unsub());
    calSubsRef.current.clear();
  }, []);
  // 달력에서 특정 날짜가 속한 주로 스크롤 (토·일 숨김이면 같은 주 평일로)
  const scrollToCalDate = (date: string, behavior: ScrollBehavior = 'auto') => {
    const box = facilityScrollRef.current;
    if (!box) return;
    let target = date;
    if (!showWeekend) {
      const dow = (parseDateKey(date) ?? new Date()).getDay();
      if (dow === 0) target = addDaysKey(date, 1);
      else if (dow === 6) target = addDaysKey(date, -1);
    }
    const cell = box.querySelector<HTMLElement>(`[data-cal-date="${target}"]`)
      ?? box.querySelector<HTMLElement>(`[data-cal-date="${date.slice(0, 7)}-01"]`);
    if (!cell) return;
    // 모바일에서는 달력 상단 바가 두 줄로 접혀 고정 메뉴가 더 높아진다.
    // 고정된 상단 메뉴·달력 바의 실제 높이를 재서, 날짜 줄이 그 아래에
    // 잘리지 않고 보이도록 스크롤 위치를 직접 맞춘다 (v95).
    const boxRect = box.getBoundingClientRect();
    const stickyBottom = ['[data-facility-header]', '[data-calendar-toolbar]']
      .map((sel) => box.querySelector<HTMLElement>(sel)?.getBoundingClientRect().bottom ?? boxRect.top)
      .reduce((max, bottom) => Math.max(max, bottom - boxRect.top), 0);
    const top = box.scrollTop + cell.getBoundingClientRect().top - boxRect.top - stickyBottom - 6;
    box.scrollTo({ top: Math.max(0, top), behavior });
  };
  const requestCalScroll = (date: string) => {
    pendingCalScrollRef.current = { date, until: Date.now() + 1500 };
  };
  const prevTabRef = useRef(tab);
  useEffect(() => {
    const prev = prevTabRef.current;
    prevTabRef.current = tab;
    if (tab === 'calendar' && prev !== 'calendar') enterCalendar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  const enterCalendar = () => {
    const now = new Date();
    const cur = { year: now.getFullYear(), month: now.getMonth() };
    setCalCursor(cur); setCalVisible(cur); setCalMonthCount(1);
    setSelected(todayKey());
    requestCalScroll(todayKey());
    setTab('calendar');
  };
  const goCalDate = (date: string) => {
    const d = parseDateKey(date) ?? new Date();
    const cur = { year: d.getFullYear(), month: d.getMonth() };
    setSelected(date);
    const startIdx = calCursor.year * 12 + calCursor.month;
    const targetIdx = cur.year * 12 + cur.month;
    if (targetIdx < startIdx || targetIdx >= startIdx + calMonthCount) {
      setCalCursor(cur); setCalMonthCount(1);
    }
    setCalVisible(cur);
    requestCalScroll(date);
    scrollToCalDate(date, 'smooth');
  };
  const goTodayCalendar = () => goCalDate(todayKey());
  const goTomorrowCalendar = () => goCalDate(addDaysKey(todayKey(), 1));
  const jumpCalMonth = (delta: number) => {
    const d = new Date(calVisible.year, calVisible.month + delta, 1);
    const target = { year: d.getFullYear(), month: d.getMonth() };
    setCalCursor(target); setCalVisible(target); setCalMonthCount(1);
    requestCalScroll(`${target.year}-${String(target.month + 1).padStart(2, '0')}-01`);
  };
  // 달력 진입·오늘 이동: 카드가 늦게 불러와져 칸 높이가 바뀌어도 이번 주에 머물게
  // 짧은 시간 동안 다시 맞춘다.
  useEffect(() => {
    if (tab !== 'calendar') return;
    const pending = pendingCalScrollRef.current;
    if (!pending || Date.now() > pending.until) return;
    const raf = requestAnimationFrame(() => scrollToCalDate(pending.date));
    const t1 = window.setTimeout(() => scrollToCalDate(pending.date), 400);
    const t2 = window.setTimeout(() => scrollToCalDate(pending.date), 1000);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(t1); window.clearTimeout(t2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, calCursor, calMonthCount, monthCards, showWeekend]);
  useEffect(() => { calAppendLockRef.current = false; }, [calMonthCount]);
  const onFacilityScroll = () => {
    if (tab !== 'calendar') return;
    const box = facilityScrollRef.current;
    if (!box) return;
    // 연속 달력(v90): 매월 1일 칸이 상단 기준선을 지나면 그 달로 표시를 바꾼다
    const firstCells = box.querySelectorAll<HTMLElement>('[data-cal-date$="-01"]');
    let visible: { year: number; month: number } | null = null;
    firstCells.forEach((sec) => {
      if (sec.getBoundingClientRect().top <= box.getBoundingClientRect().top + 170) {
        const [y, m] = (sec.getAttribute('data-cal-date') ?? '').split('-').map(Number);
        if (y && m) visible = { year: y, month: m - 1 };
      }
    });
    if (visible) {
      const v = visible as { year: number; month: number };
      setCalVisible((prev) => (prev.year === v.year && prev.month === v.month ? prev : v));
    }
    // 아래로 스크롤하면 다음 달을 이어 붙인다
    const remaining = box.scrollHeight - box.scrollTop - box.clientHeight;
    if (remaining < 900 && calMonthCount < 18 && !calAppendLockRef.current
      && !(pendingCalScrollRef.current && Date.now() < pendingCalScrollRef.current.until)) {
      calAppendLockRef.current = true;
      setCalMonthCount((n) => Math.min(18, n + 1));
    }
  };
  // 월 경계 빈칸 없이 날짜가 연속으로 이어지는 달력 셀 (v90)
  const calCells = continuousCalendarCells(calCursor.year, calCursor.month, calMonthCount, showWeekend);
  const calCardsByDate = useMemo(() => {
    const map = new Map<string, FacilityCard[]>();
    const source = privateOnly ? privateCards : [...monthCards, ...privateCards];
    for (const c of source) {
      if (c.trashedAt) continue;
      const list = map.get(c.date);
      if (list) list.push(c); else map.set(c.date, [c]);
    }
    map.forEach((list, key) => map.set(key, sortCards(list)));
    return map;
  }, [monthCards, privateCards, privateOnly]);
  const autoRef = useRef<Set<string>>(new Set());

  const duty = dutyForDate(selected, settings);
  const isToday = selected === todayKey();
  const dateObj = parseDateKey(selected) ?? new Date();

  useEffect(() => {
    const ref = doc(db, 'workspaces', workspaceId, 'facilitySettings', 'main');
    return onSnapshot(ref, (snap) => {
      setSettings(normalizeSettings(snap.exists() ? snap.data() : null));
      setSettingsLoaded(true);
    }, () => setSettingsLoaded(true));
  }, [workspaceId]);

  // 선택 날짜가 속한 주(월~일) 카드만 구독한다 (v98).
  // 오늘 업무 카드와 주간 목표 게이지가 이 한 번의 조회를 나눠 쓰고,
  // 같은 주 안에서 날짜를 옮길 때는 다시 읽지 않는다.
  const selectedWeekStart = mondayOf(selected);
  useEffect(() => {
    const weekStart = selectedWeekStart;
    const q = query(
      collection(db, 'workspaces', workspaceId, 'facilityCards'),
      where('date', '>=', weekStart),
      where('date', '<=', addDaysKey(weekStart, 6)),
      limit(500),
    );
    return onSnapshot(q, (snap) => {
      const next: FacilityCard[] = [];
      snap.forEach((d) => { const c = parseCard(d.id, d.data()); if (c) next.push(c); });
      setWeekCards(next);
      setLoadedWeekStart(weekStart);
      setLoadError(false);
    }, () => { setLoadedWeekStart(weekStart); setLoadError(true); });
  }, [workspaceId, selectedWeekStart]);
  const loaded = loadedWeekStart === selectedWeekStart;
  const stored = useMemo(
    () => weekCards.filter((c) => c.date === selected),
    [weekCards, selected],
  );

  useEffect(() => onSnapshot(
    query(collection(db, 'workspaces', workspaceId, 'facilityTemplates'), limit(300)),
    (snap) => {
      const next: FacilityTemplate[] = [];
      snap.forEach((d) => { const t = parseTemplate(d.id, d.data()); if (t) next.push(t); });
      setTemplates(next.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'ko')));
    }, () => undefined), [workspaceId]);

  // NAS 연차 기록 구독 (v104M2): 연차 기록만 읽는다.
  useEffect(() => onSnapshot(
    query(collection(db, 'workspaces', workspaceId, 'facilityCards'),
      where('templateId', '==', LEAVE_RECORD_TEMPLATE_ID), limit(1000)),
    (snap) => {
      const next: LeaveRecord[] = [];
      snap.forEach((d) => {
        const data = d.data();
        if (typeof data.date === 'string' && typeof data.title === 'string') {
          next.push({
            id: d.id, date: data.date, who: data.title,
            note: typeof data.text === 'string' ? data.text : '',
            trashedAt: typeof data.trashedAt === 'string' ? data.trashedAt : '',
          });
        }
      });
      setLeaveRecords(next);
    }, () => undefined), [workspaceId]);

  // NAS 당직 교체 기록 구독 (v106M2): 교체 기록만 읽는다.
  useEffect(() => onSnapshot(
    query(collection(db, 'workspaces', workspaceId, 'facilityCards'),
      where('templateId', '==', DUTY_RECORD_TEMPLATE_ID), limit(1000)),
    (snap) => {
      const next: DutyRecord[] = [];
      snap.forEach((d) => {
        const data = d.data();
        if (typeof data.date === 'string' && typeof data.title === 'string') {
          next.push({ id: d.id, date: data.date, who: data.title });
        }
      });
      setDutyRecords(next);
    }, () => undefined), [workspaceId]);

  // 휴지통 메뉴를 열 때만 휴지통 카드를 읽는다 (v98·v106M2)
  useEffect(() => { if (tab === 'trash') setTrashOpened(true); }, [tab]);

  // 회사 올리기 대기 목록: 날짜와 상관없이 항상 보이게 구독
  useEffect(() => onSnapshot(
    query(collection(db, 'workspaces', workspaceId, 'facilityCards'),
      where('companyStatus', '==', 'waiting'), limit(200)),
    (snap) => {
      const next: FacilityCard[] = [];
      snap.forEach((d) => { const c = parseCard(d.id, d.data()); if (c && !c.trashedAt) next.push(c); });
      setWaitingCards(next.sort((a, b) => a.date.localeCompare(b.date)));
    }, () => undefined), [workspaceId]);

  // 휴지통 카드 (공유): 삭제한 카드는 지우지 않고 trashedAt만 채운다.
  // 휴지통을 처음 열어볼 때만 구독한다 (v98). 개수 표시는 읽은 뒤에만 나온다.
  useEffect(() => { setTrashCards([]); setTrashLoaded(false); }, [workspaceId]);
  useEffect(() => {
    if (!trashOpened) return;
    return onSnapshot(
      query(collection(db, 'workspaces', workspaceId, 'facilityCards'),
        where('trashedAt', '>', ''), limit(500)),
      (snap) => {
        const next: FacilityCard[] = [];
        // 주간보고 삭제 기록(weekly-deleted-*)은 재생성 방지용이라 휴지통에 보여주지 않는다 (v101M2)
        snap.forEach((d) => { const c = parseCard(d.id, d.data()); if (c?.trashedAt && !isDeletedRecordId(c.id)) next.push(c); });
        setTrashCards(next.sort((a, b) => (b.trashedAt ?? '').localeCompare(a.trashedAt ?? '')));
        setTrashLoaded(true);
      }, () => setTrashLoaded(true));
  }, [workspaceId, trashOpened]);

  // 개인 카드: 본인 것만 구독 (규칙에서도 본인만 읽기 가능)
  const privateErrorShownRef = useRef(false);
  useEffect(() => onSnapshot(
    query(collection(db, 'workspaces', workspaceId, 'facilityPrivateCards'),
      where('ownerUid', '==', user.uid), limit(1000)),
    (snap) => {
      const next: FacilityCard[] = [];
      snap.forEach((d) => { const c = parseCard(d.id, d.data(), true); if (c) next.push(c); });
      setPrivateCards(next);
    }, () => {
      if (!privateErrorShownRef.current) {
        privateErrorShownRef.current = true;
        onToast('개인 카드를 불러오지 못했습니다. 새로고침해 보세요.', 'error');
      }
    }), [workspaceId, user.uid, onToast]);

  // 노션 템플릿 추정 주기 반영(v71)은 끝났다. 기기마다 따로 도는
  // 마이그레이션을 남겨두면, 다른 기기에서 처음 열 때 사용자가 꺼둔
  // 템플릿을 다시 켜 버릴 수 있어 제거했다 (v103M2).

  // 노션 시드: 없는 문서만 넣는다 (결정적 ID, 사용자 수정 덮지 않음)
  useEffect(() => {
    if (!canEdit || seededRef.current) return;
    if (localStorage.getItem(`facility-seed-v62-${workspaceId}`)) { setSeedDone(true); return; }
    seededRef.current = true;
    void (async () => {
      try {
        // 이미 시드가 들어간 워크스페이스면 문서 몇 개만 확인하고 끝낸다 (v98).
        // 새 기기·새 브라우저에서 카드 2,113개를 전부 읽어 시드 여부를
        // 확인하던 것을 막는다. 옛 정리 작업(v72·v73)도 이미 끝난 것으로 본다.
        const probes = await Promise.all([
          getDoc(doc(db, 'workspaces', workspaceId, 'facilityCards', FACILITY_SEED.cards[0].id)),
          getDoc(doc(db, 'workspaces', workspaceId, 'facilityTemplates', FACILITY_SEED.templates[0].id)),
          getDoc(doc(db, 'workspaces', workspaceId, 'facilityExpenses', FACILITY_EXPENSE_SEED[0].id)),
        ]);
        if (probes.some((snap) => snap.exists())) {
          localStorage.setItem(`facility-seed-v62-${workspaceId}`, '1');
          localStorage.setItem(`facility-cleanup-v72-${workspaceId}`, '1');
          localStorage.setItem(`facility-kind-v73-${workspaceId}`, '1');
          setSeedDone(true);
          return;
        }
        const existingCards = new Set((await getDocs(collection(db, 'workspaces', workspaceId, 'facilityCards'))).docs.map((d) => d.id));
        const existingTemplates = new Set((await getDocs(collection(db, 'workspaces', workspaceId, 'facilityTemplates'))).docs.map((d) => d.id));
        const existingWater = new Set((await getDocs(collection(db, 'workspaces', workspaceId, 'facilityWater'))).docs.map((d) => d.id));
        const existingExpenses = new Set((await getDocs(collection(db, 'workspaces', workspaceId, 'facilityExpenses'))).docs.map((d) => d.id));
        for (const c of FACILITY_SEED.cards) {
          const ref = doc(db, 'workspaces', workspaceId, 'facilityCards', c.id);
          if (!existingCards.has(c.id)) {
            await setDoc(ref, {
              date: c.date, title: c.title, folderId: '', text: c.text, done: c.done,
              order: c.order, source: 'notion', category: c.category, kind: c.kind,
              notionId: c.notionId, templateId: '',
              createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
              createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
            });
          }
        }
        for (const t of FACILITY_SEED.templates) {
          const ref = doc(db, 'workspaces', workspaceId, 'facilityTemplates', t.id);
          if (!existingTemplates.has(t.id)) {
            await setDoc(ref, {
              title: t.title, text: t.text, category: t.category, kind: t.kind,
              cycle: NOTION_TEMPLATE_CYCLES[t.notionId]?.cycle ?? t.cycle,
              cycleDay: NOTION_TEMPLATE_CYCLES[t.notionId]?.cycleDay ?? t.cycleDay,
              cycleBaseDate: NOTION_TEMPLATE_CYCLES[t.notionId]?.cycleBaseDate ?? '',
              enabled: NOTION_TEMPLATE_CYCLES[t.notionId] ? true : t.enabled, order: t.order,
              notionId: t.notionId,
              createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
              createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
            });
          }
        }
        for (const w of FACILITY_SEED.water) {
          const ref = doc(db, 'workspaces', workspaceId, 'facilityWater', w.id);
          if (!existingWater.has(w.id)) {
            await setDoc(ref, {
              date: w.date, qty: w.qty, note: w.note, notionId: w.notionId,
              createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
              createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
            });
          }
        }
        for (const e of FACILITY_EXPENSE_SEED) {
          if (!existingExpenses.has(e.id)) {
            await setDoc(doc(db, 'workspaces', workspaceId, 'facilityExpenses', e.id), {
              date: e.date, vendor: e.vendor, item: e.item, purpose: e.purpose,
              amount: e.amount, category: e.category, note: e.note,
              source: 'notion', notionId: e.notionId,
              createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
              createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
            });
          }
        }
        localStorage.setItem(`facility-seed-v62-${workspaceId}`, '1');
        setSeedDone(true);
      } catch { seededRef.current = false; }
    })();
  }, [canEdit, workspaceId, nickname]);


  // v72 정리: 같은 날짜·제목 중복 카드를 사진/파일 있는 쪽으로 합치고,
  // 노션에서 가져온 카드·템플릿의 잘못 뭉개진 분류를 바로잡는다 (한 번만).
  const cleanupRef = useRef(false);
  useEffect(() => {
    if (!canEdit || !seedDone || nodes.length === 0 || cleanupRef.current) return;
    if (localStorage.getItem(`facility-cleanup-v72-${workspaceId}`)) return;
    cleanupRef.current = true;
    void (async () => {
      try {
        const [cardSnap, templateSnap] = await Promise.all([
          getDocs(collection(db, 'workspaces', workspaceId, 'facilityCards')),
          getDocs(collection(db, 'workspaces', workspaceId, 'facilityTemplates')),
        ]);
        const allCards: FacilityCard[] = [];
        cardSnap.forEach((d) => { const c = parseCard(d.id, d.data()); if (c && !c.trashedAt) allCards.push(c); });
        const children = new Map<string, NasNode[]>();
        for (const n of nodes) {
          if (n.isTrashed) continue;
          children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
        }
        const folderFileCounts: Record<string, { files: number; photos: number }> = {};
        const countFolder = (folderId: string) => {
          if (folderFileCounts[folderId]) return folderFileCounts[folderId];
          let files = 0; let photos = 0;
          const stack = [...(children.get(folderId) ?? [])];
          while (stack.length) {
            const node = stack.pop()!;
            if (node.type === 'folder') stack.push(...(children.get(node.id) ?? []));
            else { files += 1; if ((node.mimeType ?? '').startsWith('image/')) photos += 1; }
          }
          folderFileCounts[folderId] = { files, photos };
          return folderFileCounts[folderId];
        };
        for (const c of allCards) if (c.folderId) countFolder(c.folderId);
        const plan = planDuplicateCardCleanup(allCards, folderFileCounts);
        const deleted = new Set(plan.deleteIds);
        const updated = new Set(plan.updates.map((u) => u.id));
        type Write = { ref: ReturnType<typeof doc>; data?: Record<string, unknown> };
        const writes: Write[] = [];
        const stamp = { updatedBy: nickname || '팀원', updatedAt: serverTimestamp() };
        for (const u of plan.updates) {
          writes.push({ ref: doc(db, 'workspaces', workspaceId, 'facilityCards', u.id), data: { ...u.patch, ...stamp } });
        }
        for (const c of allCards) {
          if (deleted.has(c.id) || updated.has(c.id) || !c.notionId) continue;
          const next = inferFacilityClassification(c.title, c.category ?? '기타', c.kind ?? '기타');
          if (next.category !== c.category || next.kind !== c.kind) {
            writes.push({ ref: doc(db, 'workspaces', workspaceId, 'facilityCards', c.id), data: { ...next, ...stamp } });
          }
        }
        templateSnap.forEach((d) => {
          const t = parseTemplate(d.id, d.data());
          if (!t?.notionId) return;
          const next = inferFacilityClassification(t.title, t.category, t.kind);
          if (next.category !== t.category || next.kind !== t.kind) {
            writes.push({ ref: doc(db, 'workspaces', workspaceId, 'facilityTemplates', t.id), data: { ...next, ...stamp } });
          }
        });
        for (const id of plan.deleteIds) {
          writes.push({ ref: doc(db, 'workspaces', workspaceId, 'facilityCards', id) });
        }
        for (let i = 0; i < writes.length; i += 400) {
          const batch = writeBatch(db);
          for (const w of writes.slice(i, i + 400)) {
            if (w.data) batch.update(w.ref, w.data);
            else batch.delete(w.ref);
          }
          await batch.commit();
        }
        localStorage.setItem(`facility-cleanup-v72-${workspaceId}`, '1');
        if (plan.deleteIds.length > 0) {
          onToast(`중복 업무 카드 ${plan.deleteIds.length}개를 정리했습니다. 사진·파일 있는 카드는 남겼습니다.`);
        }
      } catch { cleanupRef.current = false; }
    })();
  }, [canEdit, seedDone, nodes, workspaceId, nickname, onToast]);

  // v73: 일일 작업이 아닌 일반 작업(기타)을 '추가'로 표시 (한 번만, 휴가류 제외)
  const kindMigratedRef = useRef(false);
  useEffect(() => {
    if (!canEdit || !seedDone || kindMigratedRef.current) return;
    if (localStorage.getItem(`facility-kind-v73-${workspaceId}`)) return;
    kindMigratedRef.current = true;
    void (async () => {
      try {
        const [cardSnap, templateSnap] = await Promise.all([
          getDocs(collection(db, 'workspaces', workspaceId, 'facilityCards')),
          getDocs(collection(db, 'workspaces', workspaceId, 'facilityTemplates')),
        ]);
        type Write = { ref: ReturnType<typeof doc>; data: Record<string, unknown> };
        const writes: Write[] = [];
        const stamp = { updatedBy: nickname || '팀원', updatedAt: serverTimestamp() };
        cardSnap.forEach((d) => {
          const c = parseCard(d.id, d.data());
          if (!c || c.trashedAt || c.kind !== '기타' || /휴가|반차|공가/.test(c.title)) return;
          const next = inferFacilityClassification(c.title, c.category ?? '기타', '기타');
          writes.push({ ref: doc(db, 'workspaces', workspaceId, 'facilityCards', c.id), data: { kind: next.kind, ...stamp } });
        });
        templateSnap.forEach((d) => {
          const t = parseTemplate(d.id, d.data());
          if (!t || t.trashedAt || t.kind !== '기타' || /휴가|반차|공가/.test(t.title)) return;
          const next = inferFacilityClassification(t.title, t.category, '기타');
          writes.push({ ref: doc(db, 'workspaces', workspaceId, 'facilityTemplates', t.id), data: { kind: next.kind, ...stamp } });
        });
        for (let i = 0; i < writes.length; i += 400) {
          const batch = writeBatch(db);
          for (const w of writes.slice(i, i + 400)) batch.update(w.ref, w.data);
          await batch.commit();
        }
        localStorage.setItem(`facility-kind-v73-${workspaceId}`, '1');
      } catch { kindMigratedRef.current = false; }
    })();
  }, [canEdit, seedDone, workspaceId, nickname]);

  // 템플릿 자동화: 켜진 템플릿 카드를 오늘부터 2주 뒤까지 미리 만든다 (v101M2).
  // 꺼진 템플릿은 만들지 않고, 지운 카드는 휴지통·삭제 기록으로 막아 다시 만들지 않는다.
  // 같은 템플릿 상태에서는 하루 한 번만 범위를 읽어 읽기 한도를 아낀다.
  const templatePrecreateRef = useRef('');
  useEffect(() => {
    if (!canEdit || !settingsLoaded || templates.length === 0) return;
    const today = todayKey();
    const extraDate = selected > addDaysKey(today, TEMPLATE_PRECREATE_DAYS) ? selected : '';
    const signature = [
      workspaceId, today, extraDate,
      ...templates.map((t) => [t.id, t.title, t.text, t.category, t.kind, t.cycle, t.cycleDay,
        t.cycleBaseDate ?? '', t.enabled ? '1' : '0', t.trashedAt ?? '', t.order].join(':')),
    ].join('|');
    if (templatePrecreateRef.current === signature) return;
    templatePrecreateRef.current = signature;
    void (async () => {
      const col = collection(db, 'workspaces', workspaceId, 'facilityCards');
      const existing: FacilityCard[] = [];
      const rangeSnap = await getDocs(query(col,
        where('date', '>=', today), where('date', '<=', addDaysKey(today, TEMPLATE_PRECREATE_DAYS)),
        limit(1000)));
      rangeSnap.forEach((d) => { const c = parseCard(d.id, d.data()); if (c) existing.push(c); });
      if (extraDate) {
        const extraSnap = await getDocs(query(col, where('date', '==', extraDate), limit(200)));
        extraSnap.forEach((d) => { const c = parseCard(d.id, d.data()); if (c) existing.push(c); });
      }
      // 꺼진 템플릿이 끄기 전에 미리 만들어 둔 오늘 이후 카드는 휴지통으로
      // 보낸다 (v103M2). 끈 뒤에도 2주치가 남아 있던 문제의 정리다.
      // 켜진 템플릿이라도 주기가 바뀌어 이제 안 맞는 미래 카드는 함께 정리한다.
      const trashById = new Map<string, FacilityCard>();
      for (const c of disabledTemplateCardsToTrash(existing, templates, today)) trashById.set(c.id, c);
      for (const t of templates) {
        if (t.trashedAt || !t.enabled || t.cycle === 'none') continue;
        for (const c of futureTemplateCardsToTrash(existing, t, today,
          (date) => renderTemplate(t.text, date, dutyForDate(date, settings)))) {
          trashById.set(c.id, c);
        }
      }
      for (const c of trashById.values()) {
        try {
          await updateDoc(doc(col, c.id), {
            trashedAt: new Date().toISOString(), trashedBy: (nickname || '팀원').slice(0, 50),
            updatedBy: (nickname || '팀원').slice(0, 50), updatedAt: serverTimestamp(),
          });
        } catch { /* 정리 실패한 카드는 다음에 열 때 다시 시도한다 */ }
      }
      if (trashById.size > 0) {
        onToast(`꺼진 템플릿의 미리 만든 카드 ${trashById.size}개를 휴지통으로 보냈습니다.`);
      }
      const plan = planTemplatePrecreate(templates, existing, today, extraDate || undefined);
      for (const item of plan) {
        if (autoRef.current.has(item.id)) continue;
        autoRef.current.add(item.id);
        try {
          const ref = doc(col, item.id);
          if ((await getDoc(ref)).exists()) continue;
          await setDoc(ref, {
            date: item.date, title: item.template.title, folderId: '',
            text: renderTemplate(item.template.text, item.date, dutyForDate(item.date, settings)),
            done: false, order: item.template.order,
            source: 'template', category: item.template.category, kind: item.template.kind,
            notionId: '', templateId: item.template.id,
            companyStatus: '', materialDone: false, paymentDone: false, companyUploadedDate: '',
            createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
            createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          });
        } catch {
          autoRef.current.delete(item.id);
        }
      }
    })().catch(() => { templatePrecreateRef.current = ''; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates, selected, canEdit, settingsLoaded, workspaceId, nickname]);

  // 주간보고 카드는 자동으로 만들지 않는다 (v103M2).
  // 예전에는 지난 주 카드·NAS 폴더를 보고 다음 주 카드를 만들었는데,
  // 지워도 다음 주에 또 생겨 사용자가 원하지 않았다. 필요하면
  // 템플릿 자동화에 주간보고 템플릿을 만들어 켜면 된다.

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // 오늘 작업사진 폴더 → 자동 카드 (문서 없는 것만)
  const cards = useMemo<FacilityCard[]>(() => {
    const linked = new Set(stored.map((c) => c.folderId).filter(Boolean));
    const daily = findDailyWorkFolder(nodes);
    const month = daily ? findMonthFolder(nodes, daily.id, dateObj) : null;
    const auto: FacilityCard[] = [];
    const mergedStored = [...stored.filter((c) => !c.trashedAt), ...privateCards.filter((c) => c.date === selected && !c.trashedAt)];
    if (month) {
      for (const n of nodes) {
        if (n.type !== 'folder' || n.isTrashed || n.parentId !== month.id) continue;
        if (!isWorkFolderForDate(n.name, selected) || linked.has(n.id)) continue;
        // 빈 폴더는 카드로 만들지 않는다 (작업 등록이 폴더를 만드는 게 아님)
        if (!nodes.some((x) => x.parentId === n.id && !x.isTrashed)) continue;
        const title = cardTitleFromFolder(n.name, selected);
        // 같은 제목 카드를 지웠으면 폴더가 남아 있어도 자동 카드로 되살리지 않는다 (v101M2)
        if (autoFolderCardSuppressedByTrash(stored, title)) continue;
        const sameIndex = mergedStored.findIndex((c) => normalizeCardTitleKey(c.title) === normalizeCardTitleKey(title));
        if (sameIndex >= 0) {
          const same = mergedStored[sameIndex];
          const autoFiles = nodes.filter((x) => x.parentId === n.id && !x.isTrashed && x.type === 'file').length;
          const sameFiles = same.folderId
            ? nodes.filter((x) => x.parentId === same.folderId && !x.isTrashed && x.type === 'file').length : 0;
          // 같은 업무 카드가 이미 있으면 사진 폴더를 그 카드에 붙여 하나로 보여준다.
          if (!same.folderId || (sameFiles === 0 && autoFiles > 0)) {
            mergedStored[sameIndex] = { ...same, folderId: n.id };
            continue;
          }
          if (autoFiles === 0) continue;
        }
        const inferred = inferFacilityClassification(title, '기타', '추가');
        auto.push({
          id: `auto:${n.id}`, date: selected, title,
          folderId: n.id, text: '', done: false, order: 1000, source: 'workPhoto', auto: true,
          category: inferred.category, kind: inferred.kind, notionId: '', templateId: '',
        });
      }
    }
    return sortCards([...mergedStored, ...auto]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored, privateCards, nodes, selected]);

  const allWaitingCards = [...waitingCards, ...privateCards.filter((c) => !c.trashedAt && isCompanyWaiting(c))]
    .sort((a, b) => a.date.localeCompare(b.date));
  const childrenOf = (folderId: string) =>
    nodes.filter((n) => n.parentId === folderId && !n.isTrashed)
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));

  // 주간 목표: 실제로 사진이 연결된 카드만 센다.
  // 저장 카드에 폴더가 없어도 같은 날짜·제목의 작업사진 폴더가 있으면 사진 있음으로 합친다.
  const weeklyGoal = useMemo(() => {
    const folderHasPhoto = (folderId: string) => nodes.some((n) =>
      n.parentId === folderId && !n.isTrashed && n.type === 'file'
      && ((n.mimeType ?? '').startsWith('image/')
        || /\.(png|jpe?g|gif|webp|svg|bmp|ico|heic|heif|avif)$/i.test(n.name)));
    // 주 조회에는 휴지통 카드도 섞여 오므로 게이지에서는 먼저 뺀다 (v98).
    const activeWeekCards = weekCards.filter((c) => !c.trashedAt);
    const list: WeeklyGoalCard[] = activeWeekCards.map((c) => ({
      date: c.date, title: c.title, kind: c.kind,
      hasPhoto: !!c.folderId && folderHasPhoto(c.folderId),
      trashedAt: c.trashedAt, isPrivate: c.isPrivate, companyStatus: c.companyStatus,
    }));
    const linkedFolderIds = new Set(activeWeekCards.map((c) => c.folderId).filter(Boolean));
    const dailyFolder = findDailyWorkFolder(nodes);
    if (dailyFolder) {
      for (let offset = 0; offset < 5; offset += 1) {
        const date = addDaysKey(selectedWeekStart, offset);
        const dateObjForMonth = parseDateKey(date);
        if (!dateObjForMonth) continue;
        const monthFolder = findMonthFolder(nodes, dailyFolder.id, dateObjForMonth);
        if (!monthFolder) continue;
        for (const folder of nodes) {
          if (folder.type !== 'folder' || folder.isTrashed || folder.parentId !== monthFolder.id) continue;
          if (!isWorkFolderForDate(folder.name, date) || linkedFolderIds.has(folder.id)) continue;
          if (!folderHasPhoto(folder.id)) continue;
          const title = cardTitleFromFolder(folder.name, date);
          // 지운 카드의 폴더는 주간 목표에도 세지 않는다 (v101M2)
          if (autoFolderCardSuppressedByTrash(weekCards.filter((c) => c.date === date), title)) continue;
          const same = list.find((c) => c.date === date
            && normalizeCardTitleKey(c.title) === normalizeCardTitleKey(title));
          if (same) {
            same.hasPhoto = true;
          } else {
            const inferred = inferFacilityClassification(title, '기타', '추가');
            list.push({ date, title, kind: inferred.kind, hasPhoto: true });
          }
        }
      }
    }
    return weeklyGoalProgress(list, selected);
  }, [weekCards, nodes, selected, selectedWeekStart]);


  // 옛 카드에 긴 제목·내용 등 규칙에 안 맞는 값이 있으면 휴지통 이동(수정)까지 막힌다.
  // 삭제·복구 때는 값을 규칙 범위로 정리해서 저장한다 (v85).
  const sanitizedCardDoc = (card: FacilityCard, existing: Record<string, unknown> | null, trashedAt: string, trashedBy: string) => {
    const str = (v: unknown, fallback: string, max: number) =>
      (typeof v === 'string' && v ? v : fallback).slice(0, max);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(card.date) ? card.date : todayKey();
    return {
      date,
      title: str(card.title, '제목 없음', 200),
      folderId: str(card.folderId, '', 200),
      text: (card.text ?? '').slice(0, MAX_TEXT_LENGTH),
      done: card.done === true,
      order: typeof card.order === 'number' && Number.isFinite(card.order) ? card.order : 0,
      source: ['manual', 'workPhoto', 'plan', 'notion', 'template'].includes(card.source) ? card.source : 'manual',
      category: normalizeCategory(card.category),
      kind: normalizeKind(card.kind),
      notionId: str(card.notionId, '', 100),
      templateId: str(card.templateId, '', 200),
      companyStatus: card.companyStatus === 'waiting' || card.companyStatus === 'uploaded' ? card.companyStatus : '',
      materialDone: card.materialDone === true,
      paymentDone: card.paymentDone === true,
      companyUploadedDate: str(card.companyUploadedDate, '', 10),
      ownerUid: str(existing?.ownerUid, card.ownerUid || user.uid, 128),
      trashedAt, trashedBy: trashedBy.slice(0, 50),
      createdBy: str(existing?.createdBy, nickname || '팀원', 50),
      updatedBy: (nickname || '팀원').slice(0, 50),
      createdAt: existing?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  };

  /** 자동 카드를 문서로 materialize 하고 실제 카드 반환 */
  const materialize = async (card: FacilityCard): Promise<FacilityCard> => {
    if (!card.auto) return card;
    const ref = await addDoc(collection(db, 'workspaces', workspaceId, 'facilityCards'),
      sanitizedCardDoc(card, null, card.trashedAt ?? '', card.trashedBy ?? ''));
    return { ...card, id: ref.id, auto: false };
  };

  const patchCard = async (card: FacilityCard, patch: Partial<FacilityCard>): Promise<boolean> => {
    if (!canEdit) return false;
    try {
      const real = await materialize({ ...card, ...patch });
      if (!card.auto) {
        await updateDoc(doc(db, 'workspaces', workspaceId, real.isPrivate ? 'facilityPrivateCards' : 'facilityCards', real.id), {
          ...patch, updatedBy: (nickname || '팀원').slice(0, 50), updatedAt: serverTimestamp(),
        });
      }
      if (openId === card.id) setOpenId(real.id);
      return true;
    } catch {
      onToast('카드를 저장하지 못했습니다.', 'error');
      return false;
    }
  };

  /** 카드 날짜·제목 기준 작업사진 폴더(일일작업/월/날짜 제목)를 찾거나 만든다. */
  const ensureWorkPhotoFolder = async (date: string, title: string): Promise<string> => {
    const dateObj = parseDateKey(date) ?? new Date();
    let dailyFolderId = findDailyWorkFolder(nodes)?.id ?? null;
    if (!dailyFolderId) {
      dailyFolderId = await createFolder(workspaceId, 'root', DAILY_WORK_FOLDER_DEFAULT, user, { getOrCreate: true });
    }
    let monthFolderId = findMonthFolder(nodes, dailyFolderId, dateObj)?.id ?? null;
    if (!monthFolderId) {
      monthFolderId = await createFolder(workspaceId, dailyFolderId, monthFolderDefaultName(dateObj), user, { getOrCreate: true });
    }
    const workFolderName = buildWorkFolderTitleForDateKey(title, date);
    // 같은 이름 폴더가 이미 있으면 새로 만들지 않고 그대로 재사용한다.
    const existing = nodes.find((n) => n.type === 'folder' && !n.isTrashed
      && n.parentId === monthFolderId
      && normalizeFolderKey(n.name) === normalizeFolderKey(workFolderName));
    if (existing) return existing.id;
    return createFolder(workspaceId, monthFolderId, workFolderName, user, { getOrCreate: true });
  };

  /** 여러 장을 한 장씩 올리고 성공/실패를 나눠 돌려준다. 한 장 실패해도 나머지는 계속 올린다. */
  const uploadFilesToFolder = async (files: File[], folderId: string): Promise<PhotoUploadResult> => {
    let successCount = 0;
    const failedFiles: File[] = [];
    for (const original of files) {
      try {
        let file = original;
        if (isCompressibleImage(original)) {
          try { file = (await compressImageForUpload(original)).file; } catch { file = original; }
        }
        await uploadNasFile(workspaceId, folderId, file, user, githubConfig);
        successCount += 1;
      } catch (err) {
        console.error('facility photo upload failed', original.name, err);
        failedFiles.push(original);
      }
    }
    return { folderId, successCount, failedFiles };
  };

  /** 카드 상세 첨부: 연결 폴더가 있으면 그 폴더에, 없으면 작업사진 폴더를 만들어 연결한다. */
  const attachPhotosToCard = async (card: FacilityCard, files: File[]): Promise<PhotoUploadResult> => {
    const folderId = card.folderId || await ensureWorkPhotoFolder(card.date, card.title);
    const result = await uploadFilesToFolder(files, folderId);
    if (!card.folderId) {
      const linked = await patchCard(card, { folderId });
      if (!linked) {
        onToast('사진은 폴더에 올렸지만 카드 연결에 실패했습니다. 폴더 연결에서 직접 골라주세요.', 'error');
      } else if (modalCard?.id === card.id) {
        setModalCard({ ...modalCard, folderId });
      }
    }
    if (result.failedFiles.length > 0) {
      onToast(`사진 ${result.successCount}장 성공, ${result.failedFiles.length}장 실패했습니다. 실패한 사진은 남겨뒀으니 다시 올려보세요.`, 'error');
    } else {
      onToast(`사진 ${result.successCount}장을 카드 폴더에 올렸습니다.`);
    }
    return result;
  };


  /**
   * 폴더 연결 "새로 만들기": 날짜+카드 제목 작업사진 폴더를 만들거나
   * 같은 이름이 있으면 재사용해 카드에 연결한다.
   * 이후 사진 첨부는 이 폴더에 들어간다.
   */
  const createAndLinkWorkFolder = async (card: FacilityCard) => {
    try {
      const folderId = await ensureWorkPhotoFolder(card.date, card.title);
      const linked = await patchCard(card, { folderId });
      if (!linked) return;
      if (modalCard?.id === card.id) setModalCard({ ...modalCard, folderId });
      onToast(`'${buildWorkFolderTitleForDateKey(card.title, card.date)}' 폴더를 연결했습니다. 사진을 첨부하면 이 폴더에 들어갑니다.`);
    } catch (err) {
      console.error('createAndLinkWorkFolder failed', err);
      onToast('작업사진 폴더를 만들지 못했습니다.', 'error');
    }
  };

  /**
   * 자동 생성 카드(주간보고·템플릿)를 지울 때 삭제 기록을 남긴다 (v101M2).
   * 원본을 영구 삭제해도 같은 날짜에 다시 생기지 않게 막는 기록이라
   * 카드 목록·달력·휴지통에는 보여주지 않는다. 기록 실패 시 false.
   */
  const writeDeletedRecords = async (card: FacilityCard): Promise<boolean> => {
    if (card.isPrivate || isDeletedRecordId(card.id)) return true;
    const ids = new Set<string>();
    if (isWeeklyReportTitle(card.title)) ids.add(weeklyReportDeletedId(card.date));
    if (card.templateId) ids.add(templateDeletedId(card.templateId, card.date));
    // 수동 카드라도 켜진 템플릿과 제목이 같으면 지운 뒤 템플릿이 다시 만들 수 있어 함께 막는다.
    for (const t of templates) {
      if (!t.trashedAt && normalizeCardTitleKey(t.title) === normalizeCardTitleKey(card.title)) {
        ids.add(templateDeletedId(t.id, card.date));
      }
    }
    try {
      for (const id of ids) {
        const ref = doc(db, 'workspaces', workspaceId, 'facilityCards', id);
        if ((await getDoc(ref)).exists()) continue;
        await setDoc(ref, {
          date: card.date, title: card.title.slice(0, 200), folderId: '', text: '',
          done: false, order: 0, source: 'manual',
          category: normalizeCategory(card.category), kind: normalizeKind(card.kind),
          notionId: '', templateId: card.templateId ?? '',
          companyStatus: '', materialDone: false, paymentDone: false, companyUploadedDate: '',
          trashedAt: new Date().toISOString(), trashedBy: (nickname || '팀원').slice(0, 50),
          createdBy: (nickname || '팀원').slice(0, 50), updatedBy: (nickname || '팀원').slice(0, 50),
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
      }
      return true;
    } catch (err) {
      console.error('writeDeletedRecords failed', err);
      return false;
    }
  };

  // 삭제는 다시 묻지 않고 바로 휴지통으로 (복구 가능). 연결 폴더·파일은 그대로 남는다.
  const deleteCard = async (card: FacilityCard) => {
    if (!canEdit) return;
    try {
      const trashedAt = new Date().toISOString();
      const trashedBy = nickname || '팀원';
      const real = await materialize({ ...card, trashedAt, trashedBy });
      if (!card.auto) {
        // 전체 문서를 다시 쓰면 옛 카드의 다른 필드 값 때문에 규칙에 막힐 수 있어
        // 휴지통 필드만 부분 수정한다 (v86).
        await updateDoc(doc(db, 'workspaces', workspaceId, card.isPrivate ? 'facilityPrivateCards' : 'facilityCards', card.id), {
          trashedAt, trashedBy: trashedBy.slice(0, 50),
          updatedBy: trashedBy.slice(0, 50), updatedAt: serverTimestamp(),
        });
      }
      if (card.isPrivate) {
        setPrivateCards((prev) => prev.map((c) => c.id === real.id ? { ...c, trashedAt, trashedBy } : c));
      }
      const recorded = await writeDeletedRecords(card);
      if (openId === card.id) setOpenId(null);
      if (modalCard?.id === card.id) setModalCard(null);
      setSearchResults((prev) => prev?.filter((c) => c.id !== card.id) ?? prev);
      // 삭제하면 아래쪽 글에 복원 버튼이 함께 뜨고 잠시 뒤 사라진다 (v104M2)
      onToast(recorded
        ? `'${card.title}' 카드를 휴지통으로 보냈습니다.`
        : `'${card.title}' 카드를 휴지통으로 보냈지만 삭제 기록을 남기지 못해 다시 생길 수 있습니다.`,
      recorded ? 'default' : 'error',
      { action: { label: '복원', onClick: () => restoreCard({ ...real, trashedAt, trashedBy }) } });
    } catch (err) {
      console.error('deleteCard failed', err);
      onToast('카드를 휴지통으로 보내지 못했습니다. 새로고침 후 다시 해보세요.', 'error');
    }
  };

  const restoreCard = async (card: FacilityCard) => {
    if (!canEdit) return;
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId, card.isPrivate ? 'facilityPrivateCards' : 'facilityCards', card.id), {
        trashedAt: '', trashedBy: '',
        updatedBy: (nickname || '팀원').slice(0, 50), updatedAt: serverTimestamp(),
      });
      if (card.isPrivate) {
        setPrivateCards((prev) => prev.map((c) => c.id === card.id ? { ...c, trashedAt: '', trashedBy: '' } : c));
      }
      onToast(`'${card.title}' 카드를 복구했습니다.`);
    } catch { onToast('카드를 복구하지 못했습니다.', 'error'); }
  };

  const permanentDeleteCard = async (card: FacilityCard) => {
    if (!canEdit) return;
    if (!window.confirm(`'${card.title}' 카드를 영구 삭제할까요? 복구할 수 없습니다. 연결된 폴더와 파일은 그대로 남습니다.`)) return;
    try {
      // 삭제 기록을 먼저 남겨야 영구 삭제 뒤 자동 생성이 되살리지 않는다 (v101M2)
      if (!(await writeDeletedRecords(card))) {
        onToast('삭제 기록을 남기지 못해 영구 삭제를 중단했습니다. 다시 해보세요.', 'error');
        return;
      }
      await deleteDoc(doc(db, 'workspaces', workspaceId, card.isPrivate ? 'facilityPrivateCards' : 'facilityCards', card.id));
      if (card.isPrivate) setPrivateCards((prev) => prev.filter((c) => c.id !== card.id));
      onToast('카드를 영구 삭제했습니다.');
    } catch { onToast('영구 삭제에 실패했습니다.', 'error'); }
  };

  const cardPayload = (card: FacilityCard, isPrivate: boolean) => ({
    date: card.date, title: card.title.slice(0, 200), folderId: card.folderId,
    text: card.text.slice(0, MAX_TEXT_LENGTH), done: card.done, order: card.order,
    source: card.source === 'workPhoto' ? 'workPhoto' as const : 'manual' as const,
    category: card.category ?? '기타', kind: card.kind ?? '추가',
    notionId: '', templateId: '',
    companyStatus: card.companyStatus ?? '', materialDone: card.materialDone ?? false,
    paymentDone: card.paymentDone ?? false, companyUploadedDate: card.companyUploadedDate ?? '',
    ownerUid: isPrivate ? user.uid : (card.ownerUid || user.uid),
    createdBy: card.createdBy || nickname || '팀원', updatedBy: nickname || '팀원',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });

  const duplicateCard = async (card: FacilityCard) => {
    if (!canEdit) return;
    try {
      const isPrivate = card.isPrivate === true;
      const title = `${card.title} (복제)`.slice(0, 200);
      const ref = await addDoc(collection(db, 'workspaces', workspaceId,
        isPrivate ? 'facilityPrivateCards' : 'facilityCards'), {
        ...cardPayload({ ...card, title, folderId: '', done: false, createdBy: nickname || '팀원', ownerUid: user.uid }, isPrivate),
        order: card.order + 0.5,
      });
      if (isPrivate) {
        setPrivateCards((prev) => prev.some((c) => c.id === ref.id) ? prev
          : [...prev, { ...card, id: ref.id, title, folderId: '', done: false, auto: false, order: card.order + 0.5 }]);
      }
      onToast(`'${title}' 카드를 복제했습니다. 연결 폴더는 복제하지 않았습니다.`);
    } catch { onToast('카드를 복제하지 못했습니다.', 'error'); }
  };

  const addCardAsTemplate = async (card: FacilityCard) => {
    if (!canEdit) return;
    try {
      const d = parseDateKey(card.date) ?? new Date();
      await addDoc(collection(db, 'workspaces', workspaceId, 'facilityTemplates'), {
        title: card.title.slice(0, 200), text: card.text.slice(0, MAX_TEXT_LENGTH),
        category: card.category ?? '기타', kind: card.kind ?? '추가',
        cycle: 'weekly', cycleDay: d.getDay(), cycleBaseDate: '',
        enabled: false, order: templates.length, notionId: '',
        createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      onToast(`'${card.title}'을(를) 템플릿으로 추가했습니다. 템플릿에서 주기를 켜세요.`);
    } catch { onToast('템플릿으로 추가하지 못했습니다.', 'error'); }
  };

  /** 공유 카드 ↔ 개인 카드 전환. 새 저장소에 복사한 뒤 옛 문서를 지운다. */
  const togglePrivateCard = async (card: FacilityCard, skipConfirm = false) => {
    if (!canEdit) return;
    // 본인이 작성한 카드만 개인으로 바꿀 수 있다 (v104M2)
    if (!canMakeCardPrivate(card, user.uid, nickname)) {
      onToast('본인이 작성한 카드만 개인 카드로 바꿀 수 있습니다.', 'error');
      return;
    }
    const toPrivate = !card.isPrivate;
    const msg = toPrivate
      ? `'${card.title}' 카드를 개인 카드로 바꿀까요? 다른 사람은 볼 수 없게 됩니다.`
      : `'${card.title}' 개인 카드를 해제할까요? 다른 사람도 볼 수 있게 됩니다.`;
    if (!skipConfirm && !window.confirm(msg)) return;
    let createdRef: ReturnType<typeof doc> | null = null;
    try {
      createdRef = doc(collection(db, 'workspaces', workspaceId,
        toPrivate ? 'facilityPrivateCards' : 'facilityCards'));
      await setDoc(createdRef, cardPayload(card, toPrivate));
      if (!card.auto) {
        await deleteDoc(doc(db, 'workspaces', workspaceId,
          card.isPrivate ? 'facilityPrivateCards' : 'facilityCards', card.id));
      }
      const moved: FacilityCard = { ...card, id: createdRef.id, isPrivate: toPrivate, auto: false,
        ownerUid: user.uid, createdBy: card.createdBy || nickname || '팀원' };
      setPrivateCards((prev) => {
        const without = prev.filter((c) => c.id !== card.id && c.id !== moved.id);
        return toPrivate ? [...without, moved] : without;
      });
      setSearchResults((prev) => prev?.map((c) => (c.id === card.id ? moved : c)) ?? prev);
      if (openId === card.id) setOpenId(moved.id);
      if (modalCard?.id === card.id) setModalCard(moved);
      onToast(toPrivate ? '개인 카드로 바꿨습니다. 나만 볼 수 있습니다.' : '개인 카드를 해제했습니다.');
    } catch {
      if (createdRef) { try { await deleteDoc(createdRef); } catch { /* 복사본 정리 실패 시 중복 가능 */ } }
      onToast('개인 카드 변경에 실패했습니다.', 'error');
    }
  };

  /**
   * 연차 추가·변경·삭제·이동 (v104M2). 다른 사람 연차도 대신 수정할 수 있다.
   * 검침 앱 연차는 원본을 못 바꾸므로, 변경하면 NAS 기록을 새로 만들고
   * 옛 검침 앱 연차는 삭제 기록으로 가린다. 날짜를 바꾸면 달력에서 옮겨진다.
   */
  const leaveRecordPayload = (date: string, who: string, note: string, trashedAt = '') => ({
    date, title: who.slice(0, 200), folderId: '', text: note.slice(0, 200),
    done: false, order: 0, source: 'manual' as const,
    category: '기타' as const, kind: '기타' as const,
    notionId: '', templateId: LEAVE_RECORD_TEMPLATE_ID,
    companyStatus: '', materialDone: false, paymentDone: false, companyUploadedDate: '',
    trashedAt, trashedBy: trashedAt ? (nickname || '팀원').slice(0, 50) : '',
    createdBy: (nickname || '팀원').slice(0, 50), updatedBy: (nickname || '팀원').slice(0, 50),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  const suppressGunchimLeave = async (leave: FacilityLeave) => {
    await addDoc(collection(db, 'workspaces', workspaceId, 'facilityCards'),
      leaveRecordPayload(leave.date, leave.who, leave.note, new Date().toISOString()));
  };
  const saveLeave = async () => {
    if (!canEdit || !leaveModal || busy) return;
    const who = leaveWho.trim();
    const note = leaveNote.trim() || '연차';
    if (!who || !parseDateKey(leaveDate)) { onToast('사람과 날짜를 확인해 주세요.', 'error'); return; }
    setBusy(true);
    try {
      const edit = leaveModal.edit;
      if (edit?.source === 'nas' && edit.id) {
        await updateDoc(doc(db, 'workspaces', workspaceId, 'facilityCards', edit.id), {
          date: leaveDate, title: who.slice(0, 200), text: note.slice(0, 200),
          updatedBy: (nickname || '팀원').slice(0, 50), updatedAt: serverTimestamp(),
        });
      } else {
        if (edit?.source === 'gunchim') await suppressGunchimLeave(edit);
        await addDoc(collection(db, 'workspaces', workspaceId, 'facilityCards'),
          leaveRecordPayload(leaveDate, who, note));
      }
      setSelected(leaveDate);
      setLeaveModal(null);
      onToast(edit ? `${who} ${note}로 수정했습니다.` : `${who} ${note}를 추가했습니다.`);
    } catch (err) {
      console.error('saveLeave failed', err);
      onToast('연차를 저장하지 못했습니다.', 'error');
    } finally { setBusy(false); }
  };
  const deleteLeave = async (leave: FacilityLeave) => {
    if (!canEdit || busy) return;
    setBusy(true);
    try {
      if (leave.source === 'nas' && leave.id) {
        await deleteDoc(doc(db, 'workspaces', workspaceId, 'facilityCards', leave.id));
      } else {
        await suppressGunchimLeave(leave);
      }
      setLeaveModal(null);
      onToast(`${leave.who} ${leave.note || '휴가'}를 삭제했습니다.`);
    } catch (err) {
      console.error('deleteLeave failed', err);
      onToast('연차를 삭제하지 못했습니다.', 'error');
    } finally { setBusy(false); }
  };
  /** 달력에서 연차를 끌어서 다른 날짜로 옮긴다 (v104M2) */
  const moveLeave = async (leave: FacilityLeave, target: string) => {
    if (!canEdit || leave.date === target) return;
    try {
      if (leave.source === 'nas' && leave.id) {
        await updateDoc(doc(db, 'workspaces', workspaceId, 'facilityCards', leave.id), {
          date: target, updatedBy: (nickname || '팀원').slice(0, 50), updatedAt: serverTimestamp(),
        });
      } else {
        await suppressGunchimLeave(leave);
        await addDoc(collection(db, 'workspaces', workspaceId, 'facilityCards'),
          leaveRecordPayload(target, leave.who, leave.note));
      }
      setSelected(target);
      onToast(`${leave.who} ${leave.note || '휴가'}를 ${target}로 옮겼습니다.`);
    } catch (err) {
      console.error('moveLeave failed', err);
      onToast('연차를 옮기지 못했습니다.', 'error');
    }
  };

  /** 당직 교체 팝업 열기 (v106M2) */
  const openDutyEdit = (date: string) => {
    setSelected(date);
    setDutyWho(dutyName(date));
    setDayListDate(null);
    setDutyModalDate(date);
  };
  const dutyRecordPayload = (date: string, who: string) => ({
    date, title: who.slice(0, 200), folderId: '', text: '',
    done: false, order: 0, source: 'manual' as const,
    category: '기타' as const, kind: '기타' as const,
    notionId: '', templateId: DUTY_RECORD_TEMPLATE_ID,
    companyStatus: '', materialDone: false, paymentDone: false, companyUploadedDate: '',
    trashedAt: '', trashedBy: '',
    createdBy: (nickname || '팀원').slice(0, 50), updatedBy: (nickname || '팀원').slice(0, 50),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  const saveDuty = async () => {
    if (!canEdit || !dutyModalDate || busy) return;
    const who = dutyWho.trim();
    if (!who) { onToast('당직자를 골라 주세요.', 'error'); return; }
    setBusy(true);
    try {
      if (who === gunchimDutyFor(dutyModalDate)) {
        // 기본 순환과 같으면 교체 기록을 지워 원래대로 둔다.
        await deleteDoc(doc(db, 'workspaces', workspaceId, 'facilityCards', dutyRecordId(dutyModalDate)));
        setDutyRecords((prev) => prev.filter((r) => r.date !== dutyModalDate));
        onToast(`${formatDateLabel(dutyModalDate)} 당직은 기본 순환대로 ${who}입니다.`);
      } else {
        await setDoc(doc(db, 'workspaces', workspaceId, 'facilityCards', dutyRecordId(dutyModalDate)),
          dutyRecordPayload(dutyModalDate, who));
        setDutyRecords((prev) => [...prev.filter((r) => r.date !== dutyModalDate),
          { id: dutyRecordId(dutyModalDate), date: dutyModalDate, who }]);
        onToast(`${formatDateLabel(dutyModalDate)} 당직을 ${who}(으)로 교체했습니다.`);
      }
      setDutyModalDate(null);
    } catch (err) {
      console.error('saveDuty failed', err);
      onToast('당직 교체를 저장하지 못했습니다.', 'error');
    } finally { setBusy(false); }
  };
  const resetDuty = async () => {
    if (!canEdit || !dutyModalDate || busy) return;
    setBusy(true);
    try {
      await deleteDoc(doc(db, 'workspaces', workspaceId, 'facilityCards', dutyRecordId(dutyModalDate)));
      setDutyRecords((prev) => prev.filter((r) => r.date !== dutyModalDate));
      onToast(`${formatDateLabel(dutyModalDate)} 당직을 기본 순환(${gunchimDutyFor(dutyModalDate)})으로 되돌렸습니다.`);
      setDutyModalDate(null);
    } catch (err) {
      console.error('resetDuty failed', err);
      onToast('당직을 되돌리지 못했습니다.', 'error');
    } finally { setBusy(false); }
  };

  const openCardMenu = (card: FacilityCard, x: number, y: number) => {
    const menuW = 248; const menuH = 460;
    setCardMenu({ card,
      x: Math.max(8, Math.min(x, window.innerWidth - menuW - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - menuH - 8)) });
  };
  const clearLongPress = () => {
    if (longPressRef.current) { window.clearTimeout(longPressRef.current.timer); longPressRef.current = null; }
  };
  /** 우클릭 + 모바일 길게 누르기 메뉴 핸들러 */
  const cardMenuHandlers = (card: FacilityCard) => ({
    onContextMenu: (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest('textarea, input, select')) return;
      e.preventDefault(); e.stopPropagation();
      openCardMenu(card, e.clientX, e.clientY);
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' || (e.target as HTMLElement).closest('textarea, input, select')) return;
      clearLongPress();
      const { clientX: x, clientY: y } = e;
      const timer = window.setTimeout(() => {
        longPressRef.current = null;
        suppressCardClickRef.current = Date.now();
        suppressChipClickRef.current = Date.now();
        if (navigator.vibrate) navigator.vibrate(15);
        openCardMenu(card, x, y);
      }, 550);
      longPressRef.current = { timer, x, y };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const lp = longPressRef.current;
      if (lp && Math.abs(e.clientX - lp.x) + Math.abs(e.clientY - lp.y) > 12) clearLongPress();
    },
    onPointerUp: clearLongPress,
    onPointerCancel: clearLongPress,
    onPointerLeave: clearLongPress,
  });
  const menuClickSuppressed = () => Date.now() - suppressCardClickRef.current < 500;

  const addCard = async (date: string, titleRaw: string, category: FacilityCategory, kind: FacilityKind, text = '', asTemplateCycle: FacilityCycle | null = null, companyWaiting = false, isPrivate = false, files: File[] = []): Promise<boolean> => {
    const title = titleRaw.trim();
    if (!title || busy) return false;
    setBusy(true);
    try {
      const order = date === selected
        ? cards.filter((c) => !c.done).length
        : monthCards.filter((c) => c.date === date && !c.done).length;
      const inferred = inferFacilityClassification(title, category, kind);
      const addedRef = await addDoc(collection(db, 'workspaces', workspaceId, isPrivate ? 'facilityPrivateCards' : 'facilityCards'), {
        date, title, folderId: '',
        text: text.slice(0, MAX_TEXT_LENGTH), done: false, order, source: 'manual',
        category: inferred.category, kind: inferred.kind, notionId: '', templateId: '',
        companyStatus: companyWaiting ? 'waiting' : '', materialDone: false,
        paymentDone: false, companyUploadedDate: '',
        ownerUid: user.uid,
        createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      if (isPrivate) {
        // 구독 반영을 기다리지 않고 본인 화면에 바로 표시 (스냅샷이 오면 같은 id로 교체됨)
        const mine: FacilityCard = {
          id: addedRef.id, date, title, folderId: '', text: text.slice(0, MAX_TEXT_LENGTH),
          done: false, order, source: 'manual', category: inferred.category, kind: inferred.kind,
          notionId: '', templateId: '', companyStatus: companyWaiting ? 'waiting' : '',
          materialDone: false, paymentDone: false, companyUploadedDate: '',
          isPrivate: true, ownerUid: user.uid, createdBy: nickname || '팀원',
        };
        setPrivateCards((prev) => prev.some((c) => c.id === mine.id) ? prev : [...prev, mine]);
      }
      let photoMessage = '';
      let photoFailed = false;
      if (files.length > 0) {
        try {
          const folderId = await ensureWorkPhotoFolder(date, title);
          const result = await uploadFilesToFolder(files, folderId);
          await updateDoc(doc(db, 'workspaces', workspaceId, isPrivate ? 'facilityPrivateCards' : 'facilityCards', addedRef.id), {
            folderId, updatedBy: (nickname || '팀원').slice(0, 50), updatedAt: serverTimestamp(),
          });
          if (isPrivate) {
            setPrivateCards((prev) => prev.map((c) => c.id === addedRef.id ? { ...c, folderId } : c));
          }
          photoFailed = result.failedFiles.length > 0;
          photoMessage = photoFailed
            ? ` 사진 ${result.successCount}장 성공, ${result.failedFiles.length}장 실패했습니다. 실패한 사진은 카드 상세에서 다시 첨부해 주세요.`
            : ` 사진 ${result.successCount}장도 함께 올렸습니다.`;
        } catch (err) {
          console.error('addCard photo attach failed', err);
          photoFailed = true;
          photoMessage = ` 사진 ${files.length}장은 올리지 못했습니다. 카드 상세에서 다시 첨부해 주세요.`;
        }
      }
      if (asTemplateCycle && !isPrivate) {
        const d = parseDateKey(date) ?? new Date();
        await addDoc(collection(db, 'workspaces', workspaceId, 'facilityTemplates'), {
          title, text: text.slice(0, MAX_TEXT_LENGTH), category: inferred.category, kind: inferred.kind,
          cycle: asTemplateCycle,
          cycleDay: asTemplateCycle === 'weekly' || asTemplateCycle === 'biweekly' ? d.getDay() : d.getDate(),
          cycleBaseDate: asTemplateCycle === 'biweekly' || asTemplateCycle === 'every4days' ? date : '',
          enabled: asTemplateCycle !== 'none', order: templates.length, notionId: '',
          createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
      }
      onToast(`'${title}' 카드를 추가했습니다.${photoMessage}`, photoFailed ? 'error' : 'default');
      return true;
    } catch (err) {
      onToast(err instanceof Error ? err.message : '카드 추가에 실패했습니다.', 'error');
      return false;
    } finally { setBusy(false); }
  };
  const handleAddCard = async () => {
    if (await addCard(selected, newTitle, newCategory, newKind, newText, newAsTemplate ? newCycle : null, newCompanyWaiting, newPrivate, newFiles)) {
      setNewTitle(''); setNewText(''); setNewFiles([]); setNewAsTemplate(false); setNewCompanyWaiting(false); setNewPrivate(false);
      setAddCardOpen(false);
    }
  };
  const handleCalAddCard = async () => {
    if (!calAddDate) return;
    if (await addCard(calAddDate, calAddTitle, calAddCategory, calAddKind, calAddText, null, false, calAddPrivate, calAddFiles)) {
      setCalAddTitle(''); setCalAddText(''); setCalAddFiles([]); setCalAddDate(null); setCalAddPrivate(false);
    }
  };

  const moveCard = async (index: number, delta: number) => {
    const target = cards[index + delta];
    const card = cards[index];
    if (!target || !card || card.done !== target.done) return;
    await patchCard(card, { order: target.order });
    await patchCard(target, { order: card.order });
  };

  const runSearch = async (from = searchFrom, to = searchTo) => {
    const q = search.trim();
    if (!q && !from && !to) { setSearchResults(null); return; }
    if (from && to && from > to) { onToast('검색 시작일이 종료일보다 늦습니다.', 'error'); return; }
    try {
      const constraints = [];
      if (from) constraints.push(where('date', '>=', from));
      if (to) constraints.push(where('date', '<=', to));
      // 1년이면 카드가 2000개를 넘어 limit(1000) 한 번으로는 앞쪽(상반기)만 잘린다.
      // 날짜순으로 1000개씩 끝까지 나눠 받아 기간 전체를 검색한다.
      const hits: FacilityCard[] = [];
      let cursor: unknown = null;
      for (;;) {
        const snap = await getDocs(query(
          collection(db, 'workspaces', workspaceId, 'facilityCards'), ...constraints,
          orderBy('date'), ...(cursor ? [startAfter(cursor)] : []), limit(1000)));
        snap.forEach((d) => {
          const c = parseCard(d.id, d.data());
          if (c && !c.trashedAt && (!q || c.title.includes(q) || c.text.includes(q))) hits.push(c);
        });
        if (snap.size < 1000) break;
        cursor = snap.docs[snap.docs.length - 1];
      }
      for (const c of privateCards) {
        if (c.trashedAt) continue;
        if (from && c.date < from) continue;
        if (to && c.date > to) continue;
        if (!q || c.title.includes(q) || c.text.includes(q)) hits.push(c);
      }
      setSearchResults(hits.sort((a, b) => b.date.localeCompare(a.date)));
    } catch { onToast('검색에 실패했습니다.', 'error'); }
  };

  const applySearchPeriod = (months: number) => {
    const range = searchRangeForMonths(months);
    setSearchFrom(range.from); setSearchTo(range.to);
    void runSearch(range.from, range.to);
  };
  const emptyWorkFolders = useMemo(() => {
    const daily = findDailyWorkFolder(nodes);
    if (!daily) return [] as NasNode[];
    const monthIds = new Set(nodes.filter((n) => n.type === 'folder' && !n.isTrashed && n.parentId === daily.id).map((n) => n.id));
    return nodes.filter((n) => n.type === 'folder' && !n.isTrashed && monthIds.has(n.parentId)
      && !nodes.some((x) => x.parentId === n.id && !x.isTrashed));
  }, [nodes]);
  const cleanupEmptyFolders = async () => {
    try {
      for (const f of emptyWorkFolders) await trashOrRestoreNode(workspaceId, f, true, user);
      onToast(`빈 작업 폴더 ${emptyWorkFolders.length}개를 휴지통으로 보냈습니다.`);
    } catch { onToast('빈 폴더 정리에 실패했습니다.', 'error'); }
  };
  const displayCards = searchResults ?? cards;
  const tabButton = (id: typeof tab, label: string, Icon: typeof ClipboardList) => (
    <button type="button" onClick={() => { if (id === 'calendar') enterCalendar(); else setTab(id); }}
      className={`shrink-0 flex items-center gap-1.5 h-10 px-2.5 sm:px-3.5 rounded-lg text-sm font-bold transition-colors ${
        tab === id ? 'bg-blue-600 text-white'
          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
      <Icon className="w-3.5 h-3.5" />{label}
    </button>
  );

  return (
    <div ref={facilityScrollRef} onScroll={onFacilityScroll} className="flex-1 min-w-0 overflow-y-auto">
      <div data-facility-header className="sticky top-0 z-40 bg-slate-50/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-3xl px-3 sm:px-4 mx-auto py-2.5 flex items-center gap-2 flex-nowrap overflow-x-auto">
          <h1 className="hidden sm:block text-xl font-bold text-slate-900 mr-1 shrink-0">시설관리</h1>
          {tabButton('cards', '오늘 업무', ClipboardList)}
          {tabButton('calendar', '달력', CalendarDays)}
          {tabButton('expense', '지출', Wallet)}
          {tabButton('trash', '휴지통', Trash2)}
        </div>
      </div>
      <div className={`${tab === 'calendar' || tab === 'expense' ? 'max-w-none px-1 sm:px-3' : 'max-w-3xl px-3 sm:px-4'} mx-auto py-4 space-y-3`}>

        {tab !== 'trash' && (
        <section aria-label="주간 목표" className="max-w-3xl mx-auto w-full bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-sm">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">주간 목표</h2>
            <span className="text-xs sm:text-sm font-bold text-slate-500">
              {formatDateLabel(weeklyGoal.weekStart)} ~ {formatDateLabel(weeklyGoal.weekEnd)}
            </span>
            <span className={`ml-auto text-sm sm:text-base font-extrabold ${weeklyGoal.completedSteps === 3 ? 'text-teal-700' : 'text-slate-700'}`}>
              {weeklyGoal.completedSteps === 3 ? '완성' : `${weeklyGoal.completedSteps}/3`} · {weeklyGoal.percent}%
            </span>
          </div>
          <div className="mt-2.5 flex gap-1.5" role="progressbar" aria-label="주간 목표 진행률"
            aria-valuemin={0} aria-valuemax={3} aria-valuenow={weeklyGoal.completedSteps}>
            {[
              { label: '사진 1개', done: weeklyGoal.dailySteps >= 1, color: 'bg-amber-400' },
              { label: '작업 사진 2개', done: weeklyGoal.dailySteps >= 2, color: 'bg-orange-400' },
              { label: '안전점검·클린데이', done: weeklyGoal.cleanDone, color: 'bg-teal-500' },
            ].map((step) => (
              <div key={step.label} className="flex-1 min-w-0">
                <div className={`h-3 rounded-full transition-colors ${step.done ? step.color : 'bg-slate-200'}`} />
              </div>
            ))}
          </div>
        </section>
        )}

        {loadError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            카드를 불러오지 못했습니다. 연결을 확인한 뒤 다시 열어 보세요.
          </p>
        )}

        {tab === 'cards' && (
          <>
            <section className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
              <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                <button type="button" aria-label="전날"
                  onClick={() => { setSelected(addDaysKey(selected, -1)); setOpenId(null); }}
                  className="shrink-0 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-md">
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="flex-1 min-w-[190px]">
                  <p className="text-base sm:text-lg font-bold text-slate-900">
                    {formatDateLabel(selected)}
                    {isToday && <span className="ml-1.5 text-xs text-blue-600">오늘</span>}
                  </p>
                  <p className="text-xs sm:text-sm text-slate-500 break-words">
                      {selected} · 당직 <button type="button" disabled={!canEdit} title="눌러서 당직 교체"
                        onClick={() => openDutyEdit(selected)}
                        className={`px-1.5 py-0.5 rounded font-bold ${dutyColorClass(dutyName(selected))}`}>{dutyName(selected)}</button>
                      {holidayFor(selected) && <span className="text-red-600 font-bold"> · {holidayFor(selected)}</span>}
                      {(leaves[selected] ?? []).map((l) => (
                        <button key={`${l.source}-${l.id}-${l.who}-${l.note}`} type="button" disabled={!canEdit}
                          title="연차 수정"
                          onClick={() => openLeaveEdit(l)}
                          className="ml-1 px-1 rounded bg-rose-100 text-rose-800 font-bold">
                          {l.who} {l.note || '휴가'}
                        </button>
                      ))}
                      {canEdit && (
                        <button type="button" onClick={() => openLeaveAdd(selected)}
                          className="ml-1 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-bold hover:bg-rose-100">
                          + 연차
                        </button>
                      )}
                    </p>
                </div>
                <button type="button" aria-label="다음날"
                  onClick={() => { setSelected(addDaysKey(selected, 1)); setOpenId(null); }}
                  className="shrink-0 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-md">
                  <ChevronRight className="w-5 h-5" />
                </button>
                <input type="date" value={selected} aria-label="날짜 선택"
                  onChange={(e) => { if (parseDateKey(e.target.value)) { setSelected(e.target.value); setOpenId(null); } }}
                  className="shrink-0 w-[140px] sm:w-[132px] h-9 px-2 rounded-lg border border-slate-200 text-sm sm:text-xs text-slate-700" />
                <button type="button" onClick={() => { setSelected(todayKey()); setOpenId(null); }}
                  aria-hidden={isToday} tabIndex={isToday ? -1 : 0}
                  className={`shrink-0 w-16 h-9 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold hover:bg-blue-100 ${isToday ? 'invisible pointer-events-none' : ''}`}>
                  오늘로
                </button>
              </div>
            </section>

            {!searchResults && isMondayKey(selected) && (
              <WaterCard workspaceId={workspaceId} nickname={nickname} canEdit={canEdit}
                selected={selected} onToast={onToast} />
            )}
            {allWaitingCards.length > 0 && (
              <section className="bg-red-50 rounded-2xl overflow-hidden">
                <button type="button" onClick={() => setShowUnregistered((v) => !v)} aria-expanded={showUnregistered}
                  className="w-full flex items-center gap-2 px-4 h-14 text-left">
                  <span className="text-base sm:text-lg font-bold text-slate-900">미등록 작업</span>
                  <span className="px-2 py-0.5 rounded-full bg-red-500 text-white text-sm font-bold">{allWaitingCards.length}건</span>
                  <span className="ml-auto text-slate-400">{showUnregistered ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}</span>
                </button>
                {showUnregistered && (
                  <div className="border-t border-slate-100 divide-y divide-slate-100">
                    {allWaitingCards.map((c) => (
                      <div key={c.id} {...cardMenuHandlers(c)} className="flex items-center gap-2 px-4 py-3 select-none [-webkit-touch-callout:none]">
                        <button type="button" className="flex-1 min-w-0 text-left"
                          onClick={() => { if (menuClickSuppressed()) return; setSelected(c.date); setModalCard(c); }}>
                          <span className="block text-base font-bold text-slate-900 break-words">{CATEGORY_ICONS[c.category ?? '기타']} {c.title}</span>
                          <span className="block text-xs sm:text-sm text-slate-500 mt-0.5">{c.date}</span>
                        </button>
                        <label className="flex items-center gap-1.5 text-sm font-bold text-red-700 shrink-0">
                          <input type="checkbox" disabled={!canEdit} checked
                            onChange={() => {
                              if (window.confirm(`'${c.title}' 미등록을 해제할까요?`)) {
                                void patchCard(c, { companyStatus: '' });
                              }
                            }}
                            className="w-5 h-5 accent-red-600" /> 미등록
                        </label>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {canEdit && emptyWorkFolders.length > 0 && (
              <button type="button" onClick={() => void cleanupEmptyFolders()}
                className="w-full h-11 rounded-2xl bg-white border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50">
                빈 작업 폴더 {emptyWorkFolders.length}개 휴지통으로 정리
              </button>
            )}

            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <button type="button" onClick={() => {
                  // 검색을 접으면 검색 조건·결과 초기화
                  if (searchOpen) { setSearch(''); setSearchFrom(''); setSearchTo(''); setSearchResults(null); }
                  setSearchOpen((v) => !v);
                }} aria-expanded={searchOpen}
                className="w-full flex items-center gap-2 px-4 h-12 text-left text-base font-bold text-slate-800">
                <Search className="w-5 h-5 text-slate-500" /> 검색
                {searchResults && <span className="text-sm font-bold text-blue-600">결과 {searchResults.length}개</span>}
                <span className="ml-auto text-slate-400">{searchOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}</span>
              </button>
              {searchOpen && (
                <div className="border-t border-slate-100 p-3 space-y-2.5">
                  <div className="flex gap-2 flex-wrap">
                    <input value={search} onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(); }}
                      placeholder="카드 검색 (제목·글)"
                      className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-slate-200 bg-white text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40" />
                    <button type="button" onClick={() => void runSearch()}
                      className="h-11 px-4 rounded-xl bg-slate-800 text-white text-sm font-bold">검색</button>
                    {searchResults && (
                      <button type="button" onClick={() => { setSearchResults(null); setSearch(''); setSearchFrom(''); setSearchTo(''); }}
                        className="h-11 px-3 rounded-xl bg-white border border-slate-200 text-sm font-bold text-slate-600">초기화</button>
                    )}
                  </div>
                  <div className="flex gap-1.5 flex-wrap items-center">
                    <span className="text-sm font-bold text-slate-500">기간</span>
                    {[{ label: '1달', months: 1 }, { label: '3달', months: 3 }, { label: '6달', months: 6 }, { label: '1년', months: 12 }].map((opt) => (
                      <button key={opt.label} type="button" onClick={() => applySearchPeriod(opt.months)}
                        className="h-9 px-3.5 rounded-lg bg-slate-100 text-slate-700 text-sm font-bold hover:bg-blue-100 hover:text-blue-700">
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <label className="flex items-center gap-1.5 text-sm font-bold text-slate-500 flex-wrap">직접 지정
                    <input type="date" value={searchFrom} onChange={(e) => setSearchFrom(e.target.value)} aria-label="검색 시작일"
                      className="h-10 px-2 rounded-lg border border-slate-200 bg-white text-sm text-slate-700" />
                    ~
                    <input type="date" value={searchTo} onChange={(e) => setSearchTo(e.target.value)} aria-label="검색 종료일"
                      className="h-10 px-2 rounded-lg border border-slate-200 bg-white text-sm text-slate-700" />
                  </label>
                </div>
              )}
            </section>
            {searchResults && <p className="text-xs sm:text-sm text-slate-500">검색 결과 {searchResults.length}개 (날짜 누르면 그날로 이동)</p>}

            {!loaded && !searchResults ? (
              <p className="flex items-center gap-2 text-sm sm:text-base text-slate-500 py-6">
                <Loader2 className="w-4 h-4 animate-spin" /> 불러오는 중…
              </p>
            ) : displayCards.length === 0 ? (
              <p className="text-sm sm:text-base text-slate-500 bg-white border border-slate-200 rounded-2xl px-4 py-6">
                이 날짜 카드가 없습니다. 아래 카드 추가 버튼을 누르거나 작업사진을 올리면 폴더 이름으로 카드가 생깁니다.
              </p>
            ) : (
              <div className="space-y-2">
                {displayCards.map((card, index) => {
                  const kids = card.folderId ? childrenOf(card.folderId) : [];
                  const photos = kids.filter((n) => n.type === 'file' && (n.mimeType ?? '').startsWith('image/'));
                  const open = openId === card.id;
                  return (
                    <section key={card.id} {...cardMenuHandlers(card)}
                      className={`rounded-2xl overflow-hidden shadow-sm select-none [-webkit-touch-callout:none] ${
                        card.kind === '일일' ? 'bg-yellow-50' : 'bg-white'}`}>
                      <div className="flex items-center gap-2 px-3 py-3">
                        <button type="button" disabled={!canEdit} aria-label="완료 체크"
                          onClick={() => void patchCard(card, { done: !card.done })}
                          className={`shrink-0 w-6 h-6 rounded-full border flex items-center justify-center ${
                            card.done ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 text-transparent hover:border-blue-500'}`}>
                          <Check className="w-4 h-4" />
                        </button>
                        <button type="button" className="flex-1 min-w-0 text-left"
                          onClick={() => { if (menuClickSuppressed()) return; setOpenId(open ? null : card.id); }}>
                          <p className="text-base sm:text-lg leading-snug font-bold break-words text-slate-900">
                            {card.done && <Check className="inline w-4 h-4 mr-1 text-blue-600" aria-label="완료" />}
                            {CATEGORY_ICONS[card.category ?? '기타']} {card.title}
                          </p>
                          <p className="text-xs sm:text-sm text-slate-500 truncate flex items-center gap-1.5 mt-0.5">
                            <span className={`px-1.5 py-0.5 rounded font-bold ${KIND_STYLES[card.kind ?? '기타']}`}>{card.kind ?? '기타'}</span>
                            <span>{card.category ?? '기타'}</span>
                            {searchResults && <span>{card.date}</span>}
                            {card.source === 'plan' && <span>주간 계획서</span>}
                            {isCompanyWaiting(card) && <span className="px-1.5 py-0.5 rounded font-bold bg-red-500 text-white">미등록</span>}
                            {card.isPrivate && <span className="px-1.5 py-0.5 rounded font-bold bg-slate-200 text-slate-700">🔒 개인</span>}
                            <span>사진 {photos.length}장 · 파일 {kids.length}개</span>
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
                          workspaceId={workspaceId} user={user} nickname={nickname} githubConfig={githubConfig}
                          nodeById={nodeById} onToast={onToast}
                          onSaveText={(text) => void patchCard(card, { text })}
                          onPatch={(patch) => void patchCard(card, patch)}
                          onDelete={() => void deleteCard(card)}
                          onTogglePrivate={() => void togglePrivateCard(card)}
                          onAttachPhotos={(files) => attachPhotosToCard(card, files)}
                          folders={nodes.filter((n) => n.type === 'folder' && !n.isTrashed)}
                          onCreateWorkFolder={() => createAndLinkWorkFolder(card)}
                          onOpenFolder={onOpenFolder}
                        />
                      )}
                    </section>
                  );
                })}
              </div>
            )}

            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <button type="button" onClick={() => setShowTemplates((v) => !v)} aria-expanded={showTemplates}
                className="w-full flex items-center gap-2 px-4 h-12 text-left text-base font-bold text-slate-800">
                <LayoutTemplate className="w-5 h-5 text-slate-500" /> 템플릿
                <span className="text-sm font-bold text-slate-400">{templates.filter((t) => !t.trashedAt).length}개</span>
                <span className="ml-auto text-slate-400">{showTemplates ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}</span>
              </button>
              {showTemplates && (
                <div className="border-t border-slate-100">
                  <FacilitySettingsForm workspaceId={workspaceId} nickname={nickname}
                    canEdit={canEdit} settings={settings} templates={templates} onToast={onToast} />
                </div>
              )}
            </section>

            {canEdit && (
              <>
                {/* 마지막 카드·템플릿이 하단 고정 버튼에 가려지지 않게 여백을 둔다 (v107M2) */}
                <div aria-hidden="true" className="h-14" />
                <div className="sticky bottom-3 z-30">
                  <button type="button" onClick={() => setAddCardOpen(true)}
                    className="w-full h-14 rounded-2xl bg-slate-900 text-white text-base sm:text-lg font-extrabold shadow-lg flex items-center justify-center gap-1.5 hover:bg-slate-700">
                    <Plus className="w-5 h-5" /> 카드 추가
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {tab === 'calendar' && (
          <section className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-3">
            <div data-calendar-toolbar className="sticky top-[57px] z-20 bg-white/95 backdrop-blur flex items-center gap-1.5 flex-wrap py-2 -my-1">
              <button type="button" aria-label="이전 달"
                onClick={() => jumpCalMonth(-1)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"><ChevronLeft className="w-6 h-6" /></button>
              <p className="text-xl sm:text-2xl font-extrabold text-slate-900">{calVisible.year}년 {calVisible.month + 1}월</p>
              <button type="button" aria-label="다음 달"
                onClick={() => jumpCalMonth(1)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"><ChevronRight className="w-6 h-6" /></button>
              <span className="ml-auto flex items-center gap-1">
                <button type="button" onClick={goTodayCalendar}
                  className="h-10 px-3.5 rounded-lg text-sm font-bold bg-blue-600 text-white hover:bg-blue-700">
                  오늘
                </button>
                <button type="button" onClick={goTomorrowCalendar}
                  className="h-10 px-3.5 rounded-lg text-sm font-bold bg-blue-50 text-blue-700 hover:bg-blue-100">
                  내일
                </button>
              </span>
              <ToggleSwitch label="🔒 개인카드만" checked={privateOnly} onChange={setPrivateOnly} />
              <ToggleSwitch label="토·일 표시" checked={showWeekend} onChange={setShowWeekend} />
              {canEdit && (
                <button type="button" onClick={() => openLeaveAdd(selected)}
                  className="flex items-center gap-1 h-10 px-3.5 rounded-lg bg-rose-50 text-rose-700 text-sm font-bold hover:bg-rose-100">
                  <Plus className="w-4 h-4" /> 연차 추가
                </button>
              )}
              {canEdit && (
                <button type="button" onClick={() => { setCalAddDate(selected); setCalAddTitle(''); setCalAddText(''); }}
                  className="flex items-center gap-1 h-10 px-3.5 rounded-lg bg-slate-900 text-white text-sm font-bold hover:bg-slate-700">
                  <Plus className="w-4 h-4" /> 카드 추가
                </button>
              )}
            </div>
            {moveModeCard && (
              <p className="text-sm font-bold text-slate-800 bg-slate-100 rounded-lg px-3 py-2">
                '{moveModeCard.title}' 옮길 날짜를 눌러주세요.
                <button type="button" onClick={() => setMoveModeCard(null)} className="ml-2 underline">취소</button>
              </p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {['차주임','진과장','장과장','장주임'].map((n) => (
                <span key={n} className={`px-2.5 py-1 rounded text-sm sm:text-base font-extrabold ${dutyCalendarClass(n)}`}>{n}</span>
              ))}
            </div>
            {/* 연속 달력 (v90): 월이 바뀌어도 빈칸 없이 31일 다음 칸에 바로 1일이 온다.
                년월은 매월 1일 칸 위쪽 표시로 구분한다. */}
            <div className={`grid ${showWeekend ? 'grid-cols-7' : 'grid-cols-5'} gap-1 text-center text-base font-extrabold text-slate-500`}>
              {(showWeekend ? ['일', '월', '화', '수', '목', '금', '토'] : ['월', '화', '수', '목', '금']).map((w) => <div key={w} className="py-1">{w}</div>)}
            </div>
            <div className={`grid ${showWeekend ? 'grid-cols-7' : 'grid-cols-5'} gap-1`}
              onClickCapture={(e) => {
                if (!moveModeCard) return;
                const cell = (e.target as HTMLElement).closest('[data-cal-date]');
                const target = cell?.getAttribute('data-cal-date');
                if (!target) return;
                e.preventDefault(); e.stopPropagation();
                const card = moveModeCard; setMoveModeCard(null);
                if (card.date !== target && canEdit) { void patchCard(card, { date: target }); onToast(`'${card.title}' 날짜를 ${target}로 옮겼습니다.`); }
                setSelected(target);
              }}>
              {calCells.map((key) => {
                const dayCards = calCardsByDate.get(key) ?? [];
                const hol = holidayFor(key);
                const dow = (parseDateKey(key) ?? new Date()).getDay();
                const monday = dow === 1;
                return (
                  <div key={key} data-cal-date={key}
                    onClick={() => {
                      if (moveModeCard) {
                        const card = moveModeCard; setMoveModeCard(null);
                        if (card.date !== key && canEdit) { void patchCard(card, { date: key }); onToast(`'${card.title}' 날짜를 ${key}로 옮겼습니다.`); }
                        setSelected(key); return;
                      }
                      setSelected(key);
                      // 모바일: 카드 제목 대신 개수만 보이므로 누르면 날짜별 팝업으로 본다.
                      if (window.innerWidth < 640) { setDayListDate(key); return; }
                      setOpenId(null); setTab('cards');
                    }}
                    className={`relative scroll-mt-44 sm:scroll-mt-32 rounded-lg border-2 px-1.5 py-1.5 text-left min-h-[92px] sm:min-h-[148px] cursor-pointer transition-colors overflow-hidden ${
                      dragOverDate === key ? 'bg-slate-100 border-slate-400'
                      : key === todayKey() ? 'bg-blue-50 border-blue-600 shadow-[inset_0_0_0_1px_#2563eb]'
                      : key === selected ? 'bg-slate-50 border-slate-300' : 'bg-white border-transparent hover:bg-slate-50'}`}>
                    {Number(key.slice(8)) === 1 && (
                      <span className="block text-[11px] sm:text-xs font-extrabold text-slate-500 leading-tight truncate pr-6">
                        {key.slice(0, 4)}년 {Number(key.slice(5, 7))}월
                      </span>
                    )}
                    <span className="flex items-center gap-1.5 h-6 pr-6 min-w-0">
                      <span className={`shrink-0 text-base sm:text-lg font-extrabold tabular-nums ${key === todayKey() ? 'bg-blue-600 text-white rounded-full px-1.5' : hol ? 'text-red-600' : 'text-slate-800'}`}>
                        {Number(key.slice(8))}
                      </span>
                      {key === todayKey() && <span className="shrink-0 text-xs sm:text-sm font-extrabold text-blue-600">오늘</span>}
                      {key === addDaysKey(todayKey(), 1) && <span className="shrink-0 text-xs sm:text-sm font-extrabold text-blue-500">내일</span>}
                      {hol && <span className="min-w-0 text-xs sm:text-sm font-extrabold text-red-600 truncate">{hol}</span>}
                    </span>
                    <button type="button" disabled={!canEdit} title="눌러서 당직 교체"
                      onClick={(e) => { e.stopPropagation(); openDutyEdit(key); }}
                      className={`block w-full text-left text-[13px] sm:text-[15px] font-extrabold px-2 py-1 truncate rounded ${dutyCalendarClass(dutyName(key))}`}>
                      {dutyName(key)}
                    </button>
                    {canEdit && (
                      <button type="button" aria-label={`${key} 카드 추가`}
                        onClick={(e) => { e.stopPropagation(); setSelected(key); setCalAddDate(key); setCalAddTitle(''); setCalAddText(''); }}
                        className="absolute top-1 right-1 w-6 h-6 rounded-md bg-slate-100 text-slate-500 hover:bg-slate-900 hover:text-white flex items-center justify-center">
                        <Plus className="w-4 h-4" />
                      </button>
                    )}
                    {(leaves[key] ?? []).map((l) => (
                      <button key={`${l.source}-${l.id}-${l.who}-${l.note}`} type="button"
                        title="눌러서 연차 수정, 끌어서 다른 날짜로 이동"
                        onClick={(e) => { e.stopPropagation(); if (Date.now() - suppressChipClickRef.current < 400) return; setSelected(key); if (canEdit) openLeaveEdit(l); }}
                        onPointerDown={(e) => {
                          if (e.pointerType === 'touch' || !canEdit) return;
                          const startX = e.clientX; const startY = e.clientY; let moved = false;
                          const move = (ev: PointerEvent) => {
                            if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) > 12) moved = true;
                            if (!moved) return;
                            const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-cal-date]');
                            setDragOverDate(el?.getAttribute('data-cal-date') ?? null);
                          };
                          const up = (ev: PointerEvent) => {
                            window.removeEventListener('pointermove', move);
                            window.removeEventListener('pointerup', up);
                            setDragOverDate(null);
                            if (!moved) return;
                            suppressChipClickRef.current = Date.now();
                            const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-cal-date]');
                            const target = el?.getAttribute('data-cal-date');
                            if (target && target !== key) void moveLeave(l, target);
                          };
                          window.addEventListener('pointermove', move);
                          window.addEventListener('pointerup', up);
                        }}
                        className="block w-full text-left text-xs sm:text-sm font-extrabold text-slate-900 bg-pink-50 border-l-4 border-pink-500 rounded px-2 py-1 truncate mt-1.5 cursor-grab active:cursor-grabbing">
                        {l.who} {l.note || '휴가'}
                      </button>
                    ))}
                    {/* 모바일: 당직·휴가자만 표시하고 나머지는 개수만, 누르면 팝업 */}
                    {(dayCards.length + (monday ? 1 : 0)) > 0 && (
                      <button type="button"
                        onClick={(e) => { e.stopPropagation(); setSelected(key); setDayListDate(key); }}
                        className="sm:hidden block w-full text-center text-[13px] font-extrabold text-slate-700 bg-slate-100 rounded px-1 py-1.5 mt-1.5">
                        카드 {dayCards.length + (monday ? 1 : 0)}개
                      </button>
                    )}
                    {/* 큰 화면: 모든 카드 제목 표시 */}
                    <span className="hidden sm:block">
                      {monday && (
                        <button type="button"
                          onClick={(e) => { e.stopPropagation(); setModalWaterDate(key); }}
                          className="block w-full text-left text-[13px] sm:text-[15px] leading-snug rounded px-2 py-1 mt-1.5 truncate whitespace-nowrap bg-white border-l-4 border-sky-500 text-slate-900 font-extrabold">
                          💧 물 입고
                        </button>
                      )}
                      {dayCards.map((c) => (
                        <button key={c.id} type="button"
                          title="끌어서 다른 날짜로 옮길 수 있습니다. 우클릭·길게 누르면 메뉴가 열립니다."
                          onContextMenu={cardMenuHandlers(c).onContextMenu}
                          onPointerDown={(e) => {
                            if (e.pointerType === 'touch') { cardMenuHandlers(c).onPointerDown(e); return; }
                            if (!canEdit) return;
                            const startX = e.clientX; const startY = e.clientY; let moved = false;
                            const move = (ev: PointerEvent) => {
                              if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) > 12) moved = true;
                              if (!moved) return;
                              const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-cal-date]');
                              setDragOverDate(el?.getAttribute('data-cal-date') ?? null);
                            };
                            const up = (ev: PointerEvent) => {
                              window.removeEventListener('pointermove', move);
                              window.removeEventListener('pointerup', up);
                              setDragOverDate(null);
                              if (!moved) return;
                              suppressChipClickRef.current = Date.now();
                              const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-cal-date]');
                              const target = el?.getAttribute('data-cal-date');
                              if (target && target !== key) { void patchCard(c, { date: target }); onToast(`'${c.title}' 날짜를 ${target}로 옮겼습니다.`); }
                            };
                            window.addEventListener('pointermove', move);
                            window.addEventListener('pointerup', up);
                          }}
                          onPointerMove={cardMenuHandlers(c).onPointerMove}
                          onPointerUp={clearLongPress}
                          onPointerCancel={clearLongPress}
                          onPointerLeave={clearLongPress}
                          onClick={(e) => { e.stopPropagation(); if (Date.now() - suppressChipClickRef.current < 400) return; setSelected(key); setModalCard(c); }}
                          className={`block w-full text-left text-[13px] sm:text-[15px] leading-snug font-bold rounded px-2 py-1 mt-1.5 truncate whitespace-nowrap select-none [-webkit-touch-callout:none] cursor-grab active:cursor-grabbing ${CALENDAR_STYLE[c.kind ?? '기타']}`}>
                          {isCompanyWaiting(c) && <span className="px-1 rounded bg-red-500 text-white font-bold" aria-label="미등록">미등록</span> }
                          {c.isPrivate && <span aria-label="개인 카드">🔒 </span>}
                          {c.title}
                        </button>
                      ))}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {tab === 'expense' && (
          <ExpenseView workspaceId={workspaceId} nickname={nickname} canEdit={canEdit} onToast={onToast}
            nodes={nodes} githubConfig={githubConfig} />
        )}

        {tab === 'trash' && (
          <>
            {(() => {
              const allTrash = [...trashCards, ...privateCards.filter((c) => c.trashedAt)]
                .sort((a, b) => (b.trashedAt ?? '').localeCompare(a.trashedAt ?? ''));
              return (
                <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="flex items-center gap-2 px-4 h-12 text-base font-bold text-slate-800">
                    <Trash2 className="w-5 h-5 text-slate-500" /> 휴지통
                    {trashLoaded && <span className="text-sm font-bold text-slate-400">{allTrash.length}개</span>}
                  </div>
                    <div className="border-t border-slate-100 divide-y divide-slate-100">
                      {!trashLoaded ? (
                        <p className="px-4 py-4 text-sm text-slate-500">휴지통을 불러오는 중입니다.</p>
                      ) : allTrash.length === 0 ? (
                        <p className="px-4 py-4 text-sm text-slate-500">휴지통이 비어 있습니다. 삭제한 카드는 여기로 오고 복구할 수 있습니다.</p>
                      ) : allTrash.map((c) => (
                        <div key={`${c.isPrivate ? 'p' : 's'}-${c.id}`} className="flex items-center gap-2 px-4 py-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-base font-bold text-slate-900 break-words">
                              {c.isPrivate && '🔒 '}{CATEGORY_ICONS[c.category ?? '기타']} {c.title}
                            </p>
                            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                              {c.date} · {c.kind ?? '기타'}{c.trashedBy ? ` · ${c.trashedBy} 삭제` : ''}
                            </p>
                          </div>
                          {canEdit && (
                            <>
                              <button type="button" onClick={() => void restoreCard(c)}
                                className="shrink-0 h-10 px-3.5 rounded-lg bg-blue-50 text-blue-700 text-sm font-bold hover:bg-blue-100">복구</button>
                              <button type="button" onClick={() => void permanentDeleteCard(c)}
                                className="shrink-0 h-10 px-3.5 rounded-lg bg-red-50 text-red-700 text-sm font-bold hover:bg-red-100">영구 삭제</button>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                </section>
              );
            })()}
          </>
        )}

      </div>

      {(modalCard || modalWaterDate || dayListDate || calAddDate || editCard || leaveModal || addCardOpen || dutyModalDate) && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4"
          onClick={closeModal} role="dialog" aria-modal="true">
          <div className="bg-white w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl shadow-xl"
            onClick={(e) => e.stopPropagation()}>
            <div className="sticky top-0 bg-white flex items-center gap-2 px-4 py-3 border-b border-slate-100 z-10">
              <p className="flex-1 min-w-0 text-base sm:text-lg font-bold text-slate-900 truncate">
                {dutyModalDate ? '당직 교체'
                  : addCardOpen ? '카드 추가'
                  : leaveModal ? (leaveModal.edit ? '연차 수정' : '연차 추가')
                  : editCard ? '카드 수정'
                  : modalCard
                  ? `${CATEGORY_ICONS[modalCard.category ?? '기타']} ${modalCard.title}`
                  : modalWaterDate ? '💧 물 입고'
                  : calAddDate ? '카드 추가'
                  : `${dayListDate ? formatDateLabel(dayListDate) : ''} 카드`}
              </p>
              <button type="button" aria-label="팝업 닫기" onClick={closeModal}
                className="shrink-0 w-9 h-9 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 flex items-center justify-center">
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalCard && !editCard && (
              <div>
                <div className="flex items-center gap-2 px-4 pt-3 flex-wrap">
                  <span className="text-sm text-slate-500">{formatDateLabel(modalCard.date)} · {modalCard.date}</span>
                  <span className={`px-2 py-0.5 rounded text-xs font-bold ${KIND_STYLES[modalCard.kind ?? '기타']}`}>{modalCard.kind ?? '기타'}</span>
                  <span className="text-sm text-slate-500">{modalCard.category ?? '기타'}</span>
                  {canEdit && (
                    <button type="button"
                      onClick={() => {
                        const next = { ...modalCard, done: !modalCard.done };
                        setModalCard(next);
                        void patchCard(modalCard, { done: next.done });
                      }}
                      className={`ml-auto h-9 px-3 rounded-lg text-sm font-bold inline-flex items-center gap-1 ${
                        modalCard.done ? 'bg-slate-100 text-slate-600' : 'bg-blue-600 text-white'}`}>
                      <Check className="w-4 h-4" />{modalCard.done ? '완료 취소' : '완료 체크'}
                    </button>
                  )}
                </div>
                <CardDetail
                  card={modalCard}
                  kids={modalCard.folderId ? childrenOf(modalCard.folderId) : []}
                  canEdit={canEdit}
                  workspaceId={workspaceId} user={user} nickname={nickname} githubConfig={githubConfig}
                  nodeById={nodeById} onToast={onToast}
                  onSaveText={(text) => void patchCard(modalCard, { text })}
                  onPatch={(patch) => { setModalCard({ ...modalCard, ...patch }); void patchCard(modalCard, patch); }}
                  onDelete={() => void deleteCard(modalCard)}
                  onTogglePrivate={() => void togglePrivateCard(modalCard)}
                  onAttachPhotos={(files) => attachPhotosToCard(modalCard, files)}
                  folders={nodes.filter((n) => n.type === 'folder' && !n.isTrashed)}
                  onCreateWorkFolder={() => createAndLinkWorkFolder(modalCard)}
                  onOpenFolder={onOpenFolder}
                />
              </div>
            )}

            {modalWaterDate && (
              <div className="p-4">
                <WaterCard workspaceId={workspaceId} nickname={nickname} canEdit={canEdit}
                  selected={modalWaterDate} onToast={onToast} defaultOpen />
              </div>
            )}

            {dayListDate && !modalCard && !modalWaterDate && !leaveModal && (
              <div className="p-4 space-y-3">
                <button type="button" disabled={!canEdit}
                  onClick={() => openDutyEdit(dayListDate)}
                  className={`w-full text-left rounded px-4 py-3 ${dutyCalendarClass(dutyName(dayListDate))}`}>
                  <span className="text-base sm:text-lg font-bold text-slate-900">당직 {dutyName(dayListDate)}</span>
                  <span className="block text-xs sm:text-sm text-slate-500 mt-0.5">눌러서 당직 교체</span>
                </button>
                {(leaves[dayListDate] ?? []).map((l) => (
                  <button key={`${l.source}-${l.id}-${l.who}-${l.note}`} type="button" disabled={!canEdit}
                    onClick={() => openLeaveEdit(l)}
                    className="w-full text-left bg-pink-50 border-l-4 border-pink-500 rounded px-4 py-3">
                    <span className="text-base sm:text-lg font-bold text-slate-900">{l.who} {l.note || '휴가'}</span>
                    <span className="block text-xs sm:text-sm text-slate-500 mt-0.5">눌러서 수정·삭제·날짜 이동</span>
                  </button>
                ))}
                {canEdit && (
                  <button type="button" onClick={() => openLeaveAdd(dayListDate)}
                    className="w-full h-12 rounded-2xl bg-rose-50 text-rose-700 text-base font-bold hover:bg-rose-100">
                    + 이 날짜에 연차 추가
                  </button>
                )}
                {isMondayKey(dayListDate) && (
                  <button type="button" onClick={() => { setModalWaterDate(dayListDate); setDayListDate(null); }}
                    className="w-full text-left bg-white border-l-4 border-sky-500 rounded px-4 py-3">
                    <span className="text-base sm:text-lg font-bold text-slate-900">💧 물 입고</span>
                    <span className="block text-xs sm:text-sm text-slate-500 mt-0.5">매주 월요일 · 수량 체크</span>
                  </button>
                )}
                {sortCards([...monthCards, ...privateCards].filter((c) => c.date === dayListDate)).map((c) => (
                  <div key={c.id} {...cardMenuHandlers(c)} className="flex gap-2 select-none [-webkit-touch-callout:none]">
                  <button type="button"
                    onClick={() => { if (menuClickSuppressed()) return; setSelected(dayListDate); setModalCard(c); setDayListDate(null); }}
                    className={`flex-1 min-w-0 text-left rounded px-4 py-3 ${CALENDAR_STYLE[c.kind ?? '기타']}`}>
                    <span className="text-lg sm:text-xl font-bold text-slate-900">
                      {CATEGORY_ICONS[c.category ?? '기타']} {c.title}
                    </span>
                    <span className="block text-xs sm:text-sm text-slate-500 mt-0.5">
                      {c.category ?? '기타'} · {c.kind ?? '기타'}
                      {isCompanyWaiting(c) && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-500 text-white font-bold">미등록</span>}
                    </span>
                  </button>
                  {canEdit && (
                    <button type="button" aria-label="날짜 옮기기"
                      onClick={() => { setMoveModeCard(c); setDayListDate(null); setTab('calendar'); }}
                      className="shrink-0 px-3 rounded-2xl bg-slate-100 text-slate-700 text-sm font-bold">
                      날짜<br />옮기기
                    </button>
                  )}
                  </div>
                ))}
                {monthCards.filter((c) => c.date === dayListDate).length === 0 && !isMondayKey(dayListDate) && (leaves[dayListDate] ?? []).length === 0 && (
                  <p className="text-sm text-slate-500">이 날짜 카드가 없습니다.</p>
                )}
                {canEdit && (
                  <button type="button" onClick={() => { setCalAddDate(dayListDate); setDayListDate(null); setCalAddTitle(''); setCalAddText(''); }}
                    className="w-full h-12 rounded-2xl bg-slate-900 text-white text-base font-bold">
                    + 이 날짜에 카드 추가
                  </button>
                )}
              </div>
            )}

            {leaveModal && (
              <div className="p-4 space-y-3">
                <label className="block text-sm font-bold text-slate-500">날짜 (바꾸면 달력에서 옮겨집니다)
                  <input type="date" value={leaveDate} onChange={(e) => setLeaveDate(e.target.value)}
                    className="mt-1 block w-full h-12 px-3 rounded-xl border border-slate-200 text-base text-slate-900" />
                </label>
                <div>
                  <p className="text-sm font-bold text-slate-500 mb-1.5">사람 (다른 사람 연차도 대신 수정할 수 있습니다)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {LEAVE_PEOPLE.map((name) => (
                      <button key={name} type="button" onClick={() => setLeaveWho(name)}
                        className={`h-11 px-4 rounded-xl text-base font-extrabold ${leaveWho === name ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-rose-50'}`}>
                        {name}
                      </button>
                    ))}
                  </div>
                  <input value={leaveWho} onChange={(e) => setLeaveWho(e.target.value)}
                    aria-label="연차 사람 직접 입력" placeholder="이름 직접 입력"
                    className="mt-2 block w-full h-12 px-3 rounded-xl border border-slate-200 text-base font-bold text-slate-900" />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-500 mb-1.5">구분</p>
                  <div className="flex flex-wrap gap-1.5">
                    {LEAVE_NOTES.map((note) => (
                      <button key={note} type="button" onClick={() => setLeaveNote(note)}
                        className={`h-11 px-3.5 rounded-xl text-base font-extrabold ${leaveNote === note ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
                        {note}
                      </button>
                    ))}
                  </div>
                </div>
                <button type="button" disabled={busy || !leaveWho.trim() || !parseDateKey(leaveDate)}
                  onClick={() => void saveLeave()}
                  className="w-full h-12 rounded-2xl bg-rose-600 text-white text-base font-bold disabled:opacity-50">
                  {busy ? '저장 중…' : leaveModal.edit ? '연차 수정 저장' : '연차 추가'}
                </button>
                {leaveModal.edit && (
                  <button type="button" disabled={busy}
                    onClick={() => { const l = leaveModal.edit; if (l) void deleteLeave(l); }}
                    className="w-full h-12 rounded-2xl bg-red-50 text-red-700 text-base font-bold disabled:opacity-50">
                    연차 삭제
                  </button>
                )}
              </div>
            )}

            {editCard && (
              <div className="p-4 space-y-3">
                <label className="block text-sm font-bold text-slate-500">제목
                  <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} autoFocus
                    className="mt-1 block w-full h-11 px-3 rounded-xl border border-slate-200 text-base font-bold text-slate-900" />
                </label>
                <label className="block text-sm font-bold text-slate-500">날짜
                  <input type="date" value={editDate} onChange={(e) => setEditDate(e.target.value)}
                    className="mt-1 block w-full h-12 px-3 rounded-xl border border-slate-200 text-base text-slate-900" />
                </label>
                <div className="flex gap-2">
                  <select value={editCategory} onChange={(e) => setEditCategory(e.target.value as FacilityCategory)}
                    aria-label="1차 분류" className="h-12 px-2 rounded-xl border border-slate-200 bg-white text-sm font-bold">
                    {FACILITY_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_ICONS[c]} {c}</option>)}
                  </select>
                  <select value={editKind} onChange={(e) => setEditKind(e.target.value as FacilityKind)}
                    aria-label="2차 분류" className="h-12 px-2 rounded-xl border border-slate-200 bg-white text-sm font-bold">
                    {FACILITY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </div>
                <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                  <input type="checkbox" checked={editPrivate}
                    disabled={!canMakeCardPrivate(editCard, user.uid, nickname)}
                    onChange={(e) => setEditPrivate(e.target.checked)}
                    className="w-5 h-5 accent-slate-700 disabled:opacity-40" />
                  🔒 개인 카드 (나만 보기)
                  {!canMakeCardPrivate(editCard, user.uid, nickname) && (
                    <span className="text-xs font-bold text-slate-400">본인이 작성한 카드만 바꿀 수 있습니다</span>
                  )}
                </label>
                <button type="button" disabled={busy || !editTitle.trim() || !parseDateKey(editDate)} onClick={() => void saveEditCard()}
                  className="w-full h-12 rounded-2xl bg-blue-600 text-white text-base font-bold disabled:opacity-50">
                  {busy ? '저장 중…' : '수정 저장'}
                </button>
              </div>
            )}

            {addCardOpen && (
              <div className="p-4 space-y-2.5">
                <p className="text-sm font-bold text-slate-500">{formatDateLabel(selected)} · {selected}</p>
                <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleAddCard(); }}
                  placeholder="새 카드 제목"
                  autoFocus className="block w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-base sm:text-lg font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/40" />
                <MarkdownEditor value={newText} onChange={setNewText} showPreview
                  maxLength={MAX_TEXT_LENGTH} rows={9} placeholder="내용 (선택)"
                  ariaLabel="새 카드 내용" />
                <PhotoAttachPicker files={newFiles} onChange={setNewFiles} disabled={busy} />
                <div className="flex gap-2 flex-wrap items-center">
                  <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                    <input type="checkbox" checked={newAsTemplate}
                      onChange={(e) => setNewAsTemplate(e.target.checked)}
                      className="w-5 h-5 accent-blue-600" />
                    템플릿으로도 추가
                  </label>
                  <label className="flex items-center gap-2 text-sm font-bold text-red-700">
                    <input type="checkbox" checked={newCompanyWaiting}
                      onChange={(e) => setNewCompanyWaiting(e.target.checked)}
                      className="w-5 h-5 accent-red-600" />
                    미등록
                  </label>
                  <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                    <input type="checkbox" checked={newPrivate}
                      onChange={(e) => setNewPrivate(e.target.checked)}
                      className="w-5 h-5 accent-slate-700" />
                    🔒 개인 카드 (나만 보기)
                  </label>
                  {newAsTemplate && (
                    <select value={newCycle} onChange={(e) => setNewCycle(e.target.value as FacilityCycle)}
                      aria-label="템플릿 주기" className="h-11 px-2 rounded-xl border border-slate-200 bg-white text-base font-bold">
                      {(Object.keys(CYCLE_LABELS) as FacilityCycle[]).map((c) =>
                        <option key={c} value={c}>{CYCLE_LABELS[c]}</option>)}
                    </select>
                  )}
                  {newAsTemplate && newCycle !== 'none' && (
                    <span className="text-xs text-slate-500">이 날짜 요일/날짜 기준으로 자동 생성됩니다</span>
                  )}
                </div>
                <div className="flex gap-2">
                  <select value={newCategory} onChange={(e) => setNewCategory(e.target.value as FacilityCategory)}
                    aria-label="1차 분류" className="flex-1 min-w-0 h-12 px-2 rounded-xl border border-slate-200 bg-white text-base font-bold">
                    {FACILITY_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_ICONS[c]} {c}</option>)}
                  </select>
                  <select value={newKind} onChange={(e) => setNewKind(e.target.value as FacilityKind)}
                    aria-label="2차 분류" className="flex-1 min-w-0 h-12 px-2 rounded-xl border border-slate-200 bg-white text-base font-bold">
                    {FACILITY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                  <button type="button" disabled={busy || !newTitle.trim()} onClick={() => void handleAddCard()}
                    className="shrink-0 flex items-center gap-1.5 h-12 px-5 rounded-xl bg-blue-600 text-white text-base font-bold hover:bg-blue-700 disabled:opacity-50">
                    {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Plus className="w-5 h-5" />}
                    카드 추가
                  </button>
                </div>
              </div>
            )}

            {dutyModalDate && (
              <div className="p-4 space-y-3">
                <p className="text-sm font-bold text-slate-500">
                  {formatDateLabel(dutyModalDate)} · {dutyModalDate} · 기본 순환 {gunchimDutyFor(dutyModalDate)}
                  {dutyOverrides[dutyModalDate] ? ` · 지금 ${dutyOverrides[dutyModalDate]}(으)로 교체됨` : ''}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {LEAVE_PEOPLE.slice(0, 4).map((name) => (
                    <button key={name} type="button" onClick={() => setDutyWho(name)}
                      className={`h-11 px-4 rounded-xl text-base font-extrabold ${dutyWho === name ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
                      {name}
                    </button>
                  ))}
                </div>
                <input value={dutyWho} onChange={(e) => setDutyWho(e.target.value)}
                  aria-label="당직자 직접 입력" placeholder="이름 직접 입력"
                  className="block w-full h-11 px-3 rounded-xl border border-slate-200 text-base font-bold text-slate-900" />
                <button type="button" disabled={busy || !dutyWho.trim()}
                  onClick={() => void saveDuty()}
                  className="w-full h-12 rounded-2xl bg-slate-900 text-white text-base font-bold disabled:opacity-50">
                  {busy ? '저장 중…' : '당직 교체 저장'}
                </button>
                {dutyOverrides[dutyModalDate] && (
                  <button type="button" disabled={busy} onClick={() => void resetDuty()}
                    className="w-full h-12 rounded-2xl bg-slate-100 text-slate-700 text-base font-bold disabled:opacity-50">
                    기본 순환으로 되돌리기
                  </button>
                )}
              </div>
            )}

            {calAddDate && (
              <div className="p-4 space-y-3">
                <label className="block text-sm font-bold text-slate-500">
                  날짜
                  <input type="date" value={calAddDate}
                    onChange={(e) => { if (parseDateKey(e.target.value)) setCalAddDate(e.target.value); }}
                    className="mt-1 block w-full h-12 px-3 rounded-xl border border-slate-200 text-base text-slate-900" />
                </label>
                <input value={calAddTitle} onChange={(e) => setCalAddTitle(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleCalAddCard(); }}
                  placeholder="새 카드 제목" autoFocus
                  className="block w-full h-11 px-3 rounded-xl border border-slate-200 text-base sm:text-lg font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/40" />
                <MarkdownEditor value={calAddText} onChange={setCalAddText} showPreview
                  maxLength={MAX_TEXT_LENGTH} rows={9} placeholder="내용 (선택)"
                  ariaLabel="새 카드 내용" />
                <PhotoAttachPicker files={calAddFiles} onChange={setCalAddFiles} disabled={busy} />
                <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                  <input type="checkbox" checked={calAddPrivate}
                    onChange={(e) => setCalAddPrivate(e.target.checked)}
                    className="w-5 h-5 accent-slate-700" />
                  🔒 개인 카드 (나만 보기)
                </label>
                <div className="flex gap-2">
                  <select value={calAddCategory} onChange={(e) => setCalAddCategory(e.target.value as FacilityCategory)}
                    aria-label="1차 분류" className="flex-1 min-w-0 h-12 px-2 rounded-xl border border-slate-200 bg-white text-base font-bold">
                    {FACILITY_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_ICONS[c]} {c}</option>)}
                  </select>
                  <select value={calAddKind} onChange={(e) => setCalAddKind(e.target.value as FacilityKind)}
                    aria-label="2차 분류" className="flex-1 min-w-0 h-12 px-2 rounded-xl border border-slate-200 bg-white text-base font-bold">
                    {FACILITY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                  <button type="button" disabled={busy || !calAddTitle.trim()} onClick={() => void handleCalAddCard()}
                    className="shrink-0 h-12 px-5 rounded-xl bg-blue-600 text-white text-base font-bold disabled:opacity-50 flex items-center justify-center gap-1.5">
                    {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Plus className="w-5 h-5" />}
                    카드 추가
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {cardMenu && (
        <div className="fixed inset-0 z-[70]" role="menu" aria-label="카드 메뉴"
          onClick={() => setCardMenu(null)}
          onContextMenu={(e) => { e.preventDefault(); setCardMenu(null); }}>
          <div className="fixed w-[248px] max-h-[92vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200 py-1.5"
            style={{ left: cardMenu.x, top: cardMenu.y }}
            onClick={(e) => e.stopPropagation()}>
            <p className="px-4 pt-2 pb-1.5 text-sm font-bold text-slate-900 break-words">
              {cardMenu.card.isPrivate ? '🔒 ' : ''}{cardMenu.card.title}
              <span className="block text-xs font-medium text-slate-400 mt-0.5">{cardMenu.card.date} · {cardMenu.card.category ?? '기타'} · {cardMenu.card.kind ?? '기타'}</span>
            </p>
            {(() => {
              const c = cardMenu.card;
              const item = (label: string, Icon: typeof Copy, action: () => void, danger = false, disabled = false) => (
                <button key={label} type="button" role="menuitem" disabled={disabled}
                  onClick={() => { setCardMenu(null); action(); }}
                  className={`w-full flex items-center gap-2.5 px-4 h-11 text-left text-[15px] font-bold disabled:opacity-40 ${
                    danger ? 'text-red-600 hover:bg-red-50' : 'text-slate-800 hover:bg-slate-50'}`}>
                  <Icon className="w-4.5 h-4.5 shrink-0" />{label}
                </button>
              );
              return (
                <>
                  {item('열기', FolderOpen, () => { setSelected(c.date); setModalCard(c); })}
                  {canEdit && item('수정', Pencil, () => { setModalCard(null); setDayListDate(null); openEditCard(c); })}
                  {canEdit && item('복제', Copy, () => void duplicateCard(c))}
                  {canEdit && item(c.done ? '완료 취소' : '완료 체크', Check,
                    () => void patchCard(c, { done: !c.done }))}
                  {canEdit && item(isCompanyWaiting(c) ? '미등록 해제' : '미등록 체크', ClipboardList,
                    () => {
                      if (isCompanyWaiting(c) && !window.confirm(`'${c.title}' 미등록을 해제할까요?`)) return;
                      void patchCard(c, { companyStatus: isCompanyWaiting(c) ? '' : 'waiting' });
                    })}
                  {canEdit && item('날짜 옮기기', CalendarClock, () => {
                    setModalCard(null); setDayListDate(null);
                    if (tab === 'calendar') setMoveModeCard(c); else openEditCard(c);
                  })}
                  {canEdit && item(
                    c.isPrivate ? '개인 카드 해제'
                      : canMakeCardPrivate(c, user.uid, nickname) ? '개인 카드로 변경' : '개인 카드로 변경 (본인 카드만)',
                    c.isPrivate ? LockOpen : Lock, () => void togglePrivateCard(c),
                    false, !canMakeCardPrivate(c, user.uid, nickname))}
                  {canEdit && item('템플릿으로 추가', LayoutTemplate, () => void addCardAsTemplate(c))}
                  {c.folderId && onOpenFolder && item('NAS 폴더에서 열기', FolderOpen,
                    () => onOpenFolder(c.folderId))}
                  {canEdit && <div className="my-1 border-t border-slate-100" />}
                  {canEdit && item('삭제', Trash2, () => void deleteCard(c), true)}
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}

function CardDetail({
  card, kids, canEdit, workspaceId, user, nickname, githubConfig, nodeById, onToast, onSaveText, onPatch, onDelete, onTogglePrivate, onAttachPhotos, folders, onCreateWorkFolder, onOpenFolder,
}: {
  card: FacilityCard;
  kids: NasNode[];
  canEdit: boolean;
  workspaceId: string;
  user: User;
  nickname: string;
  githubConfig: GitHubStorageConfig | null;
  nodeById: Map<string, NasNode>;
  onToast: (message: string, kind?: 'default' | 'error', options?: ToastOptions) => void;
  onSaveText: (text: string) => void;
  onPatch: (patch: Partial<FacilityCard>) => void;
  onDelete: () => void;
  onTogglePrivate: () => void;
  onAttachPhotos: (files: File[]) => Promise<PhotoUploadResult>;
  folders: NasNode[];
  onCreateWorkFolder: () => Promise<void>;
  onOpenFolder?: (folderId: string) => void;
}) {
  const [draft, setDraft] = useState(card.text);
  const [uploading, setUploading] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [folderQuery, setFolderQuery] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const timerRef = useRef<number | null>(null);

  const pendingTextRef = useRef<string | null>(null);
  const saveTextRef = useRef(onSaveText);
  saveTextRef.current = onSaveText;

  useEffect(() => {
    setDraft(card.text); setFolderQuery(''); pendingTextRef.current = null;
  }, [card.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 다른 기기에서 바뀐 내용은 내가 편집 중이 아닐 때만 받아온다.
  // (v105M2: 한 글자 치면 저장되며 보기 모드로 넘어가 수정이 막히던 버그 수정)
  useEffect(() => {
    if (pendingTextRef.current === null && card.text !== draft) setDraft(card.text);
  }, [card.text]); // eslint-disable-line react-hooks/exhaustive-deps

  // 카드를 닫을 때 아직 저장 안 된 내용이 있으면 마저 저장한다.
  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    if (pendingTextRef.current !== null) saveTextRef.current(pendingTextRef.current);
  }, []);

  const handleText = (value: string) => {
    setDraft(value);
    if (!canEdit) return;
    pendingTextRef.current = value;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      pendingTextRef.current = null;
      onSaveText(value);
    }, 700);
  };

  const handleUpload = async () => {
    if (selectedFiles.length === 0 || uploading) return;
    setUploading(true);
    try {
      const result = await onAttachPhotos(selectedFiles);
      // 실패한 사진만 남겨 바로 다시 올릴 수 있게 한다.
      setSelectedFiles(result.failedFiles);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '사진 업로드에 실패했습니다. 선택한 사진은 남겨뒀습니다.', 'error');
    } finally {
      setUploading(false);
    }
  };

                  // 폴더 연결: 전체 목록을 끌고 오지 않고 검색했을 때 맞는 폴더만 보여준다.
  const linkedFolder = card.folderId ? nodeById.get(card.folderId) : undefined;
  const folderResults = searchFacilityFolders(folders, folderQuery, 20);
  const newFolderName = buildWorkFolderTitleForDateKey(card.title, card.date);
  const folderPathLabel = (folder: NasNode) => {
    const parts = [folder.name];
    let parentId = folder.parentId;
    for (let depth = 0; depth < 8 && parentId && parentId !== 'root'; depth += 1) {
      const parent = nodeById.get(parentId);
      if (!parent) break;
      parts.unshift(parent.name);
      parentId = parent.parentId;
    }
    return parts.join(' / ');
  };
  const handleCreateFolder = async () => {
    if (creatingFolder) return;
    setCreatingFolder(true);
    try {
      await onCreateWorkFolder();
      setFolderQuery('');
    } finally {
      setCreatingFolder(false);
    }
  };

  const photos = kids.filter((n) => n.type === 'file' && (n.mimeType ?? '').startsWith('image/'));
  const others = kids.filter((n) => !photos.includes(n));

  return (
    <div className="border-t border-slate-100 px-3 py-3 space-y-3">
      {photos.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {photos.map((node) => (
            <div key={node.id} className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
              <NodeThumbnail workspaceId={workspaceId} node={nodeById.get(node.id) ?? node}
                githubConfig={githubConfig} variant="grid" />
              <p className="px-1.5 py-1 text-xs text-slate-500 truncate">{node.name}</p>
            </div>
          ))}
        </div>
      )}

      {others.length > 0 && (
        <ul className="space-y-1">
          {others.map((node) => (
            <li key={node.id} className="text-sm text-slate-700 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2 truncate">
              {node.type === 'folder' ? '📁 ' : '📄 '}{node.name}
            </li>
          ))}
        </ul>
      )}

      {kids.length === 0 && (
        <p className="text-xs sm:text-sm text-slate-400">
          {card.folderId ? '연결된 폴더가 비어 있습니다.' : '연결된 폴더가 없습니다. 사진을 첨부하면 작업사진 폴더를 만들어 연결합니다.'}
        </p>
      )}

      <div className="flex items-center gap-5 flex-wrap">
        <label className="flex items-center gap-2 text-base font-bold text-red-700">
          <input type="checkbox" disabled={!canEdit} checked={isCompanyWaiting(card)}
            onChange={(e) => {
              // 미등록 해제는 다시 묻고 해제한다 (v104M2)
              if (!e.target.checked && !window.confirm(`'${card.title}' 미등록을 해제할까요?`)) return;
              onPatch({ companyStatus: e.target.checked ? 'waiting' : '' });
            }}
            className="w-5 h-5 accent-red-600" />
          미등록
        </label>
        <label className={`flex items-center gap-2 text-base font-bold ${canMakeCardPrivate(card, user.uid, nickname) ? 'text-slate-800' : 'text-slate-400'}`}
          title={canMakeCardPrivate(card, user.uid, nickname) ? '나만 보는 개인 카드로 바꿉니다' : '본인이 작성한 카드만 개인 카드로 바꿀 수 있습니다'}>
          <input type="checkbox" disabled={!canEdit || !canMakeCardPrivate(card, user.uid, nickname)}
            checked={!!card.isPrivate}
            onChange={() => onTogglePrivate()}
            className="w-5 h-5 accent-slate-700" />
          🔒 개인 카드
        </label>
      </div>

      <MarkdownEditor value={draft} onChange={handleText} readOnly={!canEdit}
        maxLength={MAX_TEXT_LENGTH} rows={8}
        placeholder="이 업무 내용을 입력하세요. [] 치면 체크, # 치면 제목이 됩니다."
        ariaLabel="카드 내용"
        className="rounded-xl border border-slate-200 px-3 py-2.5 focus-within:ring-2 focus-within:ring-blue-500/40" />

      {canEdit && (
        <div className="flex gap-2 flex-wrap items-center">
          <select value={card.category ?? '기타'} aria-label="1차 분류"
            onChange={(e) => onPatch({ category: e.target.value as FacilityCategory })}
            className="h-10 px-2 rounded-lg border border-slate-200 bg-white text-sm font-bold">
            {FACILITY_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_ICONS[c]} {c}</option>)}
          </select>
          <select value={card.kind ?? '기타'} aria-label="2차 분류"
            onChange={(e) => onPatch({ kind: e.target.value as FacilityKind })}
            className="h-10 px-2 rounded-lg border border-slate-200 bg-white text-sm font-bold">
            {FACILITY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <div className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-slate-700">폴더 연결</span>
              <span className="text-sm text-slate-500 truncate">
                {linkedFolder ? `📁 ${folderPathLabel(linkedFolder)}` : '연결 안 함'}
              </span>
              {card.folderId && (
                <button type="button" onClick={() => onPatch({ folderId: '' })}
                  className="ml-auto h-9 px-3 rounded-lg bg-white border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-100">
                  연결 해제
                </button>
              )}
            </div>
            <div className="flex gap-2 flex-wrap">
              <input value={folderQuery} onChange={(e) => setFolderQuery(e.target.value)}
                placeholder="폴더 이름 검색" aria-label="폴더 이름 검색"
                className="flex-1 min-w-[160px] h-11 px-3 rounded-lg border border-slate-200 bg-white text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40" />
              <button type="button" disabled={creatingFolder} onClick={() => void handleCreateFolder()}
                className="flex items-center gap-1.5 h-11 px-3.5 rounded-lg bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50">
                {creatingFolder ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                {creatingFolder ? '만드는 중…' : '새로 만들기'}
              </button>
            </div>
            {folderQuery.trim() ? (
              folderResults.length > 0 ? (
                <ul className="space-y-1">
                  {folderResults.map((folder) => (
                    <li key={folder.id}>
                      <button type="button"
                        onClick={() => {
                          onPatch({ folderId: folder.id });
                          setFolderQuery('');
                          onToast(`'${folder.name}' 폴더를 연결했습니다.`);
                        }}
                        className="w-full text-left px-3 py-2.5 rounded-lg bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50">
                        <span className="block text-sm font-bold text-slate-800 truncate">📁 {folder.name}</span>
                        <span className="block text-xs text-slate-400 truncate">{folderPathLabel(folder)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">
                  검색 결과가 없습니다. 새로 만들기를 누르면 '{newFolderName}' 폴더를 만들어 연결합니다.
                </p>
              )
            ) : (
              <p className="text-xs sm:text-sm text-slate-500">
                검색어를 입력하면 맞는 폴더만 보입니다. 새로 만들면 일일작업 폴더 아래 '{newFolderName}' 폴더를 만들어 연결하고, 같은 이름이 있으면 그 폴더를 재사용합니다. 사진을 첨부하면 연결된 폴더에 들어갑니다.
              </p>
            )}
          </div>
        </div>
      )}

      <div className="flex gap-2 flex-wrap">
        {canEdit && (
          <div className="w-full space-y-2">
            <PhotoAttachPicker files={selectedFiles} onChange={setSelectedFiles} disabled={uploading}
              label="사진·파일 여러 개 첨부" accept="image/*,.pdf,.xlsx,.xls,.hwp,.hwpx" />
            {selectedFiles.length > 0 && (
              <button type="button" disabled={uploading} onClick={() => void handleUpload()}
                className="flex items-center gap-1.5 h-11 px-4 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50">
                {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
                {uploading ? '올리는 중…' : `선택한 ${selectedFiles.length}개 올리기`}
              </button>
            )}
          </div>
        )}
        {canEdit && (
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={onDelete}
              className="flex items-center gap-1.5 h-10 px-3.5 rounded-lg bg-red-50 text-red-700 text-sm font-bold hover:bg-red-100">
              카드 삭제
            </button>
          </div>
        )}
        {card.folderId && onOpenFolder && (
          <button type="button" onClick={() => onOpenFolder(card.folderId)}
            className="flex items-center gap-1.5 h-10 px-3.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-sm font-bold hover:bg-slate-50">
            <FolderOpen className="w-3.5 h-3.5" /> NAS 폴더에서 열기
          </button>
        )}
      </div>
    </div>
  );
}

function FacilitySettingsForm({
  workspaceId, nickname, canEdit, settings, templates, onToast,
}: {
  workspaceId: string;
  nickname: string;
  canEdit: boolean;
  settings: FacilitySettings;
  templates: FacilityTemplate[];
  onToast: (message: string, kind?: 'default' | 'error', options?: ToastOptions) => void;
}) {
  const [template, setTemplate] = useState(settings.template);
  const [namesText, setNamesText] = useState(settings.dutyNames.join(', '));
  const [baseDate, setBaseDate] = useState(settings.dutyBaseDate);
  const [baseName, setBaseName] = useState(settings.dutyNames[settings.dutyBaseIndex] ?? '');
  const [saving, setSaving] = useState(false);
  // 카드 템플릿(일일업무 양식) 내용은 평소 숨기고 버튼을 눌렀을 때만 팝업으로 연다 (v106M2)
  const [showCardTemplate, setShowCardTemplate] = useState(false);

  useEffect(() => {
    setTemplate(settings.template);
    setNamesText(settings.dutyNames.join(', '));
    setBaseDate(settings.dutyBaseDate);
    setBaseName(settings.dutyNames[settings.dutyBaseIndex] ?? '');
  }, [settings]);

  const names = namesText.split(/[,\n]/).map((n) => n.trim()).filter(Boolean).slice(0, 12);

  const handleSave = async (): Promise<boolean> => {
    if (names.length === 0 || !parseDateKey(baseDate)) {
      onToast('당직 순서와 기준 날짜를 확인해 주세요.', 'error');
      return false;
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
      onToast('템플릿 설정을 저장했습니다.');
      return true;
    } catch {
      onToast('저장에 실패했습니다.', 'error');
      return false;
    } finally { setSaving(false); }
  };
  // 팝업을 저장 없이 닫으면 고친 내용을 버리고 원래 내용으로 되돌린다.
  const closeCardTemplate = () => {
    setTemplate(settings.template);
    setShowCardTemplate(false);
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 min-w-0 text-base sm:text-lg font-bold text-slate-900">카드 템플릿</h2>
        <button type="button" onClick={() => setShowCardTemplate(true)}
          className="shrink-0 flex items-center gap-1 h-10 px-3.5 rounded-lg bg-slate-900 text-white text-sm font-bold hover:bg-slate-700">
          <LayoutTemplate className="w-4 h-4" /> 내용 {canEdit ? '보기·수정' : '보기'}
        </button>
      </div>
      {showCardTemplate && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4"
          onClick={closeCardTemplate} role="dialog" aria-modal="true" aria-label="카드 템플릿 내용">
          <div className="bg-white w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl shadow-xl"
            onClick={(e) => e.stopPropagation()}>
            <div className="sticky top-0 bg-white flex items-center gap-2 px-4 py-3 border-b border-slate-100 z-10">
              <p className="flex-1 min-w-0 text-base sm:text-lg font-bold text-slate-900 truncate">카드 템플릿</p>
              <button type="button" aria-label="팝업 닫기" onClick={closeCardTemplate}
                className="shrink-0 w-9 h-9 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 flex items-center justify-center">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs sm:text-sm text-slate-500">
                새 카드를 만들 때 글 칸에 미리 들어갑니다. {'{날짜}'} {'{요일}'} {'{당직}'} 자리는 자동으로 채워집니다.
                주간 계획서를 NAS에 올려두면 Muse가 보고 날짜별 카드를 추가할 수 있습니다.
              </p>
              <MarkdownEditor value={template} onChange={setTemplate} readOnly={!canEdit}
                maxLength={10000} rows={10} ariaLabel="카드 템플릿 내용"
                className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm sm:text-base leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/40 read-only:bg-slate-50" />
              {canEdit && (
                <button type="button" disabled={saving}
                  onClick={() => void handleSave().then((ok) => { if (ok) setShowCardTemplate(false); })}
                  className="flex items-center gap-1.5 h-11 px-4 rounded-lg bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} 저장
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <TemplateManager workspaceId={workspaceId} nickname={nickname} canEdit={canEdit}
        settings={settings} templates={templates} onToast={onToast} />
      <div className="space-y-2">
        <h2 className="text-base sm:text-lg font-bold text-slate-900">당직 순환</h2>
        <label className="block text-xs sm:text-sm font-bold text-slate-500">
          순서 (쉼표로 구분)
          <input value={namesText} onChange={(e) => setNamesText(e.target.value)} readOnly={!canEdit}
            className="mt-1 w-full h-11 px-3 rounded-lg border border-slate-200 text-sm sm:text-base text-slate-900 read-only:bg-slate-50" />
        </label>
        <div className="flex gap-2 flex-wrap">
          <label className="text-xs sm:text-sm font-bold text-slate-500">
            기준 날짜
            <input type="date" value={baseDate} onChange={(e) => setBaseDate(e.target.value)} readOnly={!canEdit}
              className="mt-1 block h-11 px-2 rounded-lg border border-slate-200 text-sm sm:text-base text-slate-900 read-only:bg-slate-50" />
          </label>
          <label className="text-xs sm:text-sm font-bold text-slate-500">
            그날 당직
            <select value={baseName} onChange={(e) => setBaseName(e.target.value)} disabled={!canEdit}
              className="mt-1 block h-11 px-2 rounded-lg border border-slate-200 text-sm sm:text-base text-slate-900 bg-white">
              {names.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        </div>
      </div>
      {canEdit && (
        <button type="button" disabled={saving} onClick={() => void handleSave()}
          className="flex items-center gap-1.5 h-11 px-4 rounded-lg bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50">
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} 저장
        </button>
      )}
    </section>
  );
}

function TemplateManager({
  workspaceId, nickname, canEdit, settings, templates, onToast,
}: {
  workspaceId: string; nickname: string; canEdit: boolean;
  settings: FacilitySettings;
  templates: FacilityTemplate[];
  onToast: (message: string, kind?: 'default' | 'error', options?: ToastOptions) => void;
}) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [category, setCategory] = useState<FacilityCategory>('기타');
  const [kind, setKind] = useState<FacilityKind>('추가');
  const [cycle, setCycle] = useState<FacilityCycle>('none');
  const [cycleDay, setCycleDay] = useState(1);
  const [cycleBaseDate, setCycleBaseDate] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [templateFilter, setTemplateFilter] = useState<'all' | 'on' | 'off'>('all');
  const [templateCategoryFilter, setTemplateCategoryFilter] = useState<FacilityCategory | 'all'>('all');
  // 템플릿 추가 화면은 평소 접어두고 옆 추가 버튼을 눌렀을 때만 연다 (v106M2)
  const [showAddTemplate, setShowAddTemplate] = useState(false);
  const col = collection(db, 'workspaces', workspaceId, 'facilityTemplates');
  const stamp = { updatedBy: nickname || '팀원', updatedAt: serverTimestamp() };

  const add = async () => {
    if (!title.trim()) return;
    try {
      await addDoc(col, {
        title: title.trim(), text: text.slice(0, MAX_TEXT_LENGTH), category, kind,
        cycle, cycleDay, cycleBaseDate: cycle === 'biweekly' || cycle === 'every4days' ? cycleBaseDate : '',
        enabled: cycle !== 'none' && enabled, order: templates.length, notionId: '',
        createdBy: nickname || '팀원', ...stamp, createdAt: serverTimestamp(),
      });
      setTitle(''); setText(''); setShowAddTemplate(false);
      onToast('템플릿을 추가했습니다.');
    } catch { onToast('템플릿 추가에 실패했습니다.', 'error'); }
  };
  const patch = async (t: FacilityTemplate, p: Partial<FacilityTemplate>) => {
    try {
      await updateDoc(doc(col, t.id), { ...p, ...stamp });
    } catch { onToast('템플릿 저장에 실패했습니다.', 'error'); return; }
    // 끄거나 주기를 바꾸면 미리 만든 카드 중 이제 안 맞는 것을 휴지통으로 보낸다.
    // 완료·사진 폴더가 붙은 카드는 건드리지 않는다.
    if (!('enabled' in p || 'cycle' in p || 'cycleDay' in p || 'cycleBaseDate' in p || 'trashedAt' in p)) return;
    try {
      const merged = { ...t, ...p };
      const today = todayKey();
      // templateId와 date를 함께 거는 조회는 Firestore 복합 색인이 없어
      // 실패했고, 그래서 꺼도 미리 만든 2주치가 남았다 (v103M2 원인).
      // templateId 하나로만 읽고 날짜는 코드에서 거른다.
      const snap = await getDocs(query(
        collection(db, 'workspaces', workspaceId, 'facilityCards'),
        where('templateId', '==', t.id), limit(1000)));
      const future: FacilityCard[] = [];
      snap.forEach((d) => { const c = parseCard(d.id, d.data()); if (c) future.push(c); });
      const toTrash = (!merged.enabled || merged.trashedAt || merged.cycle === 'none')
        ? disabledTemplateCardsToTrash(future, [merged], today)
        : futureTemplateCardsToTrash(future, merged, today,
          (date) => renderTemplate(merged.text, date, dutyForDate(date, settings)));
      for (const c of toTrash) {
        await updateDoc(doc(db, 'workspaces', workspaceId, 'facilityCards', c.id), {
          trashedAt: new Date().toISOString(), trashedBy: (nickname || '팀원').slice(0, 50),
          updatedBy: (nickname || '팀원').slice(0, 50), updatedAt: serverTimestamp(),
        });
      }
      if (toTrash.length > 0) {
        onToast(`미리 만든 카드 ${toTrash.length}개를 휴지통으로 보냈습니다.`);
      }
    } catch { onToast('템플릿은 저장됐지만 미리 만든 카드 정리에 실패했습니다. 시설관리를 다시 열면 정리됩니다.', 'error'); }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 min-w-0 text-base sm:text-lg font-bold text-slate-900">템플릿 자동화 ({templates.filter((t) => !t.trashedAt).length}개)</h2>
        {canEdit && (
          <button type="button" onClick={() => setShowAddTemplate((v) => !v)} aria-expanded={showAddTemplate}
            className="shrink-0 flex items-center gap-1 h-10 px-3.5 rounded-lg bg-slate-900 text-white text-sm font-bold hover:bg-slate-700">
            <Plus className="w-4 h-4" /> 템플릿 추가
          </button>
        )}
      </div>
      <p className="text-xs sm:text-sm text-slate-500">
        켜 둔 템플릿은 오늘부터 2주 뒤까지 카드로 미리 자동 생성됩니다. 끄면 오늘 이후 미리 만든 카드는 휴지통으로 갑니다. 주간보고 카드는 자동으로 만들지 않습니다. 노션 템플릿 주기는
        실제 생성된 카드 날짜 패턴으로 추정해 확실한 것만 켜 두었으니, 다르면 여기서 고쳐 주세요.
      </p>
      <div className="space-y-1.5">
        <div className="flex gap-1.5 flex-wrap" role="group" aria-label="템플릿 켜짐/꺼짐 골라 보기">
          {([['all', '전체'], ['on', '켜짐'], ['off', '꺼짐']] as const).map(([value, label]) => (
            <button key={value} type="button" onClick={() => setTemplateFilter(value)}
              aria-pressed={templateFilter === value}
              className={`h-9 px-3.5 rounded-full text-sm font-bold ${templateFilter === value
                ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
              {label} {templates.filter((t) => !t.trashedAt
                && (value === 'all' || (value === 'on' ? t.enabled : !t.enabled))).length}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-6 gap-1.5 sm:flex sm:flex-wrap" role="group" aria-label="템플릿 분류 골라 보기">
          {(['all', ...FACILITY_CATEGORIES] as const).map((value) => (
            <button key={value} type="button" onClick={() => setTemplateCategoryFilter(value)}
              aria-pressed={templateCategoryFilter === value}
              className={`h-9 px-1 sm:px-3.5 rounded-full text-[13px] sm:text-sm font-bold whitespace-nowrap ${templateCategoryFilter === value
                ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
              {value === 'all' ? '분류' : value} {templates.filter((t) => !t.trashedAt
                && (templateFilter === 'all' || (templateFilter === 'on' ? t.enabled : !t.enabled))
                && (value === 'all' || t.category === value)).length}
            </button>
          ))}
        </div>
      </div>
      {groupTemplatesByCategory(templates, templateFilter, templateCategoryFilter).map((group) => (
        <div key={group.category} className="space-y-1.5">
          <p className="text-sm sm:text-base font-extrabold text-slate-700 pt-1">
            {CATEGORY_ICONS[group.category]} {group.category} {group.templates.length}개
            <span className="text-slate-400 font-bold"> · 켜짐 {group.templates.filter((t) => t.enabled).length}개</span>
          </p>
          {group.templates.map((t) => (
        <div key={t.id} className={`rounded-xl px-3 py-2 ${t.kind === '일일' ? 'bg-yellow-50' : 'bg-slate-50'}`}>
          <div className="flex items-center gap-2">
            <button type="button" disabled={!canEdit} aria-label="템플릿 켜기/끄기"
              onClick={() => void patch(t, { enabled: !t.enabled })}
              className={`shrink-0 w-10 h-6 rounded-full relative transition-colors ${t.enabled ? 'bg-blue-600' : 'bg-slate-300'}`}>
              <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${t.enabled ? 'left-[18px]' : 'left-0.5'}`} />
            </button>
            <button type="button" className="flex-1 min-w-0 text-left"
              onClick={() => setOpenId(openId === t.id ? null : t.id)}>
              <span className="text-sm sm:text-base font-bold text-slate-900 truncate block">
                {CATEGORY_ICONS[t.category]} {t.title}
              </span>
              <span className="text-xs text-slate-500">
                {t.category} · {t.kind} · {CYCLE_LABELS[t.cycle]}
                {(t.cycle === 'weekly' || t.cycle === 'biweekly') && ` ${['일','월','화','수','목','금','토'][t.cycleDay % 7]}요일`}
                {(t.cycle === 'monthly' || t.cycle === 'oddMonth' || t.cycle === 'evenMonth' || t.cycle === 'yearly') && ` ${t.cycleDay}일`}
                {t.enabled ? ' · 켜짐' : ' · 꺼짐'}
              </span>
            </button>
            {canEdit && (
              <button type="button" aria-label={`'${t.title}' 템플릿 삭제`}
                title="열지 않고 바로 삭제 (휴지통으로)"
                onClick={() => void patch(t, { trashedAt: new Date().toISOString(), trashedBy: nickname || '팀원', enabled: false })
                  .then(() => onToast(`'${t.title}' 템플릿을 휴지통으로 보냈습니다.`, 'default',
                    { action: { label: '복원', onClick: async () => { await patch(t, { trashedAt: '', trashedBy: '' }); onToast(`'${t.title}' 템플릿을 복원했습니다. 켜기/끄기는 꺼진 상태입니다.`); } } }))}
                className="shrink-0 h-10 px-2.5 rounded-lg bg-red-50 text-red-700 text-sm font-bold flex items-center gap-1 hover:bg-red-100">
                <Trash2 className="w-4 h-4" /> 삭제
              </button>
            )}
          </div>
          {openId === t.id && (
            <div className="mt-2 space-y-2">
              <div className="flex gap-2 flex-wrap">
                <select value={t.category} disabled={!canEdit} aria-label="1차 분류"
                  onChange={(e) => void patch(t, { category: e.target.value as FacilityCategory })}
                  className="h-10 px-2 rounded-lg border border-slate-200 bg-white text-sm font-bold">
                  {FACILITY_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_ICONS[c]} {c}</option>)}
                </select>
                <select value={t.kind} disabled={!canEdit} aria-label="2차 분류"
                  onChange={(e) => void patch(t, { kind: e.target.value as FacilityKind })}
                  className="h-10 px-2 rounded-lg border border-slate-200 bg-white text-sm font-bold">
                  {FACILITY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
                <select value={t.cycle} disabled={!canEdit} aria-label="자동화 주기"
                  onChange={(e) => void patch(t, { cycle: e.target.value as FacilityCycle })}
                  className="h-10 px-2 rounded-lg border border-slate-200 bg-white text-sm font-bold">
                  {(Object.keys(CYCLE_LABELS) as FacilityCycle[]).map((c) =>
                    <option key={c} value={c}>{CYCLE_LABELS[c]}</option>)}
                </select>
                {(t.cycle === 'weekly' || t.cycle === 'biweekly') && (
                  <select value={t.cycleDay % 7} disabled={!canEdit} aria-label="요일"
                    onChange={(e) => void patch(t, { cycleDay: Number(e.target.value) })}
                    className="h-10 px-2 rounded-lg border border-slate-200 bg-white text-sm font-bold">
                    {['일','월','화','수','목','금','토'].map((w, i) => <option key={w} value={i}>{w}요일</option>)}
                  </select>
                )}
                {(t.cycle === 'biweekly' || t.cycle === 'every4days') && (
                  <label className="text-xs font-bold text-slate-500">기준일
                    <input type="date" value={t.cycleBaseDate || ''} disabled={!canEdit}
                      aria-label="기준일" onChange={(e) => void patch(t, { cycleBaseDate: e.target.value })}
                      className="ml-1 h-10 px-2 rounded-lg border border-slate-200 text-sm" />
                  </label>
                )}
                {(t.cycle === 'monthly' || t.cycle === 'oddMonth' || t.cycle === 'evenMonth' || t.cycle === 'yearly') && (
                  <input type="number" min={1} max={31} value={t.cycleDay} disabled={!canEdit}
                    aria-label="날짜" onChange={(e) => void patch(t, { cycleDay: Number(e.target.value) || 1 })}
                    className="h-10 w-16 px-2 rounded-lg border border-slate-200 text-sm" />
                )}
                {canEdit && (
                  <button type="button" onClick={() => void patch(t, { trashedAt: new Date().toISOString(), trashedBy: nickname || '팀원', enabled: false }).then(() => onToast(`'${t.title}' 템플릿을 휴지통으로 보냈습니다.`, 'default',
                    { action: { label: '복원', onClick: async () => { await patch(t, { trashedAt: '', trashedBy: '' }); onToast(`'${t.title}' 템플릿을 복원했습니다. 켜기/끄기는 꺼진 상태입니다.`); } } }))}
                    className="h-10 px-3.5 rounded-lg bg-red-50 text-red-700 text-sm font-bold">삭제</button>
                )}
              </div>
              <TemplateTextEditor template={t} canEdit={canEdit}
                onSave={(text) => void patch(t, { text })} />
            </div>
          )}
        </div>
          ))}
        </div>
      ))}
      {groupTemplatesByCategory(templates, templateFilter).length === 0 && (
        <p className="text-sm text-slate-500 py-2">이 분류에 템플릿이 없습니다.</p>
      )}
      {templates.some((t) => t.trashedAt) && (
        <div className="rounded-xl bg-slate-50 px-3 py-2 space-y-1.5">
          <p className="text-sm font-bold text-slate-600">🗑 템플릿 휴지통 ({templates.filter((t) => t.trashedAt).length}개)</p>
          {templates.filter((t) => t.trashedAt).map((t) => (
            <div key={t.id} className="flex items-center gap-2">
              <span className="flex-1 min-w-0 text-sm font-bold text-slate-700 truncate">{CATEGORY_ICONS[t.category]} {t.title}</span>
              {canEdit && (
                <>
                  <button type="button" onClick={() => void patch(t, { trashedAt: '', trashedBy: '' }).then(() => onToast(`'${t.title}' 템플릿을 복구했습니다. 켜기/끄기는 꺼진 상태입니다.`))}
                    className="h-9 px-3 rounded-lg bg-blue-50 text-blue-700 text-sm font-bold">복구</button>
                  <button type="button" onClick={() => { if (window.confirm(`'${t.title}' 템플릿을 영구 삭제할까요? 복구할 수 없습니다.`)) void deleteDoc(doc(col, t.id)).catch(() => onToast('삭제에 실패했습니다.', 'error')); }}
                    className="h-9 px-3 rounded-lg bg-red-50 text-red-700 text-sm font-bold">영구 삭제</button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {canEdit && showAddTemplate && (
        <div className="border border-dashed border-slate-300 rounded-2xl p-3 space-y-2.5">
          <p className="text-base sm:text-lg font-bold text-slate-800">템플릿 추가</p>
          <input value={title} onChange={(e) => setTitle(e.target.value)}
            placeholder="새 템플릿 제목" aria-label="새 템플릿 제목"
            className="block w-full h-11 px-3 rounded-xl border border-slate-200 text-base font-bold text-slate-900 placeholder:text-slate-400" />
          <MarkdownEditor value={text} onChange={setText}
            maxLength={MAX_TEXT_LENGTH} rows={9} placeholder="템플릿 내용 (선택)"
            ariaLabel="새 템플릿 내용"
            className="block w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-base leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40" />
          <div className="flex gap-2 flex-wrap items-center">
            <select value={category} onChange={(e) => setCategory(e.target.value as FacilityCategory)}
              aria-label="1차 분류" className="h-11 px-2 rounded-xl border border-slate-200 bg-white text-sm font-bold">
              {FACILITY_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_ICONS[c]} {c}</option>)}
            </select>
            <select value={kind} onChange={(e) => setKind(e.target.value as FacilityKind)}
              aria-label="2차 분류" className="h-11 px-2 rounded-xl border border-slate-200 bg-white text-sm font-bold">
              {FACILITY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <select value={cycle} onChange={(e) => setCycle(e.target.value as FacilityCycle)}
              aria-label="자동화 주기" className="h-11 px-2 rounded-xl border border-slate-200 bg-white text-sm font-bold">
              {(Object.keys(CYCLE_LABELS) as FacilityCycle[]).map((c) =>
                <option key={c} value={c}>{CYCLE_LABELS[c]}</option>)}
            </select>
            {(cycle === 'weekly' || cycle === 'biweekly') && (
              <select value={cycleDay % 7} onChange={(e) => setCycleDay(Number(e.target.value))}
                aria-label="요일" className="h-11 px-2 rounded-xl border border-slate-200 bg-white text-sm font-bold">
                {['일','월','화','수','목','금','토'].map((w, i) => <option key={w} value={i}>{w}요일</option>)}
              </select>
            )}
            {(cycle === 'biweekly' || cycle === 'every4days') && (
              <input type="date" value={cycleBaseDate} onChange={(e) => setCycleBaseDate(e.target.value)}
                aria-label="기준일" className="h-11 px-2 rounded-xl border border-slate-200 text-sm" />
            )}
            {(cycle === 'monthly' || cycle === 'oddMonth' || cycle === 'evenMonth' || cycle === 'yearly') && (
              <input type="number" min={1} max={31} value={cycleDay}
                onChange={(e) => setCycleDay(Number(e.target.value) || 1)}
                aria-label="날짜" className="h-11 w-20 px-2 rounded-xl border border-slate-200 text-sm" />
            )}
            {cycle !== 'none' && (
              <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)}
                  className="w-5 h-5 accent-blue-600" /> 켜기
              </label>
            )}
          </div>
          <button type="button" disabled={!title.trim()} onClick={() => void add()}
            className="w-full h-12 rounded-xl bg-blue-600 text-white text-base font-bold disabled:opacity-50">템플릿 추가</button>
        </div>
      )}
    </div>
  );
}

function TemplateTextEditor({ template, canEdit, onSave }: {
  template: FacilityTemplate; canEdit: boolean; onSave: (text: string) => void;
}) {
  const [draft, setDraft] = useState(template.text);
  const timer = useRef<number | null>(null);
  useEffect(() => { setDraft(template.text); }, [template.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <MarkdownEditor value={draft} readOnly={!canEdit} rows={8} maxLength={MAX_TEXT_LENGTH}
      placeholder="템플릿 내용" ariaLabel="템플릿 내용"
      onChange={(value) => {
        setDraft(value);
        if (!canEdit) return;
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => onSave(value), 700);
      }}
      className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm sm:text-base leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/40 read-only:bg-slate-50" />
  );
}

function WaterCard({ workspaceId, nickname, canEdit, selected, onToast, defaultOpen = false }: {
  workspaceId: string; nickname: string; canEdit: boolean; selected: string;
  onToast: (m: string, k?: 'default' | 'error', options?: ToastOptions) => void;
  defaultOpen?: boolean;
}) {
  const [rows, setRows] = useState<WaterRow[]>([]);
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => onSnapshot(
    query(collection(db, 'workspaces', workspaceId, 'facilityWater'), limit(500)),
    (snap) => {
      const next: WaterRow[] = [];
      snap.forEach((d) => {
        const data = d.data();
        if (typeof data.date === 'string' && typeof data.qty === 'number') {
          next.push({ id: d.id, date: data.date, qty: data.qty,
            note: typeof data.note === 'string' ? data.note : '',
            notionId: typeof data.notionId === 'string' ? data.notionId : '' });
        }
      });
      setRows(next.sort((a, b) => b.date.localeCompare(a.date)));
    }, () => undefined), [workspaceId]);
  const totals = waterTotals(rows, selected);
  const settlementId = `water-settle-${totals.start}`;
  const settled = rows.some((r) => r.id === settlementId);
  const settle = async () => {
    if (!canEdit || settled || totals.qty <= 0) return;
    if (!window.confirm(`${totals.label} 총 ${totals.qty}개 · ${totals.amount.toLocaleString()}원을 정산할까요?`)) return;
    try {
      await setDoc(doc(db, 'workspaces', workspaceId, 'facilityWater', settlementId), {
        date: todayKey(), qty: -totals.qty,
        note: `물값 정산 (${totals.label} 총 ${totals.qty}개 · ${totals.amount.toLocaleString()}원)`,
        notionId: '', createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      onToast('물값 정산을 기록했습니다. 다음 구간부터 새로 계산합니다.');
    } catch { onToast('정산을 저장하지 못했습니다.', 'error'); }
  };
  const monday = mondayOf(selected);
  const mondayRow = rows.find((r) => r.date === monday && !isWaterSettlement(r));
  const setQty = async (row: WaterRow | undefined, date: string, qty: number) => {
    if (!canEdit) return;
    const q = clampWaterQty(qty);
    try {
      if (row) {
        await updateDoc(doc(db, 'workspaces', workspaceId, 'facilityWater', row.id),
          { qty: q, updatedBy: nickname || '팀원', updatedAt: serverTimestamp() });
      } else {
        await setDoc(doc(db, 'workspaces', workspaceId, 'facilityWater', `water-${date}`), {
          date, qty: q, note: '', notionId: '',
          createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
      }
    } catch { onToast('물 수량을 저장하지 못했습니다.', 'error'); }
  };
  const qtyControl = (row: WaterRow | undefined, date: string) => {
    const qty = row ? row.qty : 1;
    return (
      <span className="flex items-center gap-1">
        <button type="button" disabled={!canEdit || qty <= 0} aria-label="수량 줄이기"
          onClick={() => void setQty(row, date, qty - 1)}
          className="w-7 h-7 rounded-lg bg-slate-100 font-bold disabled:opacity-40">-</button>
        <span className="w-9 text-center text-base font-bold">{row ? qty : '1?'}</span>
        <button type="button" disabled={!canEdit || qty >= 2} aria-label="수량 늘리기"
          onClick={() => void setQty(row, date, qty + 1)}
          className="w-7 h-7 rounded-lg bg-slate-100 font-bold disabled:opacity-40">+</button>
      </span>
    );
  };
  return (
    <section className="bg-sky-50 rounded-2xl overflow-hidden">
      <button type="button" className="w-full text-left px-3 py-3" onClick={() => setOpen(!open)}>
        <p className="text-base sm:text-lg font-bold text-slate-900">💧 물 입고</p>
        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
          매주 월요일 · 개당 {WATER_UNIT_PRICE.toLocaleString()}원 · {totals.label} 합계 {totals.qty}개 · {totals.amount.toLocaleString()}원
        </p>
      </button>
      {open && (
        <div className="border-t border-slate-100 px-3 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2 bg-sky-50 rounded-xl px-3 py-2">
            <span className="text-sm sm:text-base font-bold text-slate-800">
              이번 주 월요일 {formatDateLabel(monday)} {mondayRow ? '' : '(아직 체크 안 함, 기본 1개)'}
            </span>
            {qtyControl(mondayRow, monday)}
          </div>
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-1.5 text-sm sm:text-base items-center">
            <span className="font-bold text-slate-400">날짜</span>
            <span className="font-bold text-slate-400">수량</span>
            <span className="font-bold text-slate-400">가격</span>
            {rows.slice(0, 30).map((r) => (
              <Fragment key={r.id}>
                <span key={`${r.id}-d`} className="text-slate-700">{r.date}{r.note ? ` · ${r.note}` : ''}</span>
                {isWaterSettlement(r)
                  ? <span key={`${r.id}-q`} className="text-slate-400">{r.qty}개 정산</span>
                  : qtyControl(r, r.date)}
                <span key={`${r.id}-p`} className="text-right text-slate-700">
                  {(r.qty * WATER_UNIT_PRICE).toLocaleString()}원
                </span>
              </Fragment>
            ))}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm sm:text-base font-bold text-slate-900">
              {totals.label}: 총 {totals.qty}개 · {totals.amount.toLocaleString()}원{settled ? ' · 정산 완료' : ''}
            </p>
            {canEdit && (
              <button type="button" disabled={settled || totals.qty <= 0} onClick={() => void settle()}
                className="ml-auto h-10 px-4 rounded-xl bg-sky-600 text-white text-sm font-bold hover:bg-sky-700 disabled:opacity-40">
                {settled ? '정산 완료' : '정산'}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function parseExpense(id: string, data: Record<string, unknown>): FacilityExpense | null {
  if (typeof data.date !== 'string' || typeof data.vendor !== 'string' || typeof data.amount !== 'number') return null;
  return {
    id, date: data.date, vendor: data.vendor,
    item: typeof data.item === 'string' ? data.item : '',
    purpose: typeof data.purpose === 'string' ? data.purpose : '',
    amount: data.amount, category: normalizeExpenseCategory(data.category),
    note: typeof data.note === 'string' ? data.note : '',
    source: data.source === 'notion' || data.source === 'auto' ? data.source : 'manual',
    notionId: typeof data.notionId === 'string' ? data.notionId : '',
    trashedAt: typeof data.trashedAt === 'string' ? data.trashedAt : '',
    trashedBy: typeof data.trashedBy === 'string' ? data.trashedBy : '',
  };
}

/** 초성만 쳐도 과거 기록 후보가 뜨는 입력칸 */
function SuggestInput({ label, value, onChange, suggestions, onPick, placeholder }: {
  label: string; value: string; onChange: (v: string) => void;
  suggestions: ExpenseSuggestion[]; onPick: (s: ExpenseSuggestion) => void; placeholder: string;
}) {
  const [focused, setFocused] = useState(false);
  const show = focused && value.trim() !== '' && suggestions.length > 0;
  return (
    <label className="block text-xs sm:text-sm font-bold text-slate-500 relative">
      {label}
      <input value={value} placeholder={placeholder}
        onChange={(e) => { setFocused(true); onChange(e.target.value); }}
        onFocus={() => setFocused(true)}
        onClick={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 150)}
        className="mt-1 block w-full h-12 px-3 rounded-xl border border-slate-200 bg-white text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40" />
      {show && (
        <span className="absolute left-0 right-0 top-full z-20 mt-1 block bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
          {suggestions.map((sug, i) => (
            <button key={i} type="button"
              onMouseDown={(e) => { e.preventDefault(); onPick(sug); setFocused(false); }}
              className="block w-full text-left px-3 py-2.5 hover:bg-blue-50 border-b border-slate-50 last:border-0">
              <span className="block text-base font-bold text-slate-900 truncate">{sug.vendor}</span>
              <span className="block text-xs sm:text-sm text-slate-500 truncate">
                {sug.item}{sug.purpose ? ` · ${sug.purpose}` : ''} · {sug.category} · {sug.count}번 씀
              </span>
            </button>
          ))}
        </span>
      )}
    </label>
  );
}

function ExpenseView({ workspaceId, nickname, canEdit, onToast, nodes, githubConfig }: {
  workspaceId: string; nickname: string; canEdit: boolean;
  onToast: (m: string, k?: 'default' | 'error', options?: ToastOptions) => void;
  nodes: NasNode[]; githubConfig: GitHubStorageConfig | null;
}) {
  const [rows, setRows] = useState<FacilityExpense[]>([]);
  const [loadedRows, setLoadedRows] = useState(false);
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [date, setDate] = useState(todayKey());
  const [vendor, setVendor] = useState('');
  const [item, setItem] = useState('');
  const [purpose, setPurpose] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('팀운영비');
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [statsYear, setStatsYear] = useState(() => String(new Date().getFullYear()));
  const [showStats, setShowStats] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [excelBusy, setExcelBusy] = useState(false);
  const autoRef = useRef<Set<string>>(new Set());
  const ym = `${cursor.year}-${String(cursor.month + 1).padStart(2, '0')}`;

  useEffect(() => onSnapshot(
    query(collection(db, 'workspaces', workspaceId, 'facilityExpenses'), limit(1000)),
    (snap) => {
      const next: FacilityExpense[] = [];
      snap.forEach((d) => { const e = parseExpense(d.id, d.data()); if (e) next.push(e); });
      setRows(next.sort((a, b) => a.date.localeCompare(b.date) || a.vendor.localeCompare(b.vendor, 'ko')));
      setLoadedRows(true);
    }, () => setLoadedRows(true)), [workspaceId]);

  // 매월 1일 팀운영비 자동 행 (그달에 없을 때만, 미래 달은 안 만듦)
  useEffect(() => {
    if (!canEdit || !loadedRows) return;
    if (ym > todayKey().slice(0, 7)) return;
    const exists = rows.some((r) => !r.trashedAt && r.date === `${ym}-01` && r.vendor.includes('매월 1일 팀운영비'));
    const id = `expense-team-${ym}`;
    if (exists || autoRef.current.has(id)) return;
    autoRef.current.add(id);
    void (async () => {
      const ref = doc(db, 'workspaces', workspaceId, 'facilityExpenses', id);
      if ((await getDoc(ref)).exists()) return;
      await setDoc(ref, {
        date: `${ym}-01`, vendor: '매월 1일 팀운영비', item: '', purpose: '',
        amount: -TEAM_MONTHLY_AMOUNT, category: '팀운영비', note: '',
        source: 'auto', notionId: '',
        createdBy: nickname || '팀원', updatedBy: nickname || '팀원',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    })().catch(() => autoRef.current.delete(id));
  }, [canEdit, loadedRows, rows, ym, workspaceId, nickname]);

  // 시드 행과 자동 행이 겹친 중복 팀운영비는 자동 행을 지워 정리
  const cleanupRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!canEdit || !loadedRows) return;
    for (const id of duplicateAutoFundingIds(rows.filter((r) => !r.trashedAt))) {
      if (cleanupRef.current.has(id)) continue;
      cleanupRef.current.add(id);
      void deleteDoc(doc(db, 'workspaces', workspaceId, 'facilityExpenses', id))
        .catch(() => cleanupRef.current.delete(id));
    }
  }, [canEdit, loadedRows, rows, workspaceId]);

  const activeRows = rows.filter((r) => !r.trashedAt);
  const monthRows = dedupeTeamFunding(activeRows).filter((r) => r.date.startsWith(ym));
  const totals = expenseMonthTotals(activeRows, ym);
  const teamRows = monthRows.filter((r) => r.category === '팀운영비' && !isTeamFundingRow(r));
  const otherRows = monthRows.filter((r) => r.category !== '팀운영비');
  const pick = (sug: ExpenseSuggestion) => {
    setVendor(sug.vendor); setItem(sug.item); setPurpose(sug.purpose);
    if (!categoryTouched) setCategory(sug.category);
  };
  const resetForm = () => {
    setEditId(null); setVendor(''); setItem(''); setPurpose(''); setAmount(''); setDate(todayKey()); setCategoryTouched(false);
  };
  const submit = async () => {
    const amt = Number(amount.replace(/[^0-9-]/g, ''));
    if (!vendor.trim() || !parseDateKey(date) || !Number.isFinite(amt) || amt === 0 || busy) {
      onToast('날짜·사용청·금액을 확인해 주세요.', 'error');
      return;
    }
    setBusy(true);
    try {
      const editing = editId ? rows.find((r) => r.id === editId) : undefined;
      const signedAmt = editing && editing.amount < 0 ? -Math.abs(Math.trunc(amt)) : Math.trunc(amt);
      const data = {
        date, vendor: vendor.trim(), item: item.trim(), purpose: purpose.trim(),
        amount: signedAmt, category, note: '',
        updatedBy: nickname || '팀원', updatedAt: serverTimestamp(),
      };
      if (editId) {
        await updateDoc(doc(db, 'workspaces', workspaceId, 'facilityExpenses', editId), data);
        onToast('지출을 수정했습니다.');
      } else {
        await addDoc(collection(db, 'workspaces', workspaceId, 'facilityExpenses'), {
          ...data, source: 'manual', notionId: '',
          createdBy: nickname || '팀원', createdAt: serverTimestamp(),
        });
        onToast('지출을 추가했습니다.');
      }
      resetForm();
    } catch { onToast('지출 저장에 실패했습니다.', 'error'); }
    finally { setBusy(false); }
  };
  const startEdit = (r: FacilityExpense) => {
    setEditId(r.id); setDate(r.date); setVendor(r.vendor); setItem(r.item);
    setPurpose(r.purpose); setAmount(String(r.amount < 0 ? -r.amount : r.amount)); setCategory(r.category); setCategoryTouched(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  // 삭제는 다시 묻지 않고 바로 휴지통으로 (복구 가능)
  const remove = async (r: FacilityExpense) => {
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId, 'facilityExpenses', r.id), {
        trashedAt: new Date().toISOString(), trashedBy: nickname || '팀원',
        updatedBy: nickname || '팀원', updatedAt: serverTimestamp(),
      });
      if (editId === r.id) resetForm();
      onToast(`${r.date} ${r.vendor} 지출을 휴지통으로 보냈습니다.`, 'default',
        { action: { label: '복원', onClick: () => restoreExpense(r) } });
    } catch { onToast('삭제에 실패했습니다.', 'error'); }
  };
  const restoreExpense = async (r: FacilityExpense) => {
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId, 'facilityExpenses', r.id), {
        trashedAt: '', trashedBy: '',
        updatedBy: nickname || '팀원', updatedAt: serverTimestamp(),
      });
      onToast(`${r.date} ${r.vendor} 지출을 복구했습니다.`);
    } catch { onToast('복구에 실패했습니다.', 'error'); }
  };
  const permanentDeleteExpense = async (r: FacilityExpense) => {
    if (!window.confirm(`${r.date} ${r.vendor} 지출을 영구 삭제할까요? 복구할 수 없습니다.`)) return;
    try { await deleteDoc(doc(db, 'workspaces', workspaceId, 'facilityExpenses', r.id)); }
    catch { onToast('삭제에 실패했습니다.', 'error'); }
  };
  const warnedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!loadedRows || totals.carryover >= 0 || warnedRef.current.has(ym)) return;
    warnedRef.current.add(ym);
    window.alert(`⚠️ 이월금액이 마이너스입니다 (${totals.carryover.toLocaleString()}원).\n전달까지 팀운영비를 초과해 쓴 것인지 확인해 보세요.`);
  }, [loadedRows, totals.carryover, ym]);
  // 회사 엑셀 만들기 (v107M2): NAS의 가장 최근 실제 월별 파일을 그대로 복사해
  // 제목 연월·내역·전월 이월만 바꿔 내려받는다 (결재란 이름·사인 그대로).
  // 기준 파일을 못 찾으면 멋대로 새 양식을 만들지 않고 알린다.
  const makeCompanyExcel = async () => {
    if (excelBusy) return;
    const baseNode = findLatestCompanyExpenseNode(nodes);
    if (!baseNode) {
      onToast('NAS에서 기준 파일(경남회관 법인카드 사용내역서(YYYY.MM).xlsx)을 찾지 못했습니다. 경남지출결의서 폴더에 월별 파일이 있는지 확인해 주세요.', 'error');
      return;
    }
    setExcelBusy(true);
    try {
      const blob = await fetchNasNodeBlob(workspaceId, baseNode, githubConfig);
      const bytes = await buildCompanyExpenseWorkbook(await blob.arrayBuffer(), {
        ym, rows: activeRows, carryover: totals.carryover,
      });
      const split = splitExpenseRowsForExcel(activeRows, ym);
      const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }));
      const a = document.createElement('a');
      a.href = url;
      a.download = companyExpenseFileName(ym);
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      onToast(`${cursor.year}년 ${cursor.month + 1}월 회사 엑셀을 만들었습니다. 운영비 ${split.team.length}건 · 기타 ${split.other.length}건`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '회사 엑셀 만들기에 실패했습니다.', 'error');
    } finally {
      setExcelBusy(false);
    }
  };
  const moveMonth = (delta: number) =>
    setCursor((p) => { const d = new Date(p.year, p.month + delta, 1); return { year: d.getFullYear(), month: d.getMonth() }; });

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-3">
      <div className="flex items-center gap-1.5 flex-wrap">
        <button type="button" aria-label="이전 달" onClick={() => moveMonth(-1)}
          className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"><ChevronLeft className="w-6 h-6" /></button>
        <p className="text-lg sm:text-xl font-bold text-slate-900">{cursor.year}년 {cursor.month + 1}월 지출</p>
        <button type="button" aria-label="다음 달" onClick={() => moveMonth(1)}
          className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"><ChevronRight className="w-6 h-6" /></button>
        <button type="button"
          onClick={() => { const t = new Date(); setCursor({ year: t.getFullYear(), month: t.getMonth() }); }}
          className="ml-auto h-10 px-3.5 rounded-lg text-sm font-bold bg-slate-100 text-slate-700 hover:bg-slate-200">이번 달로</button>
        <button type="button" disabled={excelBusy || !loadedRows} onClick={() => void makeCompanyExcel()}
          className="h-10 px-3.5 rounded-lg text-sm font-bold bg-slate-900 text-white hover:bg-slate-700 disabled:opacity-50 flex items-center gap-1.5">
          {excelBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
          회사 엑셀 만들기
        </button>
      </div>
      <div className="grid sm:grid-cols-2 gap-2">
        <p className="text-sm sm:text-base text-slate-700 bg-blue-50 rounded-xl px-3 py-2.5">
          <b className="text-blue-800">팀운영비</b>{' '}
          추가된 팀운영비 <b className="text-slate-900">{totals.teamBudget.toLocaleString()}원</b>
          <span className="text-slate-500"> ({TEAM_MONTHLY_AMOUNT.toLocaleString()}원
            {totals.carryover !== 0 ? ` + 이월 ${totals.carryover.toLocaleString()}원` : ''})</span>
          <br />지출 {totals.teamSpend.toLocaleString()}원 · 남은돈{' '}
          <b className={totals.remaining < 0 ? 'text-red-600' : 'text-blue-700'}>{totals.remaining.toLocaleString()}원</b>
        </p>
        <p className="text-sm sm:text-base text-slate-700 bg-slate-50 rounded-xl px-3 py-2.5">
          <b className="text-slate-800">기타</b>{' '}
          지출 <b className="text-slate-900">{totals.otherSpend.toLocaleString()}원</b>
          <span className="text-slate-400"> (한도·차감 없음)</span>
          <br /><span className="text-slate-500">
            기타 {Math.max(0, totals.byCategory['기타']).toLocaleString()}원 ·
            명절 식비 {Math.max(0, totals.byCategory['명절 식비']).toLocaleString()}원
          </span>
        </p>
      </div>

      {totals.carryover < 0 && (
        <p className="text-sm sm:text-base font-bold text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">
          ⚠️ 이월금액이 마이너스입니다 ({totals.carryover.toLocaleString()}원). 전달까지 팀운영비를 초과해 쓴 것인지 확인해 보세요.
        </p>
      )}
      {canEdit && (
        <div className="border border-slate-200 rounded-2xl p-3 space-y-2 bg-slate-50">
          <p className="text-sm sm:text-base font-bold text-slate-900">{editId ? '지출 수정' : '지출 추가'}</p>
          <p className="text-xs sm:text-sm text-slate-500">사용청·품목·목적은 초성만 쳐도 과거 기록이 떠요. 고르면 나머지 칸도 채워집니다.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <label className="block text-xs sm:text-sm font-bold text-slate-500">
              날짜
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)}
                className="mt-1 block w-full h-12 px-3 rounded-xl border border-slate-200 bg-white text-base text-slate-900" />
            </label>
            <SuggestInput label="사용청" value={vendor}
              onChange={(v) => {
                setVendor(v);
                const last = latestExpenseForVendor(activeRows, v);
                if (last) { setItem(last.item); setPurpose(last.purpose); if (!categoryTouched) setCategory(last.category); }
              }} onPick={pick}
              placeholder="예: ㅅㅎㅇㅌ" suggestions={expenseSuggestions(activeRows, 'vendor', vendor)} />
            <SuggestInput label="사용품목" value={item} onChange={setItem} onPick={pick}
              placeholder="예: ㄱㅅ" suggestions={expenseSuggestions(activeRows, 'item', item)} />
            <SuggestInput label="사용목적" value={purpose} onChange={setPurpose} onPick={pick}
              placeholder="예: ㅈㅇ" suggestions={expenseSuggestions(activeRows, 'purpose', purpose)} />
            <label className="block text-xs sm:text-sm font-bold text-slate-500">
              사용금액 (원)
              <input inputMode="numeric" value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9-]/g, ''))}
                placeholder="예: 39250"
                className="mt-1 block w-full h-12 px-3 rounded-xl border border-slate-200 bg-white text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40" />
            </label>
            <label className="block text-xs sm:text-sm font-bold text-slate-500">
              분류
              <select value={category} onChange={(e) => { setCategory(e.target.value as ExpenseCategory); setCategoryTouched(true); }}
                className="mt-1 block w-full h-12 px-2 rounded-xl border border-slate-200 bg-white text-base font-bold text-slate-900">
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void submit()}
              className="flex-1 h-12 rounded-xl bg-blue-600 text-white text-base font-bold hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2">
              {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Plus className="w-5 h-5" />}
              {editId ? '수정 저장' : '추가'}
            </button>
            {editId && (
              <button type="button" onClick={resetForm}
                className="h-12 px-4 rounded-xl bg-white border border-slate-200 text-sm font-bold text-slate-600">취소</button>
            )}
          </div>
        </div>
      )}

      {!loadedRows ? (
        <p className="flex items-center gap-2 text-sm text-slate-500 py-4">
          <Loader2 className="w-4 h-4 animate-spin" /> 불러오는 중…
        </p>
      ) : teamRows.length + otherRows.length === 0 ? (
        <p className="text-sm text-slate-500 py-4">이 달 지출이 없습니다.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm sm:text-base min-w-[640px]">
            <thead>
              <tr className="text-left text-slate-400 border-b border-slate-200">
                <th className="py-2 pr-2 font-bold">날짜</th>
                <th className="py-2 pr-2 font-bold">사용청</th>
                <th className="py-2 pr-2 font-bold">사용품목</th>
                <th className="py-2 pr-2 font-bold">사용목적</th>
                <th className="py-2 pr-2 font-bold text-right">사용금액</th>
                <th className="py-2 pr-2 font-bold">분류</th>
                {canEdit && <th className="py-2 font-bold" />}
              </tr>
            </thead>
            <tbody>
              {[...teamRows, ...otherRows].map((r, idx, arr) => (
                <Fragment key={r.id}>
                  {(idx === 0 || (arr[idx - 1].category === '팀운영비') !== (r.category === '팀운영비')) && (
                    <tr key={`sec-${r.category}`} className="bg-slate-50">
                      <td colSpan={canEdit ? 7 : 6} className="py-2 px-2 font-black text-slate-700">
                        {r.category === '팀운영비' ? '팀운영비' : '기타 (한도·차감 없음)'}
                      </td>
                    </tr>
                  )}
                <tr key={r.id} className={`border-b border-slate-50 ${r.amount < 0 ? 'text-blue-700 font-bold' : 'text-slate-800'}`}>
                  <td className="py-2 pr-2 whitespace-nowrap">{r.date.slice(5)}</td>
                  <td className="py-2 pr-2 font-bold">{r.vendor}</td>
                  <td className="py-2 pr-2">{r.item}</td>
                  <td className="py-2 pr-2">{r.purpose}</td>
                  <td className="py-2 pr-2 text-right whitespace-nowrap">{(r.amount < 0 ? -r.amount : r.amount).toLocaleString()}원</td>
                  <td className="py-2 pr-2 whitespace-nowrap">{r.category}</td>
                  {canEdit && (
                    <td className="py-2 whitespace-nowrap text-right">
                      <button type="button" onClick={() => startEdit(r)}
                        className="h-8 px-2.5 rounded-lg bg-slate-100 text-xs font-bold text-slate-600 hover:bg-slate-200">수정</button>
                      <button type="button" onClick={() => void remove(r)}
                        className="ml-1 h-8 px-2.5 rounded-lg bg-red-50 text-xs font-bold text-red-700 hover:bg-red-100">삭제</button>
                    </td>
                  )}
                </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="border border-slate-200 rounded-2xl p-3 space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-sm sm:text-base font-bold text-slate-900">연도별 통계</p>
          <select value={statsYear} onChange={(e) => setStatsYear(e.target.value)}
            className="h-10 px-2 rounded-lg border border-slate-200 bg-white text-sm font-bold text-slate-900">
            {[...new Set([String(new Date().getFullYear()), ...activeRows.map((r) => r.date.slice(0, 4))])].sort().reverse()
              .map((y) => <option key={y} value={y}>{y}년</option>)}
          </select>
          <button type="button" onClick={() => setShowStats((v) => !v)}
            className="ml-auto h-10 px-3.5 rounded-lg text-sm font-bold bg-slate-100 text-slate-700 hover:bg-slate-200">
            {showStats ? '접기' : '통계 보기'}
          </button>
        </div>
        {showStats && (() => {
          const st = expenseYearStats(activeRows, statsYear);
          return (
            <div className="space-y-3 text-sm sm:text-base">
              <p className="text-slate-700">{statsYear}년 전체 <b>{st.count}건 · {st.total.toLocaleString()}원</b>
                {' '}({st.byCategory.map((c) => `${c.category} ${c.count}건 ${c.total.toLocaleString()}원`).join(' · ')})</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px]">
                  <thead><tr className="text-left text-slate-400 border-b border-slate-200">
                    <th className="py-1.5 pr-2">월</th><th className="py-1.5 pr-2 text-right">건수</th>
                    <th className="py-1.5 pr-2 text-right">팀운영비</th><th className="py-1.5 pr-2 text-right">기타</th>
                    <th className="py-1.5 text-right">합계</th></tr></thead>
                  <tbody>
                    {st.monthly.filter((m) => m.count > 0).map((m) => (
                      <tr key={m.ym} className="border-b border-slate-50 text-slate-800">
                        <td className="py-1.5 pr-2 font-bold">{m.month}월</td>
                        <td className="py-1.5 pr-2 text-right">{m.count}건</td>
                        <td className="py-1.5 pr-2 text-right">{m.team.toLocaleString()}원</td>
                        <td className="py-1.5 pr-2 text-right">{m.other.toLocaleString()}원</td>
                        <td className="py-1.5 text-right font-bold">{m.total.toLocaleString()}원</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                {([['자주 간 가게 (횟수 순위)', st.vendorsByCount], ['많이 쓴 가게 (금액 순위)', st.vendorsByAmount]] as const).map(([title, list]) => (
                  <div key={title}>
                    <p className="font-bold text-slate-900 mb-1">{title}</p>
                    <ol className="space-y-1">
                      {list.slice(0, 10).map((v, i) => (
                        <li key={v.vendor} className="flex gap-2 text-slate-700">
                          <span className="w-6 text-right font-black text-blue-700">{i + 1}</span>
                          <span className="flex-1 truncate font-bold text-slate-900">{v.vendor}</span>
                          <span className="whitespace-nowrap">{v.count}회 · {v.total.toLocaleString()}원</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </div>
      {rows.some((r) => r.trashedAt) && (
        <div className="border border-slate-200 rounded-2xl p-3 space-y-1.5">
          <p className="text-sm sm:text-base font-bold text-slate-900">🗑 지출 휴지통 ({rows.filter((r) => r.trashedAt).length}건)</p>
          {rows.filter((r) => r.trashedAt)
            .sort((a, b) => (b.trashedAt ?? '').localeCompare(a.trashedAt ?? ''))
            .map((r) => (
              <div key={r.id} className="flex items-center gap-2 text-sm sm:text-base">
                <span className="flex-1 min-w-0 truncate text-slate-700">
                  <b className="text-slate-900">{r.vendor}</b> {r.item} · {r.date} · {(r.amount < 0 ? -r.amount : r.amount).toLocaleString()}원 · {r.category}
                </span>
                {canEdit && (
                  <>
                    <button type="button" onClick={() => void restoreExpense(r)}
                      className="shrink-0 h-9 px-3 rounded-lg bg-blue-50 text-blue-700 text-sm font-bold">복구</button>
                    <button type="button" onClick={() => void permanentDeleteExpense(r)}
                      className="shrink-0 h-9 px-3 rounded-lg bg-red-50 text-red-700 text-sm font-bold">영구 삭제</button>
                  </>
                )}
              </div>
            ))}
        </div>
      )}
      <p className="text-xs sm:text-sm text-slate-400">
        회사 엑셀 만들기를 누르면 NAS의 가장 최근 월별 파일을 그대로 복사해 보고 있는 달 내역으로 바꿉니다.
        결재란 이름·사인은 그대로 들어가고, 운영비와 기타(명절 식비 포함)는 시트가 따로 나뉩니다.
      </p>
    </section>
  );
}
