import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Header } from './components/layout/Header';
import { Navigation } from './components/layout/Navigation';
import { LoadingSkeleton } from './components/common/LoadingSkeleton';
import { getAllSavedDocuments, getDocumentData, downloadFile, shareDocument, saveDocumentLocally } from './lib/storage';
import { listenForIncomingFiles, queueFilesForTool } from './services/incomingFiles';
import { IncomingFilesSheet } from './components/common/IncomingFilesSheet';
import { generateDocumentThumbnail } from './utils/fileUtils';
import { ensurePdfExtension } from './utils/formatters';
import type { SavedDocumentMetadata } from './core/types';
import type { ActiveTab, AppRoute } from './core/tools';
import { MAIN_TABS, getToolForRoute } from './core/tools';
import { recordRecentTool, useResolvedTheme, applyTheme } from './core/settings';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { ToastProvider } from './components/common/Toast';
import { useToast } from './hooks/useToast';
import { usePdfUnlocker } from './hooks/usePdfUnlocker';
import { logger } from './core/logger';

// Lazy-loaded screens keep the initial download small
const HubDashboard = lazy(() =>
  import('./components/tools/HubDashboard').then((m) => ({ default: m.HubDashboard }))
);
const AllToolsView = lazy(() =>
  import('./components/tools/AllToolsView').then((m) => ({ default: m.AllToolsView }))
);
const SettingsView = lazy(() =>
  import('./components/tools/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const CameraScanner = lazy(() =>
  import('./components/scanner/CameraScanner').then((m) => ({ default: m.CameraScanner }))
);
const MergePdfTool = lazy(() =>
  import('./components/tools/MergePdfTool').then((m) => ({ default: m.MergePdfTool }))
);
const SplitPdfTool = lazy(() =>
  import('./components/tools/SplitPdfTool').then((m) => ({ default: m.SplitPdfTool }))
);
const PdfToImageTool = lazy(() =>
  import('./components/tools/PdfToImageTool').then((m) => ({ default: m.PdfToImageTool }))
);
const ImageToPdfTool = lazy(() =>
  import('./components/tools/ImageToPdfTool').then((m) => ({ default: m.ImageToPdfTool }))
);
const PdfTools = lazy(() =>
  import('./components/tools/PdfTools').then((m) => ({ default: m.PdfTools }))
);
const ResizeCompressTool = lazy(() =>
  import('./components/tools/ResizeCompressTool').then((m) => ({ default: m.ResizeCompressTool }))
);
const SavedDocsView = lazy(() =>
  import('./components/tools/SavedDocsView').then((m) => ({ default: m.SavedDocsView }))
);
const SignPdfTool = lazy(() =>
  import('./components/tools/SignPdfTool').then((m) => ({ default: m.SignPdfTool }))
);
const TextToPdfTool = lazy(() =>
  import('./components/tools/TextToPdfTool').then((m) => ({ default: m.TextToPdfTool }))
);
const SecurityTool = lazy(() =>
  import('./components/tools/SecurityTool').then((m) => ({ default: m.SecurityTool }))
);
const PdfToTextTool = lazy(() =>
  import('./components/tools/PdfToTextTool').then((m) => ({ default: m.PdfToTextTool }))
);
const SearchablePdfTool = lazy(() =>
  import('./components/tools/SearchablePdfTool').then((m) => ({ default: m.SearchablePdfTool }))
);
const OcrScannerTool = lazy(() =>
  import('./components/tools/OcrScannerTool').then((m) => ({ default: m.OcrScannerTool }))
);
const IdCardLayoutTool = lazy(() =>
  import('./components/tools/IdCardLayoutTool').then((m) => ({ default: m.IdCardLayoutTool }))
);
const EditPdfTool = lazy(() =>
  import('./components/tools/EditPdfTool').then((m) => ({ default: m.EditPdfTool }))
);
const DocEditorTool = lazy(() =>
  import('./components/tools/DocEditorTool').then((m) => ({ default: m.DocEditorTool }))
);
const ReaderView = lazy(() =>
  import('./components/tools/ReaderView').then((m) => ({ default: m.ReaderView }))
);
const PdfViewerModal = lazy(() =>
  import('./components/common/PdfViewerModal').then((m) => ({ default: m.PdfViewerModal }))
);

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Each history entry stores the whole screen stack (Home first) up to that entry */
interface HistoryState {
  stack: AppRoute[];
}

const HOME: AppRoute = { tab: 'hub' };

/** Navigation depth: Home = 0, other bottom-bar screens = 1, tool screens = 2 */
function levelOf(route: AppRoute): number {
  if (route.tab === 'hub') return 0;
  return MAIN_TABS.includes(route.tab) ? 1 : 2;
}

export function AppContent() {
  const { showToast } = useToast();
  const { unlockFiles, promptElement: unlockPrompt } = usePdfUnlocker();
  const [route, setRoute] = useState<AppRoute>(HOME);
  const [savedDocs, setSavedDocs] = useState<SavedDocumentMetadata[]>([]);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ name: string; data: Uint8Array } | null>(null);
  const [incomingFiles, setIncomingFiles] = useState<{ files: File[]; source: 'external' | 'library' } | null>(null);
  // Bumped on every forward navigation so a re-opened tool always starts fresh
  const [screenKey, setScreenKey] = useState(0);
  const stackRef = useRef<AppRoute[]>([HOME]);
  const pendingRef = useRef<AppRoute | null>(null);
  const lastBackRef = useRef(0);

  const resolvedTheme = useResolvedTheme();
  useEffect(() => applyTheme(resolvedTheme), [resolvedTheme]);

  const refreshSavedDocs = useCallback(async () => {
    try {
      setSavedDocs(await getAllSavedDocuments());
    } catch (err) {
      logger.error('App', 'Error refreshing saved docs', err);
    }
  }, []);

  const pushRoute = useCallback((next: AppRoute) => {
    const stack = [...stackRef.current, next];
    history.pushState({ stack } satisfies HistoryState, '');
    stackRef.current = stack;
    setRoute(next);
    setScreenKey((k) => k + 1);
    window.scrollTo({ top: 0 });
  }, []);

  /**
   * History-backed navigation. The stack is kept strictly increasing in depth
   * (Home → section → tool), so the Android back button always walks back toward
   * Home and then exits, no matter how the user moved around.
   */
  const navigate = useCallback(
    (next: AppRoute) => {
      const tool = getToolForRoute(next);
      if (tool && levelOf(next) === 2) recordRecentTool(tool.id);

      const stack = stackRef.current;
      const targetLevel = levelOf(next);
      // Entries (above Home) at the same or a deeper level than the target get replaced
      let popCount = 0;
      for (let i = stack.length - 1; i > 0 && levelOf(stack[i]) >= targetLevel; i--) popCount++;

      if (targetLevel === 0) {
        if (popCount > 0) history.go(-popCount);
        return;
      }
      if (popCount > 0) {
        pendingRef.current = next;
        history.go(-popCount);
      } else {
        pushRoute(next);
      }
    },
    [pushRoute]
  );

  const goBack = useCallback(() => {
    if (stackRef.current.length > 1) history.back();
    else setRoute(HOME);
  }, []);

  useEffect(() => {
    let isMounted = true;
    history.replaceState({ stack: [HOME] } satisfies HistoryState, '');

    getAllSavedDocuments()
      .then((docs) => {
        if (isMounted) setSavedDocs(docs);
      })
      .catch((err) => logger.error('App', 'Error loading initial saved docs', err));

    const handlePopState = (e: PopStateEvent) => {
      const state = e.state as HistoryState | null;
      stackRef.current = state?.stack?.length ? state.stack : [HOME];
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending) {
        pushRoute(pending);
        return;
      }
      setRoute(stackRef.current[stackRef.current.length - 1]);
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('popstate', handlePopState);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // Android hardware back: close open dialogs first, then walk history, then exit (double press)
    let removeBackListener: (() => void) | undefined;
    if (Capacitor.isNativePlatform()) {
      CapacitorApp.addListener('backButton', () => {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          return;
        }
        if (stackRef.current.length > 1) {
          history.back();
          return;
        }
        const now = Date.now();
        if (now - lastBackRef.current < 2000) {
          CapacitorApp.exitApp();
        } else {
          lastBackRef.current = now;
          showToast('Press back again to exit', 'info');
        }
      }).then((handle) => {
        removeBackListener = () => handle.remove();
      });
    }

    const stopIncoming = listenForIncomingFiles((files) => setIncomingFiles({ files, source: 'external' }));

    if ('serviceWorker' in navigator && import.meta.env.PROD && !Capacitor.isNativePlatform()) {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        logger.warn('ServiceWorker', 'SW registration failed', err);
      });
    }

    return () => {
      isMounted = false;
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      removeBackListener?.();
      stopIncoming();
    };
  }, [showToast, pushRoute]);

  const withDocData = async (doc: SavedDocumentMetadata, action: (data: Uint8Array) => Promise<unknown> | void) => {
    try {
      const data = await getDocumentData(doc.id);
      if (data) await action(data);
      else showToast('Document data not found', 'error');
    } catch (err) {
      logger.error('App', 'Document action failed', err);
      showToast('Something went wrong with that document', 'error');
    }
  };

  const handleOpenLocalPdf = async (picked: File) => {
    try {
      const [file] = await unlockFiles([picked]);
      if (!file) return;
      const data = new Uint8Array(await file.arrayBuffer());
      setPreviewDoc({ name: file.name, data });
    } catch (err) {
      logger.error('App', 'Could not open local PDF', err);
      showToast('Could not open that file', 'error');
    }
  };

  const handleSaveIncomingToLibrary = async (files: File[]) => {
    setIncomingFiles(null);
    let saved = 0;
    for (const file of files) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let pageCount = 1;
        try {
          const { getPdfPageCount } = await import('./lib/pdfRenderer');
          pageCount = await getPdfPageCount(bytes);
        } catch {
          // locked PDF: keep default
        }
        await saveDocumentLocally({
          name: ensurePdfExtension(file.name),
          sizeBytes: bytes.byteLength,
          pageCount,
          thumbnailUrl: await generateDocumentThumbnail(bytes, ''),
          category: 'imported',
          data: bytes,
        });
        saved++;
      } catch (err) {
        logger.error('App', 'Saving shared file failed', err);
      }
    }
    await refreshSavedDocs();
    showToast(saved ? `Saved ${saved} file${saved === 1 ? '' : 's'} to Library` : 'Could not save the file', saved ? 'success' : 'error');
  };

  const handleInstallApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const outcome = await installPrompt.userChoice;
    if (outcome.outcome === 'accepted') setInstallPrompt(null);
  };

  const selectTab = (tab: ActiveTab) => navigate({ tab });
  const isToolScreen = levelOf(route) === 2;
  const toolTitle = isToolScreen ? getToolForRoute(route)?.title : undefined;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-blue-600 selection:text-white">
      <Header
        title={toolTitle}
        onBack={isToolScreen ? goBack : undefined}
        onInstallClick={handleInstallApp}
        canInstall={!!installPrompt}
      />

      {/* The scanner is full-screen so its shutter never sits under the tab bar */}
      {route.tab !== 'scan' && (
        <Navigation activeTab={route.tab} onSelectTab={selectTab} savedCount={savedDocs.length} />
      )}

      <main
        className={`flex-1 max-w-7xl w-full mx-auto px-3 py-4 sm:p-6 md:p-8 ${
          route.tab === 'scan' ? 'pb-[max(env(safe-area-inset-bottom),16px)]' : 'pb-28 md:pb-10'
        }`}
      >
        <Suspense key={screenKey} fallback={<LoadingSkeleton />}>
          {route.tab === 'hub' && (
            <HubDashboard
              onSelectTab={selectTab}
              onOpenRoute={navigate}
              onOpenLocalPdf={handleOpenLocalPdf}
              savedDocs={savedDocs}
              onOpenPreview={(doc) => withDocData(doc, (data) => setPreviewDoc({ name: doc.name, data }))}
              onDownloadDoc={(doc) =>
                withDocData(doc, async (data) => {
                  const res = await downloadFile(data, doc.name);
                  showToast(res.success ? res.message || `Saved ${doc.name}` : 'Could not save the file', res.success ? 'success' : 'error');
                })
              }
              onShareDoc={(doc) => withDocData(doc, (data) => shareDocument(data, doc.name))}
            />
          )}
          {route.tab === 'alltools' && <AllToolsView onOpenRoute={navigate} />}
          {route.tab === 'settings' && (
            <SettingsView savedDocs={savedDocs} onLibraryChanged={refreshSavedDocs} />
          )}
          {route.tab === 'scan' && <CameraScanner onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'resize' && <ResizeCompressTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'merge' && <MergePdfTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'split' && <SplitPdfTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'pdf2img' && <PdfToImageTool />}
          {route.tab === 'img2pdf' && <ImageToPdfTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'tools' && (
            <PdfTools key={route.sub} initialSubTool={route.sub} onDocumentSaved={refreshSavedDocs} />
          )}
          {route.tab === 'sign' && <SignPdfTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'text2pdf' && <TextToPdfTool onDocumentSaved={refreshSavedDocs} />}
          {(route.tab === 'protect' || route.tab === 'unlock') && (
            <SecurityTool key={route.tab} mode={route.tab} onDocumentSaved={refreshSavedDocs} />
          )}
          {route.tab === 'pdf2text' && <PdfToTextTool />}
          {route.tab === 'ocrpdf' && <SearchablePdfTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'ocr' && <OcrScannerTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'idcard' && <IdCardLayoutTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'editpdf' && <EditPdfTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'docedit' && <DocEditorTool onDocumentSaved={refreshSavedDocs} />}
          {route.tab === 'reader' && <ReaderView onOpenFile={handleOpenLocalPdf} />}
          {route.tab === 'saved' && (
            <SavedDocsView
              documents={savedDocs}
              onRefresh={refreshSavedDocs}
              onOpenInTool={(doc) =>
                withDocData(doc, (data) =>
                  setIncomingFiles({
                    files: [new File([data as BlobPart], doc.name, { type: 'application/pdf' })],
                    source: 'library',
                  })
                )
              }
            />
          )}
        </Suspense>
      </main>

      {unlockPrompt}

      {incomingFiles && (
        <IncomingFilesSheet
          files={incomingFiles.files}
          source={incomingFiles.source}
          onClose={() => setIncomingFiles(null)}
          onRead={(file) => {
            setIncomingFiles(null);
            handleOpenLocalPdf(file);
          }}
          onSaveToLibrary={handleSaveIncomingToLibrary}
          onOpenTool={(target, files) => {
            setIncomingFiles(null);
            queueFilesForTool(files);
            navigate(target);
          }}
        />
      )}

      {previewDoc && (
        <Suspense fallback={null}>
          <PdfViewerModal
            isOpen={true}
            onClose={() => setPreviewDoc(null)}
            pdfData={previewDoc.data}
            filename={previewDoc.name}
          />
        </Suspense>
      )}
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AppContent />
      </ToastProvider>
    </ErrorBoundary>
  );
}

export default App;
