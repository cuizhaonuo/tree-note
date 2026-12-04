// 画布：标题在顶部，下方自上而下渲染整棵树。连线用 SVG，结点用 HTML。
//
// 选择状态：方向键移动选中状态，Enter / Shift+Enter 新建子结点 / 兄弟结点，F2 或双击编辑。
// 编辑状态：Enter 或 Esc 确认，Shift+Enter 换行；粘贴剪贴板里的图片（比如 Snipaste 截图）会先上传，
// 再把 Markdown 图片语法插到光标处。图片在编辑时也直接显示成图片，文字分成可编辑的块围绕在图片前后。
// 空格折叠或展开选中结点的子树，折叠状态只保存在内存里。
// i 在事件和想法之间切换，t 弹出时间编辑框；兄弟结点按时间排列，每天第一个结点显示日期，
// 早于父结点的结点标红。
// Delete 确认后删除子树；x 标记剪切，v 粘贴为选中结点的子结点；Ctrl+Z 撤销。被拒绝的操作给出提示。
// 按住左键约 0.3 秒抓起结点，拖到两个结点之间的空隙松开，可以把它移到这个位置；位置由时间决定，所以会改时间。
// Ctrl+R 或点击标题修改标题（Enter 确认，Esc 取消）；文件随标题改名由保存负责。
// 画布用 d3-zoom 缩放（滚轮）和平移（拖动），选中的结点会移动到视野中央。
// 结点边框可以拖动调整大小：拖左右边只改宽度，拖上下边只改高度，拖四个角同时改宽高。
// 大小按笔记记在浏览器里（不写进 .md 文件），切换笔记或刷新页面后还在。
// 打开搜索结果时选中那个结点，展开沿途的折叠并居中。

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import { dayMarkers, timeViolations } from "../core/chronology";
import { expand, hiddenCount, reveal, toggleCollapsed } from "../core/collapse";
import { applyCommand, commandError, type Command, type EditorState } from "../core/commands";
import {
  insertImageBlocks,
  serializeEditorBlocks,
  splitEditorBlocks,
  type EditorBlock,
  type ImageSpec,
} from "../core/editorBlocks";
import { layoutTree, type LayoutOptions, type NodeBox } from "../core/layout";
import { describeMoveGap, findMoveGap, isUnchangedSpot, moveGaps, type MoveGap } from "../core/moveTargets";
import { navigate, selectNode, type Direction } from "../core/navigation";
import { locateHit, type NodeLocator } from "../core/search";
import { findNode, formatNodeTime, nodeClock, nodeDate, type Note, type TreeNode } from "../core/note";
import { uploadImage } from "./api";
import { ConfirmDialog } from "./ConfirmDialog";
import { InlineMarkdown } from "./InlineMarkdown";
import { browserNodeSizeStorage, loadNodeSizes, saveNodeSizes } from "./nodeSizes";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const LAYOUT: LayoutOptions = {
  nodeWidth: 220,
  horizontalGap: 28,
  verticalGap: 48,
  defaultHeight: 56,
};
/** 手动调整大小时的范围。 */
const MIN_NODE_WIDTH = 140;
const MAX_NODE_WIDTH = 1200;
const MIN_NODE_HEIGHT = 40;
const MAX_NODE_HEIGHT = 2000;
/** 打开笔记时根结点离视野顶部的距离。 */
const TOP_MARGIN = 24;
const SCALE_EXTENT: [number, number] = [0.1, 2];
const HINT_MS = 2500;
/** 左键按住多久算“抓起”结点。 */
const HOLD_MS = 320;
/** 按下这么久之后才显示长按高亮：短按和双击的前一下都不会闪一下。 */
const HOLD_FEEDBACK_DELAY_MS = 180;
/** 长按期间手抖这么多像素以内仍算按住。 */
const HOLD_MOVE_PX = 8;
/** 拖动时离插入线多少屏幕像素以内算命中。 */
const GAP_HIT_X_PX = 36;
const GAP_HIT_Y_PX = 24;

/** 可以拖动的边框：四个边只改一个方向，四个角同时改宽高。角放在后面，盖在边的上面。 */
type ResizeSide = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const RESIZE_SIDES: readonly ResizeSide[] = ["n", "s", "e", "w", "nw", "ne", "sw", "se"];

const ARROW_KEYS: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/** 要求选中某个结点（打开搜索结果）。每次要求都是新对象，同一个结点也会再选中一次。 */
export interface FocusRequest {
  target: NodeLocator;
}

interface DragState {
  nodeId: string;
  box: NodeBox;
  gaps: readonly MoveGap[];
  startX: number;
  startY: number;
  /** 抓起时的缩放比例，用来让跟随鼠标的副本和屏幕上的结点一样大。 */
  scale: number;
}

interface DragTarget {
  gap: MoveGap;
  label: string;
  /** 放回原来的位置：命令不会改时间，也不记撤销。 */
  unchanged: boolean;
}

interface TreeCanvasProps {
  initialState: EditorState;
  focus?: FocusRequest;
  /** 笔记内容变化后调用（不包括打开时的初始内容）。 */
  onNoteChange: (note: Note) => void;
  /** 手动调整的结点大小按这篇笔记记在这个 localStorage 键下。 */
  sizeStorageKey: string;
}

export function TreeCanvas({ initialState, focus, onNoteChange, sizeStorageKey }: TreeCanvasProps) {
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map());
  // 打开笔记时先取回上次调整过的宽高；结点 id 每次解析都变，按路径和时间对应（见 nodeSizes.ts）。
  const [savedSizes] = useState(() =>
    loadNodeSizes(browserNodeSizeStorage, sizeStorageKey, initialState.note.root),
  );
  /** 手动调整过宽度的结点；没有的用 LAYOUT.nodeWidth。 */
  const [widths, setWidths] = useState<ReadonlyMap<string, number>>(savedSizes.widths);
  /** 手动调整过高度的结点，作为最小高度：内容更高时结点跟着长高，不会被裁掉。 */
  const [minHeights, setMinHeights] = useState<ReadonlyMap<string, number>>(savedSizes.heights);
  /** 拖动时的当前值，松开时按它写回存储，不用等 React 重渲染。 */
  const widthsRef = useRef<ReadonlyMap<string, number>>(savedSizes.widths);
  const minHeightsRef = useRef<ReadonlyMap<string, number>>(savedSizes.heights);
  const nodeEls = useRef(new Map<string, HTMLDivElement>());
  /** 图片加载完成后加一，触发重新测量结点高度（图片的高度只有加载完才知道）。 */
  const [measuredImages, setMeasuredImages] = useState(0);

  const [state, setState] = useState(initialState);
  const { note } = state;
  const dispatch = useCallback((command: Command) => setState((s) => applyCommand(s, command)), []);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editingTime, setEditingTime] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [hint, setHint] = useState<{ text: string } | null>(null);

  // 拖动移动：左键长按约 0.3 秒抓起结点，拖到两个结点之间的空隙松开。短按仍然是选中。
  const [holdingId, setHoldingId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [dragTarget, setDragTarget] = useState<DragTarget | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const dragTargetRef = useRef<DragTarget | null>(null);
  const ghostEl = useRef<HTMLDivElement>(null);
  const gestureCleanup = useRef<(() => void) | null>(null);
  const press = useRef<{ startX: number; startY: number; timer: number } | null>(null);
  /** 拖动结束后紧跟的 click 不要再次选中或被链接当成点击。 */
  const suppressClick = useRef(false);

  // 每次提示都是新对象，同一句提示连续出现时也会重新计时。
  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(null), HINT_MS);
    return () => clearTimeout(timer);
  }, [hint]);

  // 撤销或粘贴后选中的结点可能藏在被折叠的子树里，展开它的祖先。
  useEffect(() => {
    setCollapsed((c) => reveal(c, note.root, state.selectedId));
  }, [note, state.selectedId]);

  // 搜索结果指向的结点：先确认正在进行的编辑，再选中它；沿途的折叠由上面的 reveal 展开。
  // 搜索之后笔记又被改过、结点已经不在了（或那个位置上换成了别的结点），就只给出提示。
  // 只在收到新的要求时执行一次，所以依赖里只有 focus。
  useEffect(() => {
    if (!focus) return;
    const node = locateHit(state.note.root, focus.target);
    if (!node) {
      setHint({ text: "未找到该结点：笔记在搜索后已被修改，请重新搜索" });
      return;
    }
    setState((s) => {
      const committed = s.editingId === null ? s : applyCommand(s, { type: "commitEdit" });
      return { ...committed, ...selectNode(committed.note.root, committed, node.id) };
    });
  }, [focus]);

  // 手动高度只作为下限：测量出的内容更高时用内容高度。
  const layoutHeights = useMemo(() => {
    if (minHeights.size === 0) return heights;
    const merged = new Map(heights);
    for (const [id, height] of minHeights) merged.set(id, Math.max(merged.get(id) ?? 0, height));
    return merged;
  }, [heights, minHeights]);
  const layout = useMemo(
    () => layoutTree(note.root, layoutHeights, LAYOUT, collapsed, widths),
    [note, layoutHeights, collapsed, widths],
  );
  const dayMarkerIds = useMemo(() => dayMarkers(note.root), [note]);
  const tooEarlyIds = useMemo(() => timeViolations(note.root), [note]);

  const viewportEl = useRef<HTMLDivElement>(null);
  const treeEl = useRef<HTMLDivElement>(null);
  const zoomBehavior = useRef<ZoomBehavior<HTMLDivElement, unknown>>(null);
  /** 当前缩放比例；拖动调整大小时把屏幕上的距离换算回树里的距离。 */
  const zoomScale = useRef(1);
  /** 当前的平移和缩放；拖动移动结点时把鼠标位置换算回树坐标。 */
  const zoomTransform = useRef(zoomIdentity);

  // 变换直接写到 DOM 上，缩放和拖动时不触发 React 重新渲染。
  useEffect(() => {
    const viewport = viewportEl.current!;
    const behavior = zoom<HTMLDivElement, unknown>()
      .scaleExtent(SCALE_EXTENT)
      // 按下到松开时手抖几个像素仍算单击（选中结点），不算拖动。
      .clickDistance(4)
      // 编辑框里的拖动用来选择文字，不平移画布；结点边缘的拖动用来调整大小，也不平移画布。
      // 滚轮照常缩放。
      .filter(
        (e: Event) =>
          defaultZoomFilter(e) &&
          (e.type === "wheel" || (!isTextInput(e.target) && !isResizeHandle(e.target) && !isNode(e.target))),
      )
      .on("zoom", ({ transform }) => {
        zoomTransform.current = transform;
        zoomScale.current = transform.k;
        // 不能用 transform.toString()：它是不带单位的 SVG 写法，CSS 会当作无效值忽略。
        treeEl.current!.style.transform = `translate(${transform.x}px, ${transform.y}px) scale(${transform.k})`;
      });
    // 双击用来编辑结点，不缩放。
    select(viewport).call(behavior).on("dblclick.zoom", null);
    // 根结点的中心线在 x = 0：打开时把它放在视野顶部正中。
    behavior.transform(select(viewport), zoomIdentity.translate(viewport.clientWidth / 2, TOP_MARGIN));
    zoomBehavior.current = behavior;
    return () => {
      select(viewport).on(".zoom", null);
    };
  }, []);

  // 和上一次的内容比，而不是和打开时比：撤销回打开时的内容也要保存。
  const lastNote = useRef(initialState.note);
  useEffect(() => {
    if (note === lastNote.current) return;
    lastNote.current = note;
    onNoteChange(note);
  }, [note, onNoteChange]);

  const selected = findNode(note.root, (n) => n.id === state.selectedId);
  const dragNode = drag ? findNode(note.root, (n) => n.id === drag.nodeId) : undefined;

  /** 被规则拒绝的命令只给出提示；允许时执行 `proceed`，默认直接执行命令。 */
  const attempt = useCallback(
    (command: Command, proceed = () => dispatch(command)) => {
      const error = commandError(state, command);
      if (error) setHint({ text: error });
      else proceed();
    },
    [state, dispatch],
  );

  /** 清掉长按/拖动的计时器、window 监听和所有拖动状态。 */
  const clearGesture = useCallback(() => {
    const cleanup = gestureCleanup.current;
    gestureCleanup.current = null;
    cleanup?.();
    press.current = null;
    dragRef.current = null;
    dragTargetRef.current = null;
    setHoldingId(null);
    setDrag(null);
    setDragTarget(null);
  }, []);

  const cancelDrag = useCallback(() => {
    const wasGesturing = dragRef.current !== null || press.current !== null;
    clearGesture();
    if (wasGesturing) setHint({ text: "操作已取消" });
  }, [clearGesture]);

  // 切换笔记等导致画布卸载时，清掉 window 监听和长按计时器。
  useEffect(() => () => clearGesture(), [clearGesture]);

  /** 把跟随鼠标的副本放到指针位置。 */
  function positionGhost(x: number, y: number) {
    if (!ghostEl.current) return;
    ghostEl.current.style.left = x + "px";
    ghostEl.current.style.top = y + "px";
  }

  useLayoutEffect(() => {
    if (!drag) return;
    positionGhost(drag.startX, drag.startY);
  }, [drag]);

  /** 更新插入线命中；只有目标变化时才触发 React 重新渲染。 */
  function updateDrag(clientX: number, clientY: number) {
    const current = dragRef.current;
    const viewport = viewportEl.current;
    if (!current || !viewport) return;
    positionGhost(clientX, clientY);
    const rect = viewport.getBoundingClientRect();
    const transform = zoomTransform.current;
    const x = (clientX - rect.left - transform.x) / transform.k;
    const y = (clientY - rect.top - transform.y) / transform.k;
    const gap = findMoveGap(current.gaps, x, y, transform.k, GAP_HIT_X_PX, GAP_HIT_Y_PX);
    const previous = dragTargetRef.current;
    if (!gap) {
      if (previous) {
        dragTargetRef.current = null;
        setDragTarget(null);
      }
      return;
    }
    if (previous?.gap === gap) return;
    const next = {
      gap,
      label: describeMoveGap(note.root, gap, current.nodeId),
      unchanged: isUnchangedSpot(note.root, current.nodeId, gap),
    };
    dragTargetRef.current = next;
    setDragTarget(next);
  }

  /** 松开：有有效插入线就执行移动，否则取消。 */
  function finishDrag() {
    const current = dragRef.current;
    const target = dragTargetRef.current;
    clearGesture();
    if (!current) return;
    if (!target) {
      setHint({ text: "未找到有效的插入位置，移动已取消" });
      return;
    }
    attempt({ type: "moveNode", nodeId: current.nodeId, parentId: target.gap.parentId, index: target.gap.index });
  }

  /** 左键按住约 0.3 秒抓起结点。短按仍然是单击选中，双击仍然是编辑。 */
  function startLongPress(e: ReactPointerEvent<HTMLDivElement>, box: NodeBox) {
    if (e.button !== 0 || state.editingId !== null) return;
    if (press.current || dragRef.current) return;
    if (isTextInput(e.target as EventTarget | null) || isResizeHandle(e.target as EventTarget | null)) return;
    const node = box.node;
    const startX = e.clientX;
    const startY = e.clientY;
    const target = e.currentTarget;
    const pointerId = e.pointerId;
    suppressClick.current = false;
    // 高亮晚一点出现：双击的第二下通常就落在这段时间里，不会闪一下。
    const feedbackTimer = window.setTimeout(() => {
      if (press.current) setHoldingId(node.id);
    }, HOLD_FEEDBACK_DELAY_MS);

    const timer = window.setTimeout(() => {
      press.current = null;
      setHoldingId(null);
      if (node.id === note.root.id) {
        setHint({ text: "根结点不可移动" });
        return;
      }
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // 指针捕获不是所有环境都支持；window 上的监听仍然能收到移动。
      }
      beginDrag(node.id, box, startX, startY);
    }, HOLD_MS);

    press.current = { startX, startY, timer };

    function onMove(ev: PointerEvent) {
      if (dragRef.current) {
        updateDrag(ev.clientX, ev.clientY);
        return;
      }
      const p = press.current;
      if (!p) return;
      if (Math.hypot(ev.clientX - p.startX, ev.clientY - p.startY) > HOLD_MOVE_PX) clearGesture();
    }
    function onUp() {
      if (dragRef.current) finishDrag();
      else clearGesture();
    }
    function onCancel() {
      clearGesture();
    }
    function onBlur() {
      clearGesture();
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onBlur);
    gestureCleanup.current = () => {
      window.clearTimeout(feedbackTimer);
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onBlur);
    };
  }

  /** 开始拖动：变淡原结点、生成跟随鼠标的副本、记下所有落点。 */
  function beginDrag(nodeId: string, box: NodeBox, startX: number, startY: number) {
    const next: DragState = {
      nodeId,
      box,
      gaps: moveGaps(note.root, layout, nodeId, LAYOUT.horizontalGap),
      startX,
      startY,
      scale: zoomScale.current || 1,
    };
    dragRef.current = next;
    dragTargetRef.current = null;
    suppressClick.current = true;
    setDrag(next);
    setDragTarget(null);
    document.getSelection()?.removeAllRanges();
  }

  // Ctrl+R 在编辑结点时也有效：先确认编辑，再改标题。浏览器默认的刷新页面被拦下。
  useEffect(() => {
    if (confirmingDelete || editingTime || drag || holdingId) return;
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "r") return;
      e.preventDefault();
      if (e.repeat) return;
      dispatch({ type: "commitEdit" });
      setEditingTitle(true);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmingDelete, editingTime, drag, dispatch]);

  useEffect(() => {
    if (state.editingId !== null || confirmingDelete || editingTime || editingTitle || drag || holdingId) return;
    function onKeyDown(e: KeyboardEvent) {
      // 编辑框里确认用的 Enter 会继续冒泡到这里，它已经被处理过了（defaultPrevented），不能再新建结点。
      if (e.defaultPrevented || isTextInput(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        dispatch({ type: "undo" });
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const direction = ARROW_KEYS[e.key];
      if (direction && !e.shiftKey) {
        e.preventDefault();
        setState((s) => ({ ...s, ...navigate(s.note.root, s, direction, { collapsed, layout }) }));
        return;
      }
      // 按住不放时不连续新建结点（第一次按下之后焦点已经在新结点的编辑框里了），也不反复折叠。
      if (e.repeat) return;
      if (e.key === " " && !e.shiftKey) {
        e.preventDefault();
        if (selected) setCollapsed((c) => toggleCollapsed(c, selected));
      } else if (e.key === "Enter") {
        e.preventDefault();
        // 新的子结点要能看见并编辑，所以先展开选中的结点。
        if (!e.shiftKey) setCollapsed((c) => expand(c, state.selectedId));
        const time = formatNodeTime(new Date());
        dispatch(e.shiftKey ? { type: "addSibling", time } : { type: "addChild", time });
      } else if (e.key === "F2" && !e.shiftKey) {
        e.preventDefault();
        dispatch({ type: "startEdit" });
      } else if (e.key === "Delete" && !e.shiftKey) {
        e.preventDefault();
        attempt({ type: "deleteSubtree" }, () => setConfirmingDelete(true));
      } else if (e.key === "x" || e.key === "v") {
        e.preventDefault();
        attempt({ type: e.key === "x" ? "cut" : "paste" });
      } else if (e.key === "i") {
        e.preventDefault();
        dispatch({ type: "toggleKind" });
      } else if (e.key === "t") {
        e.preventDefault();
        setEditingTime(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state, selected, layout, collapsed, confirmingDelete, editingTime, editingTitle, drag, holdingId, dispatch, attempt]);

  // 拖动时按 Esc 取消；其他按键交给拖动逻辑，不要触发新建、删除、撤销。
  useEffect(() => {
    if (!drag && !holdingId) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      cancelDrag();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drag, holdingId, cancelDrag]);

  // 拖动时整页的光标都变成抓手，顺便避免选中文字。
  useEffect(() => {
    if (!drag) return;
    document.body.classList.add("dragging-node");
    return () => document.body.classList.remove("dragging-node");
  }, [drag]);

  // 只在选中结点变化、折叠/展开、或选中结点的时间被修改（兄弟顺序可能变了）时居中，
  // 其他重新布局不会把用户手动拖开的视野拉回来。
  // 新出现的结点要等测量出真实高度后再居中，否则多行结点会偏。
  // 当前缩放比例保持不变，translateTo 按这个比例把结点中心移到视野中央。
  // 刚打开时选中的是根结点，它已经在视野顶部了，不需要居中。打开指向根结点的搜索结果（匹配标题）
  // 也是这样，和从笔记列表打开时看起来一样。
  const selectedTime = selected?.time;
  const lastCenteredFor = useRef({ selectedId: state.selectedId, collapsed, selectedTime });
  const centerPending = useRef(false);
  // 单击选中的结点就在鼠标下面，不居中：否则双击的第二下会落在移动中的结点之外。
  const clickedId = useRef<string | null>(null);

  /**
   * 拖动边框调整大小：左右边只改宽度，上下边只改高度，四个角同时改宽高。
   * 鼠标移动的距离按当前缩放比例换算成树里的距离。
   * 拖动时选中这个结点，但记下 clickedId 让画布不要把它移到视野中央（会在鼠标下面跑掉）。
   */
  function startResize(e: ReactPointerEvent<HTMLDivElement>, nodeId: string, side: ResizeSide) {
    e.preventDefault();
    e.stopPropagation();
    const box = layout.boxes.find((b) => b.node.id === nodeId);
    const startX = e.clientX;
    const startY = e.clientY;
    const startWidth = box?.width ?? widths.get(nodeId) ?? LAYOUT.nodeWidth;
    const startHeight = box?.height ?? minHeights.get(nodeId) ?? LAYOUT.defaultHeight;
    const scale = zoomScale.current || 1;
    const horizontal = side.includes("e") || side.includes("w");
    const vertical = side.includes("n") || side.includes("s");
    const cursorClass =
      horizontal && vertical
        ? side === "nw" || side === "se"
          ? "resizing-node-nwse"
          : "resizing-node-nesw"
        : horizontal
          ? "resizing-node-col"
          : "resizing-node-row";
    clickedId.current = nodeId;
    dispatch({ type: "select", nodeId });
    /** 这次拖动有没有真的改过大小：没改就不必写存储。 */
    let changed = false;

    function onMove(event: PointerEvent) {
      const dx = (event.clientX - startX) / scale;
      const dy = (event.clientY - startY) / scale;
      if (horizontal) {
        const delta = side.includes("e") ? dx : -dx;
        const next = clamp(startWidth + delta, MIN_NODE_WIDTH, MAX_NODE_WIDTH);
        if (widthsRef.current.get(nodeId) !== next) {
          const map = new Map(widthsRef.current);
          map.set(nodeId, next);
          widthsRef.current = map;
          setWidths(map);
          changed = true;
        }
      }
      if (vertical) {
        const delta = side.includes("s") ? dy : -dy;
        const next = clamp(startHeight + delta, MIN_NODE_HEIGHT, MAX_NODE_HEIGHT);
        if (minHeightsRef.current.get(nodeId) !== next) {
          const map = new Map(minHeightsRef.current);
          map.set(nodeId, next);
          minHeightsRef.current = map;
          setMinHeights(map);
          changed = true;
        }
      }
    }
    function onEnd() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      window.removeEventListener("blur", onEnd);
      document.body.classList.remove("resizing-node", cursorClass);
      if (!changed) return;
      saveNodeSizes(browserNodeSizeStorage, sizeStorageKey, note.root, {
        widths: widthsRef.current,
        heights: minHeightsRef.current,
      });
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onEnd);
    document.body.classList.add("resizing-node", cursorClass);
  }

  useEffect(() => {
    const last = lastCenteredFor.current;
    if (last.selectedId !== state.selectedId || last.collapsed !== collapsed || last.selectedTime !== selectedTime) {
      lastCenteredFor.current = { selectedId: state.selectedId, collapsed, selectedTime };
      centerPending.current = last.selectedId === state.selectedId || clickedId.current !== state.selectedId;
    }
    clickedId.current = null;
    const box = layout.boxes.find((b) => b.node.id === state.selectedId);
    if (!centerPending.current || !box || !heights.has(box.node.id) || !zoomBehavior.current) return;
    centerPending.current = false;
    select(viewportEl.current!)
      .transition()
      .duration(250)
      .call(zoomBehavior.current.translateTo, box.x + box.width / 2, box.y + box.height / 2);
  }, [state.selectedId, collapsed, selectedTime, layout, heights]);

  // 结点高度随文本行数变化：渲染后测量，高度有变化再重新布局。
  useLayoutEffect(() => {
    const measured = new Map<string, number>();
    for (const [id, el] of nodeEls.current) measured.set(id, el.offsetHeight);
    const changed =
      measured.size !== heights.size ||
      [...measured].some(([id, h]) => heights.get(id) !== h);
    if (changed) setHeights(measured);
  }, [layout, heights, measuredImages, minHeights]);

  return (
    <div className="canvas">
      {editingTitle ? (
        <TitleEditor
          title={note.title}
          onConfirm={(title) => {
            setEditingTitle(false);
            attempt({ type: "rename", title });
          }}
          onCancel={() => setEditingTitle(false)}
        />
      ) : (
        <h1
          className="cursor-text px-8 pb-3 pt-6 text-3xl font-semibold tracking-tight"
          title="点击或按 Ctrl+R 编辑标题"
          onClick={() => setEditingTitle(true)}
        >
          {note.title}
        </h1>
      )}
      <div className="viewport" ref={viewportEl}>
        <div className="tree" ref={treeEl}>
          <svg className="links">
            {layout.links.map(({ parent, child }) => (
              <path key={child.node.id} d={linkPath(parent, child)} />
            ))}
          </svg>
          {drag && (
            <svg className="move-gaps" aria-hidden="true">
              {drag.gaps.map((gap) => {
                const active = dragTarget?.gap === gap;
                return gap.empty ? (
                  <circle
                    key={gap.parentId + ":" + gap.index}
                    className={"move-gap-empty" + (active ? " active" : "")}
                    cx={gap.x}
                    cy={gap.y + gap.height / 2}
                    r={active ? 9 : 4}
                    vectorEffect="non-scaling-stroke"
                  />
                ) : (
                  <line
                    key={gap.parentId + ":" + gap.index}
                    className={"move-gap-line" + (active ? " active" : "")}
                    x1={gap.x}
                    y1={gap.y - 6}
                    x2={gap.x}
                    y2={gap.y + gap.height + 6}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </svg>
          )}
          {layout.boxes.map((box) => {
            const isCollapsed = collapsed.has(box.node.id);
            const isTooEarly = tooEarlyIds.has(box.node.id);
            return (
              <div
                key={box.node.id}
                ref={(el) => {
                  if (el) nodeEls.current.set(box.node.id, el);
                  else nodeEls.current.delete(box.node.id);
                }}
                className={`node node-${box.node.kind}${box.node.id === state.selectedId ? " selected" : ""}${isCollapsed ? " collapsed" : ""}${box.node.id === state.cutId ? " cut" : ""}${isTooEarly ? " too-early" : ""}${holdingId === box.node.id ? " holding" : ""}${drag?.nodeId === box.node.id ? " drag-source" : ""}`}
                aria-current={box.node.id === state.selectedId || undefined}
                aria-expanded={box.node.children.length > 0 ? !isCollapsed : undefined}
                style={{ left: box.x, top: box.y, width: box.width, minHeight: minHeights.get(box.node.id) }}
                onClick={(e) => {
                  if (suppressClick.current) {
                    suppressClick.current = false;
                    e.preventDefault();
                    return;
                  }
                  clickedId.current = box.node.id;
                  dispatch({ type: "select", nodeId: box.node.id });
                }}
                onDoubleClick={() => dispatch({ type: "startEdit", nodeId: box.node.id })}
                onPointerDown={(e) => startLongPress(e, box)}
                onDragStart={(e) => e.preventDefault()}
              >
                <div className="node-meta">
                  {box.node.kind === "idea" && <span className="node-icon" aria-label="想法">💡</span>}
                  <time
                    dateTime={box.node.time.replace(" ", "T")}
                    title={isTooEarly ? `${box.node.time}：时间早于父结点` : box.node.time}
                  >
                    {dayMarkerIds.has(box.node.id) ? box.node.time : nodeClock(box.node.time)}
                  </time>
                  {box.node.id === state.cutId && (
                    <span className="node-cut-badge" title="已剪切。选择目标结点后按 V 粘贴">
                      ✂ 已剪切
                    </span>
                  )}
                  {isCollapsed && (
                    <span className="node-hidden-count" title="已折叠，按空格键展开">
                      +{hiddenCount(box.node)}
                    </span>
                  )}
                </div>
                {box.node.id === state.editingId ? (
                  <NodeTextEditor
                    text={box.node.text}
                    onChange={(text) => dispatch({ type: "setText", text })}
                    onCommit={() => dispatch({ type: "commitEdit" })}
                    onNotice={(text) => setHint({ text })}
                    onImageLoad={() => setMeasuredImages((n) => n + 1)}
                  />
                ) : (
                  <div className="node-text">
                    <InlineMarkdown text={box.node.text} onImageLoad={() => setMeasuredImages((n) => n + 1)} />
                  </div>
                )}
                {/* 编辑时隐藏，免得和选择文字、拖动编辑框冲突。四个边只改一个方向，四个角同时改宽高。 */}
                {box.node.id !== state.editingId && (
                  <>
                    {RESIZE_SIDES.map((side) => (
                      <div
                        key={side}
                        className={`node-resize node-resize-${side}`}
                        title={side.length === 2 ? "拖动可同时调整宽高" : "拖动可调整大小"}
                        onPointerDown={(e) => startResize(e, box.node.id, side)}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                      />
                    ))}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {drag && dragNode && (
        <div
          ref={ghostEl}
          className={"drag-ghost node node-" + dragNode.kind}
          aria-hidden="true"
          style={{
            width: drag.box.width,
            minHeight: drag.box.height,
            transform: "translate(-50%, -50%) scale(" + drag.scale + ")",
          }}
        >
          <div className="node-meta">
            {dragNode.kind === "idea" && <span className="node-icon" aria-label="想法">💡</span>}
            <time dateTime={dragNode.time.replace(" ", "T")}>{nodeClock(dragNode.time)}</time>
          </div>
          <div className="node-text">{dragNode.text}</div>
        </div>
      )}
      {drag && (
        <div className="drag-hint" role="status">
          {dragTarget ? dragTarget.label + (dragTarget.unchanged ? "（位置不变）" : "") : "将结点拖至两个结点之间的空隙"}
        </div>
      )}
      {hint && (
        <div className="hint" role="status">
          {hint.text}
        </div>
      )}
      {editingTime && selected && (
        <TimeDialog
          time={selected.time}
          onConfirm={(time) => {
            setEditingTime(false);
            attempt({ type: "setTime", time });
          }}
          onCancel={() => setEditingTime(false)}
        />
      )}
      {confirmingDelete && selected && (
        <ConfirmDialog
          message={deleteMessage(selected)}
          confirmLabel="删除"
          onConfirm={() => {
            setConfirmingDelete(false);
            dispatch({ type: "deleteSubtree" });
          }}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
    </div>
  );
}

/** 删除前确认的提示：结点第一行文字，以及会一起删除的结点数。 */
function deleteMessage(node: TreeNode): string {
  const descendants = hiddenCount(node);
  const name = node.text.split("\n")[0] || "（空结点）";
  return `删除“${name}”${descendants > 0 ? `及其下级 ${descendants} 个结点` : ""}？可使用 Ctrl+Z 撤销。`;
}

/** 修改结点时间：日期和时间两个输入框，Enter 确认，Esc 取消。 */
function TimeDialog({
  time,
  onConfirm,
  onCancel,
}: {
  time: string;
  onConfirm: (time: string) => void;
  onCancel: () => void;
}) {
  const [date, setDate] = useState(nodeDate(time));
  const [clock, setClock] = useState(nodeClock(time));

  function submit(e: FormEvent) {
    e.preventDefault();
    onConfirm(`${date} ${clock}`);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        className="sm:max-w-sm"
        onKeyDown={(e) => {
          if (e.key !== "Escape") e.stopPropagation();
        }}
      >
        <DialogHeader>
          <DialogTitle>修改结点时间</DialogTitle>
          <DialogDescription>Enter 确认，Esc 取消。</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="node-time-date">日期和时间</Label>
            <div className="flex gap-2">
              <Input
                id="node-time-date"
                type="date"
                required
                autoFocus
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="flex-1"
              />
              <Input
                type="time"
                required
                aria-label="时刻"
                value={clock}
                onChange={(e) => setClock(e.target.value)}
                className="w-32"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              取消
            </Button>
            <Button type="submit">保存</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 修改标题：Enter 或点到别处确认，Esc 取消。 */
function TitleEditor({
  title,
  onConfirm,
  onCancel,
}: {
  title: string;
  onConfirm: (title: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(title);
  // 确认或取消后输入框被移除，这时的失焦不能再确认一次。
  const done = useRef(false);

  function finish(confirm: boolean) {
    if (done.current) return;
    done.current = true;
    if (confirm) onConfirm(value);
    else onCancel();
  }

  return (
    <input
      className="mx-8 mt-6 mb-3 block w-[calc(100%_-_4rem)] rounded-md border bg-transparent px-2 py-1 text-3xl font-semibold tracking-tight outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
      aria-label="笔记标题"
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          finish(e.key === "Enter");
        }
      }}
      // 和结点编辑一样：切换窗口导致的失焦不算。
      onBlur={() => {
        if (document.hasFocus()) finish(true);
      }}
    />
  );
}

function NodeTextEditor({
  text,
  onChange,
  onCommit,
  onNotice,
  onImageLoad,
}: {
  text: string;
  onChange: (text: string) => void;
  onCommit: () => void;
  /** 给用户的提示（图片上传失败等）。 */
  onNotice?: (text: string) => void;
  /** 图片加载完成后通知画布重新测量结点高度。 */
  onImageLoad?: () => void;
}) {
  const counter = useRef(0);
  const nextId = useCallback(() => "b" + ++counter.current, []);
  // 编辑时按块显示：文本块是可编辑的 textarea，图片块直接显示图片。
  const [blocks, setBlocks] = useState<EditorBlock[]>(() => {
    const parsed = splitEditorBlocks(text, nextId);
    // 最后是图片时补一个空文本块，方便在图片后面继续输入。
    if (parsed.at(-1)?.kind === "image") parsed.push({ id: nextId(), kind: "text", text: "" });
    return parsed;
  });
  // 粘贴上传是异步的，回调里要用最新的块，不能依赖渲染时的闭包。
  const blocksRef = useRef(blocks);
  const textareas = useRef(new Map<string, HTMLTextAreaElement>());
  /** 图片插入后要把光标放到的位置。 */
  const pendingFocus = useRef<{ id: string; position: number } | null>(null);

  const update = useCallback(
    (next: EditorBlock[], focus?: { id: string; position: number }) => {
      blocksRef.current = next;
      setBlocks(next);
      onChange(serializeEditorBlocks(next));
      if (focus) pendingFocus.current = focus;
    },
    [onChange],
  );

  // 进入编辑时聚焦最后一个文本块并把光标放到末尾。不让浏览器滚动，滚动由选中结点的居中逻辑负责。
  useEffect(() => {
    const last = [...blocksRef.current].reverse().find((block) => block.kind === "text");
    const el = last && textareas.current.get(last.id);
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  // 插入图片后，等新的块渲染出来再把光标放到图片后面。
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    const el = textareas.current.get(pending.id);
    if (!el) return;
    pendingFocus.current = null;
    el.focus({ preventScroll: true });
    const position = Math.min(pending.position, el.value.length);
    el.setSelectionRange(position, position);
  }, [blocks]);

  function changeText(id: string, value: string) {
    update(
      blocksRef.current.map((block): EditorBlock =>
        block.id === id && block.kind === "text" ? { ...block, text: value } : block,
      ),
    );
  }

  /** 只删图片本身，文字块保持不变；至少留一个文本块可以继续输入。 */
  function removeImage(id: string) {
    const next = blocksRef.current.filter((block) => block.id !== id);
    if (!next.some((block) => block.kind === "text")) next.push({ id: nextId(), kind: "text", text: "" });
    update(next);
  }

  /**
   * 粘贴剪贴板里的图片（Snipaste 截图后按 Ctrl+V）：上传后在光标处插入图片块。
   * 剪贴板里没有图片时什么都不做，交给浏览器正常粘贴文字。
   */
  async function onPaste(e: ReactClipboardEvent<HTMLTextAreaElement>, blockId: string) {
    const files = [...e.clipboardData.items]
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (files.length === 0) return;

    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;

    let images: ImageSpec[];
    try {
      onNotice?.("图片上传中…");
      images = await Promise.all(
        files.map(async (file) => ({ alt: "图片", src: (await uploadImage(file)).url })),
      );
    } catch (error) {
      onNotice?.("图片上传失败：" + (error instanceof Error ? error.message : String(error)));
      return;
    }

    const result = insertImageBlocks(blocksRef.current, blockId, start, end, images, nextId);
    if (!result) return;
    update(result.blocks, { id: result.focusId, position: 0 });
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    // 输入法正在组字时，Enter 和 Esc 属于输入法。
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
      e.preventDefault();
      onCommit();
    }
  }

  return (
    <div
      className="node-editor-blocks"
      // 在编辑区内部换焦点（比如点到另一个文本块）不算结束编辑；点到外面才算。
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && e.currentTarget.contains(next)) return;
        if (document.hasFocus()) onCommit();
      }}
    >
      {blocks.map((block) =>
        block.kind === "image" ? (
          <figure key={block.id} className="node-image-block">
            <img
              className="node-image"
              src={block.src}
              alt={block.alt}
              onLoad={onImageLoad}
              onError={onImageLoad}
            />
            <button
              type="button"
              className="node-image-remove"
              title="删除这张图片"
              aria-label="删除图片"
              // 不抢走文本框的焦点，否则会被当成点到别处、结束编辑。
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => removeImage(block.id)}
            >
              ×
            </button>
          </figure>
        ) : (
          <textarea
            key={block.id}
            ref={(el) => {
              if (el) textareas.current.set(block.id, el);
              else textareas.current.delete(block.id);
            }}
            className="node-text node-editor"
            value={block.text}
            rows={1}
            onChange={(e) => changeText(block.id, e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(e) => onPaste(e, block.id)}
          />
        ),
      )}
    </div>
  );
}

function linkPath(parent: NodeBox, child: NodeBox): string {
  const x1 = parent.x + parent.width / 2;
  const y1 = parent.y + parent.height;
  const x2 = child.x + child.width / 2;
  const y2 = child.y;
  const midY = (y1 + y2) / 2;
  return `M${x1},${y1} C${x1},${midY} ${x2},${midY} ${x2},${y2}`;
}

/** d3-zoom 的默认过滤：忽略右键；Ctrl+滚轮是触控板的双指缩放。 */
function defaultZoomFilter(e: Event): boolean {
  const { ctrlKey, button } = e as MouseEvent;
  return (!ctrlKey || e.type === "wheel") && !button;
}

function isTextInput(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")
  );
}

/** 结点边框的拖动把手：拖它调整大小，不要同时平移画布。 */
function isResizeHandle(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(".node-resize") !== null;
}

/** 结点上的左键拖动用来移动结点，不要同时平移画布。 */
function isNode(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(".node") !== null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
