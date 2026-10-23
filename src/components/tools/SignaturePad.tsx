import React, { useEffect, useRef, useState } from 'react';
import { X, Eraser, Check, Undo2 } from 'lucide-react';
import { triggerHaptic } from '../../utils/formatters';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { trimCanvasToPng, renderTextStamp } from '../../lib/stampRender';

interface SignaturePadProps {
  isOpen: boolean;
  onClose: () => void;
  onDone: (pngDataUrl: string, remember: boolean) => void;
}

const INK_COLORS = [
  { id: '#111827', label: 'Black' },
  { id: '#1d4ed8', label: 'Blue' },
  { id: '#b91c1c', label: 'Red' },
];

const TYPE_STYLES = [
  { id: 'script', label: 'Script', font: "italic 600 {s}px 'Segoe Script', 'Brush Script MT', 'Snell Roundhand', cursive" },
  { id: 'serif', label: 'Classic', font: "italic {s}px Georgia, 'Times New Roman', serif" },
  { id: 'print', label: 'Print', font: "600 {s}px 'Helvetica Neue', Arial, sans-serif" },
];

export const SignaturePad: React.FC<SignaturePadProps> = ({ isOpen, onClose, onDone }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<{ x: number; y: number }[][]>([]);
  const drawingRef = useRef(false);
  const [mode, setMode] = useState<'draw' | 'type'>('draw');
  const [color, setColor] = useState(INK_COLORS[0].id);
  const [thickness, setThickness] = useState(3);
  const [typed, setTyped] = useState('');
  const [typeStyle, setTypeStyle] = useState(TYPE_STYLES[0].id);
  const [remember, setRemember] = useState(true);
  const [hasInk, setHasInk] = useState(false);

  const redraw = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = canvas.width / canvas.clientWidth || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = thickness;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of strokesRef.current) {
      if (stroke.length === 1) {
        ctx.beginPath();
        ctx.arc(stroke[0].x, stroke[0].y, thickness / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(stroke[0].x, stroke[0].y);
      // Quadratic smoothing through midpoints for a natural pen line
      for (let i = 1; i < stroke.length - 1; i++) {
        const mx = (stroke[i].x + stroke[i + 1].x) / 2;
        const my = (stroke[i].y + stroke[i + 1].y) / 2;
        ctx.quadraticCurveTo(stroke[i].x, stroke[i].y, mx, my);
      }
      const last = stroke[stroke.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
  };

  // Size the canvas backing store to the device pixel ratio
  useEffect(() => {
    if (!isOpen || mode !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
      redraw();
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode]);

  useEffect(redraw, [color, thickness]); // eslint-disable-line react-hooks/exhaustive-deps

  useEscapeKey(isOpen, onClose);

  if (!isOpen) return null;

  const pointFromEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    strokesRef.current.push([pointFromEvent(e)]);
    setHasInk(true);
    redraw();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    strokesRef.current[strokesRef.current.length - 1].push(pointFromEvent(e));
    redraw();
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
  };

  const clear = () => {
    strokesRef.current = [];
    setHasInk(false);
    redraw();
  };

  const undo = () => {
    strokesRef.current.pop();
    setHasInk(strokesRef.current.length > 0);
    redraw();
  };

  const typedFont = TYPE_STYLES.find((s) => s.id === typeStyle)!.font;
  const canFinish = mode === 'draw' ? hasInk : typed.trim().length > 0;

  const finish = () => {
    let url: string | null = null;
    if (mode === 'draw' && canvasRef.current) {
      url = trimCanvasToPng(canvasRef.current);
    } else if (mode === 'type') {
      url = renderTextStamp(typed.trim(), typedFont, color);
    }
    if (!url) return;
    triggerHaptic(30);
    onDone(url, remember);
    clear();
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/60 flex items-end sm:items-center justify-center" onClick={onClose} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create signature"
        onClick={(e) => e.stopPropagation()}
        className="theme-panel w-full sm:max-w-lg bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-3xl p-4 space-y-4 shadow-2xl pb-[max(env(safe-area-inset-bottom),16px)] animate-in slide-in-from-bottom-4 duration-200"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white">Create your signature</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-800 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-950 border border-slate-800 rounded-xl">
          {(['draw', 'type'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`py-2 rounded-lg text-sm font-semibold cursor-pointer ${mode === m ? 'bg-rose-600 text-white' : 'text-slate-400'}`}
            >
              {m === 'draw' ? 'Draw' : 'Type'}
            </button>
          ))}
        </div>

        {mode === 'draw' ? (
          <div className="relative">
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="w-full h-48 rounded-2xl bg-white border border-slate-700 touch-none cursor-crosshair block"
            />
            <div className="absolute left-6 right-6 bottom-10 border-b border-dashed border-gray-300 pointer-events-none" />
            {!hasInk && (
              <span className="absolute inset-0 flex items-center justify-center text-sm text-gray-400 pointer-events-none">
                Sign here with your finger
              </span>
            )}
            <div className="absolute top-2 right-2 flex gap-1">
              <button type="button" onClick={undo} disabled={!hasInk} aria-label="Undo stroke" className="w-8 h-8 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center disabled:opacity-40 cursor-pointer">
                <Undo2 className="w-4 h-4" />
              </button>
              <button type="button" onClick={clear} disabled={!hasInk} aria-label="Clear signature" className="w-8 h-8 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center disabled:opacity-40 cursor-pointer">
                <Eraser className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <input
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Type your full name"
              maxLength={40}
              autoFocus
              className="w-full bg-slate-950 border border-slate-800 focus:border-rose-500 rounded-xl px-3.5 py-3 text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
            />
            <div className="grid grid-cols-3 gap-2">
              {TYPE_STYLES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setTypeStyle(s.id)}
                  className={`h-16 rounded-xl bg-white border-2 px-2 overflow-hidden cursor-pointer ${typeStyle === s.id ? 'border-rose-500' : 'border-transparent'}`}
                  style={{ font: s.font.replace('{s}', '20'), color }}
                  aria-label={`${s.label} style`}
                >
                  <span className="block truncate">{typed || 'Signature'}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2" role="radiogroup" aria-label="Ink color">
            {INK_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={color === c.id}
                aria-label={c.label}
                onClick={() => setColor(c.id)}
                className={`w-8 h-8 rounded-full border-2 cursor-pointer ${color === c.id ? 'border-rose-400 scale-110' : 'border-slate-700'}`}
                style={{ backgroundColor: c.id }}
              />
            ))}
          </div>
          {mode === 'draw' && (
            <label className="flex items-center gap-2 text-xs text-slate-400">
              Pen
              <input type="range" min={1.5} max={7} step={0.5} value={thickness} onChange={(e) => setThickness(Number(e.target.value))} className="w-24 accent-rose-500" aria-label="Pen thickness" />
            </label>
          )}
        </div>

        <label className="flex items-center gap-2.5 text-sm text-slate-300 cursor-pointer">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="w-4 h-4 accent-rose-500" />
          Remember this signature on this device
        </label>

        <button
          type="button"
          onClick={finish}
          disabled={!canFinish}
          className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Check className="w-4 h-4" />
          Use this signature
        </button>
      </div>
    </div>
  );
};
