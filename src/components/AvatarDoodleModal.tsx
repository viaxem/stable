import React, { useEffect, useRef, useState } from 'react';
import { Eraser, Pen, Redo2, RotateCcw, Save, Undo2, X } from 'lucide-react';
import { useResolvedAssetUrl } from '../services/assetStore';

interface AvatarDoodleModalProps {
  name: string;
  initialSrc?: string;
  onSave: (dataUrl: string) => void;
  onClose: () => void;
}

const CANVAS_SIZE = 512;
const MAX_HISTORY = 15;
const INK_SWATCHES = [
  '#f5efea',
  '#111114',
  '#d97a5c',
  '#ef4444',
  '#f59e0b',
  '#22c55e',
  '#3b82f6',
  '#c084fc',
];

export const AvatarDoodleModal: React.FC<AvatarDoodleModalProps> = ({
  name,
  initialSrc,
  onSave,
  onClose,
}) => {
  const resolvedSrc = useResolvedAssetUrl(initialSrc);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const undoStackRef = useRef<ImageData[]>([]);
  const redoStackRef = useRef<ImageData[]>([]);

  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [color, setColor] = useState(INK_SWATCHES[2]);
  const [brushSize, setBrushSize] = useState(10);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [loadNotice, setLoadNotice] = useState<string | null>(null);

  const syncHistoryFlags = () => {
    setCanUndo(undoStackRef.current.length > 1);
    setCanRedo(redoStackRef.current.length > 0);
  };

  const pushSnapshot = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const snap = ctx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    undoStackRef.current.push(snap);
    if (undoStackRef.current.length > MAX_HISTORY) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    syncHistoryFlags();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    undoStackRef.current = [];
    redoStackRef.current = [];

    if (!resolvedSrc) {
      pushSnapshot();
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const scale = Math.max(CANVAS_SIZE / img.width, CANVAS_SIZE / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      const dx = (CANVAS_SIZE - dw) / 2;
      const dy = (CANVAS_SIZE - dh) / 2;
      try {
        ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        ctx.drawImage(img, dx, dy, dw, dh);
        // Verify canvas isn't tainted before capturing snapshot
        ctx.getImageData(0, 0, 1, 1);
        setLoadNotice(null);
      } catch {
        ctx.fillStyle = '#18181b';
        ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        setLoadNotice('External avatar blocked cross-origin editing; started with a clean canvas.');
      }
      pushSnapshot();
    };
    img.onerror = () => {
      setLoadNotice('Could not load current avatar; started with a clean canvas.');
      pushSnapshot();
    };
    img.src = resolvedSrc;
  }, [resolvedSrc]);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * CANVAS_SIZE,
      y: ((e.clientY - rect.top) / rect.height) * CANVAS_SIZE,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = toCanvasPoint(e);
    drawingRef.current = true;
    lastPtRef.current = pt;

    ctx.save();
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPtRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = toCanvasPoint(e);

    ctx.save();
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = color;
    ctx.lineWidth = brushSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();

    lastPtRef.current = pt;
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPtRef.current = null;
    pushSnapshot();
  };

  const handleUndo = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || undoStackRef.current.length <= 1) return;
    const current = undoStackRef.current.pop();
    if (current) redoStackRef.current.push(current);
    const prev = undoStackRef.current[undoStackRef.current.length - 1];
    if (prev) ctx.putImageData(prev, 0, 0);
    syncHistoryFlags();
  };

  const handleRedo = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || redoStackRef.current.length === 0) return;
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push(next);
    ctx.putImageData(next, 0, 0);
    syncHistoryFlags();
  };

  const handleClear = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    pushSnapshot();
  };

  const handleSave = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    onSave(canvas.toDataURL('image/png'));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Doodle editor for ${name}`}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="stable-modal-panel w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
              Avatar Doodle Editor
            </h2>
            <p className="text-[11px] text-[var(--text-muted)] truncate">{name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close doodle editor"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {loadNotice && (
            <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
              {loadNotice}
            </p>
          )}

          <div className="flex justify-center">
            <canvas
              ref={canvasRef}
              width={CANVAS_SIZE}
              height={CANVAS_SIZE}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="w-full max-w-[340px] aspect-square rounded-xl border border-[var(--border-strong)] bg-[repeating-conic-gradient(#26262a_0%_25%,#1b1b1e_0%_50%)_50%/16px_16px] cursor-crosshair touch-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
              <button
                type="button"
                onClick={() => setTool('pen')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  tool === 'pen'
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Pen className="w-3.5 h-3.5" />
                Draw
              </button>
              <button
                type="button"
                onClick={() => setTool('eraser')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  tool === 'eraser'
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Eraser className="w-3.5 h-3.5" />
                Erase
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleUndo}
                disabled={!canUndo}
                aria-label="Undo"
                className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] disabled:opacity-35 hover:text-[var(--text-primary)]"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={!canRedo}
                aria-label="Redo"
                className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] disabled:opacity-35 hover:text-[var(--text-primary)]"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear canvas"
                title="Clear canvas"
                className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--danger)]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {INK_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => {
                    setTool('pen');
                    setColor(swatch);
                  }}
                  aria-label={`Color ${swatch}`}
                  style={{ backgroundColor: swatch }}
                  className={`w-6 h-6 rounded-full border-2 transition-transform ${
                    tool === 'pen' && color === swatch
                      ? 'border-[var(--accent)] scale-110'
                      : 'border-white/25'
                  }`}
                />
              ))}
            </div>

            <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
              <span>Size</span>
              <input
                type="range"
                min={2}
                max={40}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="w-24 accent-[var(--accent)]"
              />
              <span className="font-mono-tabular w-6 text-right">{brushSize}</span>
            </label>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <Save className="w-3.5 h-3.5" />
            Save Avatar
          </button>
        </div>
      </div>
    </div>
  );
};
