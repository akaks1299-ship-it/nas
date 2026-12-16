# Cloudflare R2 연동 (teamvault-nas-r2)

TeamVault NAS의 파일 저장 엔진으로 **Cloudflare R2 무료 저장소(10GB)** 를 붙이는 구성입니다.
브라우저는 파일 본문을 Worker로 보내지 않고, Worker가 발급한 **Presigned URL로 R2에 직접 PUT/GET/DELETE** 합니다.

```
브라우저(nas 앱)  ──(1) Firebase ID Token──▶  Worker /presign  ──▶ R2 SigV4 Presigned URL 발급
        │                                                              ▲
        └──────────────(2) 파일 PUT/GET/DELETE (R2 직접)──────────────┘
```

- R2 액세스 키는 **Worker 시크릿에만** 있고 저장소(GitHub)·앱 번들에는 들어가지 않습니다.
- Worker는 `Authorization: Bearer <Firebase ID Token>` 의 RS256 서명·`aud`·`iss`·`exp`를 검증해
  로그인한 사용자에게만 URL을 발급합니다.

## 이미 배포된 리소스 (2026-12-16)

| 항목 | 값 |
| --- | --- |
| Cloudflare 계정 ID | `5c014815bf13b6251304376fee7cdc35` |
| R2 버킷 | `teamvault-nas` (Asia Pacific) |
| S3 엔드포인트 | `https://5c014815bf13b6251304376fee7cdc35.r2.cloudflarestorage.com/teamvault-nas` |
| Worker | `https://teamvault-nas-r2.akaks1299.workers.dev` |
| Worker 엔드포인트 | `GET /health` (인증 없음), `POST /presign` (ID Token 필요) |
| Firebase 프로젝트 | `brave-gate-dlhpf` |

### R2 CORS 정책 (버킷 → Settings → CORS Policy)

```json
[
  {
    "AllowedOrigins": [
      "https://akaks1299-ship-it.github.io",
      "http://localhost:3000",
      "http://127.0.0.1:3000"
    ],
    "AllowedMethods": ["GET", "PUT", "HEAD", "DELETE"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

AI Studio(Cloud Run) 미리보기 도메인에서도 업로드하려면 `AllowedOrigins`에 `https://*.run.app`을 추가하고,
Worker의 `ALLOWED_ORIGINS` 변수에도 같은 값을 넣으세요.

## 배포 / 갱신

```bash
# 1) Worker 코드 배포 (API 토큰은 Cloudflare 대시보드에서 Workers Scripts:Edit 권한으로 발급)
cd worker
CLOUDFLARE_API_TOKEN=... npx wrangler deploy

# 2) 시크릿 등록 (값은 파일·대화에 남기지 말고 파이프로만 전달)
printf '%s' "$R2_ACCESS_KEY_ID"     | CLOUDFLARE_API_TOKEN=... npx wrangler secret put R2_ACCESS_KEY_ID
printf '%s' "$R2_SECRET_ACCESS_KEY" | CLOUDFLARE_API_TOKEN=... npx wrangler secret put R2_SECRET_ACCESS_KEY
```

`wrangler.toml`의 `[vars]`에는 비밀이 아닌 값(계정 ID·버킷·Firebase 프로젝트·허용 오리진)만 둡니다.

### Worker 환경 변수

| 이름 | 종류 | 값 |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | text | `5c014815bf13b6251304376fee7cdc35` |
| `R2_BUCKET_NAME` | text | `teamvault-nas` |
| `FIREBASE_PROJECT_ID` | text | `brave-gate-dlhpf` |
| `ALLOWED_ORIGINS` | text | `https://akaks1299-ship-it.github.io,http://localhost:3000,http://127.0.0.1:3000` |
| `R2_ACCESS_KEY_ID` | **secret** | R2 API 토큰(Object Read & Write, `teamvault-nas` 전용) |
| `R2_SECRET_ACCESS_KEY` | **secret** | 위 토큰의 Secret Access Key |

## 검증

```bash
curl https://teamvault-nas-r2.akaks1299.workers.dev/health
# {"ok":true,"service":"teamvault-nas-r2","bucket":"teamvault-nas",...}

node worker/test-presign.mjs   # R2 키가 환경변수에 있을 때 PUT/GET/HEAD/DELETE 왕복 확인
```

## Firestore 규칙과의 관계 (중요)

배포된 `firestore.rules`는

- `workspace.storageMode` 를 `firebase_inline | github` 만,
- 노드 `storageProvider` 를 `none | github | firebase_inline | external_link` 만,
- `storageConfig/{configId}` 는 `configId == 'github'` 한 종류만 허용합니다.

규칙을 다시 배포하지 않고도 R2를 쓰기 위해 앱은 다음처럼 **기존 필드를 재사용**합니다.

- 저장소 설정 문서 `workspaces/{wsId}/storageConfig/github`
  - `owner = '__cloudflare_r2__'` (R2 표식), `repo = 버킷명`, `branch = 'auto'`,
    `accessToken = Worker URL`, `basePath = 'ws'`, `repoPrivate = true`, `repoSizeKb = 0`
  - 따라서 R2와 GitHub는 **동시에 연결할 수 없습니다**(설정 화면에서 연결 해제 후 전환).
  - 앱은 `isR2StorageConfig()` 로 이 표식을 확인합니다(`src/lib/r2Storage.ts`).
- 파일 노드
  - `storageProvider = 'github'`(규칙 enum 유지) + `githubPath = 'r2://teamvault-nas/<key>'`
  - `githubRepo = 버킷명`, `githubSha = ETag`
  - 앱은 `githubPath`가 `r2://`로 시작하면 R2 객체로 판단합니다.

나중에 Firestore 규칙을 다시 배포할 수 있게 되면, 위 표식 없이 `storageProvider: 'r2'`,
`storageConfig/r2` 문서, `r2Key` 필드를 쓰는 정식 스키마로 옮기는 것이 깔끔합니다.

## 9GB 안전 상한

- Cloudflare R2 무료 한도는 10GB/월입니다. 과금을 막기 위해 앱에서 **9GB(9 × 1024³ bytes)** 를 넘는 업로드를
  차단하고, 사이드바·저장소 설정 화면에 `X MB / 9 GB` 사용량을 표시합니다.
- 사용량은 워크스페이스의 R2 파일(휴지통 제외) 크기 합계로 계산합니다(`r2UsageBytes`).
- 단일 PUT 최대 5GB(R2 무료 티어 한도)도 함께 검사합니다.
