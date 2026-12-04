import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { FileText, Plus, TreePine, X } from "lucide-react";
import { initialEditorState, newNoteState, type EditorState } from "../core/commands";
import { parseNote, serializeNote, type ParseError } from "../core/format";
import { formatNodeTime, type Note } from "../core/note";
import type { NodeLocator, SearchHit } from "../core/search";
import type { OpenedFile, SaveSession } from "./saveSession";
import * as api from "./api";
import { forgetStash, startSaving, stopSaving, usePageEvents, whenSaved, type SaveStatus } from "./autosave";
import { AdminPage } from "./AdminPage";
import { ChangePasswordDialog } from "./ChangePasswordDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { NoteSearch } from "./search";
import { browserNodeSizeStorage, forgetNodeSizes, moveNodeSizes, nodeSizesStorageKey } from "./nodeSizes";
import { TreeCanvas, type FocusRequest } from "./TreeCanvas";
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
import { cn } from "@/lib/utils";

type Opened =
  | { status: "none" }
  /**
   * 重命名后 `name` 换成新文件名，`save` 和 `session` 不变，画布不会重新打开。
   * `focus` 是最近一次从搜索结果要求选中的结点。
   */
  | { status: "ok"; name: string; state: EditorState; save: SaveSession; session: number; focus?: FocusRequest }
  | { status: "error"; name: string; error: ParseError | string };

/** 每次打开笔记的编号，用作画布的 key：打开另一篇笔记时画布重新开始，重命名时不会。 */
let lastSession = 0;
function nextSession(): number {
  return ++lastSession;
}

export function App({ user, epoch, onLogout }: { user: api.AuthUser; epoch: number; onLogout: () => void }) {
  const [files, setFiles] = useState<api.NoteEntry[] | null>(null);
  const [opened, setOpened] = useState<Opened>({ status: "none" });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [askingTitle, setAskingTitle] = useState(false);
  const [deleting, setDeleting] = useState<api.NoteEntry | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({ kind: "saved" });
  const [discarding, setDiscarding] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [view, setView] = useState<"notes" | "admin">("notes");

  const refreshFiles = useCallback(() => {
    return api.listNotes().then(setFiles, (e: unknown) => setLoadError(`读取笔记列表失败：${String(e)}`));
  }, []);
  useEffect(() => {
    refreshFiles();
  }, [refreshFiles]);

  // 会话中途失效后重新登录：刷新列表，清掉失效期间留下的读取错误。
  useEffect(() => {
    if (epoch > 0) {
      setLoadError(null);
      refreshFiles();
    }
  }, [epoch, refreshFiles]);

  // 标题变了：服务器已换成按新标题命名的文件。打开的笔记和列表立即换成新名字，不等刷新列表。
  // 手动调整过的结点大小按文件名保存，也跟着搬到新名字下。
  const onRenamed = useCallback((previousName: string, name: string) => {
    moveNodeSizes(
      browserNodeSizeStorage,
      nodeSizesStorageKey(user.username, previousName),
      nodeSizesStorageKey(user.username, name),
    );
    setOpened((o) => (o.status === "ok" && o.name === previousName ? { ...o, name } : o));
    setFiles((fs) => fs?.map((f) => (f.name === previousName ? { ...f, name } : f)) ?? fs);
  }, [user.username]);

  // 打开着的笔记的自动保存。换成别的笔记（或者关掉）时停掉旧的。
  const saveRef = useRef<SaveSession | null>(null);
  function show(next: Opened) {
    const save = next.status === "ok" ? next.save : null;
    if (saveRef.current && saveRef.current !== save) stopSaving(saveRef.current);
    saveRef.current = save;
    setOpened(next);
  }
  function startSession(file: OpenedFile, fresh = false): SaveSession {
    return startSaving(file, { onStatus: setSaveStatus, onRenamed, onSaved: refreshFiles }, fresh);
  }
  usePageEvents(opened.status === "ok" ? opened.save : null);

  const onNoteChange = useCallback((note: Note) => saveRef.current?.change(serializeNote(note), note.title), []);

  // Ctrl+N 新建笔记。注意：普通的 Chrome 标签页里浏览器会抢先处理 Ctrl+N（打开新窗口），
  // 只有把页面安装成应用窗口时才收得到，所以侧栏里另有一个“新建笔记”按钮。
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setAskingTitle(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  async function createNote(title: string) {
    setAskingTitle(false);
    try {
      const state = newNoteState(title, formatNodeTime(new Date()));
      const { name, version } = await api.createNote(title, serializeNote(state.note));
      await refreshFiles();
      setSaveStatus({ kind: "saved" });
      const save = startSession({ name, title, version }, true);
      show({ status: "ok", name, state, save, session: nextSession() });
      setLoadError(null);
    } catch (e) {
      setLoadError(`新建笔记失败：${String(e)}`);
    }
  }

  /** 打开笔记；给了 `hit`（搜索结果）时选中并居中那个结点。 */
  async function openFile(name: string, hit?: NodeLocator) {
    if (opened.status === "ok" && name === opened.name) {
      if (hit) setOpened({ ...opened, focus: { target: hit } });
      return;
    }
    await loadFile(name, hit);
  }

  async function loadFile(name: string, hit?: NodeLocator) {
    try {
      await whenSaved();
      const { text, version } = await api.readNote(name);
      const result = parseNote(text);
      if (!result.ok) {
        show({ status: "error", name, error: result.error });
        return;
      }
      setSaveStatus({ kind: "saved" });
      const save = startSession({ name, title: result.note.title, version });
      const restored = save.restored && parseNote(save.restored.text);
      if (restored && !restored.ok) {
        stopSaving(save, "discard");
        show({ status: "error", name, error: `本地暂存的内容无法解析，已丢弃。请重新打开笔记：第 ${restored.error.line} 行：${restored.error.message}` });
        return;
      }
      show({
        status: "ok",
        name,
        state: initialEditorState(restored ? restored.note : result.note),
        save,
        session: nextSession(),
        focus: hit && { target: hit },
      });
      if (restored) save.flush();
    } catch (e) {
      show({ status: "error", name, error: `读取笔记失败：${String(e)}` });
    }
  }

  /** 冲突后用户选择放弃这里的修改：清掉暂存，重新读服务器上的版本。 */
  async function discardLocalChanges() {
    setDiscarding(false);
    if (opened.status !== "ok") return;
    const { save } = opened;
    stopSaving(save, "discard");
    await save.settled();
    await loadFile(save.fileName);
  }

  async function deleteNote(file: api.NoteEntry) {
    setDeleting(null);
    try {
      const isOpened = file.name === openedName;
      const save = isOpened && opened.status === "ok" ? opened.save : null;
      if (isOpened) {
        if (save) stopSaving(save, "discard");
        show({ status: "none" });
      }
      await whenSaved();
      const name = save ? save.fileName : file.name;
      forgetStash(name);
      await api.deleteNote(name);
      forgetNodeSizes(browserNodeSizeStorage, nodeSizesStorageKey(user.username, name));
      await refreshFiles();
      setLoadError(null);
    } catch (e) {
      setLoadError(`删除笔记失败：${String(e)}`);
    }
  }

  const openedName = opened.status === "none" ? null : opened.name;

  function openHit(name: string, hit: SearchHit) {
    (document.activeElement as HTMLElement | null)?.blur();
    openFile(name, hit);
  }

  return (
    <div className="flex h-screen">
      <aside className="flex w-64 shrink-0 flex-col gap-3 border-r bg-muted/30 p-3">
        <div className="flex items-center gap-2 px-1 py-1.5 text-sm font-semibold tracking-tight">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <TreePine className="size-4" />
          </span>
          tree-note
        </div>
        <Button className="w-full justify-start" onClick={() => setAskingTitle(true)}>
          <Plus className="size-4" />
          新建笔记
          <kbd className="ml-auto rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            Ctrl N
          </kbd>
        </Button>
        {loadError && (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs leading-relaxed text-destructive">
            {loadError}
          </div>
        )}
        <NoteSearch onOpen={openHit}>
          {files === null && !loadError && <p className="px-1 text-xs text-muted-foreground">读取笔记列表…</p>}
          {files !== null && files.length === 0 && <p className="px-1 text-xs text-muted-foreground">暂无笔记</p>}
          <ul className="flex flex-col gap-0.5">
            {(files ?? []).map((file) => {
              const isActive = file.name === openedName;
              return (
                <li
                  key={file.name}
                  className={cn(
                    "group flex items-center rounded-md",
                    isActive ? "bg-sidebar-active" : "sidebar-row",
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 flex-col items-start gap-0.5 px-2.5 py-2 text-left"
                    onClick={() => openFile(file.name)}
                  >
                    <span
                      className={cn(
                        "w-full truncate text-sm",
                        isActive ? "font-medium text-accent-foreground" : "text-foreground",
                      )}
                    >
                      {noteName(file)}
                    </span>
                    <span className="text-xs text-muted-foreground">{formatModified(file.lastModified)}</span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="mr-1 size-7 shrink-0 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                    title="删除笔记"
                    aria-label={`删除 ${noteName(file)}`}
                    onClick={() => setDeleting(file)}
                  >
                    <X className="size-3.5" />
                  </Button>
                </li>
              );
            })}
          </ul>
        </NoteSearch>
        <div className="mt-auto flex flex-col gap-1 border-t pt-3">
          <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">{user.username}</div>
          {user.role === "admin" && (
            <Button
              variant="ghost"
              size="sm"
              className="justify-start"
              onClick={() => setView(view === "admin" ? "notes" : "admin")}
            >
              {view === "admin" ? "返回笔记" : "管理"}
            </Button>
          )}
          <Button variant="ghost" size="sm" className="justify-start" onClick={() => setChangingPassword(true)}>
            修改密码
          </Button>
          <Button variant="ghost" size="sm" className="justify-start" onClick={onLogout}>
            退出登录
          </Button>
        </div>
      </aside>
      <main className="relative flex-1 overflow-auto">
        {view === "admin" ? (
          <AdminPage user={user} />
        ) : (
          <>
            {opened.status === "none" && (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
                <FileText className="size-8" />
                <p className="text-sm">请从左侧选择笔记</p>
              </div>
            )}
            {opened.status === "error" && <ParseErrorView name={opened.name} error={opened.error} />}
            {opened.status === "ok" && (
              <>
                <SaveIndicator status={saveStatus} onDiscard={() => setDiscarding(true)} />
                <TreeCanvas
                  key={opened.session}
                  initialState={opened.state}
                  focus={opened.focus}
                  onNoteChange={onNoteChange}
                  sizeStorageKey={nodeSizesStorageKey(user.username, opened.name)}
                />
              </>
            )}
            {askingTitle && <TitlePrompt onConfirm={createNote} onCancel={() => setAskingTitle(false)} />}
            {deleting && (
              <ConfirmDialog
                message={`删除笔记“${noteName(deleting)}”？文件 ${deleting.name} 将被永久删除，此操作不可撤销。`}
                confirmLabel="删除"
                onConfirm={() => deleteNote(deleting)}
                onCancel={() => setDeleting(null)}
              />
            )}
            {discarding && (
              <ConfirmDialog
                message="放弃尚未保存的修改，并重新载入服务器上的版本？已放弃的修改无法恢复。"
                confirmLabel="放弃并刷新"
                onConfirm={discardLocalChanges}
                onCancel={() => setDiscarding(false)}
              />
            )}
            {changingPassword && <ChangePasswordDialog onClose={() => setChangingPassword(false)} />}
          </>
        )}
      </main>
    </div>
  );
}

function TitlePrompt({ onConfirm, onCancel }: { onConfirm: (title: string) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (trimmed) onConfirm(trimmed);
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
          <DialogTitle>新建笔记</DialogTitle>
          <DialogDescription>输入新笔记的标题。</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="new-note-title">标题</Label>
            <Input
              id="new-note-title"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：产品评审记录"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              取消
            </Button>
            <Button type="submit" disabled={!title.trim()}>
              创建
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SaveIndicator({ status, onDiscard }: { status: SaveStatus; onDiscard: () => void }) {
  const base =
    "absolute right-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-md border bg-background/90 px-2.5 py-1.5 text-xs shadow-sm backdrop-blur";
  if (status.kind === "conflict" || status.kind === "error") {
    return (
      <div className={cn(base, "border-destructive/30 bg-destructive/5 text-destructive")}>
        <span>
          {status.kind === "conflict" ? "该笔记已在其他位置被修改，请刷新" : `保存失败：${status.message}（内容已暂存于浏览器）`}
        </span>
        <button
          type="button"
          className="shrink-0 font-medium underline underline-offset-2 hover:opacity-80"
          onClick={onDiscard}
        >
          放弃本地修改并刷新
        </button>
      </div>
    );
  }
  if (status.kind === "unsaved") {
    return (
      <div className={cn(base, "border-destructive/30 bg-destructive/5 text-destructive")}>
        未保存（网络异常，内容已暂存于浏览器，正在自动重试）
      </div>
    );
  }
  if (status.kind === "pending") return <div className={cn(base, "text-muted-foreground")}>未保存…</div>;
  if (status.kind === "saving") return <div className={cn(base, "text-muted-foreground")}>保存中…</div>;
  return <div className={cn(base, "text-muted-foreground")}>已保存</div>;
}

function ParseErrorView({ name, error }: { name: string; error: ParseError | string }) {
  return (
    <div className="mx-auto max-w-2xl p-8">
      <h2 className="mb-2 text-base font-semibold text-destructive">无法打开 {name}</h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {typeof error === "string" ? error : `第 ${error.line} 行：${error.message}`}
      </p>
    </div>
  );
}

function noteName(file: api.NoteEntry): string {
  return file.name.replace(/\.md$/i, "");
}

function formatModified(ms: number): string {
  return formatNodeTime(new Date(ms));
}
