# 📱 DocuCraft PDF — 100% Offline Mobile PDF Studio & Scanner

A fast, **offline-first** mobile application for document scanning, editing PDFs and Word files, merging, splitting, converting, watermarking, and page management. Everything runs on the device — including text recognition (OCR) for scans and photos. The only optional online feature is the AI writing assistant, which you switch on with your own key.

---

## 🌟 Key Features (v2.0)

**Classic, easy navigation** — a fixed bottom bar (Home · Tools · Scan · Library · Settings) with a raised Scan button, a back arrow on every tool, and full Android back-button support (closes dialogs first, then walks back to Home; press twice on Home to exit).

**Light & dark themes** — Light, Dark, or follow the phone's System setting (Settings or the moon/sun button in the header).

| Group | Tools |
| --- | --- |
| **Create** | 📝 **Word Editor** (open/edit/save `.docx`; turn PDFs, scans and photos into editable documents; headings, bold/italic/underline, lists, tables, pictures, page breaks; save as Word or PDF; auto-saved draft) · 📸 **Camera Scanner** (auto edge crop, Magic B&W / Color filters, multi-page, duplicate, quick OCR text extraction, **Make Searchable (OCR)** export toggle) · 🖼️ **Images to PDF Pro** (batch/per-page filters, crop, rotate, duplicate, sort A-Z/reverse, A4/A3/A5/Letter/Legal/Fit, fit/fill, white/cream/dark background, compression quality, **OCR searchable text**, page numbers, AES-256 password lock) · 🪪 **ID Card & Print Layout** (Front + Back ID card on A4 with cut border, KYC watermark & OCR; **2-up / 4-up PDF** sheets) · ✍️ **Text to PDF** (any language, `.txt` import, fonts, margins, page numbers, auto-saved draft) |
| **Organize** | 📑 Merge · ✂️ Split / extract · 🗂️ Organize pages (reorder, rotate, duplicate) · 🗑️ Delete pages |
| **Edit & Sign** | ✏️ **Edit PDF** (tap any line to change it, add text, erase; works on scanned PDFs via on-device OCR; matches size, ink and paper colour; replaced text is really removed from the file) · 🖊️ **Sign PDF** (draw or type a signature, add date / text / image stamps, drag & resize, copy to all pages, remembered signature) · **Watermark** (single or tiled diagonal, angle & color presets) · Page numbers · Edit properties |
| **Security** | 🔒 **Protect PDF** (AES-256 password, print/copy/edit permissions) · 🔓 **Unlock PDF** |
| **Convert & Optimize** | 📖 **PDF Reader** (pinch zoom, night/sepia, **in-PDF text search**, **quick extract/OCR current page**) · 🔎 **OCR Text Scanner** (batch photos/camera/PDF → editable text, language & layout mode selector, auto-enhance, confidence score & low-confidence line review, Find & Replace, Copy / `.txt` / `.docx` / Searchable PDF) · 🔍 **Searchable PDF** (PDF or photos → invisible selectable text layer, inline language selector, enhance scan & force re-OCR, recognized text preview) · 📝 **PDF to Text** (inline language selector, force OCR, Find & Replace, Copy / Share / `.txt` / `.docx`) · PDF → JPG/PNG (ZIP) · **Compress & Resize** (PDF: Lossless / Light / Balanced / High / **Target KB** / Custom sliders + Grayscale; Images: Target KB with JPG/WebP, Passport/SSC-UPSC/ID presets, manual scale, **Before/After compare slider**) |

**Home screen** — quick actions (Scan, Photos → PDF, Open PDF), pinnable favorite tools (★ on the Tools page), recently used tools, and recent documents with open / share / save.

**Offline Library** — import PDFs from the phone, search, category filters (Scans, Merged, Split, Converted, Signed, Imported, …), open any document in a tool, batch actions, ZIP backup.

**Works with other apps (Android)** — “Open with DocuCraft” for PDFs and Word files and “Share → DocuCraft” for PDFs, Word files and photos (WhatsApp, Files, Gmail…). A sheet lets you read the file, save it to the Library, or open it straight in Edit PDF, Word Editor, Sign, Compress, Protect, Merge, Split, PDF to Text and more.

**Password-protected PDFs everywhere** — every tool asks for the password when you pick a locked PDF and works on it normally.

**Smarter scanning** — Magic B&W cleans away dark table/background edges around the page and correctly handles dark-mode screenshots (light text on dark).

**Text recognition (OCR), offline** — scanned PDFs and photos become editable text on the device (Tesseract LSTM engine). English and Hindi are built in; Bengali, Urdu, Marathi, Tamil, Telugu, Gujarati, Punjabi, Kannada, Malayalam, Arabic and more download once in Settings and then work offline.

**AI writing help (online, optional)** — improve, fix grammar, shorten/lengthen, change tone, summarize or translate text in the Word Editor and Edit PDF. Uses Claude (Anthropic) with your own API key, added in Settings and stored only on the device; only the text you pick is sent. Without a key or internet, everything else keeps working.

**Settings** — theme, haptics, success animation, default author name, saved signature, AI key, OCR languages, storage usage, delete all documents, reset.

---

## 🚀 How to Run Locally

```bash
# 1. Install dependencies (already completed)
npm install

# 2. Start the development server with local network access
npm run dev -- --host
```

When started, Vite will display a local URL and a Network URL:
- Open `http://localhost:5173` on your PC.
- Open `http://<your-ip>:5173` on your **Mobile Phone's browser** (connected to same Wi-Fi) to test camera scanning and mobile features directly on your phone!

---

## ✅ Checks

```bash
npm run build   # type-check + production build
npm run lint
```

PDF engine regression check (runs in a real browser, no extra dependencies): start `npm run dev` and open `http://localhost:5173/e2e/engine-check.html`. It should end with `N/N passed` — it covers merge/split/organize/delete, page numbers & watermarks on rotated pages, signature placement, compression, metadata, password protect/unlock (including owner-password-only PDFs), text extraction, Word `.docx` export/import, document → PDF, PDF text editing (incl. removal of replaced text and the safety fallback), offline OCR (incl. shadowed photos), and searchable-PDF text layers on normal and rotated pages.

---

## 📦 How to Build the Android APK

The Android project is already set up in `android/`. Capacitor 8 requires **JDK 21**.

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. You can also open the project in Android Studio with `npx cap open android`.

---

## 🔒 Privacy
Zero analytics, zero tracking, no account. All PDF and Word processing, image processing, rendering and OCR happen on the device. Network is used only when **you** choose to: the optional AI assistant (sends the text you select to Anthropic, with your own key) and downloading an extra OCR language (from the jsDelivr CDN, once).
