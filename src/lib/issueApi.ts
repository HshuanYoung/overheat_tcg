import { getAuthToken, webFetch } from '../auth';
import type { IssueChange, IssueDetail, IssueDraft, IssueFilter, IssueList, ReleaseItem } from './issues';

const base = (import.meta.env.VITE_BACKEND_URL || '') + '/api/issues';

export class IssueApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request(path: string, method = 'GET', data?: unknown, signal?: AbortSignal) {
  const headers = new Headers({ Authorization: 'Bearer ' + getAuthToken() });
  if (data !== undefined) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await webFetch(base + path, {
      method, headers, signal, cache: 'no-store', body: JSON.stringify(data)
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new IssueApiError(0, '网络异常，请检查连接后重试');
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const fallback = response.status === 413 ? '图片过大，请减少截图或缩小图片后重试'
      : response.status === 401 ? '请重新登录' : response.status === 403 ? '没有操作权限' : '请求失败，请稍后重试';
    throw new IssueApiError(response.status, typeof error?.error === 'string' && !/^(Unauthorized|Invalid token)$/.test(error.error) ? error.error : fallback);
  }
  return response;
}

function encodeImage(image: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取截图失败'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(image);
  });
}

export const issueApi = {
  async list(filter: IssueFilter, signal?: AbortSignal): Promise<IssueList> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filter)) {
      if (value) params.set(key, String(value));
    }
    return (await request('?' + params, 'GET', undefined, signal)).json();
  },
  async detail(id: number, signal?: AbortSignal): Promise<IssueDetail> {
    return (await request('/' + id, 'GET', undefined, signal)).json();
  },
  async create(draft: IssueDraft, images: Blob[]): Promise<number> {
    const response = await request('', 'POST', { ...draft, images: await Promise.all(images.map(encodeImage)) });
    return (await response.json()).id;
  },
  async image(id: number, index: number, signal?: AbortSignal): Promise<Blob> {
    return (await request(`/${id}/images/${index}`, 'GET', undefined, signal)).blob();
  },
  async encounter(id: number, active: boolean) {
    await request(`/${id}/encounter`, 'PUT', { active });
  },
  async comment(id: number, body: string, parentId?: number | null) {
    await request(`/${id}/comments`, 'POST', { body, parentId });
  },
  async hideComment(id: number, commentId: number) {
    await request(`/${id}/comments/${commentId}`, 'DELETE');
  },
  async update(id: number, change: IssueChange) {
    await request('/' + id, 'PATCH', change);
  },
  async release(items: ReleaseItem[], fixedVersion: string) {
    await request('/release', 'POST', { items, fixedVersion });
  }
};
