import './globals.css';

export const metadata = {
  title: 'Navi — AI Accessibility Companion',
  description: 'Accessibility powered by AI. Designed for everyone.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
