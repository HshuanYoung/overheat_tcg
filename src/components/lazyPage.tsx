import React, { lazy } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';

export function PageLoadFailure({ onClose }: { onClose?: () => void }) {
  return (
    <div className={onClose
      ? 'fixed inset-0 z-[3000] grid place-items-center bg-black/80 p-5'
      : 'grid min-h-full place-items-center px-5 py-24'}>
      <section role="alert" className="w-full max-w-md rounded-2xl border border-white/10 bg-zinc-950 p-6 shadow-2xl">
        <h1 className="text-xl font-bold text-white">{onClose ? '规则书加载失败' : '页面加载失败'}</h1>
        <p className="mt-3 text-sm leading-6 text-zinc-300">
          页面资源可能已更新，或网络连接暂时中断。
          {onClose ? '请先关闭提示，保存当前内容后再刷新。' : '请检查网络后刷新当前页面。刷新会丢失未保存的修改。'}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-3 text-sm font-bold">
          {onClose ? (
            <button type="button" onClick={onClose} className="rounded-lg bg-white px-4 py-3 text-black">关闭提示</button>
          ) : (
            <>
              <button type="button" onClick={() => window.location.reload()} className="flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-3 text-black hover:bg-orange-400">
                <RefreshCw size={16} />刷新当前页面
              </button>
              <Link to="/" replace className="flex items-center gap-2 px-3 py-3 text-zinc-200 hover:text-white">
                <ArrowLeft size={16} />返回首页
              </Link>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

// Handle only the rejected import. Do not reload the document during editing or a battle.
export function lazyPage<Props extends object>(
  load: () => Promise<{ default: React.ComponentType<Props> }>,
  fallback: React.ComponentType<Props> = () => <PageLoadFailure />
) {
  return lazy(async () => {
    try {
      return await load();
    } catch (error) {
      console.error('页面资源加载失败', error);
      return { default: fallback };
    }
  });
}
