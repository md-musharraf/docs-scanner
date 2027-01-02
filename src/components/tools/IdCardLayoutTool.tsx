import React, { useState } from 'react';
import {
  IdCard,
  LayoutPanelTop,
  Crop,
  RotateCw,
  Trash2,
  Sparkles,
  Upload,
  ScanSearch,
} from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';
import { ActionButton } from '../common/ActionButton';
import { DocNameInput } from '../common/DocNameInput';
import { CropModal } from '../scanner/CropModal';
import { PdfViewerModal } from '../common/PdfViewerModal';
import { createIdCardPDF, createNUpPDF } from '../../lib/pdfLayout';
import { makeSearchablePdf } from '../../lib/docImport';
import { applyImageFilter, loadImageElement } from '../../lib/imageFilters';
import { getPdfPageCount } from '../../lib/pdfRenderer';
import { saveDocumentLocally } from '../../lib/storage';
import { useSettings } from '../../core/settings';
import { hasQueuedFiles } from '../../services/incomingFiles';
import { fileToDataUrl, generateDocumentThumbnail } from '../../utils/fileUtils';
import { rotateImageCanvas, disposeCanvas } from '../../utils/geometry';
import {
  ensurePdfExtension,
  generateDefaultDocName,
  triggerCelebration,
  triggerHaptic,
} from '../../utils/formatters';
import type { ScannerFilter } from '../../core/types';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface CardSide {
  dataUrl: string;
  originalDataUrl: string;
  filter: ScannerFilter;
}

interface IdCardLayoutToolProps {
  onDocumentSaved?: () => void;
}

const WATERMARK_PRESETS = ['', 'SELF ATTESTED', 'FOR KYC ONLY', 'FOR VERIFICATION ONLY', 'COPY'];

export const IdCardLayoutTool: React.FC<IdCardLayoutToolProps> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const { ocrLanguages } = useSettings();
  const [tab, setTab] = useState<'idcard' | 'nup'>(() =>
    hasQueuedFiles('application/pdf') ? 'nup' : 'idcard'
  );

  // ID Card state
  const [front, setFront] = useState<CardSide | null>(null);
  const [back, setBack] = useState<CardSide | null>(null);
  const [idLayout, setIdLayout] = useState<'stacked' | 'side_by_side'>('stacked');
  const [cardWidthMm, setCardWidthMm] = useState<number>(110);
  const [cardBorder, setCardBorder] = useState(true);
  const [cardWatermark, setCardWatermark] = useState('');
  const [cardTitle, setCardTitle] = useState('');
  const [cardOcr, setCardOcr] = useState(false);
  const [cardDocName, setCardDocName] = useState(() => generateDefaultDocName('ID_Card'));
  const [cropTarget, setCropTarget] = useState<'front' | 'back' | null>(null);

  // N-Up state
  const [nupFile, setNupFile] = useState<File | null>(null);
  const [nupBuffer, setNupBuffer] = useState<ArrayBuffer | null>(null);
  const [nupSourcePages, setNupSourcePages] = useState(0);
  const [perSheet, setPerSheet] = useState<2 | 4>(2);
  const [nupOrientation, setNupOrientation] = useState<'portrait' | 'landscape'>('landscape');
  const [nupPageSize, setNupPageSize] = useState<'a4' | 'letter'>('a4');
  const [nupBorder, setNupBorder] = useState(true);

  const [isProcessing, setIsProcessing] = useState(false);
  const [preview, setPreview] = useState<{ bytes: Uint8Array; name: string } | null>(null);

  const loadSide = async (side: 'front' | 'back', file: File) => {
    try {
      const dataUrl = await fileToDataUrl(file);
      await loadImageElement(dataUrl);
      const item: CardSide = { dataUrl, originalDataUrl: dataUrl, filter: 'original' };
      if (side === 'front') setFront(item);
      else setBack(item);
      setCropTarget(side);
    } catch {
      showToast('Could not read that image — try JPG or PNG', 'error');
    }
  };

  const rotateSide = async (side: 'front' | 'back') => {
    triggerHaptic(20);
    const current = side === 'front' ? front : back;
    if (!current) return;
    try {
      const img = await loadImageElement(current.dataUrl);
      const c = rotateImageCanvas(img, 90);
      const url = c.toDataURL('image/jpeg', 0.94);
      disposeCanvas(c);

      const orig = await loadImageElement(current.originalDataUrl);
      const oc = rotateImageCanvas(orig, 90);
      const origUrl = oc.toDataURL('image/jpeg', 0.94);
      disposeCanvas(oc);

      const next = { ...current, dataUrl: url, originalDataUrl: origUrl };
      if (side === 'front') setFront(next);
      else setBack(next);
    } catch (err) {
      logger.error('IdCardLayout', 'Rotate failed', err);
      showToast('Could not rotate image', 'error');
    }
  };

  const applyFilterToBoth = async (filter: ScannerFilter) => {
    triggerHaptic(15);
    const transform = async (s: CardSide | null) => {
      if (!s) return null;
      if (filter === 'original') return { ...s, dataUrl: s.originalDataUrl, filter };
      const img = await loadImageElement(s.originalDataUrl);
      const filtered = await applyImageFilter(img, filter);
      return { ...s, dataUrl: filtered, filter };
    };
    setFront(await transform(front));
    setBack(await transform(back));
  };

  const handleGenerateIdCard = async () => {
    if (!front) {
      showToast('Add at least the front photo of your ID card', 'error');
      return;
    }
    setIsProcessing(true);
    try {
      let bytes = await createIdCardPDF({
        frontDataUrl: front.dataUrl,
        backDataUrl: back?.dataUrl,
        layout: idLayout,
        cardWidthMm,
        border: cardBorder,
        watermarkText: cardWatermark,
        title: cardTitle,
        pageSize: 'a4',
      });
      if (cardOcr) {
        const res = await makeSearchablePdf(bytes, { langs: ocrLanguages.length ? ocrLanguages : ['eng'], forceOcr: true, preprocess: true });
        bytes = res.bytes;
      }
      const name = ensurePdfExtension(cardDocName, 'ID_Card');
      await saveDocumentLocally({
        name,
        sizeBytes: bytes.byteLength,
        pageCount: 1,
        thumbnailUrl: await generateDocumentThumbnail(bytes, ''),
        category: cardOcr ? 'ocr' : 'convert',
        data: bytes,
      });
      onDocumentSaved?.();
      setPreview({ bytes, name });
      showToast('ID Card PDF created & saved!', 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('IdCardLayout', 'ID card PDF failed', err);
      showToast('Could not create ID Card PDF', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleNupFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const count = await getPdfPageCount(buf);
      setNupFile(file);
      setNupBuffer(buf);
      setNupSourcePages(count);
      showToast(`Loaded ${file.name} (${count} pages)`, 'success');
    } catch (err) {
      logger.error('IdCardLayout', 'Could not load PDF', err);
      showToast('Could not open this PDF', 'error');
    }
  };

  const handleGenerateNUp = async () => {
    if (!nupBuffer || !nupFile) return;
    setIsProcessing(true);
    try {
      const bytes = await createNUpPDF(nupBuffer, {
        perSheet,
        pageSize: nupPageSize,
        orientation: nupOrientation,
        border: nupBorder,
      });
      const outPages = Math.ceil(nupSourcePages / perSheet);
      const name = ensurePdfExtension(`${nupFile.name.replace(/\.pdf$/i, '')}_${perSheet}up`);
      await saveDocumentLocally({
        name,
        sizeBytes: bytes.byteLength,
        pageCount: outPages,
        thumbnailUrl: await generateDocumentThumbnail(bytes, ''),
        category: 'tools',
        data: bytes,
      });
      onDocumentSaved?.();
      setPreview({ bytes, name });
      showToast(`Created ${perSheet}-up PDF (${outPages} sheets)`, 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('IdCardLayout', 'N-up failed', err);
      showToast('Could not create multi-page layout PDF', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  const renderSlot = (side: 'front' | 'back', item: CardSide | null, label: string) => (
    <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-slate-200">{label}</span>
        {item && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setCropTarget(side)} title="Crop & Enhance" className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800 cursor-pointer">
              <Crop className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => rotateSide(side)} title="Rotate 90°" className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer">
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => (side === 'front' ? setFront(null) : setBack(null))} title="Remove" className="p-1.5 rounded-lg text-red-400 hover:bg-red-500/10 cursor-pointer">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {item ? (
        <div
          onClick={() => setCropTarget(side)}
          className="aspect-[1.586/1] rounded-xl overflow-hidden bg-slate-900 border border-slate-800 cursor-pointer"
        >
          <img src={item.dataUrl} alt={label} className="w-full h-full object-contain" />
        </div>
      ) : (
        <label className="aspect-[1.586/1] rounded-xl border-2 border-dashed border-slate-700 hover:border-blue-500/60 bg-slate-900/60 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-colors">
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) loadSide(side, file);
              e.target.value = '';
            }}
          />
          <Upload className="w-5 h-5 text-blue-400" />
          <span className="text-xs font-semibold text-slate-300">Add {label}</span>
          <span className="text-[10px] text-slate-500">Camera or gallery</span>
        </label>
      )}
    </div>
  );

  return (
    <div className="max-w-4xl mx-auto space-y-5 animate-in fade-in duration-300">
      <ToolHeader
        icon={IdCard}
        title="ID Card & Print Layout"
        subtitle="Put front & back ID cards on one A4 page, or print 2 / 4 PDF pages per sheet"
        badge="Print Ready"
        badgeVariant="indigo"
      />

      <div className="grid grid-cols-2 gap-2 bg-slate-900 p-1.5 rounded-2xl border border-slate-800">
        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            setTab('idcard');
          }}
          className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer ${
            tab === 'idcard' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-white'
          }`}
        >
          <IdCard className="w-4 h-4" />
          <span>ID Card (Front + Back)</span>
        </button>
        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            setTab('nup');
          }}
          className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer ${
            tab === 'nup' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-white'
          }`}
        >
          <LayoutPanelTop className="w-4 h-4" />
          <span>2-up / 4-up PDF</span>
        </button>
      </div>

      {tab === 'idcard' ? (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {renderSlot('front', front, 'Front Side')}
            {renderSlot('back', back, 'Back Side (Optional)')}
          </div>

          {(front || back) && (
            <div className="flex flex-wrap gap-1.5 items-center">
              <span className="text-xs font-semibold text-slate-400 mr-1">Filter both:</span>
              {(['original', 'magic_color', 'bw_document', 'grayscale'] as ScannerFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => applyFilterToBoth(f)}
                  className="px-2.5 py-1 rounded-xl text-xs font-semibold border border-slate-800 bg-slate-950 text-slate-300 hover:text-white hover:border-indigo-500 cursor-pointer"
                >
                  {f === 'original' ? 'Original' : f === 'magic_color' ? 'Magic Color' : f === 'bw_document' ? 'Magic B&W' : 'Grayscale'}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-950/70 p-4 rounded-2xl border border-slate-800">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Card Arrangement</label>
              <select
                value={idLayout}
                onChange={(e) => setIdLayout(e.target.value as 'stacked' | 'side_by_side')}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 cursor-pointer"
              >
                <option value="stacked">Stacked (Top & Bottom)</option>
                <option value="side_by_side">Side-by-Side (Left & Right)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-slate-400">
                <span>Card Width</span>
                <span className="text-indigo-400 font-bold">{cardWidthMm} mm</span>
              </div>
              <input
                type="range"
                min={80}
                max={160}
                step={2}
                value={cardWidthMm}
                onChange={(e) => setCardWidthMm(parseInt(e.target.value, 10))}
                className="w-full accent-indigo-500 cursor-pointer pt-2"
              />
              <span className="text-[10px] text-slate-500">86 mm = actual card size • 110–130 mm = easy to read</span>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Optional Header Title</label>
              <input
                type="text"
                value={cardTitle}
                onChange={(e) => setCardTitle(e.target.value)}
                placeholder="e.g. Aadhaar / PAN Copy"
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 select-text"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">KYC Watermark (optional)</label>
              <input
                type="text"
                value={cardWatermark}
                onChange={(e) => setCardWatermark(e.target.value)}
                placeholder="e.g. FOR KYC ONLY"
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 select-text"
              />
              <div className="flex flex-wrap gap-1 pt-0.5">
                {WATERMARK_PRESETS.filter(Boolean).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setCardWatermark(preset)}
                    className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] text-slate-400 hover:text-white cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
              <input type="checkbox" checked={cardBorder} onChange={(e) => setCardBorder(e.target.checked)} className="w-4 h-4 accent-indigo-500" />
              <span>Add dashed cut border around card</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
              <input type="checkbox" checked={cardOcr} onChange={(e) => setCardOcr(e.target.checked)} className="w-4 h-4 accent-cyan-500" />
              <ScanSearch className="w-3.5 h-3.5 text-cyan-400" />
              <span>Make text searchable (OCR)</span>
            </label>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
            <DocNameInput value={cardDocName} onChange={setCardDocName} placeholder="ID_Card" className="flex-1" />
            <ActionButton
              onClick={handleGenerateIdCard}
              disabled={!front || isProcessing}
              isLoading={isProcessing}
              loadingText="Creating ID Card PDF…"
              icon={Sparkles}
              variant="indigo"
              size="lg"
            >
              Create ID Card PDF
            </ActionButton>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {!nupFile ? (
            <FileDropzone
              onFilesSelected={handleNupFile}
              accept="application/pdf"
              title="Select PDF to combine pages per sheet"
              subtitle="Great for handouts, lecture notes, receipts, and saving paper when printing"
            />
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate">{nupFile.name}</p>
                  <p className="text-xs text-slate-400">
                    {nupSourcePages} pages → {Math.ceil(nupSourcePages / perSheet)} output sheet{Math.ceil(nupSourcePages / perSheet) === 1 ? '' : 's'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNupFile(null);
                    setNupBuffer(null);
                  }}
                  className="text-xs font-semibold text-slate-400 hover:text-white px-3 py-1.5 rounded-xl bg-slate-800 cursor-pointer"
                >
                  Change PDF
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-950/70 p-4 rounded-2xl border border-slate-800">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-400">Pages per Sheet</label>
                  <div className="grid grid-cols-2 gap-2">
                    {([2, 4] as const).map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => {
                          setPerSheet(n);
                          setNupOrientation(n === 2 ? 'landscape' : 'portrait');
                        }}
                        className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                          perSheet === n ? 'bg-indigo-600/25 border-indigo-500 text-indigo-300' : 'bg-slate-900 border-slate-800 text-slate-400'
                        }`}
                      >
                        {n}-up
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-400">Sheet Size</label>
                  <select
                    value={nupPageSize}
                    onChange={(e) => setNupPageSize(e.target.value as 'a4' | 'letter')}
                    className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 cursor-pointer"
                  >
                    <option value="a4">A4</option>
                    <option value="letter">US Letter</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-400">Orientation</label>
                  <select
                    value={nupOrientation}
                    onChange={(e) => setNupOrientation(e.target.value as 'portrait' | 'landscape')}
                    className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 cursor-pointer"
                  >
                    <option value="landscape">Landscape</option>
                    <option value="portrait">Portrait</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input type="checkbox" checked={nupBorder} onChange={(e) => setNupBorder(e.target.checked)} className="w-4 h-4 accent-indigo-500" />
                <span>Draw thin border around each page</span>
              </label>

              <ActionButton
                onClick={handleGenerateNUp}
                isLoading={isProcessing}
                loadingText="Building layout PDF…"
                icon={LayoutPanelTop}
                variant="indigo"
                size="lg"
                fullWidth
              >
                Create {perSheet}-up PDF
              </ActionButton>
            </div>
          )}
        </div>
      )}

      <CropModal
        isOpen={cropTarget !== null}
        imageSrc={cropTarget === 'front' ? front?.originalDataUrl ?? null : cropTarget === 'back' ? back?.originalDataUrl ?? null : null}
        defaultFilter="original"
        onClose={() => setCropTarget(null)}
        onApplyCrop={(processedDataUrl, originalDataUrl, filter) => {
          const item: CardSide = { dataUrl: processedDataUrl, originalDataUrl, filter };
          if (cropTarget === 'front') setFront(item);
          else if (cropTarget === 'back') setBack(item);
          setCropTarget(null);
        }}
      />

      {preview && (
        <PdfViewerModal
          isOpen={true}
          onClose={() => setPreview(null)}
          pdfData={preview.bytes}
          filename={preview.name}
        />
      )}
    </div>
  );
};
