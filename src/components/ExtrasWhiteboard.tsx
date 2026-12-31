import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  Circle,
  Download,
  Eraser,
  Hand,
  Image as ImageIcon,
  Maximize2,
  Minus,
  MoreVertical,
  Pen,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Shapes,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { PortalMenu } from './PortalMenu';
import { SegmentedToggle } from './SegmentedToggle';
import {
  WHITEBOARD_SESSIONS_KEY,
  WHITEBOARD_STATE_KEY,
  hasIndexedDB,
  idbGetKvValue,
  idbPutKvValue,
} from '../services/idbStore';

type StrokeStyle = 'solid' | 'marker' | 'highlighter' | 'dashed';
type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow';
type CanvasBgMode = 'dots' | 'grid' | 'blank';
type ToolId = 'pen' | 'eraser' | 'shape' | 'text' | 'pan';

interface Point {
  x: number;
  y: number;
}

interface Stroke {
  id: string;
  color: string;
  width: number;
  points: Point[];
  erase?: boolean;
  style?: StrokeStyle;
  shape?: ShapeKind;
}

interface NoteItem {
  id: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  color: string;
  text: string;
}

interface TextLabelItem {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
}

interface CamState {
  x: number;
  y: number;
  zoom: number;
}

interface WhiteboardState {
  strokes: Stroke[];
  notes: NoteItem[];
  labels: TextLabelItem[];
  bgMode: CanvasBgMode;
  camX: number;
  camY: number;
  zoom: number;
  activeSessionId?: string;
}

interface SavedWhiteboardSession {
  id: string;
  name: string;
  includeNotes: boolean;
  strokes: Stroke[];
  notes: NoteItem[];
  labels?: TextLabelItem[];
  bgMode?: CanvasBgMode;
  camX: number;
  camY: number;
  zoom: number;
  updatedAt: number;
  isAutosave?: boolean;
}

const STORAGE_KEY = WHITEBOARD_STATE_KEY;
const SESSIONS_KEY = WHITEBOARD_SESSIONS_KEY;
const MAX_STROKES = 450;
const MAX_NOTES = 50;
const MAX_LABELS = 60;
const MAX_SESSIONS = 25;
const MAX_HISTORY = 40;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3.5;
const DEFAULT_NOTE_W = 192;
const DEFAULT_NOTE_H = 128;
const MIN_NOTE_W = 140;
const MAX_NOTE_W = 420;
const MIN_NOTE_H = 92;
const MAX_NOTE_H = 360;
const LONG_PRESS_MS = 420;
const LONG_PRESS_MOVE_LIMIT_PX = 8;

const INK_COLORS = ['#f5efea', '#18181b', '#d97a5c', '#60a5fa', '#4ade80', '#fbbf24', '#c084fc'];
const NOTE_COLORS = ['#fef08a', '#bae6fd', '#bbf7d0', '#fed7aa', '#f5d0fe', '#fecdd3'];
const STROKE_STYLES: ReadonlyArray<{ id: StrokeStyle; label: string }> = [
  { id: 'solid', label: 'Solid' },
  { id: 'marker', label: 'Marker' },
  { id: 'highlighter', label: 'Highlighter' },
  { id: 'dashed', label: 'Dashed' },
];
const SHAPE_OPTIONS: ReadonlyArray<{ id: ShapeKind; label: string; Icon: React.FC<{ className?: string }> }> = [
  { id: 'rect', label: 'Rect', Icon: Square },
  { id: 'ellipse', label: 'Circle', Icon: Circle },
  { id: 'line', label: 'Line', Icon: Minus },
  { id: 'arrow', label: 'Arrow', Icon: ArrowRight },
];
const BG_OPTIONS: ReadonlyArray<{ id: CanvasBgMode; label: string }> = [
  { id: 'dots', label: 'Dots' },
  { id: 'grid', label: 'Grid' },
  { id: 'blank', label: 'Blank' },
];

function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(z.toFixed(3))));
}

function clampDim(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, Math.round(val)));
}

function normalizeBgMode(mode: unknown): CanvasBgMode {
  return mode === 'grid' || mode === 'blank' ? mode : 'dots';
}

function sanitizeStroke(raw: unknown): Stroke | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (!Array.isArray(s.points) || s.points.length === 0) return null;
  const pts: Point[] = [];
  for (const p of s.points.slice(0, 2000)) {
    if (p && typeof p === 'object') {
      const po = p as Record<string, unknown>;
      if (typeof po.x === 'number' && Number.isFinite(po.x) && typeof po.y === 'number' && Number.isFinite(po.y)) {
        pts.push({ x: po.x, y: po.y });
      }
    }
  }
  if (pts.length === 0) return null;
  const style =
    s.style === 'marker' || s.style === 'highlighter' || s.style === 'dashed' || s.style === 'solid'
      ? s.style
      : undefined;
  const shape =
    s.shape === 'rect' || s.shape === 'ellipse' || s.shape === 'line' || s.shape === 'arrow'
      ? s.shape
      : undefined;
  return {
    id: typeof s.id === 'string' && s.id ? s.id : `st-${Math.random().toString(36).slice(2, 8)}`,
    color: typeof s.color === 'string' && s.color ? s.color : INK_COLORS[2],
    width: typeof s.width === 'number' && Number.isFinite(s.width) ? Math.min(64, Math.max(1, s.width)) : 4,
    points: pts,
    erase: s.erase === true ? true : undefined,
    style,
    shape,
  };
}

function sanitizeNote(raw: unknown): NoteItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const n = raw as Record<string, unknown>;
  if (typeof n.x !== 'number' || !Number.isFinite(n.x) || typeof n.y !== 'number' || !Number.isFinite(n.y)) {
    return null;
  }
  return {
    id: typeof n.id === 'string' && n.id ? n.id : `note-${Math.random().toString(36).slice(2, 8)}`,
    x: n.x,
    y: n.y,
    width: typeof n.width === 'number' ? clampDim(n.width, MIN_NOTE_W, MAX_NOTE_W) : DEFAULT_NOTE_W,
    height: typeof n.height === 'number' ? clampDim(n.height, MIN_NOTE_H, MAX_NOTE_H) : DEFAULT_NOTE_H,
    color: typeof n.color === 'string' && n.color ? n.color : NOTE_COLORS[0],
    text: typeof n.text === 'string' ? n.text.slice(0, 4000) : '',
  };
}

function sanitizeLabel(raw: unknown): TextLabelItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  if (typeof l.x !== 'number' || !Number.isFinite(l.x) || typeof l.y !== 'number' || !Number.isFinite(l.y)) {
    return null;
  }
  return {
    id: typeof l.id === 'string' && l.id ? l.id : `lbl-${Math.random().toString(36).slice(2, 8)}`,
    x: l.x,
    y: l.y,
    text: typeof l.text === 'string' ? l.text.slice(0, 500) : '',
    color: typeof l.color === 'string' && l.color ? l.color : INK_COLORS[0],
    fontSize: typeof l.fontSize === 'number' && Number.isFinite(l.fontSize) ? Math.min(48, Math.max(11, l.fontSize)) : 16,
  };
}

function createEmptyWhiteboardState(): WhiteboardState {
  return { strokes: [], notes: [], labels: [], bgMode: 'dots', camX: 0, camY: 0, zoom: 1 };
}

function sanitizeWhiteboardState(raw: unknown): WhiteboardState {
  if (!raw || typeof raw !== 'object') return createEmptyWhiteboardState();
  const parsed = raw as Partial<WhiteboardState>;
  return {
    strokes: Array.isArray(parsed.strokes)
      ? parsed.strokes.map(sanitizeStroke).filter((x): x is Stroke => Boolean(x)).slice(-MAX_STROKES)
      : [],
    notes: Array.isArray(parsed.notes)
      ? parsed.notes.map(sanitizeNote).filter((x): x is NoteItem => Boolean(x)).slice(-MAX_NOTES)
      : [],
    labels: Array.isArray(parsed.labels)
      ? parsed.labels.map(sanitizeLabel).filter((x): x is TextLabelItem => Boolean(x)).slice(-MAX_LABELS)
      : [],
    bgMode: normalizeBgMode(parsed.bgMode),
    camX: typeof parsed.camX === 'number' && Number.isFinite(parsed.camX) ? parsed.camX : 0,
    camY: typeof parsed.camY === 'number' && Number.isFinite(parsed.camY) ? parsed.camY : 0,
    zoom: clampZoom(typeof parsed.zoom === 'number' ? parsed.zoom : 1),
    activeSessionId:
      typeof parsed.activeSessionId === 'string' && parsed.activeSessionId.trim()
        ? parsed.activeSessionId
        : undefined,
  };
}

function sanitizeSessions(raw: unknown): SavedWhiteboardSession[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is SavedWhiteboardSession => {
      return (
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        Array.isArray(item.strokes) &&
        Array.isArray(item.notes)
      );
    })
    .slice(0, MAX_SESSIONS)
    .map((s) => ({
      ...s,
      includeNotes: s.includeNotes !== false,
      strokes: s.strokes.map(sanitizeStroke).filter((x): x is Stroke => Boolean(x)).slice(-MAX_STROKES),
      notes: s.notes.map(sanitizeNote).filter((x): x is NoteItem => Boolean(x)).slice(-MAX_NOTES),
      labels: Array.isArray(s.labels)
        ? s.labels.map(sanitizeLabel).filter((x): x is TextLabelItem => Boolean(x)).slice(-MAX_LABELS)
        : [],
      bgMode: normalizeBgMode(s.bgMode),
      camX: typeof s.camX === 'number' && Number.isFinite(s.camX) ? s.camX : 0,
      camY: typeof s.camY === 'number' && Number.isFinite(s.camY) ? s.camY : 0,
      zoom: clampZoom(typeof s.zoom === 'number' ? s.zoom : 1),
      updatedAt: typeof s.updatedAt === 'number' && Number.isFinite(s.updatedAt) ? s.updatedAt : Date.now(),
    }));
}

function readLegacyLocalJson(key: string): unknown | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return undefined;
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

async function loadStateAsync(): Promise<WhiteboardState> {
  if (!hasIndexedDB()) {
    return sanitizeWhiteboardState(readLegacyLocalJson(STORAGE_KEY));
  }
  try {
    const fromIdb = await idbGetKvValue<unknown>(STORAGE_KEY);
    if (fromIdb !== undefined) {
      return sanitizeWhiteboardState(fromIdb);
    }
    const legacy = readLegacyLocalJson(STORAGE_KEY);
    if (legacy !== undefined) {
      const migrated = sanitizeWhiteboardState(legacy);
      await idbPutKvValue(STORAGE_KEY, migrated);
      // Delete legacy localStorage copy only after IndexedDB write succeeds.
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      return migrated;
    }
  } catch {
    const fallback = readLegacyLocalJson(STORAGE_KEY);
    if (fallback !== undefined) {
      return sanitizeWhiteboardState(fallback);
    }
  }
  return createEmptyWhiteboardState();
}

function saveState(state: WhiteboardState): void {
  if (!hasIndexedDB()) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
    return;
  }
  void idbPutKvValue(STORAGE_KEY, state).catch(() => {
    // Ignore storage errors
  });
}

async function loadSessionsAsync(): Promise<SavedWhiteboardSession[]> {
  if (!hasIndexedDB()) {
    return sanitizeSessions(readLegacyLocalJson(SESSIONS_KEY));
  }
  try {
    const fromIdb = await idbGetKvValue<unknown>(SESSIONS_KEY);
    if (fromIdb !== undefined) {
      return sanitizeSessions(fromIdb);
    }
    const legacy = readLegacyLocalJson(SESSIONS_KEY);
    if (legacy !== undefined) {
      const migrated = sanitizeSessions(legacy);
      await idbPutKvValue(SESSIONS_KEY, migrated);
      // Delete legacy localStorage copy only after IndexedDB write succeeds.
      try {
        localStorage.removeItem(SESSIONS_KEY);
      } catch {
        // Ignore storage errors
      }
      return migrated;
    }
  } catch {
    const fallback = readLegacyLocalJson(SESSIONS_KEY);
    if (fallback !== undefined) {
      return sanitizeSessions(fallback);
    }
  }
  return [];
}

function saveSessions(sessions: SavedWhiteboardSession[]): void {
  const capped = sessions.slice(0, MAX_SESSIONS);
  if (!hasIndexedDB()) {
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(capped));
    } catch {
      // Ignore quota errors
    }
    return;
  }
  void idbPutKvValue(SESSIONS_KEY, capped).catch(() => {
    // Ignore storage errors
  });
}

function formatSessionTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function drawStrokeOnContext(ctx: CanvasRenderingContext2D, s: Stroke): void {
  if (s.points.length === 0) return;
  ctx.save();
  if (s.erase) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = '#000';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = s.width;
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    const style: StrokeStyle = s.style ?? 'solid';
    if (style === 'marker') {
      ctx.lineCap = 'square';
      ctx.lineJoin = 'bevel';
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = s.width * 1.45;
    } else if (style === 'highlighter') {
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = s.width * 2.8;
    } else if (style === 'dashed') {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 1;
      ctx.lineWidth = s.width;
      ctx.setLineDash([Math.max(4, s.width * 2.2), Math.max(3, s.width * 1.6)]);
    } else {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 1;
      ctx.lineWidth = s.width;
    }
  }

  if (s.shape && s.points.length >= 2) {
    const a = s.points[0];
    const b = s.points[s.points.length - 1];
    ctx.beginPath();
    if (s.shape === 'rect') {
      ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.stroke();
    } else if (s.shape === 'ellipse') {
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const rx = Math.abs(b.x - a.x) / 2;
      const ry = Math.abs(b.y - a.y) / 2;
      ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (s.shape === 'line') {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    } else if (s.shape === 'arrow') {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const headLen = Math.max(10, s.width * 3.5);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - headLen * Math.cos(angle - Math.PI / 6), b.y - headLen * Math.sin(angle - Math.PI / 6));
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - headLen * Math.cos(angle + Math.PI / 6), b.y - headLen * Math.sin(angle + Math.PI / 6));
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(s.points[0].x, s.points[0].y);
  if (s.points.length === 1) {
    ctx.lineTo(s.points[0].x + 0.01, s.points[0].y);
  } else {
    for (let i = 1; i < s.points.length; i++) {
      ctx.lineTo(s.points[i].x, s.points[i].y);
    }
  }
  ctx.stroke();
  ctx.restore();
}

export const ExtrasWhiteboard: React.FC<{ onNotify?: (msg: string) => void }> = ({ onNotify }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const skewerBtnRef = useRef<HTMLButtonElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const initial = useRef<WhiteboardState>(createEmptyWhiteboardState());
  const hydratedRef = useRef(false);
  const [hydrated, setHydrated] = useState(false);

  const [tool, setTool] = useState<ToolId>('pen');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [skewerOpen, setSkewerOpen] = useState(false);

  const [color, setColor] = useState(INK_COLORS[2]);
  const [brushSize, setBrushSize] = useState(4);
  const [eraserSize, setEraserSize] = useState(18);
  const [strokeStyle, setStrokeStyle] = useState<StrokeStyle>('solid');
  const [shapeKind, setShapeKind] = useState<ShapeKind>('arrow');
  const [textSize, setTextSize] = useState(16);
  const [bgMode, setBgMode] = useState<CanvasBgMode>(initial.current.bgMode);

  const [notes, setNotes] = useState<NoteItem[]>(initial.current.notes);
  const [labels, setLabels] = useState<TextLabelItem[]>(initial.current.labels);
  const [cam, setCam] = useState<CamState>({
    x: initial.current.camX,
    y: initial.current.camY,
    zoom: initial.current.zoom,
  });
  const [historyMeta, setHistoryMeta] = useState({ canUndo: false, canRedo: false });

  // Session manager state
  const [sessions, setSessions] = useState<SavedWhiteboardSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>(
    initial.current.activeSessionId
  );
  const [sessionNameDraft, setSessionNameDraft] = useState('');
  const [includeNotesDraft, setIncludeNotesDraft] = useState(true);

  // Contextual Add Note menu (Pan hold or right-click)
  const [contextMenu, setContextMenu] = useState<{
    screenX: number;
    screenY: number;
    worldX: number;
    worldY: number;
  } | null>(null);

  const strokesRef = useRef<Stroke[]>(initial.current.strokes);
  const notesRef = useRef<NoteItem[]>(notes);
  notesRef.current = notes;
  const labelsRef = useRef<TextLabelItem[]>(labels);
  labelsRef.current = labels;
  const bgModeRef = useRef<CanvasBgMode>(bgMode);
  bgModeRef.current = bgMode;
  const camRef = useRef<CamState>(cam);
  camRef.current = cam;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const activeSessionIdRef = useRef<string | undefined>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const sessionsRef = useRef<SavedWhiteboardSession[]>(sessions);
  sessionsRef.current = sessions;

  const undoRef = useRef<Stroke[][]>([]);
  const redoRef = useRef<Stroke[][]>([]);

  const activeStrokeRef = useRef<Stroke | null>(null);
  const panStartRef = useRef<{ px: number; py: number; cx: number; cy: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const activePointersRef = useRef<Map<number, Point>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    zoom: number;
    midX: number;
    midY: number;
    cx: number;
    cy: number;
  } | null>(null);
  const draggingNoteRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const resizingNoteRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    origW: number;
    origH: number;
  } | null>(null);
  const draggingLabelRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  }, []);

  const syncHistoryMeta = useCallback(() => {
    setHistoryMeta({
      canUndo: undoRef.current.length > 0,
      canRedo: redoRef.current.length > 0,
    });
  }, []);

  const persistSnapshot = useCallback(
    (
      nextStrokes?: Stroke[],
      nextNotes?: NoteItem[],
      nextCam?: CamState,
      nextSessionId?: string | null,
      nextLabels?: TextLabelItem[],
      nextBgMode?: CanvasBgMode
    ) => {
      if (!hydratedRef.current) return;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const c = nextCam ?? camRef.current;
      const sid = nextSessionId === null ? undefined : (nextSessionId ?? activeSessionIdRef.current);
      saveState({
        strokes: (nextStrokes ?? strokesRef.current).slice(-MAX_STROKES),
        notes: (nextNotes ?? notesRef.current).slice(-MAX_NOTES),
        labels: (nextLabels ?? labelsRef.current).slice(-MAX_LABELS),
        bgMode: nextBgMode ?? bgModeRef.current,
        camX: c.x,
        camY: c.y,
        zoom: c.zoom,
        activeSessionId: sid,
      });
    },
    []
  );

  const schedulePersist = useCallback(() => {
    if (!hydratedRef.current) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      if (!hydratedRef.current) return;
      saveState({
        strokes: strokesRef.current.slice(-MAX_STROKES),
        notes: notesRef.current.slice(-MAX_NOTES),
        labels: labelsRef.current.slice(-MAX_LABELS),
        bgMode: bgModeRef.current,
        camX: camRef.current.x,
        camY: camRef.current.y,
        zoom: camRef.current.zoom,
        activeSessionId: activeSessionIdRef.current,
      });
    }, 180);
  }, []);

  useEffect(() => {
    const flushPendingSave = () => {
      if (!hydratedRef.current || saveTimerRef.current === null) return;
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      saveState({
        strokes: strokesRef.current.slice(-MAX_STROKES),
        notes: notesRef.current.slice(-MAX_NOTES),
        labels: labelsRef.current.slice(-MAX_LABELS),
        bgMode: bgModeRef.current,
        camX: camRef.current.x,
        camY: camRef.current.y,
        zoom: camRef.current.zoom,
        activeSessionId: activeSessionIdRef.current,
      });
    };
    window.addEventListener('pagehide', flushPendingSave);
    return () => {
      window.removeEventListener('pagehide', flushPendingSave);
      clearLongPress();
      flushPendingSave();
    };
  }, [clearLongPress]);

  // Close context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-scratchpad-ctx="true"]')) {
        setContextMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [contextMenu]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const vw = canvas.width / dpr;
    const vh = canvas.height / dpr;
    const { x: cx, y: cy, zoom } = camRef.current;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);

    ctx.translate(vw / 2 + cx * zoom, vh / 2 + cy * zoom);
    ctx.scale(zoom, zoom);

    for (const s of strokesRef.current) {
      drawStrokeOnContext(ctx, s);
    }
    if (activeStrokeRef.current) {
      drawStrokeOnContext(ctx, activeStrokeRef.current);
    }

    ctx.restore();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [loadedState, loadedSessions] = await Promise.all([
        loadStateAsync(),
        loadSessionsAsync(),
      ]);
      if (cancelled) return;
      strokesRef.current = loadedState.strokes;
      notesRef.current = loadedState.notes;
      labelsRef.current = loadedState.labels;
      bgModeRef.current = loadedState.bgMode;
      const loadedCam: CamState = {
        x: loadedState.camX,
        y: loadedState.camY,
        zoom: loadedState.zoom,
      };
      camRef.current = loadedCam;
      activeSessionIdRef.current = loadedState.activeSessionId;
      sessionsRef.current = loadedSessions;
      setNotes(loadedState.notes);
      setLabels(loadedState.labels);
      setBgMode(loadedState.bgMode);
      setCam(loadedCam);
      setSessions(loadedSessions);
      setActiveSessionId(loadedState.activeSessionId);
      hydratedRef.current = true;
      setHydrated(true);
      redraw();
    })();
    return () => {
      cancelled = true;
    };
  }, [redraw]);

  useEffect(() => {
    const syncSize = () => {
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      redraw();
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [redraw]);

  useEffect(() => {
    redraw();
  }, [cam, redraw]);

  // Native non-passive wheel listener: zoom centered around cursor
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey || toolRef.current === 'pan') {
        const rect = container.getBoundingClientRect();
        const mx = e.clientX - rect.left - rect.width / 2;
        const my = e.clientY - rect.top - rect.height / 2;
        const factor = e.deltaY > 0 ? 0.9 : 1.1;
        setCam((prev) => {
          const nextZoom = clampZoom(prev.zoom * factor);
          const wx = mx / prev.zoom - prev.x;
          const wy = my / prev.zoom - prev.y;
          const next = {
            x: mx / nextZoom - wx,
            y: my / nextZoom - wy,
            zoom: nextZoom,
          };
          camRef.current = next;
          return next;
        });
        schedulePersist();
        return;
      }
      setCam((prev) => {
        const next = {
          ...prev,
          x: prev.x - e.deltaX / prev.zoom,
          y: prev.y - e.deltaY / prev.zoom,
        };
        camRef.current = next;
        return next;
      });
      schedulePersist();
    };
    container.addEventListener('wheel', onWheel, { passive: false });
    return () => container.removeEventListener('wheel', onWheel);
  }, [schedulePersist]);

  const toWorld = (clientX: number, clientY: number): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const sx = clientX - rect.left - rect.width / 2;
    const sy = clientY - rect.top - rect.height / 2;
    return {
      x: sx / camRef.current.zoom - camRef.current.x,
      y: sy / camRef.current.zoom - camRef.current.y,
    };
  };

  const openAddNoteMenu = useCallback((clientX: number, clientY: number) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const screenX = Math.max(8, Math.min(rect.width - 150, clientX - rect.left));
    const screenY = Math.max(8, Math.min(rect.height - 96, clientY - rect.top));
    const world = toWorld(clientX, clientY);
    setContextMenu({ screenX, screenY, worldX: world.x, worldY: world.y });
  }, []);

  const handleUndo = useCallback(() => {
    if (undoRef.current.length === 0) return;
    const prev = undoRef.current.pop()!;
    redoRef.current = [...redoRef.current.slice(-(MAX_HISTORY - 1)), strokesRef.current];
    strokesRef.current = prev;
    syncHistoryMeta();
    redraw();
    persistSnapshot(prev);
  }, [persistSnapshot, redraw, syncHistoryMeta]);

  const handleRedo = useCallback(() => {
    if (redoRef.current.length === 0) return;
    const next = redoRef.current.pop()!;
    undoRef.current = [...undoRef.current.slice(-(MAX_HISTORY - 1)), strokesRef.current];
    strokesRef.current = next;
    syncHistoryMeta();
    redraw();
    persistSnapshot(next);
  }, [persistSnapshot, redraw, syncHistoryMeta]);

  const startPinchFromPointers = () => {
    const pts = Array.from(activePointersRef.current.values());
    if (pts.length < 2) return;
    const [a, b] = pts;
    const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    pinchStartRef.current = {
      dist,
      zoom: camRef.current.zoom,
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
      cx: camRef.current.x,
      cy: camRef.current.y,
    };
    activeStrokeRef.current = null;
    panStartRef.current = null;
    clearLongPress();
  };

  const handleAddNoteAt = (worldX: number, worldY: number) => {
    const newNote: NoteItem = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      x: worldX,
      y: worldY,
      width: DEFAULT_NOTE_W,
      height: DEFAULT_NOTE_H,
      color: NOTE_COLORS[notesRef.current.length % NOTE_COLORS.length],
      text: '',
    };
    const next = [...notesRef.current, newNote].slice(-MAX_NOTES);
    notesRef.current = next;
    setNotes(next);
    setContextMenu(null);
    persistSnapshot(undefined, next);
  };

  const handleAddLabelAt = (worldX: number, worldY: number) => {
    const newLabel: TextLabelItem = {
      id: `lbl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      x: worldX,
      y: worldY,
      text: '',
      color,
      fontSize: textSize,
    };
    const next = [...labelsRef.current, newLabel].slice(-MAX_LABELS);
    labelsRef.current = next;
    setLabels(next);
    setContextMenu(null);
    persistSnapshot(undefined, undefined, undefined, undefined, next);
  };

  const handleCanvasDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return;
    setContextMenu(null);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size >= 2) {
      startPinchFromPointers();
      redraw();
      return;
    }

    if (tool === 'text' && e.button === 0) {
      const pt = toWorld(e.clientX, e.clientY);
      handleAddLabelAt(pt.x, pt.y);
      return;
    }

    if (tool === 'pan' || e.button === 1) {
      panStartRef.current = {
        px: e.clientX,
        py: e.clientY,
        cx: camRef.current.x,
        cy: camRef.current.y,
      };
      if (tool === 'pan' && e.button === 0) {
        const cx = e.clientX;
        const cy = e.clientY;
        clearLongPress();
        longPressOriginRef.current = { x: cx, y: cy };
        longPressTimerRef.current = window.setTimeout(() => {
          longPressTimerRef.current = null;
          panStartRef.current = null;
          openAddNoteMenu(cx, cy);
        }, LONG_PRESS_MS);
      }
      return;
    }

    const pt = toWorld(e.clientX, e.clientY);
    activeStrokeRef.current = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      color,
      width: tool === 'eraser' ? eraserSize : brushSize,
      erase: tool === 'eraser' ? true : undefined,
      style: tool === 'pen' || tool === 'shape' ? strokeStyle : undefined,
      shape: tool === 'shape' ? shapeKind : undefined,
      points: tool === 'shape' ? [pt, pt] : [pt],
    };
    redraw();
  };

  const handleCanvasMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (longPressOriginRef.current) {
      const moved = Math.hypot(
        e.clientX - longPressOriginRef.current.x,
        e.clientY - longPressOriginRef.current.y
      );
      if (moved > LONG_PRESS_MOVE_LIMIT_PX) clearLongPress();
    }

    if (activePointersRef.current.size >= 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const [a, b] = pts;
      const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const ps = pinchStartRef.current;
      const nextZoom = clampZoom(ps.zoom * (dist / ps.dist));
      const nextCam: CamState = {
        x: ps.cx + (midX - ps.midX) / nextZoom,
        y: ps.cy + (midY - ps.midY) / nextZoom,
        zoom: nextZoom,
      };
      camRef.current = nextCam;
      setCam(nextCam);
      return;
    }

    if (panStartRef.current) {
      const dx = (e.clientX - panStartRef.current.px) / camRef.current.zoom;
      const dy = (e.clientY - panStartRef.current.py) / camRef.current.zoom;
      const nextCam: CamState = {
        ...camRef.current,
        x: panStartRef.current.cx + dx,
        y: panStartRef.current.cy + dy,
      };
      camRef.current = nextCam;
      setCam(nextCam);
      return;
    }

    if (!activeStrokeRef.current) return;
    const pt = toWorld(e.clientX, e.clientY);
    if (activeStrokeRef.current.shape) {
      activeStrokeRef.current.points = [activeStrokeRef.current.points[0], pt];
    } else {
      activeStrokeRef.current.points.push(pt);
    }
    redraw();
  };

  const handleCanvasUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    clearLongPress();
    activePointersRef.current.delete(e.pointerId);
    if (pinchStartRef.current) {
      if (activePointersRef.current.size < 2) {
        pinchStartRef.current = null;
        persistSnapshot(undefined, undefined, camRef.current);
      }
      return;
    }
    if (panStartRef.current) {
      panStartRef.current = null;
      persistSnapshot(undefined, undefined, camRef.current);
      return;
    }
    if (!activeStrokeRef.current) return;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    undoRef.current = [...undoRef.current.slice(-(MAX_HISTORY - 1)), strokesRef.current];
    redoRef.current = [];
    const nextStrokes = [...strokesRef.current, finished].slice(-MAX_STROKES);
    strokesRef.current = nextStrokes;
    syncHistoryMeta();
    redraw();
    persistSnapshot(nextStrokes);
  };

  const handleCanvasContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (toolRef.current !== 'pan') return;
    e.preventDefault();
    clearLongPress();
    openAddNoteMenu(e.clientX, e.clientY);
  };

  const handleZoomDelta = (delta: number) => {
    const nextCam: CamState = {
      ...camRef.current,
      zoom: clampZoom(camRef.current.zoom + delta),
    };
    camRef.current = nextCam;
    setCam(nextCam);
    persistSnapshot(undefined, undefined, nextCam);
  };

  const handleResetView = () => {
    const nextCam: CamState = { x: 0, y: 0, zoom: 1 };
    camRef.current = nextCam;
    setCam(nextCam);
    persistSnapshot(undefined, undefined, nextCam);
  };

  const computeContentBounds = (): { minX: number; minY: number; maxX: number; maxY: number } | null => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const expand = (x: number, y: number) => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };
    for (const s of strokesRef.current) {
      if (s.erase) continue;
      for (const p of s.points) {
        expand(p.x - s.width, p.y - s.width);
        expand(p.x + s.width, p.y + s.width);
      }
    }
    for (const n of notesRef.current) {
      expand(n.x, n.y);
      expand(n.x + (n.width ?? DEFAULT_NOTE_W), n.y + (n.height ?? DEFAULT_NOTE_H));
    }
    for (const l of labelsRef.current) {
      expand(l.x, l.y);
      expand(l.x + Math.max(80, l.text.length * l.fontSize * 0.6), l.y + l.fontSize * 1.5);
    }
    if (!Number.isFinite(minX)) return null;
    return { minX, minY, maxX, maxY };
  };

  const handleFitToView = () => {
    const bounds = computeContentBounds();
    const container = containerRef.current;
    if (!bounds || !container) {
      handleResetView();
      return;
    }
    const rect = container.getBoundingClientRect();
    const pad = 64;
    const bw = Math.max(80, bounds.maxX - bounds.minX);
    const bh = Math.max(80, bounds.maxY - bounds.minY);
    const zoom = clampZoom(Math.min((rect.width - pad) / bw, (rect.height - pad) / bh));
    const cx = -(bounds.minX + bounds.maxX) / 2;
    const cy = -(bounds.minY + bounds.maxY) / 2;
    const nextCam: CamState = { x: cx, y: cy, zoom };
    camRef.current = nextCam;
    setCam(nextCam);
    persistSnapshot(undefined, undefined, nextCam);
  };

  const handleExportPng = () => {
    const bounds = computeContentBounds() ?? { minX: -400, minY: -250, maxX: 400, maxY: 250 };
    const pad = 48;
    const width = Math.min(4096, Math.max(400, Math.ceil(bounds.maxX - bounds.minX + pad * 2)));
    const height = Math.min(4096, Math.max(300, Math.ceil(bounds.maxY - bounds.minY + pad * 2)));
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const ctx = off.getContext('2d');
    if (!ctx) return;

    const cs = containerRef.current ? getComputedStyle(containerRef.current) : null;
    const bgHex = cs?.backgroundColor || '#141216';
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, width, height);

    if (bgModeRef.current === 'dots') {
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      for (let x = 18; x < width; x += 36) {
        for (let y = 18; y < height; y += 36) {
          ctx.beginPath();
          ctx.arc(x, y, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (bgModeRef.current === 'grid') {
      ctx.strokeStyle = 'rgba(255,255,255,0.09)';
      ctx.lineWidth = 1;
      for (let x = 0; x < width; x += 36) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (let y = 0; y < height; y += 36) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
    }

    const offsetX = pad - bounds.minX;
    const offsetY = pad - bounds.minY;
    ctx.save();
    ctx.translate(offsetX, offsetY);
    for (const s of strokesRef.current) {
      if (s.erase) continue;
      drawStrokeOnContext(ctx, s);
    }
    for (const l of labelsRef.current) {
      if (!l.text.trim()) continue;
      ctx.fillStyle = l.color;
      ctx.font = `600 ${l.fontSize}px system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      l.text.split('\n').forEach((line, idx) => {
        ctx.fillText(line, l.x, l.y + idx * l.fontSize * 1.25);
      });
    }
    for (const n of notesRef.current) {
      const nw = n.width ?? DEFAULT_NOTE_W;
      const nh = n.height ?? DEFAULT_NOTE_H;
      ctx.fillStyle = n.color;
      ctx.fillRect(n.x, n.y, nw, nh);
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(n.x, n.y, nw, nh);
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(n.x, n.y, nw, 22);
      ctx.fillStyle = '#18181b';
      ctx.font = '12px system-ui, sans-serif';
      ctx.textBaseline = 'top';
      const words = (n.text || '').split(/\s+/);
      let line = '';
      let ly = n.y + 30;
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > nw - 16 && line) {
          ctx.fillText(line, n.x + 8, ly);
          line = word;
          ly += 16;
          if (ly > n.y + nh - 16) break;
        } else {
          line = test;
        }
      }
      if (line && ly <= n.y + nh - 12) ctx.fillText(line, n.x + 8, ly);
    }
    ctx.restore();

    const url = off.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `stable-scratchpad-${new Date().toISOString().slice(0, 10)}.png`;
    a.click();
    setSkewerOpen(false);
    onNotify?.('Exported scratchpad PNG');
  };

  const handleExportJson = () => {
    const payload = {
      format: 'stable-scratchpad',
      version: '0.1.1-alpha',
      exportedAt: new Date().toISOString(),
      bgMode: bgModeRef.current,
      cam: camRef.current,
      strokes: strokesRef.current,
      notes: notesRef.current,
      labels: labelsRef.current,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stable-scratchpad-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setSkewerOpen(false);
    onNotify?.('Exported scratchpad JSON');
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.strokes)) {
        onNotify?.('Invalid scratchpad JSON file');
        return;
      }
      const nextStrokes = parsed.strokes.map(sanitizeStroke).filter((x): x is Stroke => Boolean(x)).slice(-MAX_STROKES);
      const nextNotes = Array.isArray(parsed.notes)
        ? parsed.notes.map(sanitizeNote).filter((x): x is NoteItem => Boolean(x)).slice(-MAX_NOTES)
        : [];
      const nextLabels = Array.isArray(parsed.labels)
        ? parsed.labels.map(sanitizeLabel).filter((x): x is TextLabelItem => Boolean(x)).slice(-MAX_LABELS)
        : [];
      const nextBg = normalizeBgMode(parsed.bgMode);
      const camObj = parsed.cam && typeof parsed.cam === 'object' ? (parsed.cam as Record<string, unknown>) : null;
      const nextCam: CamState = {
        x: camObj && typeof camObj.x === 'number' && Number.isFinite(camObj.x) ? camObj.x : 0,
        y: camObj && typeof camObj.y === 'number' && Number.isFinite(camObj.y) ? camObj.y : 0,
        zoom: clampZoom(camObj && typeof camObj.zoom === 'number' ? camObj.zoom : 1),
      };

      undoRef.current = [...undoRef.current.slice(-(MAX_HISTORY - 1)), strokesRef.current];
      redoRef.current = [];
      syncHistoryMeta();

      strokesRef.current = nextStrokes;
      notesRef.current = nextNotes;
      labelsRef.current = nextLabels;
      bgModeRef.current = nextBg;
      camRef.current = nextCam;
      setNotes(nextNotes);
      setLabels(nextLabels);
      setBgMode(nextBg);
      setCam(nextCam);
      persistSnapshot(nextStrokes, nextNotes, nextCam, activeSessionIdRef.current, nextLabels, nextBg);
      redraw();
      setSkewerOpen(false);
      onNotify?.('Imported scratchpad JSON');
    } catch {
      onNotify?.('Failed to parse scratchpad JSON');
    }
  };

  const handleClear = () => {
    if (strokesRef.current.length > 0) {
      undoRef.current = [...undoRef.current.slice(-(MAX_HISTORY - 1)), strokesRef.current];
      redoRef.current = [];
      syncHistoryMeta();
    }
    strokesRef.current = [];
    notesRef.current = [];
    labelsRef.current = [];
    setNotes([]);
    setLabels([]);
    const nextCam: CamState = { x: 0, y: 0, zoom: 1 };
    camRef.current = nextCam;
    setCam(nextCam);
    setActiveSessionId(undefined);
    activeSessionIdRef.current = undefined;
    persistSnapshot([], [], nextCam, null, [], bgModeRef.current);
    redraw();
    setSkewerOpen(false);
    onNotify?.('Scratchpad cleared');
  };

  const handleToolClick = (id: ToolId) => {
    if (tool === id) {
      setOptionsOpen((v) => !v);
      return;
    }
    setTool(id);
    setContextMenu(null);
    setSkewerOpen(false);
    if (id === 'shape' || id === 'text') setOptionsOpen(true);
  };

  const handleSaveSession = () => {
    const trimmed = sessionNameDraft.trim();
    if (!trimmed) return;
    const now = Date.now();
    const id = `wb-${now}-${Math.random().toString(36).slice(2, 6)}`;
    const entry: SavedWhiteboardSession = {
      id,
      name: trimmed,
      includeNotes: includeNotesDraft,
      strokes: strokesRef.current.slice(-MAX_STROKES),
      notes: includeNotesDraft ? notesRef.current.slice(-MAX_NOTES) : [],
      labels: labelsRef.current.slice(-MAX_LABELS),
      bgMode: bgModeRef.current,
      camX: camRef.current.x,
      camY: camRef.current.y,
      zoom: camRef.current.zoom,
      updatedAt: now,
    };
    const next = [entry, ...sessionsRef.current].slice(0, MAX_SESSIONS);
    sessionsRef.current = next;
    setSessions(next);
    saveSessions(next);
    setActiveSessionId(id);
    activeSessionIdRef.current = id;
    persistSnapshot(undefined, undefined, undefined, id);
    setSessionNameDraft('');
    onNotify?.(`Saved session "${trimmed}"`);
  };

  const handleLoadSession = (target: SavedWhiteboardSession) => {
    const currentStrokes = strokesRef.current;
    const currentNotes = notesRef.current;
    const currentLabels = labelsRef.current;
    const currentCam = camRef.current;
    const currentId = activeSessionIdRef.current;
    const now = Date.now();

    let nextSessions = [...sessionsRef.current];

    if (currentId && currentId !== target.id) {
      const idx = nextSessions.findIndex((s) => s.id === currentId);
      if (idx >= 0) {
        const existing = nextSessions[idx];
        nextSessions[idx] = {
          ...existing,
          strokes: currentStrokes.slice(-MAX_STROKES),
          notes: existing.includeNotes ? currentNotes.slice(-MAX_NOTES) : existing.notes,
          labels: currentLabels.slice(-MAX_LABELS),
          bgMode: bgModeRef.current,
          camX: currentCam.x,
          camY: currentCam.y,
          zoom: currentCam.zoom,
          updatedAt: now,
        };
      }
    } else if (!currentId && (currentStrokes.length > 0 || currentNotes.length > 0 || currentLabels.length > 0)) {
      const autoIdx = nextSessions.findIndex((s) => s.isAutosave);
      const autoEntry: SavedWhiteboardSession = {
        id: autoIdx >= 0 ? nextSessions[autoIdx].id : `wb-auto-${now}`,
        name: 'Autosaved',
        includeNotes: true,
        strokes: currentStrokes.slice(-MAX_STROKES),
        notes: currentNotes.slice(-MAX_NOTES),
        labels: currentLabels.slice(-MAX_LABELS),
        bgMode: bgModeRef.current,
        camX: currentCam.x,
        camY: currentCam.y,
        zoom: currentCam.zoom,
        updatedAt: now,
        isAutosave: true,
      };
      if (autoIdx >= 0) {
        nextSessions[autoIdx] = autoEntry;
      } else {
        nextSessions = [autoEntry, ...nextSessions].slice(0, MAX_SESSIONS);
      }
    }

    sessionsRef.current = nextSessions;
    setSessions(nextSessions);
    saveSessions(nextSessions);

    undoRef.current = [];
    redoRef.current = [];
    syncHistoryMeta();

    const loadedStrokes = target.strokes.slice(-MAX_STROKES);
    const loadedNotes = target.includeNotes ? target.notes.slice(-MAX_NOTES) : [];
    const loadedLabels = Array.isArray(target.labels) ? target.labels.slice(-MAX_LABELS) : [];
    const loadedBg = normalizeBgMode(target.bgMode);
    const loadedCam: CamState = { x: target.camX, y: target.camY, zoom: clampZoom(target.zoom) };

    strokesRef.current = loadedStrokes;
    notesRef.current = loadedNotes;
    labelsRef.current = loadedLabels;
    bgModeRef.current = loadedBg;
    camRef.current = loadedCam;
    setNotes(loadedNotes);
    setLabels(loadedLabels);
    setBgMode(loadedBg);
    setCam(loadedCam);
    setActiveSessionId(target.id);
    activeSessionIdRef.current = target.id;
    persistSnapshot(loadedStrokes, loadedNotes, loadedCam, target.id, loadedLabels, loadedBg);
    redraw();
    setSkewerOpen(false);
    onNotify?.(`Loaded "${target.name}"`);
  };

  const handleDeleteSession = (sessionId: string) => {
    const next = sessionsRef.current.filter((s) => s.id !== sessionId);
    sessionsRef.current = next;
    setSessions(next);
    saveSessions(next);
    if (activeSessionIdRef.current === sessionId) {
      setActiveSessionId(undefined);
      activeSessionIdRef.current = undefined;
      persistSnapshot(undefined, undefined, undefined, null);
    }
  };

  const gridStep = Math.max(12, 36 * cam.zoom);
  const gridOffsetX = ((cam.x * cam.zoom) % gridStep + gridStep) % gridStep;
  const gridOffsetY = ((cam.y * cam.zoom) % gridStep + gridStep) % gridStep;

  const canvasBgStyle: React.CSSProperties =
    bgMode === 'grid'
      ? {
          backgroundImage:
            'linear-gradient(to right, color-mix(in srgb, var(--text-primary) 9%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--text-primary) 9%, transparent) 1px, transparent 1px)',
          backgroundSize: `${gridStep}px ${gridStep}px`,
          backgroundPosition: `${gridOffsetX}px ${gridOffsetY}px`,
        }
      : bgMode === 'dots'
      ? {
          backgroundImage:
            'radial-gradient(color-mix(in srgb, var(--text-primary) 16%, transparent) 1px, transparent 1px)',
          backgroundSize: `${gridStep}px ${gridStep}px`,
          backgroundPosition: `${gridOffsetX}px ${gridOffsetY}px`,
        }
      : {};

  const toolItems: ReadonlyArray<{ id: ToolId; label: string; Icon: React.FC<{ className?: string }> }> = [
    { id: 'pen', label: 'Pen', Icon: Pen },
    { id: 'eraser', label: 'Erase', Icon: Eraser },
    { id: 'shape', label: 'Shape', Icon: Shapes },
    { id: 'text', label: 'Text', Icon: Type },
    { id: 'pan', label: 'Pan', Icon: Hand },
  ];

  const activeSessionName = activeSessionId
    ? sessions.find((s) => s.id === activeSessionId)?.name
    : undefined;

  return (
    <div
      className="space-y-2"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
          const target = e.target as HTMLElement | null;
          if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
        }
      }}
    >
      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportJson(f);
          e.currentTarget.value = '';
        }}
      />

      {/* Compact Toolbar: ( Skewer ⋮ ) | ( Pen ) | ( Erase ) | ( Shape ) | ( Text ) | ( Pan ) */}
      <div className="relative rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            <button
              ref={skewerBtnRef}
              type="button"
              aria-label="Scratchpad menu and sessions"
              aria-haspopup="menu"
              aria-expanded={skewerOpen}
              onClick={() => setSkewerOpen((v) => !v)}
              className={`inline-flex items-center justify-center min-w-[38px] min-h-[38px] sm:min-w-[34px] sm:min-h-[34px] rounded-lg transition-colors shrink-0 ${
                skewerOpen
                  ? 'bg-[var(--bg-active)] text-[var(--accent)] border border-[var(--accent)]/60'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            <PortalMenu
              open={skewerOpen}
              anchorEl={skewerBtnRef.current}
              onClose={() => setSkewerOpen(false)}
              align="start"
              ariaLabel="Scratchpad session manager"
              className="w-[min(330px,calc(100vw-1.5rem))] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 shadow-2xl space-y-3"
            >
              {/* Save Session */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Save Session
                  </span>
                  {activeSessionName && (
                    <span className="text-[10px] text-[var(--text-muted)] truncate max-w-[140px]">
                      Active: {activeSessionName}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={sessionNameDraft}
                    placeholder="Session name..."
                    onChange={(e) => setSessionNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveSession();
                    }}
                    className="flex-1 min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    disabled={!sessionNameDraft.trim()}
                    onClick={handleSaveSession}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40 shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5">
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    Include Sticky Notes
                  </span>
                  <SegmentedToggle
                    size="sm"
                    ariaLabel="Include sticky notes in saved session"
                    checked={includeNotesDraft}
                    onChange={setIncludeNotesDraft}
                  />
                </div>
              </div>

              {/* Saved Sessions List */}
              <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Saved Sessions ({sessions.length})
                </div>
                {sessions.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-muted)] py-1">
                    No saved sessions yet. Switching auto-saves your active canvas.
                  </p>
                ) : (
                  <div className="max-h-40 overflow-y-auto space-y-1 pr-0.5">
                    {sessions.map((s) => {
                      const isCurrent = s.id === activeSessionId;
                      return (
                        <div
                          key={s.id}
                          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 transition-colors ${
                            isCurrent
                              ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleLoadSession(s)}
                            className="flex-1 min-w-0 text-left"
                          >
                            <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                              {s.name}
                            </div>
                            <div className="text-[10px] text-[var(--text-muted)] truncate">
                              {s.strokes.length} strokes ·{' '}
                              {s.includeNotes ? `${s.notes.length} notes` : 'no notes'} ·{' '}
                              {formatSessionTime(s.updatedAt)}
                            </div>
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete session ${s.name}`}
                            onClick={() => handleDeleteSession(s.id)}
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)] shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Background switcher */}
              <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    Canvas Background
                  </span>
                  <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
                    {BG_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={bgMode === opt.id}
                        onClick={() => {
                          bgModeRef.current = opt.id;
                          setBgMode(opt.id);
                          persistSnapshot(undefined, undefined, undefined, undefined, undefined, opt.id);
                        }}
                        className={`rounded-md px-2 py-1 text-[10px] font-medium transition-colors ${
                          bgMode === opt.id
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Export / Import */}
              <div className="grid grid-cols-3 gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                <button
                  type="button"
                  onClick={handleExportPng}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  PNG
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  <Download className="w-3.5 h-3.5" />
                  JSON
                </button>
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import
                </button>
              </div>

              {/* Quick Actions */}
              <div className="border-t border-[var(--border-subtle)] pt-2 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleFitToView}
                    aria-label="Fit content to view"
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    Fit
                  </button>
                  <button
                    type="button"
                    onClick={handleResetView}
                    aria-label="Reset view"
                    className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label="Clear scratchpad"
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              </div>
            </PortalMenu>

            <div className="h-5 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" aria-hidden="true" />

            {toolItems.map(({ id, label, Icon }) => {
              const selected = tool === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={selected ? `${label} options` : label}
                  aria-pressed={selected}
                  aria-expanded={selected ? optionsOpen : undefined}
                  onClick={() => handleToolClick(id)}
                  className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[34px] rounded-lg text-xs font-medium transition-colors shrink-0 ${
                    selected
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)] px-2.5'
                      : 'border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)] min-w-[38px] sm:min-w-[34px]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {selected && (
                    <>
                      <span>{label}</span>
                      <ChevronRight
                        className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                          optionsOpen ? 'rotate-90' : ''
                        }`}
                      />
                    </>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={!historyMeta.canUndo}
              aria-label="Undo"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)] disabled:opacity-30"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={!historyMeta.canRedo}
              aria-label="Redo"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)] disabled:opacity-30"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Expandable Active Tool Options Strip */}
        {optionsOpen && (
          <div className="border-t border-[var(--border-subtle)] px-3 py-2 bg-[var(--bg-input)]/70 rounded-b-xl">
            {(tool === 'pen' || tool === 'shape') && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
                {tool === 'shape' && (
                  <div className="flex items-center gap-1">
                    {SHAPE_OPTIONS.map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={shapeKind === id}
                        onClick={() => setShapeKind(id)}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                          shapeKind === id
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon className="w-3 h-3" />
                        {label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)] mr-0.5">
                    Color
                  </span>
                  {INK_COLORS.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      aria-label={`Ink ${swatch}`}
                      onClick={() => setColor(swatch)}
                      style={{ backgroundColor: swatch }}
                      className={`w-5 h-5 rounded-full border-2 transition-transform ${
                        color === swatch ? 'border-[var(--accent)] scale-110' : 'border-[var(--border-strong)]'
                      }`}
                    />
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Size
                  </span>
                  <input
                    type="range"
                    min={2}
                    max={24}
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    aria-label="Brush size"
                    className="w-24 accent-[var(--accent)]"
                  />
                  <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)] w-7">
                    {brushSize}px
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)] mr-1">
                    Stroke
                  </span>
                  {STROKE_STYLES.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      aria-pressed={strokeStyle === st.id}
                      onClick={() => setStrokeStyle(st.id)}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                        strokeStyle === st.id
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {tool === 'text' && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Color
                  </span>
                  {INK_COLORS.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      aria-label={`Text ${swatch}`}
                      onClick={() => setColor(swatch)}
                      style={{ backgroundColor: swatch }}
                      className={`w-5 h-5 rounded-full border-2 ${
                        color === swatch ? 'border-[var(--accent)] scale-110' : 'border-[var(--border-strong)]'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Font Size
                  </span>
                  <input
                    type="range"
                    min={12}
                    max={40}
                    value={textSize}
                    onChange={(e) => setTextSize(Number(e.target.value))}
                    aria-label="Text label size"
                    className="w-28 accent-[var(--accent)]"
                  />
                  <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)] w-8">
                    {textSize}px
                  </span>
                </div>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Click anywhere on the canvas to place a label.
                </span>
              </div>
            )}

            {tool === 'eraser' && (
              <div className="flex items-center gap-2.5">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Eraser Size
                </span>
                <input
                  type="range"
                  min={8}
                  max={64}
                  value={eraserSize}
                  onChange={(e) => setEraserSize(Number(e.target.value))}
                  aria-label="Eraser size"
                  className="w-36 accent-[var(--accent)]"
                />
                <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)] w-9">
                  {eraserSize}px
                </span>
              </div>
            )}

            {tool === 'pan' && (
              <p className="text-[11px] text-[var(--text-muted)]">
                Drag to pan or pinch/wheel to zoom. Right-click or hold anywhere to add a sticky note or text label.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Infinite Canvas */}
      <div
        ref={containerRef}
        aria-busy={!hydrated}
        className={`relative h-[62vh] min-h-[380px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-input)] overflow-hidden select-none touch-none ${
          hydrated ? '' : 'pointer-events-none opacity-80'
        }`}
        style={canvasBgStyle}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handleCanvasDown}
          onPointerMove={handleCanvasMove}
          onPointerUp={handleCanvasUp}
          onPointerCancel={handleCanvasUp}
          onContextMenu={handleCanvasContextMenu}
          className={`absolute inset-0 touch-none ${
            tool === 'pan'
              ? 'cursor-grab active:cursor-grabbing'
              : tool === 'text'
              ? 'cursor-text'
              : 'cursor-crosshair'
          }`}
        />

        {/* Contextual Add Note / Add Label popup */}
        {contextMenu && (
          <div
            data-scratchpad-ctx="true"
            style={{ left: contextMenu.screenX, top: contextMenu.screenY }}
            className="absolute z-30 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-xl flex flex-col gap-0.5"
          >
            <button
              type="button"
              onClick={() => handleAddNoteAt(contextMenu.worldX, contextMenu.worldY)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
            >
              <StickyNote className="w-3.5 h-3.5 text-amber-400" />
              Add Note
            </button>
            <button
              type="button"
              onClick={() => handleAddLabelAt(contextMenu.worldX, contextMenu.worldY)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
            >
              <Type className="w-3.5 h-3.5 text-[var(--accent)]" />
              Add Label
            </button>
          </div>
        )}

        {/* World-anchored Notes & Text Labels */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            transform: `translate(calc(50% + ${cam.x * cam.zoom}px), calc(50% + ${cam.y * cam.zoom}px)) scale(${cam.zoom})`,
            transformOrigin: '0 0',
          }}
        >
          {labels.map((lbl) => (
            <div
              key={lbl.id}
              style={{ left: lbl.x, top: lbl.y }}
              className="pointer-events-auto absolute group"
            >
              <div className="flex items-start gap-1">
                <span
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    clearLongPress();
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                    draggingLabelRef.current = {
                      id: lbl.id,
                      pointerId: e.pointerId,
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: lbl.x,
                      origY: lbl.y,
                    };
                  }}
                  onPointerMove={(e) => {
                    const d = draggingLabelRef.current;
                    if (!d || d.id !== lbl.id || d.pointerId !== e.pointerId) return;
                    e.stopPropagation();
                    const dx = (e.clientX - d.startX) / camRef.current.zoom;
                    const dy = (e.clientY - d.startY) / camRef.current.zoom;
                    setLabels((prev) => {
                      const next = prev.map((item) =>
                        item.id === d.id ? { ...item, x: d.origX + dx, y: d.origY + dy } : item
                      );
                      labelsRef.current = next;
                      return next;
                    });
                  }}
                  onPointerUp={(e) => {
                    const d = draggingLabelRef.current;
                    if (!d || d.id !== lbl.id || d.pointerId !== e.pointerId) return;
                    draggingLabelRef.current = null;
                    persistSnapshot(undefined, undefined, undefined, undefined, labelsRef.current);
                  }}
                  title="Drag label"
                  className="mt-1 px-1 py-0.5 rounded text-[10px] text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:bg-[var(--bg-surface)] cursor-move select-none"
                >
                  ⋮
                </span>
                <input
                  type="text"
                  value={lbl.text}
                  autoFocus={!lbl.text}
                  placeholder="Label..."
                  onChange={(e) => {
                    const val = e.target.value;
                    const next = labelsRef.current.map((item) =>
                      item.id === lbl.id ? { ...item, text: val } : item
                    );
                    labelsRef.current = next;
                    setLabels(next);
                    schedulePersist();
                  }}
                  style={{
                    color: lbl.color,
                    fontSize: lbl.fontSize,
                    width: `${Math.max(8, lbl.text.length + 2)}ch`,
                  }}
                  className="bg-transparent font-semibold leading-tight focus:outline-none focus:ring-1 focus:ring-[var(--accent)]/60 rounded px-1"
                />
                <button
                  type="button"
                  aria-label="Remove label"
                  onClick={() => {
                    const next = labelsRef.current.filter((item) => item.id !== lbl.id);
                    labelsRef.current = next;
                    setLabels(next);
                    persistSnapshot(undefined, undefined, undefined, undefined, next);
                  }}
                  className="mt-1 p-0.5 rounded text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:bg-[var(--bg-surface)] hover:text-[var(--danger)]"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))}

          {notes.map((note) => {
            const nw = note.width ?? DEFAULT_NOTE_W;
            const nh = note.height ?? DEFAULT_NOTE_H;
            return (
              <div
                key={note.id}
                style={{
                  left: note.x,
                  top: note.y,
                  width: nw,
                  height: nh,
                  backgroundColor: note.color,
                }}
                className="pointer-events-auto absolute flex flex-col rounded-lg shadow-lg border border-black/15 text-neutral-900 overflow-hidden"
              >
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    clearLongPress();
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                    draggingNoteRef.current = {
                      id: note.id,
                      pointerId: e.pointerId,
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: note.x,
                      origY: note.y,
                    };
                  }}
                  onPointerMove={(e) => {
                    const d = draggingNoteRef.current;
                    if (!d || d.id !== note.id || d.pointerId !== e.pointerId) return;
                    e.stopPropagation();
                    const dx = (e.clientX - d.startX) / camRef.current.zoom;
                    const dy = (e.clientY - d.startY) / camRef.current.zoom;
                    setNotes((prev) => {
                      const next = prev.map((n) =>
                        n.id === d.id ? { ...n, x: d.origX + dx, y: d.origY + dy } : n
                      );
                      notesRef.current = next;
                      return next;
                    });
                  }}
                  onPointerUp={(e) => {
                    const d = draggingNoteRef.current;
                    if (!d || d.id !== note.id || d.pointerId !== e.pointerId) return;
                    e.stopPropagation();
                    draggingNoteRef.current = null;
                    persistSnapshot(undefined, notesRef.current);
                  }}
                  onPointerCancel={(e) => {
                    const d = draggingNoteRef.current;
                    if (!d || d.id !== note.id || d.pointerId !== e.pointerId) return;
                    draggingNoteRef.current = null;
                    persistSnapshot(undefined, notesRef.current);
                  }}
                  className="flex items-center justify-between gap-1 px-2 py-1 bg-black/10 cursor-move touch-none shrink-0"
                >
                  <div className="flex items-center gap-1">
                    {NOTE_COLORS.map((nc) => (
                      <button
                        key={nc}
                        type="button"
                        aria-label={`Set note color ${nc}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => {
                          const next = notesRef.current.map((n) =>
                            n.id === note.id ? { ...n, color: nc } : n
                          );
                          notesRef.current = next;
                          setNotes(next);
                          persistSnapshot(undefined, next);
                        }}
                        style={{ backgroundColor: nc }}
                        className={`w-3 h-3 rounded-full border ${
                          note.color === nc ? 'border-black/75 scale-110' : 'border-black/25'
                        }`}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      const next = notesRef.current.filter((n) => n.id !== note.id);
                      notesRef.current = next;
                      setNotes(next);
                      persistSnapshot(undefined, next);
                    }}
                    aria-label="Remove note"
                    className="p-0.5 hover:bg-black/15 rounded"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <textarea
                  value={note.text}
                  placeholder="Jot lore idea..."
                  onChange={(e) => {
                    const val = e.target.value;
                    const next = notesRef.current.map((n) =>
                      n.id === note.id ? { ...n, text: val } : n
                    );
                    notesRef.current = next;
                    setNotes(next);
                    schedulePersist();
                  }}
                  className="w-full flex-1 bg-transparent p-2 text-xs leading-snug resize-none focus:outline-none placeholder:text-black/40"
                />
                {/* Corner Resize Handle */}
                <div
                  role="presentation"
                  aria-label="Resize note"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    clearLongPress();
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                    resizingNoteRef.current = {
                      id: note.id,
                      pointerId: e.pointerId,
                      startX: e.clientX,
                      startY: e.clientY,
                      origW: nw,
                      origH: nh,
                    };
                  }}
                  onPointerMove={(e) => {
                    const r = resizingNoteRef.current;
                    if (!r || r.id !== note.id || r.pointerId !== e.pointerId) return;
                    e.stopPropagation();
                    const dw = (e.clientX - r.startX) / camRef.current.zoom;
                    const dh = (e.clientY - r.startY) / camRef.current.zoom;
                    setNotes((prev) => {
                      const next = prev.map((n) =>
                        n.id === r.id
                          ? {
                              ...n,
                              width: clampDim(r.origW + dw, MIN_NOTE_W, MAX_NOTE_W),
                              height: clampDim(r.origH + dh, MIN_NOTE_H, MAX_NOTE_H),
                            }
                          : n
                      );
                      notesRef.current = next;
                      return next;
                    });
                  }}
                  onPointerUp={(e) => {
                    const r = resizingNoteRef.current;
                    if (!r || r.id !== note.id || r.pointerId !== e.pointerId) return;
                    e.stopPropagation();
                    resizingNoteRef.current = null;
                    persistSnapshot(undefined, notesRef.current);
                  }}
                  className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize touch-none flex items-end justify-end p-0.5 text-black/45"
                >
                  <span className="block w-2 h-2 border-r-2 border-b-2 border-black/40" />
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom-right Zoom & Fit Controls */}
        <div className="pointer-events-auto absolute bottom-3 right-3 z-20 inline-flex items-center gap-0.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/92 backdrop-blur-sm p-1 shadow-lg">
          <button
            type="button"
            onClick={() => handleZoomDelta(-0.2)}
            aria-label="Zoom out"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetView}
            title="Reset zoom to 100%"
            className="font-mono-tabular px-1.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] min-w-[44px] text-center"
          >
            {Math.round(cam.zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => handleZoomDelta(0.2)}
            aria-label="Zoom in"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5" aria-hidden="true" />
          <button
            type="button"
            onClick={handleFitToView}
            aria-label="Fit to view"
            title="Fit to view"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
