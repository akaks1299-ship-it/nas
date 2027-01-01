import { useEffect, useState } from 'react';
import {
  getEstimatedReadsToday,
  isReadQuotaWarning,
  readQuotaPercent,
  subscribeEstimatedReads,
} from './readQuota';

/** 오늘 이 기기에서 읽은 Firestore 문서 수 추정과 한도 비율. */
export function useReadQuota() {
  const [count, setCount] = useState<number>(() => getEstimatedReadsToday());

  useEffect(() => {
    setCount(getEstimatedReadsToday());
    const unsubscribe = subscribeEstimatedReads(setCount);
    // 한도 초기화 시각(태평양 자정)이 지나면 표시도 0으로 돌아가게
    // 1분마다 날짜가 바뀌었는지 확인합니다.
    const timer = window.setInterval(() => setCount(getEstimatedReadsToday()), 60000);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, []);

  return {
    count,
    percent: readQuotaPercent(count),
    warning: isReadQuotaWarning(count),
  };
}
