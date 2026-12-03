// 管理页：用户列表（含笔记数量和占用空间，不含笔记内容）、新建用户、按行的重置密码/禁用启用/修改角色。
// 针对自己的禁用、改角色不渲染，服务器也会拒绝；重置自己的密码是允许的（重置后自己的会话也会失效）。

import { useEffect, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import type { Role } from "../server/accounts";
import * as api from "./api";
import { HttpError } from "./api";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export function AdminPage({ user }: { user: api.AuthUser }) {
  const [users, setUsers] = useState<api.AdminUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [resetTarget, setResetTarget] = useState<string | null>(null);

  function refresh() {
    return api.adminListUsers().then(setUsers, (e: unknown) => setError(`读取用户列表失败：${String(e)}`));
  }
  useEffect(() => {
    refresh();
  }, []);

  async function run(action: () => Promise<unknown>, prefix: string) {
    try {
      await action();
      setError(null);
      await refresh();
    } catch (e) {
      setError(e instanceof HttpError ? e.message : `${prefix}：${String(e)}`);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-6 md:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">用户管理</h2>
          <p className="text-sm text-muted-foreground">管理账号、角色和状态。</p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          新建用户
        </Button>
      </div>
      {error && (
        <div className="w-full rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {users === null && !error && (
        <div className="flex w-full items-center justify-center rounded-lg border border-dashed p-10 text-sm text-muted-foreground">
          读取用户列表…
        </div>
      )}
      {users !== null && (
        <div className="w-full overflow-hidden rounded-lg border bg-card">
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead className="px-4">用户名</TableHead>
                <TableHead className="px-4">角色</TableHead>
                <TableHead className="px-4">状态</TableHead>
                <TableHead className="px-4">创建时间</TableHead>
                <TableHead className="px-4">最后登录</TableHead>
                <TableHead className="px-4">笔记数量</TableHead>
                <TableHead className="px-4">占用空间</TableHead>
                <TableHead className="px-4 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => {
                const isSelf = u.username === user.username;
                return (
                  <TableRow key={u.username}>
                    <TableCell className="px-4 font-medium">{u.username}</TableCell>
                    <TableCell className="px-4">{roleLabel(u.role)}</TableCell>
                    <TableCell className="px-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            u.status === "active" ? "bg-emerald-500" : "bg-destructive",
                          )}
                        />
                        {u.status === "active" ? "正常" : "已禁用"}
                      </span>
                    </TableCell>
                    <TableCell className="px-4 text-muted-foreground">{formatTime(u.createdAt)}</TableCell>
                    <TableCell className="px-4 text-muted-foreground">
                      {u.lastLoginAt === null ? "从未登录" : formatTime(u.lastLoginAt)}
                    </TableCell>
                    <TableCell className="px-4 tabular-nums">{u.noteCount}</TableCell>
                    <TableCell className="px-4 tabular-nums">{formatBytes(u.diskBytes)}</TableCell>
                    <TableCell className="px-4">
                      <div className="flex justify-end gap-1.5">
                        <Button variant="outline" size="sm" onClick={() => setResetTarget(u.username)}>
                          重置密码
                        </Button>
                        {!isSelf && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                run(
                                  () =>
                                    api.adminSetStatus(
                                      u.username,
                                      u.status === "active" ? "disabled" : "active",
                                    ),
                                  "修改用户状态失败",
                                )
                              }
                            >
                              {u.status === "active" ? "禁用" : "启用"}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                run(
                                  () =>
                                    api.adminSetRole(
                                      u.username,
                                      u.role === "admin" ? "user" : "admin",
                                    ),
                                  "修改用户角色失败",
                                )
                              }
                            >
                              {u.role === "admin" ? "设为普通用户" : "设为管理员"}
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {creating && (
        <CreateUserDialog
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            refresh();
          }}
        />
      )}
      {resetTarget && <ResetPasswordDialog username={resetTarget} onClose={() => setResetTarget(null)} />}
    </div>
  );
}

function CreateUserDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.adminCreateUser(username.trim(), password, role);
      onCreated();
    } catch (err) {
      // 服务器消息原文显示，用户名重复（409）等错误用户能直接看懂。
      setError(err instanceof HttpError ? err.message : `新建用户失败：${String(err)}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        onKeyDown={(e) => {
          if (e.key !== "Escape") e.stopPropagation();
        }}
      >
        <DialogHeader>
          <DialogTitle>新建用户</DialogTitle>
          <DialogDescription>创建一个新账号并设置初始密码。</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="new-user-name">用户名</Label>
            <Input id="new-user-name" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-user-password">初始密码（至少 8 个字符）</Label>
            <Input
              id="new-user-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-user-role">角色</Label>
            <select
              id="new-user-role"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="border-input flex h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
            >
              <option value="user">普通用户</option>
              <option value="admin">管理员</option>
            </select>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={submitting || !username.trim() || !password}>
              {submitting ? "创建中…" : "创建"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordDialog({ username, onClose }: { username: string; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.adminResetPassword(username, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof HttpError ? err.message : `重置密码失败：${String(err)}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        onKeyDown={(e) => {
          if (e.key !== "Escape") e.stopPropagation();
        }}
      >
        <DialogHeader>
          <DialogTitle>重置密码</DialogTitle>
          <DialogDescription>为 {username} 设置新密码，该用户需要重新登录。</DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">已重置 {username} 的密码，该用户需要重新登录。</p>
            <DialogFooter>
              <Button autoFocus onClick={onClose}>
                关闭
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form className="grid gap-4" onSubmit={submit}>
            <div className="grid gap-2">
              <Label htmlFor="reset-password">新密码（至少 8 个字符）</Label>
              <Input
                id="reset-password"
                type="password"
                autoFocus
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                取消
              </Button>
              <Button type="submit" disabled={submitting || !password}>
                {submitting ? "重置中…" : "重置密码"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function roleLabel(role: Role): string {
  return role === "admin" ? "管理员" : "普通用户";
}

function formatTime(ms: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
