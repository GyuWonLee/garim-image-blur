"use client";

import {
  ChangeEvent,
  DragEvent,
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

type Point = { x: number; y: number };
type Selection = { x: number; y: number; width: number; height: number; angle: number };
type BlurRegion = Selection & { id: number; amount: number };
type Notice = { message: string; tone: "success" | "error" } | null;
type EditMode = "blur" | "pan";
type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type HitTarget =
  | { type: "rotate" }
  | { type: "resize"; handle: ResizeHandle }
  | { type: "move" }
  | { type: "outside" };
type Interaction =
  | { type: "draw"; start: Point }
  | { type: "move"; start: Point; origin: Selection }
  | { type: "resize"; origin: Selection; handle: ResizeHandle }
  | { type: "rotate"; center: Point; startAngle: number; initialAngle: number }
  | { type: "pan"; start: Point; origin: Point };

const MAX_IMAGE_EDGE = 3200;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;

function createSelection(start: Point, end: Point): Selection {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
    angle: 0,
  };
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function selectionCenter(selection: Selection): Point {
  return { x: selection.x + selection.width / 2, y: selection.y + selection.height / 2 };
}

function toLocal(point: Point, selection: Selection): Point {
  const center = selectionCenter(selection);
  const radians = (-selection.angle * Math.PI) / 180;
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: dx * Math.cos(radians) - dy * Math.sin(radians),
    y: dx * Math.sin(radians) + dy * Math.cos(radians),
  };
}

function normalizeAngle(angle: number) {
  let normalized = angle % 360;
  if (normalized > 180) normalized -= 360;
  if (normalized < -180) normalized += 360;
  return Math.round(normalized);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function cloneRegions(regions: BlurRegion[]) {
  return regions.map((region) => ({ ...region }));
}

function isPointInsideSelection(point: Point, selection: Selection) {
  const local = toLocal(point, selection);
  return Math.abs(local.x) <= selection.width / 2 && Math.abs(local.y) <= selection.height / 2;
}

export default function Home() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasViewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const sourceRef = useRef<HTMLCanvasElement | null>(null);
  const pendingRef = useRef<Selection | null>(null);
  const blurRegionsRef = useRef<BlurRegion[]>([]);
  const selectedRegionIdRef = useRef<number | null>(null);
  const nextRegionIdRef = useRef(1);
  const interactionRef = useRef<Interaction | null>(null);
  const undoRef = useRef<BlurRegion[][]>([]);
  const redoRef = useRef<BlurRegion[][]>([]);
  const dragDepthRef = useRef(0);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [hasImage, setHasImage] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [editMode, setEditMode] = useState<EditMode>("blur");
  const [blurAmount, setBlurAmount] = useState(18);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [pendingSelection, setPendingSelectionState] = useState<Selection | null>(null);
  const [selectedRegionId, setSelectedRegionId] = useState<number | null>(null);
  const [fileName, setFileName] = useState("");
  const [fileSize, setFileSize] = useState("");
  const [dimensions, setDimensions] = useState("");
  const [historyVersion, setHistoryVersion] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);

  const showNotice = useCallback((message: string, tone: "success" | "error") => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setNotice({ message, tone });
    noticeTimerRef.current = setTimeout(() => setNotice(null), 2600);
  }, []);

  const canvasPoint = useCallback((event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const overlay = overlayRef.current;
    if (!overlay) return { x: 0, y: 0 };
    const bounds = overlay.getBoundingClientRect();
    return {
      x: clamp((event.clientX - bounds.left) * (overlay.width / bounds.width), 0, overlay.width),
      y: clamp((event.clientY - bounds.top) * (overlay.height / bounds.height), 0, overlay.height),
    };
  }, []);

  const overlayUnit = useCallback(() => {
    const overlay = overlayRef.current;
    if (!overlay) return 1;
    const width = overlay.getBoundingClientRect().width;
    return width > 0 ? overlay.width / width : 1;
  }, []);

  const renderComposite = useCallback((regions = blurRegionsRef.current) => {
    const canvas = canvasRef.current;
    const source = sourceRef.current;
    const context = canvas?.getContext("2d", { willReadFrequently: true });
    if (!canvas || !source || !context) return;

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0);

    for (const region of regions) {
      const snapshot = document.createElement("canvas");
      snapshot.width = canvas.width;
      snapshot.height = canvas.height;
      snapshot.getContext("2d")?.drawImage(canvas, 0, 0);

      const center = selectionCenter(region);
      context.save();
      context.translate(center.x, center.y);
      context.rotate((region.angle * Math.PI) / 180);
      context.beginPath();
      context.rect(-region.width / 2, -region.height / 2, region.width, region.height);
      context.clip();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.filter = `blur(${region.amount}px)`;
      context.drawImage(snapshot, 0, 0);
      context.restore();
    }
  }, []);

  const renderOverlay = useCallback(
    (selection: Selection | null, previewBlur = true) => {
      const overlay = overlayRef.current;
      const canvas = canvasRef.current;
      const context = overlay?.getContext("2d");
      if (!overlay || !canvas || !context) return;

      context.clearRect(0, 0, overlay.width, overlay.height);
      if (!selection || selection.width < 1 || selection.height < 1) return;

      const center = selectionCenter(selection);
      const radians = (selection.angle * Math.PI) / 180;
      const unit = overlayUnit();

      if (previewBlur) {
        context.save();
        context.translate(center.x, center.y);
        context.rotate(radians);
        context.beginPath();
        context.rect(-selection.width / 2, -selection.height / 2, selection.width, selection.height);
        context.clip();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.filter = `blur(${blurAmount}px)`;
        context.drawImage(canvas, 0, 0);
        context.restore();
      } else {
        context.save();
        context.translate(center.x, center.y);
        context.rotate(radians);
        context.fillStyle = "rgba(255, 61, 184, 0.14)";
        context.fillRect(-selection.width / 2, -selection.height / 2, selection.width, selection.height);
        context.restore();
      }

      context.save();
      context.translate(center.x, center.y);
      context.rotate(radians);
      context.strokeStyle = "#ff3db8";
      context.lineWidth = Math.max(2 * unit, 2);
      context.setLineDash(previewBlur ? [] : [8 * unit, 5 * unit]);
      context.strokeRect(-selection.width / 2, -selection.height / 2, selection.width, selection.height);

      if (previewBlur) {
        const handle = 6 * unit;
        const rotationGap = 29 * unit;
        const handles = [
          [-selection.width / 2, -selection.height / 2],
          [0, -selection.height / 2],
          [selection.width / 2, -selection.height / 2],
          [selection.width / 2, 0],
          [selection.width / 2, selection.height / 2],
          [0, selection.height / 2],
          [-selection.width / 2, selection.height / 2],
          [-selection.width / 2, 0],
        ];
        context.setLineDash([]);
        context.fillStyle = "#ff3db8";
        context.strokeStyle = "#111211";
        context.lineWidth = 1.5 * unit;
        for (const [x, y] of handles) {
          context.fillRect(x - handle, y - handle, handle * 2, handle * 2);
          context.strokeRect(x - handle, y - handle, handle * 2, handle * 2);
        }
        context.beginPath();
        context.moveTo(0, -selection.height / 2);
        context.lineTo(0, -selection.height / 2 - rotationGap);
        context.strokeStyle = "#ff3db8";
        context.lineWidth = 2 * unit;
        context.stroke();
        context.beginPath();
        context.arc(0, -selection.height / 2 - rotationGap, 7 * unit, 0, Math.PI * 2);
        context.fillStyle = "#ff3db8";
        context.fill();
        context.strokeStyle = "#111211";
        context.stroke();
      }
      context.restore();
    },
    [blurAmount, overlayUnit],
  );

  const setPendingSelection = useCallback(
    (selection: Selection | null) => {
      pendingRef.current = selection;
      setPendingSelectionState(selection);
      renderOverlay(selection, true);
    },
    [renderOverlay],
  );

  const clearSelection = useCallback(() => {
    pendingRef.current = null;
    interactionRef.current = null;
    selectedRegionIdRef.current = null;
    setPendingSelectionState(null);
    setSelectedRegionId(null);
    setIsInteracting(false);
    const overlay = overlayRef.current;
    overlay?.getContext("2d")?.clearRect(0, 0, overlay.width, overlay.height);
  }, []);

  const cancelSelection = useCallback(() => {
    renderComposite();
    clearSelection();
  }, [clearSelection, renderComposite]);

  const loadFile = useCallback(
    (file: File, source: "file" | "clipboard" = "file") => {
      if (!file.type.startsWith("image/")) {
        showNotice("이미지 파일만 열 수 있어요.", "error");
        return;
      }

      const image = new Image();
      const objectUrl = URL.createObjectURL(file);
      image.onload = () => {
        const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
        const width = Math.max(1, Math.round(image.naturalWidth * scale));
        const height = Math.max(1, Math.round(image.naturalHeight * scale));
        const canvas = canvasRef.current;
        const overlay = overlayRef.current;
        if (!canvas || !overlay) return;

        canvas.width = width;
        canvas.height = height;
        overlay.width = width;
        overlay.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return;

        context.clearRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);

        const source = document.createElement("canvas");
        source.width = width;
        source.height = height;
        source.getContext("2d")?.drawImage(canvas, 0, 0);
        sourceRef.current = source;
        blurRegionsRef.current = [];
        selectedRegionIdRef.current = null;
        nextRegionIdRef.current = 1;
        undoRef.current = [];
        redoRef.current = [];
        setHistoryVersion((version) => version + 1);
        setFileName(file.name);
        setFileSize(formatSize(file.size));
        setDimensions(`${image.naturalWidth.toLocaleString()} × ${image.naturalHeight.toLocaleString()}`);
        setZoom(1);
        setPan({ x: 0, y: 0 });
        setEditMode("blur");
        setHasImage(true);
        cancelSelection();
        if (source === "clipboard") showNotice("클립보드 이미지를 편집기에 붙여넣었어요.", "success");
        URL.revokeObjectURL(objectUrl);
      };
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        showNotice("이미지를 불러오지 못했어요.", "error");
      };
      image.src = objectUrl;
    },
    [cancelSelection, showNotice],
  );

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) loadFile(file);
    event.target.value = "";
  };

  const loadClipboardBlob = useCallback(
    (blob: Blob) => {
      const subtype = blob.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
      const file = new File([blob], `clipboard-image-${Date.now()}.${subtype}`, {
        type: blob.type || "image/png",
      });
      loadFile(file, "clipboard");
    },
    [loadFile],
  );

  const pasteFromClipboard = useCallback(async () => {
    try {
      if (!navigator.clipboard?.read) throw new Error("unsupported");
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith("image/"));
        if (!imageType) continue;
        loadClipboardBlob(await item.getType(imageType));
        return;
      }
      showNotice("클립보드에 이미지가 없어요. 이미지를 먼저 복사해 주세요.", "error");
    } catch {
      showNotice("이미지를 복사한 뒤 이 화면에서 Ctrl/⌘ + V를 눌러 주세요.", "error");
    }
  }, [loadClipboardBlob, showNotice]);

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    const file = event.dataTransfer.files?.[0];
    if (file) loadFile(file);
  };

  const applyPendingBlur = useCallback(
    (announce = true) => {
      const selection = pendingRef.current;
      if (!selection || selection.width < 4 || selection.height < 4) return false;

      undoRef.current.push(cloneRegions(blurRegionsRef.current));
      if (undoRef.current.length > 20) undoRef.current.shift();
      redoRef.current = [];

      const selectedId = selectedRegionIdRef.current;
      const region: BlurRegion = {
        ...selection,
        id: selectedId ?? nextRegionIdRef.current++,
        amount: blurAmount,
      };
      const nextRegions = selectedId === null
        ? [...blurRegionsRef.current, region]
        : blurRegionsRef.current.map((current) => current.id === selectedId ? region : current);
      blurRegionsRef.current = nextRegions;
      renderComposite(nextRegions);
      clearSelection();
      setHistoryVersion((version) => version + 1);
      if (announce) showNotice(selectedId === null ? "선택한 영역에 블러를 적용했어요." : "블러 영역의 편집 내용을 반영했어요.", "success");
      return true;
    },
    [blurAmount, clearSelection, renderComposite, showNotice],
  );

  const hitTest = useCallback(
    (point: Point, selection: Selection): HitTarget => {
      const local = toLocal(point, selection);
      const unit = overlayUnit();
      const radius = 15 * unit;
      const rotationY = -selection.height / 2 - 29 * unit;
      if (Math.hypot(local.x, local.y - rotationY) <= radius) return { type: "rotate" };

      const handles: Array<{ handle: ResizeHandle; x: number; y: number }> = [
        { handle: "nw", x: -selection.width / 2, y: -selection.height / 2 },
        { handle: "n", x: 0, y: -selection.height / 2 },
        { handle: "ne", x: selection.width / 2, y: -selection.height / 2 },
        { handle: "e", x: selection.width / 2, y: 0 },
        { handle: "se", x: selection.width / 2, y: selection.height / 2 },
        { handle: "s", x: 0, y: selection.height / 2 },
        { handle: "sw", x: -selection.width / 2, y: selection.height / 2 },
        { handle: "w", x: -selection.width / 2, y: 0 },
      ];
      const resizeHandle = handles.find((handle) => Math.hypot(local.x - handle.x, local.y - handle.y) <= radius);
      if (resizeHandle) return { type: "resize", handle: resizeHandle.handle };
      if (Math.abs(local.x) <= selection.width / 2 && Math.abs(local.y) <= selection.height / 2) return { type: "move" };
      return { type: "outside" };
    },
    [overlayUnit],
  );

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!hasImage || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsInteracting(true);

    if (editMode === "pan") {
      interactionRef.current = {
        type: "pan",
        start: { x: event.clientX, y: event.clientY },
        origin: pan,
      };
      return;
    }

    const point = canvasPoint(event);
    const selection = pendingRef.current;
    if (selection) {
      const hit = hitTest(point, selection);
      if (hit.type === "rotate") {
        const center = selectionCenter(selection);
        interactionRef.current = {
          type: "rotate",
          center,
          startAngle: Math.atan2(point.y - center.y, point.x - center.x),
          initialAngle: selection.angle,
        };
        return;
      }
      if (hit.type === "resize") {
        interactionRef.current = { type: "resize", origin: { ...selection }, handle: hit.handle };
        return;
      }
      if (hit.type === "move") {
        interactionRef.current = { type: "move", start: point, origin: { ...selection } };
        return;
      }
      if (hit.type === "outside") {
        applyPendingBlur(true);
        setIsInteracting(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        return;
      }
    }

    const appliedRegion = [...blurRegionsRef.current]
      .reverse()
      .find((region) => isPointInsideSelection(point, region));
    if (appliedRegion) {
      selectedRegionIdRef.current = appliedRegion.id;
      setSelectedRegionId(appliedRegion.id);
      setBlurAmount(appliedRegion.amount);
      renderComposite(blurRegionsRef.current.filter((region) => region.id !== appliedRegion.id));
      setPendingSelection(appliedRegion);
      interactionRef.current = { type: "move", start: point, origin: { ...appliedRegion } };
      return;
    }

    pendingRef.current = null;
    selectedRegionIdRef.current = null;
    setSelectedRegionId(null);
    setPendingSelectionState(null);
    interactionRef.current = { type: "draw", start: point };
    renderOverlay({ x: point.x, y: point.y, width: 0, height: 0, angle: 0 }, false);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const interaction = interactionRef.current;
    if (!interaction) return;

    if (interaction.type === "pan") {
      setPan({
        x: interaction.origin.x + event.clientX - interaction.start.x,
        y: interaction.origin.y + event.clientY - interaction.start.y,
      });
      return;
    }

    const point = canvasPoint(event);
    if (interaction.type === "draw") {
      renderOverlay(createSelection(interaction.start, point), false);
      return;
    }

    if (interaction.type === "move") {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dx = point.x - interaction.start.x;
      const dy = point.y - interaction.start.y;
      const center = selectionCenter(interaction.origin);
      const nextCenter = {
        x: clamp(center.x + dx, 0, canvas.width),
        y: clamp(center.y + dy, 0, canvas.height),
      };
      setPendingSelection({
        ...interaction.origin,
        x: nextCenter.x - interaction.origin.width / 2,
        y: nextCenter.y - interaction.origin.height / 2,
      });
      return;
    }

    if (interaction.type === "resize") {
      const originCenter = selectionCenter(interaction.origin);
      const local = toLocal(point, interaction.origin);
      const unit = overlayUnit();
      const minimum = 24 * unit;
      const horizontal = interaction.handle.includes("e") ? 1 : interaction.handle.includes("w") ? -1 : 0;
      const vertical = interaction.handle.includes("s") ? 1 : interaction.handle.includes("n") ? -1 : 0;
      const anchor = {
        x: horizontal === 0 ? 0 : (-horizontal * interaction.origin.width) / 2,
        y: vertical === 0 ? 0 : (-vertical * interaction.origin.height) / 2,
      };
      const dragged = {
        x:
          horizontal === 0
            ? 0
            : horizontal > 0
              ? Math.max(local.x, anchor.x + minimum)
              : Math.min(local.x, anchor.x - minimum),
        y:
          vertical === 0
            ? 0
            : vertical > 0
              ? Math.max(local.y, anchor.y + minimum)
              : Math.min(local.y, anchor.y - minimum),
      };
      const width = horizontal === 0 ? interaction.origin.width : Math.abs(dragged.x - anchor.x);
      const height = vertical === 0 ? interaction.origin.height : Math.abs(dragged.y - anchor.y);
      const localCenter = {
        x: horizontal === 0 ? 0 : (dragged.x + anchor.x) / 2,
        y: vertical === 0 ? 0 : (dragged.y + anchor.y) / 2,
      };
      const radians = (interaction.origin.angle * Math.PI) / 180;
      const center = {
        x: originCenter.x + localCenter.x * Math.cos(radians) - localCenter.y * Math.sin(radians),
        y: originCenter.y + localCenter.x * Math.sin(radians) + localCenter.y * Math.cos(radians),
      };
      setPendingSelection({
        ...interaction.origin,
        x: center.x - width / 2,
        y: center.y - height / 2,
        width,
        height,
      });
      return;
    }

    const pointerAngle = Math.atan2(point.y - interaction.center.y, point.x - interaction.center.x);
    const angleDelta = ((pointerAngle - interaction.startAngle) * 180) / Math.PI;
    const selection = pendingRef.current;
    if (selection) setPendingSelection({ ...selection, angle: normalizeAngle(interaction.initialAngle + angleDelta) });
  };

  const finishInteraction = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const interaction = interactionRef.current;
    if (!interaction) return;

    if (interaction.type === "draw") {
      const selection = createSelection(interaction.start, canvasPoint(event));
      const minimum = 12 * overlayUnit();
      if (selection.width >= minimum && selection.height >= minimum) setPendingSelection(selection);
      else cancelSelection();
    }

    interactionRef.current = null;
    setIsInteracting(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const updateSelectionAngle = useCallback(
    (angle: number) => {
      const selection = pendingRef.current;
      if (selection) setPendingSelection({ ...selection, angle: normalizeAngle(angle) });
    },
    [setPendingSelection],
  );

  const nudgeActiveTarget = useCallback(
    (dx: number, dy: number) => {
      if (editMode === "pan") {
        setPan((current) => ({ x: current.x + dx, y: current.y + dy }));
        return true;
      }

      const selection = pendingRef.current;
      const canvas = canvasRef.current;
      if (!selection || !canvas) return false;
      const center = selectionCenter(selection);
      const unit = overlayUnit();
      const nextCenter = {
        x: clamp(center.x + dx * unit, 0, canvas.width),
        y: clamp(center.y + dy * unit, 0, canvas.height),
      };
      setPendingSelection({
        ...selection,
        x: nextCenter.x - selection.width / 2,
        y: nextCenter.y - selection.height / 2,
      });
      return true;
    },
    [editMode, overlayUnit, setPendingSelection],
  );

  const updateZoom = useCallback((nextZoom: number) => {
    setZoom(clamp(Math.round(nextZoom * 10) / 10, MIN_ZOOM, MAX_ZOOM));
  }, []);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const deleteActiveRegion = useCallback(() => {
    const selectedId = selectedRegionIdRef.current;
    if (selectedId === null) return false;
    undoRef.current.push(cloneRegions(blurRegionsRef.current));
    if (undoRef.current.length > 20) undoRef.current.shift();
    redoRef.current = [];
    const nextRegions = blurRegionsRef.current.filter((region) => region.id !== selectedId);
    blurRegionsRef.current = nextRegions;
    renderComposite(nextRegions);
    clearSelection();
    setHistoryVersion((version) => version + 1);
    showNotice("선택한 블러 영역을 삭제했어요.", "success");
    return true;
  }, [clearSelection, renderComposite, showNotice]);

  const undo = useCallback(() => {
    const previous = undoRef.current.pop();
    if (!previous) return;
    redoRef.current.push(cloneRegions(blurRegionsRef.current));
    blurRegionsRef.current = cloneRegions(previous);
    clearSelection();
    renderComposite(previous);
    setHistoryVersion((version) => version + 1);
  }, [clearSelection, renderComposite]);

  const redo = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(cloneRegions(blurRegionsRef.current));
    blurRegionsRef.current = cloneRegions(next);
    clearSelection();
    renderComposite(next);
    setHistoryVersion((version) => version + 1);
  }, [clearSelection, renderComposite]);

  const reset = useCallback(() => {
    if (!sourceRef.current) return;
    blurRegionsRef.current = [];
    undoRef.current = [];
    redoRef.current = [];
    renderComposite([]);
    clearSelection();
    resetView();
    setHistoryVersion((version) => version + 1);
    showNotice("원본과 기본 화면으로 되돌렸어요.", "success");
  }, [clearSelection, renderComposite, resetView, showNotice]);

  const download = useCallback(() => {
    if (pendingRef.current) {
      showNotice("먼저 ‘블러 적용’을 눌러 편집을 확정해 주세요.", "error");
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    const baseName = fileName.replace(/\.[^/.]+$/, "") || "image";
    link.download = `${baseName}-blurred.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    showNotice("적용된 이미지를 PNG로 저장했어요.", "success");
  }, [fileName, showNotice]);

  const copyToClipboard = useCallback(async () => {
    if (pendingRef.current) {
      showNotice("먼저 ‘블러 적용’을 눌러 편집을 확정해 주세요.", "error");
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("unsupported");
      const pngImage = new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("이미지 변환 실패"));
        }, "image/png");
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngImage })]);
      showNotice("편집된 PNG 이미지 자체를 복사했어요. Ctrl/⌘ + V로 붙여넣으세요.", "success");
    } catch {
      showNotice("이 브라우저에서는 복사가 제한돼요. 저장을 이용해 주세요.", "error");
    }
  }, [showNotice]);

  useEffect(() => {
    if (pendingSelection) renderOverlay(pendingSelection, true);
  }, [blurAmount, pendingSelection, renderOverlay, zoom]);

  useEffect(() => {
    const viewport = canvasViewportRef.current;
    if (!viewport) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setZoom((currentZoom) =>
        clamp(
          Math.round((currentZoom + (event.deltaY < 0 ? 0.1 : -0.1)) * 10) / 10,
          MIN_ZOOM,
          MAX_ZOOM,
        ),
      );
    };

    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const imageFile = Array.from(event.clipboardData?.files ?? []).find((file) => file.type.startsWith("image/"));
      if (imageFile) {
        event.preventDefault();
        loadClipboardBlob(imageFile);
        return;
      }

      const imageItem = Array.from(event.clipboardData?.items ?? []).find((item) => item.type.startsWith("image/"));
      const blob = imageItem?.getAsFile();
      if (blob) {
        event.preventDefault();
        loadClipboardBlob(blob);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [loadClipboardBlob]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const isFormControl = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
      const arrowDelta: Record<string, Point> = {
        ArrowUp: { x: 0, y: -1 },
        ArrowDown: { x: 0, y: 1 },
        ArrowLeft: { x: -1, y: 0 },
        ArrowRight: { x: 1, y: 0 },
      };
      const direction = arrowDelta[event.key];
      if (hasImage && direction && !isFormControl) {
        const amount = event.shiftKey ? 20 : 2;
        if (nudgeActiveTarget(direction.x * amount, direction.y * amount)) event.preventDefault();
      }
      if (event.key === "Escape" && pendingRef.current) {
        event.preventDefault();
        cancelSelection();
      }
      if ((event.key === "Delete" || event.key === "Backspace") && !isFormControl && selectedRegionIdRef.current !== null) {
        event.preventDefault();
        deleteActiveRegion();
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
      if (event.key.toLowerCase() === "s" && hasImage) {
        event.preventDefault();
        download();
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        updateZoom(zoom + 0.1);
      }
      if (event.key === "-") {
        event.preventDefault();
        updateZoom(zoom - 0.1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cancelSelection, deleteActiveRegion, download, hasImage, nudgeActiveTarget, redo, undo, updateZoom, zoom]);

  useEffect(() => () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
  }, []);

  const canUndo = undoRef.current.length > 0;
  const canRedo = redoRef.current.length > 0;
  void historyVersion;

  return (
    <main
      className={`app ${isDraggingFile ? "is-file-dragging" : ""}`}
      onDragEnter={(event) => {
        event.preventDefault();
        dragDepthRef.current += 1;
        if (event.dataTransfer.types.includes("Files")) setIsDraggingFile(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDraggingFile(false);
      }}
      onDrop={handleDrop}
    >
      <header className="topbar">
        <a className="brand" href="#top" aria-label="가림 홈">
          <span className="brand-mark" aria-hidden="true"><i /><i /></span>
          <span>가림</span>
        </a>
        <div className="topbar-note"><span className="status-dot" />100% 브라우저 처리 · 업로드 없음</div>
      </header>

      <section className="intro" id="top">
        <div>
          <p className="eyebrow">PRIVATE IMAGE REDACTOR</p>
          <h1>확대하고, 기울여<br /><em>빈틈 없이.</em></h1>
        </div>
        <p className="intro-copy">
          사진을 크게 보며 정교하게 선택하세요.<br />
          블러 영역을 회전한 뒤 그대로 저장할 수 있어요.
        </p>
      </section>

      <section className="studio" aria-label="이미지 블러 편집기">
        <div className="studio-head">
          <div className="step-badge"><span>01</span> 이미지 편집</div>
          {hasImage && (
            <div className="history-controls" aria-label="편집 기록">
              <button type="button" onClick={undo} disabled={!canUndo} aria-label="실행 취소" title="실행 취소 (Ctrl+Z)">↶</button>
              <button type="button" onClick={redo} disabled={!canRedo} aria-label="다시 실행" title="다시 실행 (Ctrl+Shift+Z)">↷</button>
              <span />
              <button className="reset-button" type="button" onClick={reset}>원본 복원</button>
            </div>
          )}
        </div>

        <div
          className={`dropzone ${hasImage ? "is-hidden" : ""}`}
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") fileInputRef.current?.click();
          }}
          aria-label="이미지 선택"
        >
          <span className="upload-icon" aria-hidden="true"><b>↑</b></span>
          <strong>이미지를 끌어오거나 붙여넣으세요</strong>
          <span>복사한 이미지에서 Ctrl/⌘ + V</span>
          <div className="dropzone-actions">
            <button type="button" onClick={(event) => { event.stopPropagation(); fileInputRef.current?.click(); }}>파일 선택</button>
            <button className="paste-button" type="button" onClick={(event) => { event.stopPropagation(); pasteFromClipboard(); }}>클립보드 붙여넣기</button>
          </div>
          <small>JPG, PNG, WEBP · 파일은 기기 밖으로 전송되지 않아요</small>
        </div>

        <div className={`workspace ${hasImage ? "" : "is-hidden"}`}>
          <div className="canvas-stage">
            <div className="stage-toolbar">
              <div className="mode-switch" aria-label="편집 도구">
                <button className={editMode === "blur" ? "active" : ""} type="button" onClick={() => setEditMode("blur")}><span>□</span> 블러 선택</button>
                <button className={editMode === "pan" ? "active" : ""} type="button" onClick={() => setEditMode("pan")}><span>✥</span> 사진 이동</button>
              </div>
              <div className="zoom-controls" aria-label="사진 확대 축소">
                <button type="button" onClick={() => updateZoom(zoom - 0.1)} disabled={zoom <= MIN_ZOOM} aria-label="축소">−</button>
                <output>{Math.round(zoom * 100)}%</output>
                <button type="button" onClick={() => updateZoom(zoom + 0.1)} disabled={zoom >= MAX_ZOOM} aria-label="확대">+</button>
                <button className="fit-button" type="button" onClick={resetView}>맞춤</button>
              </div>
            </div>

            <div ref={canvasViewportRef} className="canvas-viewport">
              <div
                className="canvas-container"
                style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
              >
                <canvas ref={canvasRef} aria-label="편집 중인 이미지" />
                <canvas
                  ref={overlayRef}
                  className={`selection-layer mode-${editMode} ${isInteracting ? "is-interacting" : ""}`}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={finishInteraction}
                  onPointerCancel={(event) => {
                    interactionRef.current = null;
                    setIsInteracting(false);
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                    renderOverlay(pendingRef.current, true);
                  }}
                  aria-label={editMode === "blur" ? "블러 영역 선택 및 회전 레이어" : "확대한 사진 이동 레이어"}
                />
              </div>
            </div>
            <div className="canvas-note"><span>{editMode === "blur" ? "⌨" : "✥"}</span>{editMode === "blur" ? "방향키로 사각형 미세 조정 · Shift를 누르면 크게 이동" : "사진을 드래그하거나 방향키로 위아래·좌우 이동"}</div>
          </div>

          <aside className="control-panel">
            <div className="file-card">
              <span className="file-thumb">IMG</span>
              <div><strong title={fileName}>{fileName}</strong><small>{dimensions} · {fileSize}</small></div>
              <button type="button" onClick={() => fileInputRef.current?.click()} aria-label="다른 이미지 열기">···</button>
            </div>

            <div className="control-group">
              <div className="control-label"><label htmlFor="blur-range">블러 강도</label><output>{blurAmount}px</output></div>
              <input id="blur-range" type="range" min="6" max="36" value={blurAmount} onChange={(event) => setBlurAmount(Number(event.target.value))} />
              <div className="range-legend"><span>은은하게</span><span>강하게</span></div>
            </div>

            <div className={`rotation-card ${pendingSelection ? "active" : ""}`}>
              <div className="control-label"><label htmlFor="rotation-range">영역 회전</label><output>{pendingSelection?.angle ?? 0}°</output></div>
              {pendingSelection ? (
                <>
                  <input id="rotation-range" type="range" min="-180" max="180" value={pendingSelection.angle} onChange={(event) => updateSelectionAngle(Number(event.target.value))} />
                  <div className="angle-buttons">
                    <button type="button" onClick={() => updateSelectionAngle(pendingSelection.angle - 15)}>−15°</button>
                    <button type="button" onClick={() => updateSelectionAngle(0)}>0°</button>
                    <button type="button" onClick={() => updateSelectionAngle(pendingSelection.angle + 15)}>+15°</button>
                  </div>
                  {selectedRegionId !== null && (
                    <button className="delete-region-button" type="button" onClick={deleteActiveRegion}>블러 영역 삭제 (Delete)</button>
                  )}
                  <button className="cancel-selection-button" type="button" onClick={cancelSelection}>선택 취소 (Esc)</button>
                </>
              ) : (
                <p>영역을 드래그하면 회전과 크기를 조절할 수 있어요.</p>
              )}
            </div>

            <div className="tip-card">
              <span>TIP</span>
              <p>적용된 블러를 클릭하면 다시 편집할 수 있어요. Delete 키로 선택한 블러를 삭제할 수 있습니다.</p>
            </div>

            <div className="export-actions">
              <button className="apply-button" type="button" onClick={() => applyPendingBlur(true)} disabled={!pendingSelection}><span>✓</span> {selectedRegionId === null ? "블러 적용" : "편집 저장"}</button>
              <button className="copy-button" type="button" onClick={copyToClipboard}><span>▣</span> 이미지 자체 복사</button>
              <button className="save-button" type="button" onClick={download}><span>↓</span> PNG 저장</button>
            </div>
          </aside>
        </div>
      </section>

      <input ref={fileInputRef} className="visually-hidden" type="file" accept="image/*" onChange={handleFileChange} />

      <footer>
        <span>이미지는 기기 밖으로 나가지 않습니다.</span>
        <span>방향키 위치 조절 · Shift + 방향키 빠른 이동 · Ctrl/⌘ + S 저장</span>
      </footer>

      {isDraggingFile && <div className="drop-curtain"><strong>여기에 놓아주세요</strong><span>이미지를 바로 열게요</span></div>}
      {notice && <div className={`toast ${notice.tone}`} role="status"><span>{notice.tone === "success" ? "✓" : "!"}</span>{notice.message}</div>}
    </main>
  );
}
