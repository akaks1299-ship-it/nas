import { useState } from 'react';
import { ArrowRight, FolderLock, GitBranch, HardDrive, ShieldCheck } from 'lucide-react';
import { signInWithGooglePopup, signInWithGoogleRedirect } from '../lib/firebase';

const NAS_HERO_IMAGE = `${import.meta.env.BASE_URL}src/assets/images/nas_server_hardware_1797394317551.jpg`;
// 앱 아이콘(public/icon-192.png) — 안드로이드 앱 아이콘·브라우저 탭 파비콘과 같은 이미지
const NAS_LOGO_URL = `${import.meta.env.BASE_URL}icon-192.png`;

export function LoginView() {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleLogin = async () => {
    setError(null);
    setSigningIn(true);
    try {
      await signInWithGooglePopup();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '로그인에 실패했습니다.';
      const code = (err as { code?: string } | null)?.code || '';
      if (code === 'auth/unauthorized-domain') {
        setError(
          '이 도메인이 Firebase 승인 도메인에 없어 Google 로그인을 할 수 없습니다. Firebase 콘솔 → Authentication → Settings → 승인된 도메인에 현재 주소를 추가해 주세요. (' +
            window.location.hostname +
            ')'
        );
      } else if (code === 'auth/popup-blocked') {
        setError('브라우저가 로그인 팝업을 차단했습니다. 다시 시도하거나 팝업 차단을 해제해 주세요.');
      } else if (!msg.includes('popup-closed-by-user')) {
        setError(
          `Google 로그인 팝업이 차단되었거나 인증에 실패했습니다. 다시 시도해 주세요.${code ? ` (${code})` : ''}`
        );
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="w-full bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <img
              src={NAS_LOGO_URL}
              alt=""
              aria-hidden="true"
              className="w-7 h-7 rounded-lg shrink-0"
            />
            경남회관 NAS
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#architecture" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              무료 구성 원리
            </a>
            <a href="#capabilities" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              주요 기능
            </a>
            <a href="#security" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              권한 보안
            </a>
          </nav>

          <button
            type="button"
            onClick={handleLogin}
            disabled={signingIn}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {signingIn ? '로그인 중...' : 'Google 로그인'}
          </button>
        </div>
      </header>

      {/* Main Hero Split */}
      <main id="top" className="flex-1">
        <section className="max-w-6xl mx-auto px-6 py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-xs font-medium text-slate-500 mb-4">
                Firebase Firestore · GitHub Private Repository · Zero Server Cost
              </p>
              <h1
                className="text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-slate-900 leading-[1.18] mb-5"
                style={{ textWrap: 'balance' }}
              >
                별도 서버 비용 없는 우리 회사 전용 클라우드 NAS
              </h1>
              <p className="text-base text-slate-600 leading-relaxed mb-8 max-w-xl">
                Firebase로 팀원 인증·폴더 구조·권한·공유 링크를 실시간 관리하고, 무료 GitHub
                비공개 리포지토리를 파일 저장소로 연결해 사내 문서를 안전하게 공유하세요.
              </p>

              <div className="flex flex-wrap items-center gap-3 mb-4">
                <button
                  type="button"
                  onClick={handleLogin}
                  disabled={signingIn}
                  className="inline-flex items-center gap-2.5 px-5 py-3 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                    <path
                      fill="#4285F4"
                      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.86-3c-.98.66-2.23 1.06-3.42 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                  </svg>
                  {signingIn ? 'Google 계정 연결 중...' : 'Google 계정으로 NAS 시작하기'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              {error && (
                <p className="text-sm text-red-600 mt-2" role="alert">
                  {error}
                </p>
              )}

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSigningIn(true);
                  void signInWithGoogleRedirect();
                }}
                disabled={signingIn}
                className="mt-2 text-xs font-medium text-slate-500 hover:text-slate-800 underline disabled:opacity-60"
              >
                팝업이 뜨지 않으면 같은 화면 이동 방식으로 로그인
              </button>

              <p className="text-xs text-slate-500 mt-4">
                초대 코드를 받으신 팀원도 Google 로그인 후 코드를 입력하면 바로 사내 드라이브에 합류합니다.
              </p>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[320px] rounded-xl overflow-hidden border border-slate-200 bg-white">
                {!imgFailed ? (
                  <img
                    src={NAS_HERO_IMAGE}
                    alt="사내 공유 파일 스토리지 NAS 서버 하드웨어 이미지"
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-slate-100 flex flex-col items-center justify-center p-10 text-center">
                    <HardDrive className="w-12 h-12 text-slate-400 mb-3" />
                    <p className="text-sm font-semibold text-slate-700">경남회관 NAS Storage</p>
                    <p className="text-xs text-slate-500 mt-1">Firebase + GitHub 하이브리드 아키텍처</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 3-Column Free Architecture Breakdown */}
          <div
            id="architecture"
            className="mt-16 pt-12 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-8"
          >
            <div>
              <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm mb-2">
                <GitBranch className="w-4 h-4 text-blue-600 shrink-0" />
                <span>GitHub 무료 파일 저장소</span>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                회사의 비공개 GitHub 리포지토리를 스토리지 백엔드로 연결합니다. GitHub Contents API를
                통해 파일당 최대 24MB까지 별도 과금 없이 안전하게 저장하고 다운로드합니다.
              </p>
            </div>

            <div id="capabilities">
              <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm mb-2">
                <FolderLock className="w-4 h-4 text-blue-600 shrink-0" />
                <span>Firebase 실시간 인덱싱 및 협업</span>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                폴더 계층 구조, 파일 검색, 즐겨찾기, 휴지통, 파일별 팀 댓글, 공유 링크 및 활동
                로그를 Firestore에서 실시간으로 동기화합니다. GitHub 연동 전에도 소용량 파일은 즉시
                업로드할 수 있습니다.
              </p>
            </div>

            <div id="security">
              <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm mb-2">
                <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                <span>초대 코드 기반 역할 권한 제어</span>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                소유자·관리자·편집자·열람자 4단계 권한으로 사내 보안을 유지합니다. 관리자가 발급한
                초대 코드로만 팀원이 합류할 수 있으며, 열람자는 다운로드·댓글만 가능합니다.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-5 flex items-center justify-between text-xs text-slate-500">
          <span>경남회관 NAS</span>
          <span>Firebase Spark + GitHub Free Tier Architecture</span>
        </div>
      </footer>
    </div>
  );
}
