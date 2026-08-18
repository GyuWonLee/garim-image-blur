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
type Selection = { x: number; y: number; width: number; height: number };
type Notice = { message: string; tone: "success" | "error" } | null;

const MAX_IMAGE_EDGE = 3200;

function clampSelection(start: Point, end: Point): Selection {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function Home() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const sourceRef = useRef<HTMLCanvasElement | null>(null);
  const dragStartRef = useRef<Point | null>(null);
  const undoRef = useRef<ImageData[]>([]);
  const redoRef = useRef<ImageData[]>([]);
  const dragDepthRef = useRef(0);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [hasImage, setHasImage] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isSelecting, setIsSelecting] = useState(false);
  const [blurAmount, setBlurAmount] = useState(18);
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

  const clearOverlay = useCallback(() => {
    const overlay = overlayRef.current;
    const context = overlay?.getContext("2d");
    if (overlay && context) context.clearRect(0, 0, overlay.width, overlay.height);
  }, []);

  const drawSelection = useCallback((selection: Selection) => {
    const overlay = overlayRef.current;
    const context = overlay?.getContext("2d");
    if (!overlay || !context) return;

    context.clearRect(0, 0, overlay.width, overlay.height);
    context.save();
    context.fillStyle = "rgba(185, 255, 79, 0.14)";
    context.strokeStyle = "#b9ff4f";
    context.lineWidth = Math.max(2, overlay.width / 900);
    context.setLineDash([Math.max(7, overlay.width / 140), Math.max(5, overlay.width / 200)]);
    context.fillRect(selection.x, selection.y, selection.width, selection.height);
    context.strokeRect(selection.x, selection.y, selection.width, selection.height);
    context.restore();
  }, []);

  const canvasPoint = useCallback((event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const overlay = overlayRef.current;
    if (!overlay) return { x: 0, y: 0 };
    const bounds = overlay.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(overlay.width, (event.clientX - bounds.left) * (overlay.width / bounds.width))),
      y: Math.max(0, Math.min(overlay.height, (event.clientY - bounds.top) * (overlay.height / bounds.height))),
    };
  }, []);

  const loadFile = useCallback(
    (file: File) => {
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
        undoRef.current = [];
        redoRef.current = [];
        setHistoryVersion((version) => version + 1);
        setFileName(file.name);
        setFileSize(formatSize(file.size));
        setDimensions(`${image.naturalWidth.toLocaleString()} × ${image.naturalHeight.toLocaleString()}`);
        setHasImage(true);
        clearOverlay();
        URL.revokeObjectURL(objectUrl);
      };
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        showNotice("이미지를 불러오지 못했어요.", "error");
      };
      image.src = objectUrl;
    },
    [clearOverlay, showNotice],
  );

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) loadFile(file);
    event.target.value = "";
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    const file = event.dataTransfer.files?.[0];
    if (file) loadFile(file);
  };

  const applyBlur = useCallback(
    (selection: Selection) => {
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d", { willReadFrequently: true });
      if (!canvas || !context || selection.width < 4 || selection.height < 4) return;

      undoRef.current.push(context.getImageData(0, 0, canvas.width, canvas.height));
      if (undoRef.current.length > 20) undoRef.current.shift();
      redoRef.current = [];

      const snapshot = document.createElement("canvas");
      snapshot.width = canvas.width;
      snapshot.height = canvas.height;
      snapshot.getContext("2d")?.drawImage(canvas, 0, 0);

      context.save();
      context.beginPath();
      context.rect(selection.x, selection.y, selection.width, selection.height);
      context.clip();
      context.filter = `blur(${blurAmount}px)`;
      context.drawImage(snapshot, 0, 0);
      context.restore();
      setHistoryVersion((version) => version + 1);
    },
    [blurAmount],
  );

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!hasImage || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = canvasPoint(event);
    dragStartRef.current = point;
    setIsSelecting(true);
    drawSelection({ x: point.x, y: point.y, width: 0, height: 0 });
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragStartRef.current || !isSelecting) return;
    drawSelection(clampSelection(dragStartRef.current, canvasPoint(event)));
  };

  const finishSelection = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const selection = clampSelection(start, canvasPoint(event));
    dragStartRef.current = null;
    setIsSelecting(false);
    clearOverlay();
    applyBlur(selection);
  };

  const undo = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d", { willReadFrequently: true });
    const previous = undoRef.current.pop();
    if (!canvas || !context || !previous) return;
    redoRef.current.push(context.getImageData(0, 0, canvas.width, canvas.height));
    context.putImageData(previous, 0, 0);
    setHistoryVersion((version) => version + 1);
  }, []);

  const redo = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d", { willReadFrequently: true });
    const next = redoRef.current.pop();
    if (!canvas || !context || !next) return;
    undoRef.current.push(context.getImageData(0, 0, canvas.width, canvas.height));
    context.putImageData(next, 0, 0);
    setHistoryVersion((version) => version + 1);
  }, []);

  const reset = useCallback(() => {
    const canvas = canvasRef.current;
    const source = sourceRef.current;
    const context = canvas?.getContext("2d", { willReadFrequently: true });
    if (!canvas || !source || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0);
    undoRef.current = [];
    redoRef.current = [];
    setHistoryVersion((version) => version + 1);
    showNotice("원본으로 되돌렸어요.", "success");
  }, [showNotice]);

  const download = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    const baseName = fileName.replace(/\.[^/.]+$/, "") || "image";
    link.download = `${baseName}-blurred.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    showNotice("PNG 파일로 저장했어요.", "success");
  }, [fileName, showNotice]);

  const copyToClipboard = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob || !navigator.clipboard || typeof ClipboardItem === "undefined") throw new Error("unsupported");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      showNotice("이미지를 클립보드에 복사했어요.", "success");
    } catch {
      showNotice("이 브라우저에서는 복사가 제한돼요. 저장을 이용해 주세요.", "error");
    }
  }, [showNotice]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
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
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [download, hasImage, redo, undo]);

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
        <div className="topbar-note">
          <span className="status-dot" />
          100% 브라우저 처리 · 업로드 없음
        </div>
      </header>

      <section className="intro" id="top">
        <div>
          <p className="eyebrow">PRIVATE IMAGE REDACTOR</p>
          <h1>가릴 곳만 쓱,<br /><em>흔적 없이.</em></h1>
        </div>
        <p className="intro-copy">
          이미지에서 숨기고 싶은 부분을 드래그하세요.<br />
          선택한 영역만 즉시 블러 처리됩니다.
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

        <button
            className={`dropzone ${hasImage ? "is-hidden" : ""}`}
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="이미지 선택"
          >
            <span className="upload-icon" aria-hidden="true"><b>↑</b></span>
            <strong>이미지를 여기로 끌어오세요</strong>
            <span>또는 클릭해서 파일 선택</span>
            <small>JPG, PNG, WEBP · 최대 3,200px로 안전하게 처리</small>
        </button>
        <div className={`workspace ${hasImage ? "" : "is-hidden"}`}>
            <div className="canvas-stage">
              <div className="canvas-note"><span>+</span> 드래그해서 블러 영역 선택</div>
              <div className="canvas-container">
                <canvas ref={canvasRef} aria-label="편집 중인 이미지" />
                <canvas
                  ref={overlayRef}
                  className={`selection-layer ${isSelecting ? "is-selecting" : ""}`}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={finishSelection}
                  onPointerCancel={(event) => {
                    dragStartRef.current = null;
                    setIsSelecting(false);
                    clearOverlay();
                    event.currentTarget.releasePointerCapture?.(event.pointerId);
                  }}
                  aria-label="블러 영역 선택 레이어"
                />
              </div>
            </div>

            <aside className="control-panel">
              <div className="file-card">
                <span className="file-thumb">IMG</span>
                <div><strong title={fileName}>{fileName}</strong><small>{dimensions} · {fileSize}</small></div>
                <button type="button" onClick={() => fileInputRef.current?.click()} aria-label="다른 이미지 열기">···</button>
              </div>

              <div className="control-group">
                <div className="control-label"><label htmlFor="blur-range">블러 강도</label><output>{blurAmount}px</output></div>
                <input
                  id="blur-range"
                  type="range"
                  min="6"
                  max="36"
                  value={blurAmount}
                  onChange={(event) => setBlurAmount(Number(event.target.value))}
                />
                <div className="range-legend"><span>은은하게</span><span>강하게</span></div>
              </div>

              <div className="tip-card">
                <span>TIP</span>
                <p>여러 곳을 가리려면 영역을 하나씩 이어서 드래그하세요.</p>
              </div>

              <div className="export-actions">
                <button className="copy-button" type="button" onClick={copyToClipboard}><span>▣</span> 복사하기</button>
                <button className="save-button" type="button" onClick={download}><span>↓</span> PNG 저장</button>
              </div>
            </aside>
        </div>
      </section>

      <input ref={fileInputRef} className="visually-hidden" type="file" accept="image/*" onChange={handleFileChange} />

      <footer>
        <span>이미지는 기기 밖으로 나가지 않습니다.</span>
        <span>Ctrl/⌘ + Z 실행 취소 · Ctrl/⌘ + S 저장</span>
      </footer>

      {isDraggingFile && <div className="drop-curtain"><strong>여기에 놓아주세요</strong><span>이미지를 바로 열게요</span></div>}
      {notice && <div className={`toast ${notice.tone}`} role="status"><span>{notice.tone === "success" ? "✓" : "!"}</span>{notice.message}</div>}
    </main>
  );
}
