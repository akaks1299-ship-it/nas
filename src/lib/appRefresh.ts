/**
 * 최신 버전 새로고침 공통 동작.
 * - 버전 배지 옆 새로고침 버튼과 메인 화면의 당겨서 새로고침이 함께 사용합니다.
 * - 서비스 워커 `registration.update()`를 먼저 시도해 새 배포를 잡게 하고,
 *   응답이 느리거나 오프라인이어도 일정 시간 뒤에는 페이지를 다시 불러옵니다.
 */
export const REFRESH_MIN_SPIN_MS = 420;
export const SW_UPDATE_TIMEOUT_MS = 1500;

/** 서비스 워커 업데이트를 시도합니다. 실패·미지원·시간 초과는 조용히 넘어갑니다. */
export async function updateServiceWorker(timeoutMs = SW_UPDATE_TIMEOUT_MS): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return;
    await Promise.race([
      registration.update().catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // 오프라인 등에서도 페이지 새로고침 자체는 계속 진행합니다.
  }
}

/** 회전 애니메이션을 잠시 보여 준 뒤 최신 페이지로 다시 불러옵니다. */
export async function refreshLatestVersion(minSpinMs = REFRESH_MIN_SPIN_MS): Promise<void> {
  const startedAt = Date.now();
  await updateServiceWorker();
  const remaining = minSpinMs - (Date.now() - startedAt);
  if (remaining > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, remaining));
  }
  window.location.reload();
}
