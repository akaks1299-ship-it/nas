import { useState } from 'react';
import { signInWithGooglePopup, signInWithGoogleRedirect } from '../lib/firebase';

// 앱 아이콘(public/icon-192.png) — 안드로이드 앱 아이콘·브라우저 탭 파비콘과 같은 이미지
const NAS_LOGO_URL = `${import.meta.env.BASE_URL}icon-192.png`;

export function LoginView() {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col items-center justify-center px-5 py-10">
      <main className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl shadow-sm px-6 py-9 sm:px-8 flex flex-col items-center text-center">
        <img
          src={NAS_LOGO_URL}
          alt="경남회관 NAS 앱 아이콘"
          className="w-16 h-16 rounded-2xl shadow-sm"
        />
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-slate-900">경남회관 NAS</h1>
        <p className="mt-3 text-sm text-slate-600 leading-relaxed break-keep" style={{ textWrap: 'pretty' }}>
          경남회관 팀원 전용 파일 저장소입니다. Google 계정으로 로그인한 뒤 관리자에게 받은 초대 코드를
          입력하면 바로 이용할 수 있습니다.
        </p>

        <button
          type="button"
          onClick={handleLogin}
          disabled={signingIn}
          className="mt-7 w-full inline-flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
        >
          <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
          {signingIn ? 'Google 로그인 중...' : 'Google 계정으로 로그인'}
        </button>

        {error && (
          <p className="w-full text-sm text-red-600 mt-3 text-left" role="alert">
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
          className="mt-4 text-xs font-medium text-slate-500 hover:text-slate-800 underline disabled:opacity-60"
        >
          팝업이 뜨지 않으면 같은 화면 이동 방식으로 로그인
        </button>
      </main>

      <footer className="mt-6 text-xs text-slate-400">경남회관 전용 파일 저장소</footer>
    </div>
  );
}
