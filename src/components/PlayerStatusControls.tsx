import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Coins, Globe2, X } from 'lucide-react';
import type { PlayerStatus } from '../lib/playerOngoingEffects';
import { cn } from '../lib/utils';

type Category = 'rules' | 'wealth';
type Props = { status: PlayerStatus; side: string; other: string };
const groups = [
  { key: 'rules', label: '全局影响', Icon: Globe2, unit: '项' },
  { key: 'wealth', label: '财富指示物', Icon: Coins, unit: '个' }
] as const;

// Store only the open category. Server updates can change a contribution or
// remove a rule while its panel is open, even when the count is unchanged.
export function PlayerStatusControls({ status, side, other }: Props) {
  const [open, setOpen] = useState<Category | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const totals = { rules: status.rules.length, wealth: status.wealth };
  const visible = open !== null;
  useEffect(() => {
    if (!visible) return;
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, [visible]);

  return (
    <div className="relative z-10 grid w-full shrink-0 grid-cols-2 gap-1" data-player-status={side}>
      {groups.map(({ key, label, Icon, unit }) => (
        <button key={key} type="button" aria-haspopup="dialog"
          aria-label={side + label + ' ' + totals[key] + ' ' + unit + '，查看来源'}
          title={side + label + ' · 查看来源'}
          onClick={event => { event.stopPropagation(); setOpen(key); }}
          className={cn(
            "flex h-8 min-w-0 items-center justify-center gap-0.5 rounded-lg border font-bold tabular-nums shadow-inner transition-colors md:h-9 md:gap-1",
            !totals[key] ? "border-white/10 bg-zinc-950/50 text-white/55 hover:text-white" :
            key === 'rules' ? "border-violet-300/70 bg-violet-950/90 text-violet-100 hover:bg-violet-900" :
              "border-amber-300/70 bg-amber-950/90 text-amber-100 hover:bg-amber-900"
          )}>
          <Icon aria-hidden className="h-3.5 min-w-0 md:h-4 md:w-4"/>
          <span className="text-xs leading-none md:text-sm">{totals[key]}</span>
        </button>
      ))}
      {open && createPortal(
        <dialog ref={dialog} aria-label={side + '场上信息'}
          onCancel={event => { event.preventDefault(); setOpen(null); }}
          onClose={() => { if (!dialog.current?.open) setOpen(null); }}
          onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); setOpen(null); } }}
          onContextMenu={event => { event.preventDefault(); event.stopPropagation(); setOpen(null); }}
          onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) setOpen(null); }}
          className="m-auto max-h-[86dvh] w-[min(27rem,92vw)] overflow-hidden rounded-2xl border border-white/15 bg-[#151826] p-0 text-white shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm">
          <div className="flex max-h-[85dvh] flex-col">
            <header className="flex shrink-0 items-center justify-between pl-5 pr-2 pt-2">
              <h2 className="text-base font-bold tracking-wide">{side}场上信息</h2>
              <button type="button" aria-label="关闭" onClick={() => setOpen(null)}
                className="rounded-full p-3 text-slate-300 hover:bg-white/10 hover:text-white"><X aria-hidden className="size-5" /></button>
            </header>
            <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-white/10 px-3 pt-1">
              {groups.map(({ key, label, Icon }) => (
                <button key={key} type="button" aria-pressed={key === open} onClick={() => setOpen(key)}
                  className={cn("flex items-center justify-center gap-1.5 border-b-2 py-2.5 text-sm font-bold tabular-nums",
                    key !== open ? "border-transparent text-slate-400 hover:text-white" :
                    key === 'rules' ? "border-violet-400 text-violet-200" : "border-amber-400 text-amber-200")}>
                  <Icon aria-hidden className="size-4" />{label}<span>{totals[key]}</span>
                </button>
              ))}
            </div>
            <div key={open} aria-live="polite" className="min-h-0 divide-y divide-white/10 overflow-y-auto overscroll-contain px-5 custom-scrollbar">
              {!totals[open] ? (
                <p className="py-8 text-center text-sm text-slate-300">{open === 'rules' ? '当前没有生效的玩家规则' : '当前没有财富指示物'}</p>
              ) : open === 'rules' ? status.rules.map((rule, i) => (
                <section key={i} className="py-4">
                  <div className="mb-2 flex items-center justify-between text-xs font-bold text-violet-200">
                    <span>{rule.temporary ? '本回合' : '持续规则'}</span>
                    <span>{rule.sources.length} 个来源</span>
                  </div>
                  <p className="text-sm leading-relaxed">{rule.description}</p>
                  <ul className="mt-2 space-y-1">
                    {rule.sources.map((source, j) => (
                      <li key={j} className="flex items-baseline justify-between gap-3 text-xs leading-5 text-slate-300">
                        <span>{source.own ? side : other} · {source.name}</span>
                        {!rule.temporary && <span className="shrink-0 tabular-nums text-slate-400">{source.location}</span>}
                      </li>
                    ))}
                  </ul>
                </section>
              )) : status.contributions.map((item, i) => (
                <div key={i} className="flex items-center justify-between gap-3 py-4">
                  <div>
                    <div className="text-sm font-semibold">{item.name}</div>
                    <div className="mt-1 text-xs leading-5 text-slate-300">
                      {item.target && <span>授予 {item.target} · </span>}{item.location}
                    </div>
                  </div>
                  <span className="text-lg font-bold tabular-nums text-amber-200">+{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </dialog>, document.body
      )}
    </div>
  );
}
