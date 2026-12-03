// 侧栏的全文搜索：输入关键词后调用服务器接口在所有笔记里搜索，结果代替笔记列表显示。
// Enter 打开第一条结果，Esc 清空。
//
// 搜索前先把还在防抖的改动立即写入并等队列清空，打开着的笔记的最新内容服务器也能看到。

import { useEffect, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import type { SearchHit } from "../core/search";
import { searchNotes } from "./api";
import { flushSaves } from "./autosave";
import { Input } from "@/components/ui/input";

/** 输入停顿这么久之后才搜索。 */
const DEBOUNCE_MS = 150;
/** 最多显示的结果数。 */
const MAX_SHOWN = 200;

type SearchResult =
  | { status: "searching" }
  /** `query` 是得出这些结果的查询；新的查询还在搜索时，旧结果照样显示。 */
  | { status: "done"; query: string; hits: SearchHit[] }
  | { status: "error"; message: string };

interface NoteSearchProps {
  onOpen: (name: string, hit: SearchHit) => void;
  /** 没有在搜索时显示的内容（笔记列表）。 */
  children: ReactNode;
}

export function NoteSearch({ onOpen, children }: NoteSearchProps) {
  const [query, setQuery] = useState("");
  const result = useNoteSearch(query);

  function open(hit: SearchHit) {
    onOpen(hit.file, hit);
  }

  return (
    <>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="h-9 pl-8"
          type="search"
          aria-label="搜索所有笔记"
          placeholder="搜索所有笔记"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") {
              e.preventDefault();
              setQuery("");
              e.currentTarget.blur();
            } else if (e.key === "Enter") {
              e.preventDefault();
              // 只打开当前查询的结果，不打开上一次查询留下的。
              if (result?.status === "done" && result.query === query && result.hits.length > 0) {
                open(result.hits[0]);
              }
            }
          }}
        />
      </div>
      {result ? <SearchResults result={result} onOpen={open} /> : children}
    </>
  );
}

/** 查询为空时返回 null。 */
function useNoteSearch(query: string): SearchResult | null {
  const [result, setResult] = useState<SearchResult | null>(null);
  const blank = query.trim() === "";

  useEffect(() => {
    if (blank) {
      setResult(null);
      return;
    }
    setResult((r) => r ?? { status: "searching" });
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        await flushSaves();
        const hits = await searchNotes(query);
        if (!cancelled) setResult({ status: "done", query, hits });
      } catch (e) {
        if (!cancelled) setResult({ status: "error", message: `搜索失败：${String(e)}` });
      }
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, blank]);

  return result;
}

function SearchResults({ result, onOpen }: { result: SearchResult; onOpen: (hit: SearchHit) => void }) {
  if (result.status === "searching") {
    return <p className="px-1 py-1 text-xs text-muted-foreground">搜索中…</p>;
  }
  if (result.status === "error") {
    return (
      <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">
        {result.message}
      </p>
    );
  }
  const { hits } = result;
  if (hits.length === 0) return <p className="px-1 py-1 text-xs text-muted-foreground">未找到匹配结果</p>;
  return (
    <>
      <div className="px-1 text-xs text-muted-foreground">
        {hits.length} 条结果{hits.length > MAX_SHOWN && `，只显示前 ${MAX_SHOWN} 条`}
      </div>
      <ul className="flex flex-col gap-0.5">
        {hits.slice(0, MAX_SHOWN).map((hit) => {
          return (
            <li key={`${hit.file}:${hit.inTitle ? "title" : hit.path.join(".")}`}>
              <button
                type="button"
                className="flex w-full flex-col gap-1 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent"
                onClick={() => onOpen(hit)}
              >
                <span className="flex w-full items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-medium">
                    {hit.inTitle ? <Highlighted hit={hit} /> : hit.title}
                  </span>
                  <time className="shrink-0 text-xs text-muted-foreground" dateTime={hit.time.replace(" ", "T")}>
                    {hit.time}
                  </time>
                </span>
                {!hit.inTitle && (
                  <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    <Highlighted hit={hit} />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Highlighted({ hit }: { hit: SearchHit }) {
  return (
    <>
      {hit.snippet.map((part, i) =>
        part.match ? (
          <mark key={i} className="rounded-sm bg-yellow-200/80 px-0.5 text-yellow-950">
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </>
  );
}
