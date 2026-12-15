import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Check, CheckCheck, ChevronLeft, ChevronRight, CircleAlert, EyeOff,
  Hand, Inbox, Loader2, MessageSquare, PackageCheck, Paperclip, Plus, RefreshCw,
  Search, X,
} from 'lucide-react';
import { issueApi, IssueApiError } from '../lib/issueApi';
import { issuePlatforms, issueStatuses, issueTypes, MAX_RELEASE_ITEMS, type Issue, type IssueFilter } from '../lib/issues';
import { IssueForm } from './IssueForm';
import { IssueDetail, IssueStatus, IssueTime, useIssueData } from './IssueDetail';
import './issues.css';

export default function Issues() {
  const [params] = useSearchParams();
  const id = params.get('id');
  const [filter, setFilter] = useState<IssueFilter>({ page: 1 });
  const location = useLocation();
  const navigate = useNavigate();
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.title;
    document.title = 'Issue 问题反馈 · 神蚀创痕';
    return () => { document.title = previous; };
  }, []);

  useEffect(() => {
    page.current?.closest('main')?.scrollTo(0, 0);
  }, [id, filter.page]);

  return (
    <div ref={page} className="issues">
      <header className="issues-brand">
        <img src="/showcase/media/logo_overheat.png" alt="神蚀创痕" />
        <span>ISSUE</span>
      </header>
      <div className="mx-auto max-w-6xl px-4 pb-20 pt-7 sm:px-8 sm:pt-11">
        {id === null ? (
          <IssueList filter={filter} setFilter={setFilter} />
        ) : (
          <Fragment key={id}>
            <button className="is-text mb-5" onClick={() => location.state?.fromList
              ? navigate(-1) : navigate('/issues/', { replace: true })}>
              <ArrowLeft size={17} /> 返回问题列表
            </button>
            {/^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))
              ? <IssueDetail id={Number(id)} />
              : <p className="is-error" role="alert">无效的问题编号</p>}
          </Fragment>
        )}
      </div>
    </div>
  );
}

function IssueList({ filter, setFilter }: { filter: IssueFilter; setFilter: (next: IssueFilter) => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState(filter.q ?? '');
  const [selected, setSelected] = useState<Issue[]>([]);
  const [creatingAs, setCreatingAs] = useState<string>();
  const [releasing, setReleasing] = useState<Issue[]>();
  const [notice, setNotice] = useState('');
  const read = useCallback((signal: AbortSignal) => issueApi.list(filter, signal), [filter]);
  const { data, error, loading, refresh } = useIssueData(read);
  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = !!(filter.q || filter.type || filter.platform || filter.status);
  const batch = data?.isAdmin && !filter.hidden;
  const ready = data?.issues.filter(issue => issue.status === '待发版') ?? [];
  const checked = new Set(selected.map(issue => issue.id));
  const allChecked = ready.length > 0 && ready.every(issue => checked.has(issue.id));
  const remaining = ready.filter(issue => !checked.has(issue.id));

  const apply = useCallback((change: Partial<IssueFilter>) => {
    setSelected([]);
    setNotice('');
    setFilter({ ...filter, ...change, page: 1 });
  }, [filter, setFilter]);

  useEffect(() => {
    if (query.trim() === (filter.q ?? '')) return;
    const timer = setTimeout(() => apply({ q: query.trim() }), 300);
    return () => clearTimeout(timer);
  }, [query, filter.q, apply]);

  // A release can empty the last page of the 待发版 filter.
  useEffect(() => {
    if (data && !loading && filter.page > pageCount) setFilter({ ...filter, page: pageCount });
  }, [data, loading, filter, pageCount, setFilter]);

  function reload(message = '') {
    setSelected([]);
    setNotice(message);
    refresh();
  }

  return (
    <>
      <div className="mb-6 flex items-center justify-between gap-3">
        <h1 className="is-heading">问题反馈</h1>
        <button className="is-button is-primary" disabled={!data} onClick={() => setCreatingAs(data.nickname)}>
          <Plus size={18} />提交 Issue
        </button>
      </div>
      <div className="is-filters">
        <label className="relative">
          <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input type="search" aria-label="搜索问题" className="is-field" maxLength={100}
            placeholder="搜索问题或卡牌" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <select aria-label="问题类型" className="is-field" value={filter.type ?? ''}
          onChange={e => apply({ type: e.target.value })}>
          <option value="">全部类型</option>
          {issueTypes.map(type => <option key={type}>{type}</option>)}
        </select>
        <select aria-label="发生平台" className="is-field" value={filter.platform ?? ''}
          onChange={e => apply({ platform: e.target.value })}>
          <option value="">全部平台</option>
          {issuePlatforms.map(platform => <option key={platform}>{platform}</option>)}
        </select>
        <button className="is-button" title="刷新列表" aria-label="刷新列表" disabled={loading} onClick={() => reload()}>
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="is-panel mt-4">
        <div className="is-list-bar">
          <div className="is-tabs" role="group" aria-label="处理状态">
            {['', ...issueStatuses].map(status => (
              <button key={status} aria-pressed={status === (filter.status ?? '')}
                onClick={() => { if (status !== (filter.status ?? '')) apply({ status }); }}>
                {status || '全部'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-4">
            <span className="text-xs tabular-nums text-zinc-400" aria-live="polite">
              {data && !loading && `共 ${data.total} 条`}
            </span>
            {(data?.isAdmin || filter.hidden) && (
              <button className="is-text" aria-pressed={!!filter.hidden} onClick={() => apply({ hidden: !filter.hidden })}>
                <EyeOff size={15} />{filter.hidden ? '返回公开列表' : '查看已隐藏'}
              </button>
            )}
          </div>
        </div>
        {batch && (!!ready.length || !!selected.length) && (
          <div className="is-batch">
            <button className="is-text" disabled={loading || !ready.length || selected.length + remaining.length > MAX_RELEASE_ITEMS}
              onClick={() => setSelected(allChecked
                ? selected.filter(item => !ready.some(row => row.id === item.id))
                : [...selected, ...remaining])}>
              <CheckCheck size={16} />{allChecked ? '取消本页选择' : '全选本页待发版'}
            </button>
            {!!selected.length && <button className="is-text" onClick={() => setSelected([])}>清空选择</button>}
            {selected.length >= MAX_RELEASE_ITEMS && <span className="text-xs text-orange-300">每次最多选择 {MAX_RELEASE_ITEMS} 条</span>}
            <button className="is-button ml-auto" disabled={loading || !selected.length}
              onClick={() => setReleasing(selected)}>
              <PackageCheck size={17} />批量标记修复{selected.length ? `（${selected.length}）` : ''}
            </button>
          </div>
        )}
        {notice && <p role="status" className="is-success flex items-center gap-2"><Check size={16} />{notice}</p>}
        {loading ? (
          <div role="status" className="is-blank"><Loader2 className="animate-spin" />正在加载问题…</div>
        ) : error ? (
          <div role="alert" className="is-blank">
            <CircleAlert className="text-red-400" />{error}
            <button className="is-button" onClick={() => reload()}>重新加载</button>
          </div>
        ) : !data?.issues.length ? (
          <div className="is-blank">
            <div className="is-inbox"><Inbox size={38} strokeWidth={1.5} /></div>
            <h2>{filtered ? '没有符合条件的问题' : filter.hidden ? '没有已隐藏的问题' : '还没有人提交问题'}</h2>
            {filtered ? (
              <button className="is-button" onClick={() => {
                setQuery('');
                apply({ q: '', status: '', type: '', platform: '' });
              }}>清除筛选</button>
            ) : !filter.hidden && <p>遇到异常或有改进建议？点击「提交 Issue」告诉我们。</p>}
          </div>
        ) : (
          <ul>
            {data.issues.map(issue => (
              <li key={issue.id} className="is-row">
                {batch && issue.status === '待发版' && (
                  <label className="is-check">
                    <input type="checkbox" aria-label={`选择 #${issue.id}`} checked={checked.has(issue.id)}
                      disabled={!checked.has(issue.id) && selected.length >= MAX_RELEASE_ITEMS}
                      onChange={e => setSelected(e.target.checked ? [...selected, issue]
                        : selected.filter(item => item.id !== issue.id))} />
                  </label>
                )}
                <Link to={`?id=${issue.id}`} state={{ fromList: true }} className="is-row-link">
                  <IssueStatus issue={issue} />
                  <div className="is-item">
                    <h2 className="line-clamp-2">{issue.title}</h2>
                    <div className="is-meta">
                      <span className="font-mono">#{issue.id}</span>
                      <span>{issue.type}</span>
                      <span>{issue.platform}</span>
                      <span className="max-w-36 truncate">{issue.nickname}</span>
                      <IssueTime timestamp={issue.createdAt} />
                    </div>
                  </div>
                  <div className="is-counts">
                    {!!issue.imageCount && <span aria-label={`${issue.imageCount} 张截图`}><Paperclip size={14} />{issue.imageCount}</span>}
                    <span aria-label={`${issue.encounterCount} 人遇到`} className={issue.encountered ? 'text-orange-300' : ''}>
                      <Hand size={15} />{issue.encounterCount}
                    </span>
                    <span aria-label={`${issue.commentCount} 条评论`}><MessageSquare size={15} />{issue.commentCount}</span>
                    <ChevronRight size={16} className="hidden sm:block" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {pageCount > 1 && (
        <nav aria-label="问题列表分页" className="mt-6 flex items-center justify-center gap-4 text-sm tabular-nums">
          <button className="is-button" disabled={filter.page <= 1 || loading}
            onClick={() => setFilter({ ...filter, page: filter.page - 1 })}><ChevronLeft size={16} />上一页</button>
          <span>{filter.page} / {pageCount}</span>
          <button className="is-button" disabled={filter.page >= pageCount || loading}
            onClick={() => setFilter({ ...filter, page: filter.page + 1 })}>下一页<ChevronRight size={16} /></button>
        </nav>
      )}
      {creatingAs !== undefined && <IssueForm nickname={creatingAs} onClose={() => setCreatingAs(undefined)}
        onCreated={id => navigate(`?id=${id}`, { state: { fromList: true } })} />}
      {releasing && <ReleaseDialog issues={releasing} onClose={() => setReleasing(undefined)}
        onDone={message => { setReleasing(undefined); reload(message); }} />}
    </>
  );
}

function ReleaseDialog({ issues, onClose, onDone }: {
  issues: Issue[]; onClose: () => void; onDone: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [version, setVersion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  async function release() {
    if (!version.trim() || busy || conflict) return;
    setBusy(true);
    setError('');
    try {
      await issueApi.release(issues.map(({ id, revision }) => ({ id, revision })), version.trim());
      onDone(`已将 ${issues.length} 条问题标记为已修复（${version.trim()}）`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量更新失败，请重试');
      setConflict(e instanceof IssueApiError && [403, 409].includes(e.status));
      setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    if (conflict) onDone('');
    else onClose();
  }

  return (
    <dialog ref={dialog} aria-labelledby="release-title" className="is-panel is-release"
      onCancel={e => { e.preventDefault(); close(); }}>
      <form className="space-y-5" onSubmit={e => { e.preventDefault(); void release(); }}>
        <div className="flex items-center justify-between gap-3">
          <h2 id="release-title" className="text-xl font-black">批量标记修复</h2>
          <button className="is-text p-2" type="button" aria-label="关闭" disabled={busy} onClick={close}><X size={18} /></button>
        </div>
        <label className="block text-sm font-bold">修复版本号
          <input className="is-field mt-2" value={version} onChange={e => setVersion(e.target.value)}
            disabled={busy || conflict} placeholder="例如 v1.2.0" required maxLength={40} />
        </label>
        <p className="text-sm text-zinc-300">请确认版本已上线，以下 {issues.length} 条问题均已修复。</p>
        <ul className="max-h-[30dvh] divide-y divide-white/10 overflow-auto text-sm">
          {issues.map(issue => <li key={issue.id} className="flex gap-3 py-2">
            <span className="font-mono text-zinc-400">#{issue.id}</span>{issue.title}
          </li>)}
        </ul>
        {error && <p role="alert" className="is-error">{error}</p>}
        <div className="flex justify-end gap-3">
          {conflict ? (
            <button type="button" className="is-button is-primary" onClick={close}>刷新列表，重新核对</button>
          ) : (
            <>
              <button type="button" className="is-button" onClick={close} disabled={busy}>取消</button>
              <button type="submit" className="is-button is-primary" disabled={busy || !version.trim()}>
                {busy && <Loader2 size={16} className="animate-spin" />}确认更新
              </button>
            </>
          )}
        </div>
      </form>
    </dialog>
  );
}
