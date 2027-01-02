import React, { useRef, useState } from 'react';
import {
  FileStack,
  ArrowUp,
  ArrowDown,
  Trash2,
  RotateCw,
  Crop,
  Copy,
  Camera,
  ArrowUpDown,
  ArrowDownAZ,
  Sparkles,
  Lock,
  ScanSearch,
  Hash,
  Download,
  Share2,
  CheckCircle2,
} from 'lucide-react';
import { FileDropzone } from '../common/FileDropzone';
import { ToolHeader } from '../common/ToolHeader';
import { ActionButton } from '../common/ActionButton';
import { DocNameInput } from '../common/DocNameInput';
import { OcrLanguageChips } from '../common/OcrLanguageChips';
import { CropModal } from '../scanner/CropModal';
import { PdfViewerModal } from '../common/PdfViewerModal';
import { imagesToPDF, addPageNumbersToPDF } from '../../lib/pdfEngine';
import { imagesToSearchablePdf } from '../../lib/docImport';
import { protectPDF } from '../../lib/pdfSecurity';
import { applyImageFilter, loadImageElement } from '../../lib/imageFilters';
import type { ImageToPdfOptions, ScannerFilter } from '../../core/types';
import { saveDocumentLocally, downloadFile, shareDocument } from '../../lib/storage';
import { useSettings } from '../../core/settings';
import {
  generateDefaultDocName,
  ensurePdfExtension,
  formatFileSize,
  moveArrayItem,
  triggerCelebration,
  triggerHaptic,
} from '../../utils/formatters';
import { rotateImageCanvas, disposeCanvas } from '../../utils/geometry';
import { fileToDataUrl, generateDocumentThumbnail } from '../../utils/fileUtils';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface ImageFileItem {
  id: string;
  dataUrl: string;
  originalDataUrl: string;
  filter: ScannerFilter;
  name: string;
  size: number;
}

interface ImageToPdfToolProps {
  onDocumentSaved?: () => void;
}

const FILTER_OPTIONS: { id: ScannerFilter; label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: 'bw_document', label: 'Magic B&W' },
  { id: 'magic_color', label: 'Magic Color' },
  { id: 'grayscale', label: 'Grayscale' },
  { id: 'sharp', label: 'Sharp' },
];

const QUALITY_PRESETS = [
  { id: 'original', label: 'High (95%)', q: 0.95, maxDim: 2600 },
  { id: 'high', label: 'Good (85%)', q: 0.85, maxDim: 2048 },
  { id: 'balanced', label: 'Balanced (72%)', q: 0.72, maxDim: 1600 },
  { id: 'compact', label: 'Compact (55%)', q: 0.55, maxDim: 1200 },
] as const;

let nextImageSeq = 1;
const makeImageId = () => `img_${nextImageSeq++}`;

async function recompressDataUrl(dataUrl: string, quality: number, maxDim: number): Promise<string> {
  if (quality >= 0.94 && /^data:image\/(jpe?g|png)/i.test(dataUrl)) return dataUrl;
  const img = await loadImageElement(dataUrl);
  if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return dataUrl;
  const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const out = canvas.toDataURL('image/jpeg', quality);
  disposeCanvas(canvas);
  return out;
}

export const ImageToPdfTool: React.FC<ImageToPdfToolProps> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const { ocrLanguages } = useSettings();
  const cameraRef = useRef<HTMLInputElement>(null);

  const [images, setImages] = useState<ImageFileItem[]>([]);
  const [docName, setDocName] = useState(() => generateDefaultDocName('Photos'));
  const [options, setOptions] = useState<ImageToPdfOptions>({
    pageSize: 'a4',
    orientation: 'auto',
    margin: 12,
    fitMode: 'contain',
    backgroundColor: 'white',
    quality: 0.85,
  });
  const [qualityPreset, setQualityPreset] = useState<(typeof QUALITY_PRESETS)[number]['id']>('high');
  const [applyingFilter, setApplyingFilter] = useState<ScannerFilter | null>(null);
  const [cropIndex, setCropIndex] = useState<number | null>(null);

  // Smart export extras
  const [makeSearchable, setMakeSearchable] = useState(false);
  const [langs, setLangs] = useState<string[]>(() => (ocrLanguages.length ? ocrLanguages : ['eng']));
  const [addPageNumbers, setAddPageNumbers] = useState(false);
  const [protectWithPassword, setProtectWithPassword] = useState(false);
  const [pdfPassword, setPdfPassword] = useState('');

  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState<{ message: string; value?: number } | null>(null);
  const [generatedPdf, setGeneratedPdf] = useState<Uint8Array | null>(null);
  const [generatedName, setGeneratedName] = useState('');
  const [generatedLocked, setGeneratedLocked] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const handleFilesSelected = async (files: File[]) => {
    const imgFiles = files.filter((f) => f.type.startsWith('image/'));

    if (imgFiles.length === 0) {
      showToast('Please select valid image files (JPG, PNG, WebP)', 'error');
      return;
    }

    try {
      const loaded = await Promise.all(
        imgFiles.map(async (file): Promise<ImageFileItem | null> => {
          const dataUrl = await fileToDataUrl(file);
          if (!(await loadImageElement(dataUrl).then(() => true, () => false))) return null;
          return {
            id: makeImageId(),
            dataUrl,
            originalDataUrl: dataUrl,
            filter: 'original',
            name: file.name,
            size: file.size,
          };
        })
      );
      const loadedItems = loaded.filter((item): item is ImageFileItem => item !== null);
      const skipped = loaded.length - loadedItems.length;
      if (skipped) showToast(`Skipped ${skipped} file${skipped > 1 ? 's' : ''} that can’t be read — use JPG or PNG`, 'error');
      if (loadedItems.length === 0) return;

      setImages((prev) => [...prev, ...loadedItems]);
      showToast(`Added ${loadedItems.length} photo${loadedItems.length > 1 ? 's' : ''}`, 'success');
    } catch (err) {
      logger.error('ImageToPdfTool', 'Error loading files', err);
      showToast('Error loading photos', 'error');
    }
  };

  const handleRotateImage = async (id: string) => {
    triggerHaptic(25);
    const target = images.find((item) => item.id === id);
    if (!target) return;

    try {
      const img = await loadImageElement(target.dataUrl);
      const canvas = rotateImageCanvas(img, 90);
      const newUrl = canvas.toDataURL('image/jpeg', 0.94);
      disposeCanvas(canvas);

      const origImg = await loadImageElement(target.originalDataUrl);
      const origCanvas = rotateImageCanvas(origImg, 90);
      const newOrigUrl = origCanvas.toDataURL('image/jpeg', 0.94);
      disposeCanvas(origCanvas);

      setImages((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, dataUrl: newUrl, originalDataUrl: newOrigUrl } : item
        )
      );
    } catch (err) {
      logger.error('ImageToPdfTool', 'Rotate error', err);
    }
  };

  const handleApplyFilterAll = async (filter: ScannerFilter) => {
    if (!images.length || applyingFilter) return;
    triggerHaptic(20);
    setApplyingFilter(filter);
    try {
      const next: ImageFileItem[] = [];
      for (const item of images) {
        if (filter === 'original') {
          next.push({ ...item, dataUrl: item.originalDataUrl, filter });
        } else {
          const img = await loadImageElement(item.originalDataUrl);
          const filtered = await applyImageFilter(img, filter);
          next.push({ ...item, dataUrl: filtered, filter });
        }
      }
      setImages(next);
      showToast(`Applied ${FILTER_OPTIONS.find((f) => f.id === filter)?.label} to all pages`, 'success');
    } catch (err) {
      logger.error('ImageToPdfTool', 'Batch filter failed', err);
      showToast('Could not apply filter to all images', 'error');
    } finally {
      setApplyingFilter(null);
    }
  };

  const handleDuplicate = (idx: number) => {
    triggerHaptic(15);
    const src = images[idx];
    if (!src) return;
    const copy: ImageFileItem = {
      ...src,
      id: makeImageId(),
    };
    setImages((prev) => [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)]);
  };

  const handleMove = (index: number, direction: 'up' | 'down') => {
    triggerHaptic(20);
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    setImages((prev) => moveArrayItem(prev, index, targetIndex));
  };

  const removeImage = (id: string) => {
    triggerHaptic(20);
    setImages((prev) => prev.filter((img) => img.id !== id));
  };

  const handleCreatePdf = async () => {
    if (images.length === 0) return;
    if (protectWithPassword && !pdfPassword.trim()) {
      showToast('Enter a password or turn off Password Protect', 'error');
      return;
    }

    setIsGenerating(true);
    setGeneratedLocked(false);
    setProgress({ message: 'Optimizing images…' });

    try {
      const preset = QUALITY_PRESETS.find((p) => p.id === qualityPreset) ?? QUALITY_PRESETS[1];
      const prepared: { dataUrl: string }[] = [];
      for (let i = 0; i < images.length; i++) {
        setProgress({
          message: `Preparing photo ${i + 1} of ${images.length}…`,
          value: (i + 1) / images.length,
        });
        const dataUrl = await recompressDataUrl(images[i].dataUrl, preset.q, preset.maxDim);
        prepared.push({ dataUrl });
      }

      const buildOptions: ImageToPdfOptions = { ...options, quality: preset.q };
      let pdfBytes: Uint8Array;
      if (makeSearchable) {
        const res = await imagesToSearchablePdf(prepared, {
          ...buildOptions,
          langs,
          preprocess: true,
          onStatus: (message, value) => setProgress({ message, value }),
        });
        pdfBytes = res.bytes;
      } else {
        setProgress({ message: 'Building PDF document…' });
        pdfBytes = await imagesToPDF(prepared, buildOptions);
      }

      if (addPageNumbers) {
        setProgress({ message: 'Adding page numbers…' });
        const copy = pdfBytes.slice().buffer as ArrayBuffer;
        pdfBytes = await addPageNumbersToPDF(copy, {
          position: 'bottom_center',
          format: 'page_of_total',
          fontSize: 9,
        });
      }

      // Generate thumbnail before optional encryption
      const thumbnailUrl = await generateDocumentThumbnail(pdfBytes, '');

      let locked = false;
      if (protectWithPassword && pdfPassword.trim()) {
        setProgress({ message: 'Encrypting PDF (AES-256)…' });
        pdfBytes = await protectPDF(pdfBytes, {
          userPassword: pdfPassword.trim(),
          allowPrinting: true,
          allowCopying: false,
          allowEditing: false,
        });
        locked = true;
      }

      const finalName = ensurePdfExtension(docName, 'Photos');
      await saveDocumentLocally({
        name: finalName,
        sizeBytes: pdfBytes.byteLength,
        pageCount: images.length,
        thumbnailUrl,
        category: makeSearchable ? 'ocr' : 'convert',
        data: pdfBytes,
      });

      if (onDocumentSaved) onDocumentSaved();

      setGeneratedPdf(pdfBytes);
      setGeneratedName(finalName);
      setGeneratedLocked(locked);
      if (!locked) setIsPreviewOpen(true);
      showToast(
        locked
          ? `Protected PDF created (${formatFileSize(pdfBytes.byteLength)})`
          : `PDF created (${formatFileSize(pdfBytes.byteLength)})!`,
        'success'
      );
      triggerCelebration();
    } catch (err) {
      logger.error('ImageToPdfTool', 'Error creating PDF from images', err);
      showToast('Error creating PDF from images', 'error');
    } finally {
      setIsGenerating(false);
      setProgress(null);
    }
  };

  const totalInputBytes = images.reduce((acc, i) => acc + i.size, 0);

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-28 md:pb-8 animate-in fade-in duration-300">
      <ToolHeader
        icon={FileStack}
        title="Images to PDF Maker"
        subtitle="Filters, crop, compression, OCR searchable text, page numbers & password protection"
        badge="Pro Studio"
        badgeVariant="emerald"
        actionSlot={
          <>
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) handleFilesSelected(Array.from(e.target.files));
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                cameraRef.current?.click();
              }}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer min-h-[38px]"
            >
              <Camera className="w-4 h-4" />
              <span>Camera</span>
            </button>
          </>
        }
      />

      <FileDropzone
        onFilesSelected={handleFilesSelected}
        accept="image/*"
        multiple={true}
        title="Add Images or Photos"
        subtitle="Select JPG, PNG, WebP photos from your gallery or drag & drop files"
        icon="image"
      />

      {generatedLocked && generatedPdf && (
        <div className="bg-slate-900 border border-emerald-500/40 rounded-3xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-emerald-400 text-xs font-bold">
            <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
            <span>Locked PDF ready: {generatedName} ({formatFileSize(generatedPdf.byteLength)})</span>
          </div>
          <div className="flex gap-2">
            <ActionButton variant="secondary" size="sm" icon={Share2} onClick={() => shareDocument(generatedPdf, generatedName)}>
              Share
            </ActionButton>
            <ActionButton
              variant="emerald"
              size="sm"
              icon={Download}
              onClick={async () => {
                const res = await downloadFile(generatedPdf, generatedName);
                showToast(res.success ? res.message || `Saved ${generatedName}` : 'Could not save', res.success ? 'success' : 'error');
              }}
            >
              Save
            </ActionButton>
          </div>
        </div>
      )}

      {images.length > 0 && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-4 sm:p-6 backdrop-blur-md space-y-5 shadow-xl">
          {/* Header & Sort Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-bold text-white">
                Selected Images ({images.length})
              </h3>
              <p className="text-xs text-slate-400">
                Input: {formatFileSize(totalInputBytes)} • Tap crop icon for edge-detect & filters
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <DocNameInput
                value={docName}
                onChange={setDocName}
                placeholder="Photos Document"
                className="flex-1 min-w-[160px]"
              />
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(15);
                  setImages((prev) => [...prev].sort((a, b) => a.name.localeCompare(b.name)));
                  showToast('Sorted A → Z', 'info');
                }}
                title="Sort A → Z"
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                <ArrowDownAZ className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(15);
                  setImages((prev) => [...prev].reverse());
                  showToast('Reversed page order', 'info');
                }}
                title="Reverse Order"
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                <ArrowUpDown className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(20);
                  setImages([]);
                }}
                className="text-xs text-red-400 hover:text-red-300 font-medium px-2.5 py-1.5 rounded-xl hover:bg-red-500/10 cursor-pointer transition-colors"
              >
                Clear All
              </button>
            </div>
          </div>

          {/* Batch Filter Bar */}
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
              Apply Filter to All Pages
            </span>
            <div className="flex flex-wrap gap-1.5">
              {FILTER_OPTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  disabled={!!applyingFilter}
                  onClick={() => handleApplyFilterAll(f.id)}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-800 bg-slate-950 text-slate-300 hover:text-white hover:border-emerald-500/60 cursor-pointer disabled:opacity-50"
                >
                  {applyingFilter === f.id ? 'Applying…' : f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Page Formatting Controls */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-950/70 p-4 rounded-2xl border border-slate-800/80">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Page Size</label>
              <select
                value={options.pageSize}
                onChange={(e) => setOptions({ ...options, pageSize: e.target.value as ImageToPdfOptions['pageSize'] })}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 focus:outline-none focus:border-emerald-500 cursor-pointer"
              >
                <option value="a4">A4 (210 × 297 mm)</option>
                <option value="a3">A3 (Large Poster)</option>
                <option value="a5">A5 (Small Booklet)</option>
                <option value="letter">US Letter</option>
                <option value="legal">US Legal</option>
                <option value="fit">Fit to Image Size</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Orientation</label>
              <select
                value={options.orientation}
                disabled={options.pageSize === 'fit'}
                onChange={(e) => setOptions({ ...options, orientation: e.target.value as ImageToPdfOptions['orientation'] })}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 focus:outline-none focus:border-emerald-500 cursor-pointer disabled:opacity-40"
              >
                <option value="auto">Auto (match each photo)</option>
                <option value="portrait">Portrait (Vertical)</option>
                <option value="landscape">Landscape (Horizontal)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Page Margin</label>
              <select
                value={options.margin}
                onChange={(e) => setOptions({ ...options, margin: Number(e.target.value) })}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 focus:outline-none focus:border-emerald-500 cursor-pointer"
              >
                <option value={0}>No Margin (Edge-to-Edge)</option>
                <option value={12}>Small (12 pt)</option>
                <option value={24}>Normal (24 pt)</option>
                <option value={36}>Wide (36 pt)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Image Fit</label>
              <select
                value={options.fitMode || 'contain'}
                disabled={options.pageSize === 'fit'}
                onChange={(e) => setOptions({ ...options, fitMode: e.target.value as 'contain' | 'cover' })}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 focus:outline-none focus:border-emerald-500 cursor-pointer disabled:opacity-40"
              >
                <option value="contain">Fit Whole Photo</option>
                <option value="cover">Fill Page (Crop Edges)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Background</label>
              <select
                value={options.backgroundColor || 'white'}
                onChange={(e) => setOptions({ ...options, backgroundColor: e.target.value as 'white' | 'cream' | 'black' })}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 focus:outline-none focus:border-emerald-500 cursor-pointer"
              >
                <option value="white">Paper White</option>
                <option value="cream">Warm Cream</option>
                <option value="black">Dark Frame</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Quality / Size</label>
              <select
                value={qualityPreset}
                onChange={(e) => setQualityPreset(e.target.value as (typeof QUALITY_PRESETS)[number]['id'])}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 focus:outline-none focus:border-emerald-500 cursor-pointer"
              >
                {QUALITY_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Smart Export Extras */}
          <div className="bg-slate-950/70 p-4 rounded-2xl border border-slate-800/80 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label className="flex items-center gap-2 text-xs text-slate-200 bg-slate-900 border border-slate-800 rounded-xl p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={makeSearchable}
                  onChange={(e) => setMakeSearchable(e.target.checked)}
                  className="w-4 h-4 accent-cyan-500"
                />
                <ScanSearch className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                <span>Searchable (OCR)</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-200 bg-slate-900 border border-slate-800 rounded-xl p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={addPageNumbers}
                  onChange={(e) => setAddPageNumbers(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500"
                />
                <Hash className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                <span>Page Numbers</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-200 bg-slate-900 border border-slate-800 rounded-xl p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={protectWithPassword}
                  onChange={(e) => setProtectWithPassword(e.target.checked)}
                  className="w-4 h-4 accent-amber-500"
                />
                <Lock className="w-4 h-4 text-amber-400 flex-shrink-0" />
                <span>Password Protect</span>
              </label>
            </div>

            {makeSearchable && (
              <div className="pt-1 border-t border-slate-800">
                <OcrLanguageChips selected={langs} onChange={setLangs} disabled={isGenerating} />
              </div>
            )}

            {protectWithPassword && (
              <div className="pt-1 border-t border-slate-800 flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-400 flex-shrink-0" />
                <input
                  type="password"
                  value={pdfPassword}
                  onChange={(e) => setPdfPassword(e.target.value)}
                  placeholder="Enter password to lock this PDF (AES-256)"
                  className="flex-1 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500 select-text"
                />
              </div>
            )}
          </div>

          {/* Image Thumbnail Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[50vh] overflow-y-auto p-1">
            {images.map((img, idx) => (
              <div
                key={img.id}
                className="group relative rounded-2xl overflow-hidden border border-slate-800 bg-slate-950 p-2 space-y-2 hover:border-slate-700 transition-colors"
              >
                <div
                  onClick={() => setCropIndex(idx)}
                  className="aspect-[3/4] w-full rounded-xl overflow-hidden bg-slate-900 relative cursor-pointer"
                >
                  <img
                    src={img.dataUrl}
                    alt={img.name}
                    className="w-full h-full object-contain"
                  />
                  <div className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-bold text-white backdrop-blur-sm">
                    Page {idx + 1}
                  </div>
                  {img.filter !== 'original' && (
                    <div className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-emerald-600/90 text-[9px] font-bold text-white">
                      {FILTER_OPTIONS.find((f) => f.id === img.filter)?.label}
                    </div>
                  )}
                </div>

                <div className="text-[10px] text-slate-400 truncate px-0.5">{img.name}</div>

                <div className="flex items-center justify-between pt-0.5 border-t border-slate-900">
                  <button
                    type="button"
                    onClick={() => setCropIndex(idx)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-300 hover:bg-slate-800 cursor-pointer"
                    title="Crop & Enhance"
                  >
                    <Crop className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRotateImage(img.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-slate-800 cursor-pointer"
                    title="Rotate 90°"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicate(idx)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-blue-300 hover:bg-slate-800 cursor-pointer"
                    title="Duplicate"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMove(idx, 'up')}
                    disabled={idx === 0}
                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-20 cursor-pointer"
                    title="Move Up"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMove(idx, 'down')}
                    disabled={idx === images.length - 1}
                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-20 cursor-pointer"
                    title="Move Down"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeImage(img.id)}
                    className="p-1 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
                    title="Delete Image"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {progress && (
            <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3.5 space-y-1.5">
              <div className="flex justify-between text-xs font-semibold text-slate-200">
                <span>{progress.message}</span>
                {progress.value !== undefined && (
                  <span className="font-mono text-emerald-400">{Math.round(progress.value * 100)}%</span>
                )}
              </div>
              <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${progress.value !== undefined ? Math.max(5, Math.round(progress.value * 100)) : 30}%` }}
                />
              </div>
            </div>
          )}

          {/* Action CTA */}
          <ActionButton
            onClick={handleCreatePdf}
            disabled={images.length === 0 || isGenerating}
            isLoading={isGenerating}
            loadingText={makeSearchable ? 'Building Searchable PDF…' : 'Generating PDF Document...'}
            icon={FileStack}
            variant="emerald"
            size="lg"
            fullWidth
          >
            Create {makeSearchable ? 'Searchable ' : ''}PDF from {images.length} Image{images.length === 1 ? '' : 's'}
          </ActionButton>
        </div>
      )}

      {/* Crop & Filter Modal */}
      <CropModal
        isOpen={cropIndex !== null}
        imageSrc={cropIndex !== null ? images[cropIndex]?.originalDataUrl ?? null : null}
        defaultFilter="original"
        onClose={() => setCropIndex(null)}
        onApplyCrop={(processedDataUrl, originalDataUrl, filter) => {
          if (cropIndex === null) return;
          setImages((prev) =>
            prev.map((img, i) =>
              i === cropIndex ? { ...img, dataUrl: processedDataUrl, originalDataUrl, filter } : img
            )
          );
          setCropIndex(null);
          showToast('Page updated', 'success');
        }}
      />

      {/* PDF Preview Modal */}
      <PdfViewerModal
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
        pdfData={generatedPdf}
        filename={generatedName || ensurePdfExtension(docName, 'Photos')}
      />
    </div>
  );
};
