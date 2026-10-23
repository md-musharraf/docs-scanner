import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// pdf.js fetches these while rendering (PDFJS_DATA in src/lib/pdfRenderer.ts): decoders for
// scanned pages, colour management and the Symbol/ZapfDingbats fonts
const PDFJS_DATA_FILES = [
  'wasm/jbig2.wasm',
  'wasm/openjpeg.wasm',
  'wasm/qcms_bg.wasm',
  'iccs/CGATS001Compat-v2-micro.icc',
  'standard_fonts/FoxitSymbol.pfb',
  'standard_fonts/FoxitDingbats.pfb',
]

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    {
      name: 'pdfjs-data',
      apply: 'build',
      generateBundle() {
        for (const file of PDFJS_DATA_FILES) {
          this.emitFile({
            type: 'asset',
            fileName: `pdfjs/${file}`,
            source: readFileSync(new URL(`./node_modules/pdfjs-dist/${file}`, import.meta.url)),
          })
        }
      },
    },
  ],
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // Android's asset packager gunzips *.gz files and drops the extension, which would break
        // the URLs of the bundled OCR models; ship them as .bin (ocr.ts detects gzip by content)
        assetFileNames: (asset: { names?: string[]; name?: string }) =>
          /\.gz$/i.test(asset.names?.[0] ?? asset.name ?? '') ? 'assets/[name]-[hash].bin' : 'assets/[name]-[hash][extname]',
        // PDF engines and JSZip stay out of these: tools load them on demand, keeping app start fast
        manualChunks(id: string) {
          if (id.includes('node_modules')) {
            if (id.includes('react/') || id.includes('react-dom/')) {
              return 'vendor-react';
            }
            if (id.includes('@capacitor')) {
              return 'vendor-capacitor';
            }
            if (id.includes('lucide-react') || id.includes('idb-keyval') || id.includes('canvas-confetti')) {
              return 'vendor-utils';
            }
          }
        },
      },
    },
  },
})
