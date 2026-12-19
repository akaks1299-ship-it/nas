import { createRoot } from 'react-dom/client';
import { NicknameModal } from './src/components/NicknameModal';

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode') || 'edit';
const initial = params.get('v') || (mode === 'forced' ? '' : '김대리');

const root = createRoot(document.getElementById('root')!);

if (mode === 'forced') {
  root.render(
    <NicknameModal
      title="호칭 설정"
      description="경남회관 NAS에서 사용할 호칭을 먼저 정해 주세요. 팀원 목록과 내 프로필에 표시됩니다."
      initialValue=""
      allowClose={false}
      submitLabel="저장하고 시작하기"
      onSave={async (value) => {
        console.log('verify-saved', value);
      }}
    />
  );
} else {
  root.render(
    <NicknameModal
      title="내 호칭 수정"
      description="팀원 목록과 내 프로필에 표시되는 호칭입니다."
      initialValue={initial}
      allowClose
      onClose={() => {}}
      submitLabel="저장"
      onSave={async (value) => {
        console.log('verify-saved', value);
      }}
    />
  );
}
