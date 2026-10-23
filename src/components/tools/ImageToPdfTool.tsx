import React, { useState } from 'react';
import { FileStack, ArrowUp, ArrowDown, Trash2, RotateCw } from 'lucide-react';
import { FileDropzone } from '../common/FileDropzone';
import { ToolHeader } from '../common/ToolHeader';
import { ActionButton } from '../common/ActionButton';
import { DocNameInput } from '../common/DocNameInput';
import { imagesToPDF } from '../../lib/pdfEngine';
import type { ImageToPdfOptions } from '../../core/types';
import { saveDocumentLocally } from '../../lib/storage';
import { PdfViewerModal } from '../common/PdfViewerModal';
import {
  generateDefaultDocName,
  ensurePdfExtension,
  moveArrayItem,
  triggerCelebration,
  triggerHaptic,
} from '../../utils/formatters';
import { rotateImageCanvas, disposeCanvas } from '../../utils/geometry';
import { fileToDataUrl, generateDocumentThumbnail } from '../../utils/fileUtils';
import { loadImageElement } from '../../lib/imageFilters';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface ImageFileItem {
  id: string;
  file: File;
  dataUrl: string;
  name: string;
  size: number;
}

interface ImageToPdfToolProps {
  onDocumentSaved?: () => void;
}

export const ImageToPdfTool: React.FC<ImageToPdfToolProps> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const [images, setImages] = useState<ImageFileItem[]>([]);
  const [docName, setDocName] = useState(() => generateDefaultDocName('Photos'));
  const [options, setOptions] = useState<ImageToPdfOptions>({
    pageSize: 'a4',
    orientation: 'auto',
    margin: 15,
  });
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedPdf, setGeneratedPdf] = useState<Uint8Array | null>(null);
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
          // Formats the WebView can't decode (e.g. HEIC) would otherwise fail the whole PDF later
          if (!(await loadImageElement(dataUrl).then(() => true, () => false))) return null;
          return {
            id: `img_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            file,
            dataUrl,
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

      setImages((prev) => prev.map((item) => (item.id === id ? { ...item, dataUrl: newUrl } : item)));
    } catch (err) {
      logger.error('ImageToPdfTool', 'Rotate error', err);
    }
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
    setIsGenerating(true);
    try {
      const pdfBytes = await imagesToPDF(
        images.map((img) => ({ dataUrl: img.dataUrl })),
        options
      );

      const finalName = ensurePdfExtension(docName, 'Photos');

      // Save to offline storage
      await saveDocumentLocally({
        name: finalName,
        sizeBytes: pdfBytes.byteLength,
        pageCount: images.length,
        thumbnailUrl: await generateDocumentThumbnail(pdfBytes, ''),
        category: 'convert',
        data: pdfBytes,
      });

      if (onDocumentSaved) onDocumentSaved();

      setGeneratedPdf(pdfBytes);
      setIsPreviewOpen(true);
      showToast('PDF created from photos successfully!', 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('ImageToPdfTool', 'Error creating PDF from images', err);
      showToast('Error creating PDF from images', 'error');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-28 md:pb-8 animate-in fade-in duration-300">
      {/* Reusable Tool Header */}
      <ToolHeader
        icon={FileStack}
        title="Images to PDF Maker"
        subtitle="Convert JPG, PNG, and camera photos into clean formatted PDF documents"
        badge="Multi-Page"
        badgeVariant="emerald"
      />

      {/* File Dropzone */}
      <FileDropzone
        onFilesSelected={handleFilesSelected}
        accept="image/*"
        multiple={true}
        title="Add Images or Photos"
        subtitle="Select photos from your gallery or drag & drop files"
        icon="image"
      />

      {images.length > 0 && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-4 sm:p-6 backdrop-blur-md space-y-5 shadow-xl">
          {/* Options & Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-bold text-white">
                Selected Images ({images.length})
              </h3>
              <p className="text-xs text-slate-400">Rearrange page sequence below</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <DocNameInput
                value={docName}
                onChange={setDocName}
                placeholder="Photos Document"
                className="flex-1"
              />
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

          {/* Page Formatting Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-950/70 p-4 rounded-2xl border border-slate-800/80">
            {/* Page Size */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Page Size</label>
              <select
                value={options.pageSize}
                onChange={(e) => setOptions({ ...options, pageSize: e.target.value as any })}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="a4">A4 (Standard Document)</option>
                <option value="letter">US Letter</option>
                <option value="fit">Fit to Image Size</option>
              </select>
            </div>

            {/* Orientation */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Orientation</label>
              <select
                value={options.orientation}
                disabled={options.pageSize === 'fit'}
                onChange={(e) => setOptions({ ...options, orientation: e.target.value as any })}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 focus:outline-none focus:border-blue-500 cursor-pointer disabled:opacity-40"
              >
                <option value="auto">Auto (match each photo)</option>
                <option value="portrait">Portrait (Vertical)</option>
                <option value="landscape">Landscape (Horizontal)</option>
              </select>
            </div>

            {/* Margins */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-400">Page Margin</label>
              <select
                value={options.margin}
                onChange={(e) => setOptions({ ...options, margin: Number(e.target.value) })}
                className="w-full bg-slate-900 border border-slate-800 text-slate-100 text-xs rounded-xl p-2.5 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value={0}>No Margin (Edge-to-Edge)</option>
                <option value={15}>Small Margin (15px)</option>
                <option value={30}>Normal Margin (30px)</option>
              </select>
            </div>
          </div>

          {/* Image Thumbnail Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[50vh] overflow-y-auto p-1">
            {images.map((img, idx) => (
              <div
                key={img.id}
                className="group relative rounded-2xl overflow-hidden border border-slate-800 bg-slate-950 p-2 space-y-2 hover:border-slate-700 transition-colors"
              >
                <div className="aspect-[3/4] w-full rounded-xl overflow-hidden bg-slate-900 relative">
                  <img
                    src={img.dataUrl}
                    alt={img.name}
                    className="w-full h-full object-contain"
                  />
                  <div className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-bold text-white backdrop-blur-sm">
                    Page {idx + 1}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-slate-400 truncate max-w-[70px]">
                    {img.name}
                  </span>

                  <div className="flex items-center space-x-1">
                    <button
                      onClick={() => handleRotateImage(img.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-slate-800 cursor-pointer"
                      title="Rotate 90°"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleMove(idx, 'up')}
                      disabled={idx === 0}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-20 cursor-pointer"
                      title="Move Up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleMove(idx, 'down')}
                      disabled={idx === images.length - 1}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-20 cursor-pointer"
                      title="Move Down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => removeImage(img.id)}
                      className="p-1.5 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
                      title="Delete Image"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Action CTA */}
          <ActionButton
            onClick={handleCreatePdf}
            disabled={images.length === 0}
            isLoading={isGenerating}
            loadingText="Generating PDF Document..."
            icon={FileStack}
            variant="emerald"
            size="lg"
            fullWidth
          >
            Create PDF from {images.length} Images
          </ActionButton>
        </div>
      )}

      {/* PDF Preview Modal */}
      <PdfViewerModal
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
        pdfData={generatedPdf}
        filename={ensurePdfExtension(docName, 'Photos')}
      />
    </div>
  );
};

