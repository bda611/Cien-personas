import '@fontsource/lilita-one/latin-400.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';

const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
export const metadata: Metadata = {
  metadataBase: new URL(host ? `https://${host}` : 'http://localhost:3000'),
  title: 'Cien Personas Dijeron',
  description: 'El juego de la familia, en español e inglés. A family party game in Spanish and English.',
  openGraph: { images: [{ url: '/share.png', width: 1200, height: 630 }] },
  icons: { icon: '/icon.png', apple: '/icon.png' },
  appleWebApp: { capable: true, title: 'Cien Personas', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
  robots: { index: false },
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0a1f78',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-MX">
      <body>{children}</body>
    </html>
  );
}
