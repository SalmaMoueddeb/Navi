import {NaviLanding} from '@/components/navi-landing';

export const metadata = {
  title: 'Navi — Adaptive AI Assistant',
  description: 'A soft, minimalistic AI companion designed to simplify and guide your web navigation.',
};

export default function HomePage() {
  return (
    <main className="min-h-screen bg-[var(--navi-bg)] text-[var(--text-main)] antialiased">
      <NaviLanding />
    </main>
  );
}