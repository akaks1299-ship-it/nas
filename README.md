# 경남회관 NAS

> 경남회관 팀원 전용 파일 저장소 — Google 로그인 + 초대 코드로 입장해 OneDrive 100GB 공간에 팀 파일을 올리고, 폴더로 정리하고, 탐색기처럼 다루는 웹앱(PWA)입니다.

- **배포 주소**: <https://akaks1299-ship-it.github.io/nas/>
- **형태**: React 19 + TypeScript + Vite 8 + Tailwind CSS 4 웹앱 · PWA(안드로이드 홈 화면 설치)
- **저장 구조**: 파일 본문은 OneDrive(팀 폴더), 파일 목록·권한·휴지통 같은 메타데이터는 Firebase Firestore, 로그인은 Firebase Authentication(Google)

| 로그인 | 초대 코드 · 호칭 입력 |
| --- | --- |
| ![로그인 화면](docs/screenshots/01-login.png) | ![초대 코드와 호칭 입력](docs/screenshots/02-invite-nickname.png) |

## 목차

- [입장 흐름](#입장-흐름)
- [주요 기능](#주요-기능)
- [화면 둘러보기](#화면-둘러보기)
- [폴더 구조](#폴더-구조)
- [개발·빌드·배포](#개발빌드배포)
- [저장소 연동](#저장소-연동)

## 입장 흐름

1. Google 계정으로 로그인합니다(팝업이 차단되는 환경에서는 같은 화면 이동 방식으로 자동 전환).
2. 관리자에게 받은 **초대 코드**와 사용할 **호칭**(팀원 목록·내 프로필에 표시되는 이름)을 입력합니다. 호칭은 필수이며 `구성원` 같은 기본값은 허용하지 않습니다.
3. 입장하면 바로 파일 목록으로 들어갑니다. 이미 팀원인 계정은 다시 코드를 묻지 않고 자동으로 들어갑니다.
4. 호칭은 입장 후에도 사이드바에서 언제든 바꿀 수 있고, 관리자는 다른 팀원의 호칭을 대신 정해 줄 수 있습니다(소유자 제외).

## 주요 기능

### 파일 탐색기
- **목록 보기 / 격자 보기** 전환, 필터(`전체 · 문서 · 이미지 · 동영상`), 이름 검색. `이미지` `동영상` 탭을 누르면 그리드 보기로 자동 전환되고 `전체 · 문서` 탭은 기본 목록 보기로 돌아옵니다(탭 안에서 수동으로 바꾼 보기는 탭을 옮길 때까지 유지). `동영상` 탭은 `video/*` MIME 및 `.mp4 · .webm · .mov · .m4v · .mkv · .avi · .wmv` 등을 모아 보여 줍니다.
- 기본 정렬은 **폴더 먼저, 한글·숫자 자연순 오름차순**입니다. 휴지통은 **수정 날짜 내림차순(최근 항목이 맨 위)**이 기본이며, 컬럼 헤더로 직접 바꿀 수 있습니다.
- 폴더는 **하위 항목 합계 크기**를 표시하고, 브레드크럼과 `← 뒤로 가기`로 상위 폴더를 오갑니다.
- 데스크톱: 목록 행·격자 카드 본문 또는 `⋮⋮` 핸들을 폴더·`뒤로 가기`·브레드크럼으로 끌어 이동(터치 노트북의 마우스도 첫 드래그부터 동작), 우클릭 메뉴, `Delete` 휴지통 이동, `F2` 이름 변경, `Ctrl`/`Shift+클릭`·`Ctrl+A` 선택, `↑/↓`·`Enter`·`Esc` 키 조작.
- 모바일: 목록 맨 앞(격자 카드는 왼쪽 위)의 **`⋮⋮` 핸들을 끌어서 이동**하고, 항목 본문을 **길게 눌러(320ms) 선택 모드**로 들어갑니다. `⋮` 버튼은 데스크톱 우클릭 메뉴와 같은 작업을 엽니다.
- 안드로이드 뒤로가기는 하위 폴더·휴지통·상세보기에서 사이트를 벗어나지 않습니다.

![파일 탐색기(데스크톱)](docs/screenshots/03-file-explorer.png)

<p align="center">
  <img src="docs/screenshots/04-file-explorer-mobile.png" width="300" alt="파일 탐색기(모바일)" />
</p>

### 업로드 · 사진 · 텍스트 작성
- 파일 업로드, **`📝 텍스트 작성`**으로 파일 이름과 내용을 바로 입력해 올리기. 확장자를 안 쓰면 `.txt`가 붙고 `.md · .log · .csv · .json`은 그대로 저장됩니다. 내용은 `N자 · N B (UTF-8)`로 표시됩니다.
- **사진은 기본 자동 압축**(긴 변 1920px, 품질 0.80, PNG/WebP는 WebP 변환)하며, `원본 화질로 올리기`를 체크한 경우에만 원본으로 올립니다.
- **`작업 사진 올리기`** 버튼으로 사진을 고르면 1장만 골라도 **`작업 사진 올리기`** 모달이 뜨고, 작업 제목을 입력하면 최상위 `일일작업` → `{연도}년 {월}월` → `{일}일 {제목}` 폴더가 없을 때만 자동으로 만들어져 그 안에 모아 올라갑니다. `파일 업로드`·드래그앤드롭은 사진 2장 이상일 때 모달이 뜨고 1장은 현재 폴더에 바로 올라갑니다.
- 업로드·다운로드 중에는 전체 화면 진행 오버레이가 표시됩니다.

<p align="center">
  <img src="docs/screenshots/05-text-file-modal.png" width="460" alt="텍스트 파일 만들기 모달" />
</p>

### 선택 · 다운로드 · 이동 · 휴지통
- `선택` 모드에서 여러 항목을 한 번에 다운로드·이동·삭제합니다.
- 다운로드는 파일 단위 진행률과 취소를 지원하고, 2개 이상을 받을 때는 **`하나씩 바로 받기` / `ZIP으로 묶어 받기`** 중에서 고릅니다. 폴더는 `{폴더명}.zip`으로 받을 수 있습니다.
- `이동하기` 모달은 폴더를 자기 하위로 옮기는 순환 이동을 막습니다.
- 휴지통 항목은 마지막으로 휴지통에 들어간 날부터 **30일 뒤 자동으로 영구 삭제**되며, `영구 삭제`는 OneDrive 원본까지 지웁니다.

<p align="center">
  <img src="docs/screenshots/09-multi-download.png" width="460" alt="여러 파일 다운로드 방식 선택" />
</p>

### 팀원 · 권한 · 호칭
- 역할은 **소유자 · 관리자 · 편집자 · 열람자** 4단계입니다.
- `팀원 및 권한` 화면에서 역할별 **초대 코드를 발급**하거나 삭제할 수 있습니다.
- 각 팀원의 **호칭** 열에서 본인은 내 호칭을, 관리자는 다른 팀원의 호칭을 수정할 수 있습니다.

![팀원 및 권한](docs/screenshots/08-team-management.png)

<p align="center">
  <img src="docs/screenshots/06-nickname-edit.png" width="460" alt="내 호칭 수정 모달" />
</p>

### 그 밖에
- 사이드바에서 **전체 파일 · 최근 파일 · 중요 파일(별표) · 공유 링크 · 휴지통 · 팀원 및 권한 · 저장소 연동**으로 이동합니다.
- 모바일 상단은 `새 폴더 · 파일 업로드 · 작업 사진 올리기 · 텍스트 작성` / `원본 화질로 올리기` 두 줄로 정리되어 있고, OneDrive 용량이 **80% 이상**일 때만 용량 배너가 뜹니다.
- PWA로 홈 화면·앱 서랍에 설치할 수 있습니다(`📲 앱 설치` 버튼은 설치 가능할 때만 표시).
- 같은 탭에서 **검침앱 GUNCHIM**(`⚡ 검침앱`)으로 이동할 수 있습니다.
- 파일 탐색기 맨 위 제목(`전체 파일` 등 브레드크럼) 바로 옆에 현재 앱 버전 배지(`v32`, `src/lib/version.ts` `APP_VERSION` · `public/sw.js` `CACHE_VERSION`과 동일)가 데스크톱·모바일 모두 화면에 바로 보이게 표시됩니다.

![사이드바와 내 호칭 수정 버튼](docs/screenshots/07-sidebar-nickname.png)

## 폴더 구조

```text
nas/
├─ app.html                    # Vite 개발용 엔트리 (index.html로 빌드됨)
├─ index.html + assets/        # GitHub Pages에 서빙되는 빌드 결과 (main 루트)
├─ manifest.webmanifest        # PWA 매니페스트 (start_url·scope: /nas/)
├─ sw.js                       # Service Worker (문서는 네트워크 우선, 외부 요청 통과)
├─ icon-192.png, icon-512.png  # PWA·파비콘 아이콘 (앰버/골드)
├─ public/                     # manifest·sw·아이콘 원본 (빌드 시 복사)
├─ src/
│  ├─ App.tsx                  # 로그인·온보딩·워크스페이스 상태와 화면 전환
│  ├─ components/
│  │  ├─ LoginView.tsx         # Google 로그인 화면
│  │  ├─ OnboardingModal.tsx   # 초대 코드 + 호칭 입력
│  │  ├─ NicknameModal.tsx     # 호칭 설정/수정 모달
│  │  ├─ FileExplorer.tsx      # 파일 목록·격자·업로드·텍스트 작성·드래그·단축키
│  │  ├─ Sidebar.tsx           # 좌측 내비게이션
│  │  ├─ TeamManagementView.tsx# 팀원·권한·초대 코드·호칭 관리
│  │  ├─ StorageSettingsView.tsx# 저장소(OneDrive·R2·GitHub) 연동 설정
│  │  ├─ FileInspectorDrawer.tsx, ShareLinksView.tsx, MoveNodesModal.tsx
│  │  ├─ MultiDownloadChoiceModal.tsx, DownloadProgressOverlay.tsx, UploadProgressOverlay.tsx
│  │  ├─ VideoPreview.tsx, ToastNotification.tsx
│  │  └─ InstallAppButton.tsx, NodeThumbnail.tsx, ErrorBoundary.tsx
│  ├─ lib/
│  │  ├─ firebase.ts           # Firebase 앱·Auth·Firestore 초기화
│  │  ├─ nasService.ts         # 워크스페이스·노드·멤버·초대 CRUD
│  │  ├─ onedriveStorage.ts    # OneDrive 업로드·다운로드·삭제 (100GB 상한)
│  │  ├─ r2Storage.ts          # Cloudflare R2 (기존 파일 보관용)
│  │  ├─ githubStorage.ts      # GitHub 저장소 저장 엔진
│  │  ├─ downloadTransfer.ts, zipDownload.ts, folderSize.ts
│  │  ├─ imageCompression.ts   # 사진 자동 압축(1920px · 0.80)
│  │  ├─ trashRetention.ts     # 휴지통 30일 보관 계산
│  │  ├─ trashUndo.ts          # 휴지통 이동 실행 취소
│  │  ├─ version.ts            # 앱 버전 (브레드크럼 옆 배지, sw.js CACHE_VERSION과 동일)
│  │  ├─ videoPreview.ts       # 동영상 미리보기 보조
│  │  ├─ workPhotoPath.ts      # 작업 사진 폴더 경로 계산
│  │  └─ pwaInstall.ts, thumbnailLoader.ts, validation.ts
│  └─ types/nas.ts             # 워크스페이스·노드·멤버·초대 타입 정의
├─ worker/                     # Cloudflare Worker (OneDrive 중계, R2 presign)
├─ scripts/sync-root-pages.mjs # dist 빌드 결과를 main 루트로 복사
├─ scripts/generate-pwa-icons.py
├─ firestore.rules             # Firestore 보안 규칙
└─ docs/screenshots/           # 이 README에 쓰인 스크린샷
```

## 개발·빌드·배포

```bash
npm install
npm run dev        # http://localhost:3000 (앱 엔트리 app.html)
npm run lint       # tsc --noEmit
npm test           # scripts/*.test.ts 단위 테스트
npm run build:root # vite build 후 index.html·assets/·sw.js 등을 루트로 동기화
```

- GitHub Pages는 `main` 브랜치 **루트**를 서빙합니다. `npm run build:root` 뒤 루트의 빌드 산출물(`index.html`, `assets/`, `sw.js`, `manifest.webmanifest`, `icon-*.png`)을 함께 커밋·푸시하면 배포됩니다.
- `vite.config.ts`의 `base: '/nas/'`가 GitHub Pages 프로젝트 주소(`/nas/`)에 맞춰져 있습니다.
- PWA 아이콘이나 캐시 자산을 바꾸면 `public/sw.js`의 `CACHE_VERSION`을 올려야 설치된 앱이 옛 파일을 계속 쓰지 않습니다.
- Firebase 설정은 `firebase-applet-config.json`에서 읽습니다. Google 로그인을 쓰려면 Firebase 콘솔의 **승인된 도메인**에 배포 도메인(`akaks1299-ship-it.github.io`)이 등록되어 있어야 합니다.

## 저장소 연동

파일 본문 저장 엔진은 워크스페이스 설정 문서(`storageConfig`)에 하나만 붙습니다. **현재 운영에서는 OneDrive만 사용하며, Cloudflare R2는 사용하지 않습니다.**

| 엔진 | 설명 |
| --- | --- |
| **OneDrive** (기본) | 개인 OneDrive의 `TeamVault-NAS` 폴더를 Cloudflare Worker(`/onedrive/*`, KV)로 중계합니다. 워크스페이스 저장 상한은 **100GB**이며, 넘으면 업로드를 차단합니다. |
| **Cloudflare R2** | **현재 운영에서는 사용하지 않습니다.** 무료 용량이 작아 파일 저장소는 OneDrive만 사용합니다. 관련 코드는 기존 파일 열람·다운로드 호환용으로 남아 있습니다(버킷 `teamvault-nas`, Worker presigned URL, 9GB 안전 상한). |
| **GitHub** | 저장소를 저장 엔진으로 연결하는 선택지(Contents API, 파일당 24MB 안전 상한). |

- Worker 비밀값(OneDrive 앱 비밀키, R2 액세스 키 등)은 Worker 시크릿에만 두며 저장소·앱 번들에 넣지 않습니다. 로컬 Worker 개발은 `worker/` 폴더의 `wrangler.toml`과 `worker/README.md`를 참고하세요.
- OneDrive 연동은 Worker가 발급·갱신한 토큰으로 동작하며, 앱의 `저장소 연동` 화면에서 연결 상태와 실제 드라이브 용량을 확인할 수 있습니다.
