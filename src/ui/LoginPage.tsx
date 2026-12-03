// 登录表单：全屏（还没登录）或盖在 App 上的遮罩（会话失效）两种用法。
// 错误消息直接用服务器返回的原文（“用户名或密码错误”等）。

import { useState, type FormEvent } from "react";
import { TreePine } from "lucide-react";
import { HttpError, login, type AuthUser } from "./api";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function LoginPage({ notice, onLogin }: { notice?: string | null; onLogin: (user: AuthUser) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      onLogin(await login(username, password));
    } catch (err) {
      setError(err instanceof HttpError ? err.message : `登录失败：${String(err)}`);
      setSubmitting(false);
    }
  }

  return (
    <form className="w-full max-w-sm" onSubmit={submit}>
      <Card>
        <CardHeader>
          <div className="mb-2 flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <TreePine className="size-5" />
          </div>
          <CardTitle className="text-2xl tracking-tight">登录 tree-note</CardTitle>
          <CardDescription>使用账号和密码登录。</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {notice && (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {notice}
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor="login-username">用户名</Label>
            <Input
              id="login-username"
              autoFocus
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="login-password">密码</Label>
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </CardContent>
        <CardFooter>
          <Button className="w-full" type="submit" disabled={submitting || !username || !password}>
            {submitting ? "登录中…" : "登录"}
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}
