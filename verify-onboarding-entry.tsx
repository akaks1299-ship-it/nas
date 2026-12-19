import { createRoot } from 'react-dom/client';
import type { User } from 'firebase/auth';
import { OnboardingModal } from './src/components/OnboardingModal';

const fakeUser = {
  uid: 'verify-user',
  email: 'verify@example.com',
  displayName: '검증',
  photoURL: null,
} as unknown as User;

createRoot(document.getElementById('root')!).render(
  <OnboardingModal user={fakeUser} allowClose={false} onCompleted={() => {}} />
);
