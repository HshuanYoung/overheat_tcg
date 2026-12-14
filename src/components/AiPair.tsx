import { useEffect, useState } from 'react';
import { Check, Copy, Monitor, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getAuthToken, webFetch } from '../auth';

type Grant = { token: string; expiresAt: number; canPublish: boolean };

export default function AiPair() {
  const [grant, setGrant] = useState<Grant>();
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!grant) return;
    const clear = window.setTimeout(() => {
      setGrant(undefined);
      setMessage('配对码已过期。需要继续操作时，请重新生成。');
    }, Math.max(0, grant.expiresAt - Date.now()));
    return () => window.clearTimeout(clear);
  }, [grant]);
  async function pair() {
    setLoading(true);
    setMessage('');
    setCopied(false);
    try {
      const response = await webFetch((import.meta.env.VITE_BACKEND_URL || '') + '/api/ai/pair', {
        method: 'POST', headers: { Authorization: 'Bearer ' + getAuthToken() }, cache: 'no-store',
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!data.token || !data.expiresAt) throw Error();
      setGrant(data);
    } catch {
      setMessage('授权失败，请检查网站登录状态后重试。');
    } finally { setLoading(false); }
  }
  async function copy() {
    if (!grant) return;
    try {
      await navigator.clipboard.writeText(grant.token);
      setCopied(true);
      setMessage('');
    } catch { setMessage('请选中上方配对码并手动复制。'); }
  }
  return (
    <main className="flex min-h-dvh items-center justify-center bg-zinc-950 px-5 py-10 text-zinc-100">
      <section className="w-full max-w-md rounded-2xl border border-white/10 bg-zinc-900 p-6 shadow-xl sm:p-8">
        <Monitor className="mb-5 text-red-500" size={34} aria-hidden />
        <h1 className="text-2xl font-black">连接本机训练面板</h1>
        <p className="mt-3 text-sm leading-6 text-zinc-300">
          在这台电脑的训练面板中粘贴配对码，即可导入套牌广场的公开卡组。管理员配对后还可手动发布和回退困难人机。
        </p>
        <p className="mt-3 text-sm leading-6 text-amber-200">
          配对码有效期为 30 分钟。请勿分享，重新生成会立即使旧码失效。
        </p>
        {grant && (
          <div className="mt-6 rounded-xl border border-white/10 bg-zinc-950 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck size={18} className="text-emerald-400" />
              {grant.canPublish ? '套牌导入、模型发布与回退' : '仅套牌导入'}
            </div>
            <code className="my-3 block select-all break-all font-mono text-sm leading-6">{grant.token}</code>
            <p className="text-xs text-zinc-400">{new Date(grant.expiresAt).toLocaleTimeString()} 失效</p>
            <button className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 p-3 font-bold hover:bg-red-500" onClick={copy}>
              {copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '已复制' : '复制配对码'}
            </button>
          </div>
        )}
        <p role="status" className="mt-3 text-sm text-red-300">{message}</p>
        <button disabled={loading} className={`mt-3 w-full rounded-lg p-3 font-bold disabled:opacity-50 ${grant ? 'bg-white/5 hover:bg-white/10' : 'bg-red-600 hover:bg-red-500'}`} onClick={pair}>
          {loading ? '授权中…' : grant ? '重新生成' : '生成配对码'}
        </button>
        <Link className="mt-5 block text-center text-sm text-zinc-400 hover:text-white" to="/web">返回网页管理</Link>
      </section>
    </main>
  );
}
