import { build } from 'vite';

await build({
  configFile: false, envDir: false, envPrefix: 'PORTAL_RENDER_ONLY_',
  define: {
    'import.meta.env.VITE_SUPABASE_URL': '""',
    'import.meta.env.VITE_SUPABASE_ANON_KEY': '""',
    'import.meta.env.VITE_SITE_URL': '"https://ehime-hojokin.jp"',
  },
  build: {
    ssr: 'scripts/portal-render.jsx', target: 'node20', outDir: '.delivery.local',
    copyPublicDir: false, rollupOptions: { output: { entryFileNames: 'render.mjs' } },
  },
});
