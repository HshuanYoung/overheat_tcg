import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, Eye, EyeOff, Hand, Loader2, MessageSquare, RefreshCw, Reply, Send, X } from 'lucide-react';
import { issueApi, IssueApiError } from '../lib/issueApi';
import { closeReasons, issueStatuses, type Issue, type IssueChange, type IssueComment } from '../lib/issues';
import { IssueAttachments } from './IssueAttachments';

export function useIssueData<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError('');
    load(signal).then(result => {
      if (!signal.aborted) setData(result);
    }).catch(e => {
      if (signal.aborted) return;
      setData(undefined);
      setError(e instanceof Error ? e.message : '加载失败，请重试');
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [load, attempt]);
  return { data, loading, error, refresh: () => setAttempt(value => value + 1) };
}

export function IssueStatus({ issue }: { issue: Issue }) {
  return (
    <div className="is-status" data-status={issue.status}>
      <span>{issue.status}</span>
      {(issue.fixedVersion || issue.closeReason) && <small>{issue.fixedVersion || issue.closeReason}</small>}
    </div>
  );
}

export function IssueTime({ timestamp }: { timestamp: number }) {
  const date = new Date(timestamp);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString('zh-CN')}>
      {date.toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false })}
    </time>
  );
}

type Action = 'admin' | 'encounter' | 'comment';

export function IssueDetail({ id }: { id: number }) {
  const read = useCallback((signal: AbortSignal) => issueApi.detail(id, signal), [id]);
  const { data, error, loading, refresh } = useIssueData(read);
  const [action, setAction] = useState<Action>();
  const [failure, setFailure] = useState<{ target: Action; message: string }>();
  const busy = !!action || loading;

  async function run(target: Action, task: () => Promise<void>) {
    if (busy) return;
    setAction(target);
    setFailure(undefined);
    try {
      await task();
      refresh();
    } catch (e) {
      setFailure({ target, message: e instanceof Error ? e.message : '操作失败，请重试' });
      if (e instanceof IssueApiError && [403, 404, 409].includes(e.status)) refresh();
    } finally {
      setAction(undefined);
    }
  }

  if (!data) return (
    <div className="is-panel is-blank" role={error ? 'alert' : 'status'}>
      {error ? (
        <>
          <CircleAlert className="text-red-400" />{error}
          <button className="is-button" onClick={refresh}>重新加载</button>
        </>
      ) : <><Loader2 className="animate-spin" />正在加载详情…</>}
    </div>
  );

  const { issue, comments, isAdmin } = data;
  return (
    <div className="space-y-5">
      <article className="is-panel space-y-5 p-5 sm:p-7">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-zinc-400">#{id}</span>
          <IssueStatus issue={issue} />
          {issue.hidden && <span className="flex items-center gap-1 text-sm text-orange-300"><EyeOff size={15} />已隐藏</span>}
          <button className="is-text ml-auto" title="刷新详情" aria-label="刷新详情" disabled={busy}
            onClick={() => { setFailure(undefined); refresh(); }}>
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
        <header>
          <h1 className="text-xl font-black leading-snug sm:text-3xl">{issue.title}</h1>
          <div className="is-meta mt-3">
            <strong className="text-zinc-200">{issue.nickname}</strong>
            <IssueTime timestamp={issue.createdAt} />
            <span>{issue.type}</span>
            <span>{issue.platform}</span>
            {issue.gameVersion && <span>游戏版本 {issue.gameVersion}</span>}
            {issue.card && <span>关联卡牌 {issue.card}</span>}
          </div>
        </header>
        <p className="whitespace-pre-wrap border-t border-white/10 pt-5 text-[15px] leading-7 text-zinc-200">{issue.description}</p>
        {!!issue.imageCount && <IssueAttachments issueId={id} count={issue.imageCount} />}
        <button className="is-button" aria-pressed={issue.encountered} disabled={busy || issue.hidden}
          title={issue.encountered ? '取消标记' : '标记为我也遇到了'}
          onClick={() => run('encounter', () => issueApi.encounter(id, !issue.encountered))}>
          {issue.encountered ? <Check size={16} /> : <Hand size={16} />}
          我也遇到了 <span className="tabular-nums">{issue.encounterCount}</span>
        </button>
        {failure?.target === 'encounter' && <p role="alert" className="is-error">{failure.message}</p>}
      </article>
      {isAdmin && (
        <Fragment key={issue.revision}>
          <IssueAdmin issue={issue} busy={busy} update={change => run('admin', () => issueApi.update(id, change))} />
        </Fragment>
      )}
      {failure?.target === 'admin' && <p role="alert" className="is-error">{failure.message}</p>}
      <Comments issue={issue} comments={comments} isAdmin={isAdmin} busy={busy}
        error={failure?.target === 'comment' ? failure.message : ''}
        run={task => run('comment', task)} />
    </div>
  );
}

function IssueAdmin({ issue, busy, update }: {
  issue: Issue; busy: boolean; update: (change: IssueChange) => void;
}) {
  const [status, setStatus] = useState(issue.status);
  const [version, setVersion] = useState(issue.fixedVersion);
  const [reason, setReason] = useState(issue.closeReason);
  const fixed = status === '已修复';
  const closed = status === '已关闭';
  const changed = status !== issue.status || (fixed && version.trim() !== issue.fixedVersion)
    || (closed && reason !== issue.closeReason);

  return (
    <div className="is-panel space-y-4 p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold">管理员操作</h2>
        <button className="is-text" disabled={busy}
          onClick={() => update({ revision: issue.revision, hidden: !issue.hidden })}>
          {issue.hidden ? <><Eye size={16} />恢复显示</> : <><EyeOff size={16} />隐藏 Issue</>}
        </button>
      </div>
      {issue.hidden ? (
        <p className="text-sm text-zinc-400">这条问题及其评论、截图已隐藏。恢复显示后可更新进度。</p>
      ) : (
        <form className="flex flex-wrap items-end gap-3 text-sm sm:flex-nowrap" onSubmit={event => {
          event.preventDefault();
          update({ revision: issue.revision, status, fixedVersion: fixed ? version.trim() : undefined,
            closeReason: closed ? reason : undefined });
        }}>
          <label className="min-w-32 flex-1">处理状态
            <select className="is-field mt-2" disabled={busy} value={status} onChange={e => setStatus(e.target.value)}>
              {issueStatuses.map(item => <option key={item}>{item}</option>)}
            </select>
          </label>
          {fixed && (
            <label className="min-w-32 flex-1">修复版本
              <input className="is-field mt-2" disabled={busy} value={version} placeholder="例如 v1.2.0" required
                maxLength={40} onChange={e => setVersion(e.target.value)} />
            </label>
          )}
          {closed && (
            <label className="min-w-32 flex-1">关闭原因
              <select className="is-field mt-2" disabled={busy} value={reason} required onChange={e => setReason(e.target.value)}>
                <option value="" disabled>选择原因</option>
                {closeReasons.map(item => <option key={item}>{item}</option>)}
              </select>
            </label>
          )}
          <button className="is-button" disabled={!changed || busy || (fixed && !version.trim()) || (closed && !reason)}>
            更新状态
          </button>
        </form>
      )}
    </div>
  );
}

function Comments({ issue, comments, isAdmin, busy, error, run }: {
  issue: Issue; comments: IssueComment[]; isAdmin: boolean; busy: boolean; error: string;
  run: (task: () => Promise<void>) => void;
}) {
  const [text, setText] = useState('');
  const [parentId, setParentId] = useState<number | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const byId = new Map(comments.map(comment => [comment.id, comment]));
  const parent = byId.get(parentId);

  return (
    <section className="is-panel p-5 sm:p-7" aria-labelledby="issue-comments">
      <h2 id="issue-comments" className="flex items-center gap-2 text-lg font-bold">
        <MessageSquare size={18} /> 评论 <span className="text-sm text-zinc-400">{comments.length}</span>
      </h2>
      <ol className="mt-2 divide-y divide-white/10">
        {comments.map(comment => {
          const target = byId.get(comment.parentId);
          return (
            <li key={comment.id} className="space-y-2 py-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <strong>{comment.nickname}</strong>
                <span className="text-xs text-zinc-400"><IssueTime timestamp={comment.createdAt} /></span>
                {!issue.hidden && (
                  <div className="ml-auto flex gap-4">
                    <button className="is-text" disabled={busy} onClick={() => {
                      setParentId(comment.id);
                      field.current?.focus();
                    }}><Reply size={15} />回复</button>
                    {isAdmin && (
                      <button className="is-text" disabled={busy} onClick={() => {
                        if (window.confirm('确认隐藏这条评论？其他评论将继续显示。')) {
                          run(() => issueApi.hideComment(issue.id, comment.id));
                        }
                      }}><EyeOff size={15} />隐藏评论</button>
                    )}
                  </div>
                )}
              </div>
              {comment.parentId !== null && (
                <blockquote className="is-quote">
                  {target ? <><b>{target.nickname}</b>　{target.body}</> : '原评论已隐藏'}
                </blockquote>
              )}
              <p className="whitespace-pre-wrap text-sm leading-6 text-zinc-200">{comment.body}</p>
            </li>
          );
        })}
      </ol>
      {!!error && <p className="is-error mb-3" role="alert">{error}</p>}
      {!issue.hidden && (
        <form className="mt-4 space-y-3" onSubmit={e => {
          e.preventDefault();
          if (!text.trim() || (parentId && !parent)) return;
          run(async () => {
            await issueApi.comment(issue.id, text.trim(), parentId);
            setText('');
            setParentId(null);
          });
        }}>
          {parentId && (
            <div className="flex items-center justify-between gap-2 text-sm text-orange-300">
              <span className="truncate">{parent ? `回复 ${parent.nickname}　${parent.body}` : '原评论已隐藏，请取消回复。'}</span>
              <button type="button" className="is-text" onClick={() => setParentId(null)}><X size={15} />取消回复</button>
            </div>
          )}
          <textarea ref={field} className="is-field" rows={3} aria-label="评论内容" value={text}
            maxLength={2000} required disabled={busy} placeholder="补充复现步骤、测试结果或其他信息…"
            onChange={e => setText(e.target.value)} />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs tabular-nums text-zinc-400">{text.length} / 2000</span>
            <button className="is-button is-primary" disabled={busy || !text.trim() || (!!parentId && !parent)}>
              <Send size={15} />{parentId ? '发表回复' : '发表评论'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
