import './globals.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css';

export const metadata = {
  title: 'GG Map SaaS',
  description: 'Nền tảng SaaS quản lý crawler Google Maps, thứ hạng từ khóa và Get URL.'
};

export default async function RootLayout({ children }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
