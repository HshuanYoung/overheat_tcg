import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Eye, FilePlus2, ImagePlus, LoaderCircle, Send, X } from 'lucide-react';
import { issuePlatforms, issueTypes, MAX_IMAGE_BYTES, MAX_IMAGES, type IssueDraft } from '../lib/issues';
import { issueApi } from '../lib/issueApi';
import { IssueScreenshot } from './IssueAttachments';
import './issue-form.css';

const acceptedImages = ['image/jpeg', 'image/png', 'image/webp'];

async function prepareScreenshot(file: Blob, limit = MAX_IMAGE_BYTES): Promise<Blob> {
  if (!acceptedImages.includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片。');
  if (file.size > 16 * 1024 * 1024) throw new Error('每张原图请控制在 16 MB 以内。');

  const image = new Image();
  const source = URL.createObjectURL(file);
  try {
    image.src = source;
    await image.decode();
  } catch {
    throw new Error('图片无法读取，请重新选择截图。');
  } finally {
    URL.revokeObjectURL(source);
  }

  // Redraw locally to strip metadata, flatten transparent pixels and limit upload size.
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (!width || !height || width * height > 40_000_000) {
    throw new Error('图片尺寸过大或无效，请裁剪后重试。');
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器无法处理图片，请更换浏览器后重试。');
  let scale = Math.min(1, 1920 / Math.max(width, height));
  for (const quality of [0.9, 0.82, 0.78, 0.72]) {
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!result) break;
    if (result.size <= limit) return result;
    scale *= Math.min(0.95, Math.sqrt(limit / result.size));
  }
  throw new Error('图片压缩失败，请裁剪后重试。');
}

// Leave room for Base64 and all text fields in a 1 MiB proxy request.
// Small screenshots give their unused share to the larger ones. Keep the original order.
async function fitUpload(images: Blob[]) {
  let remaining = MAX_IMAGE_BYTES;
  if (images.reduce((sum, image) => sum + image.size, 0) <= remaining) return images;
  const result = [...images];
  const order = Array.from(images.keys()).sort((a, b) => images[a].size - images[b].size);
  for (const [position, index] of order.entries()) {
    const share = Math.floor(remaining / (images.length - position));
    if (images[index].size > share) result[index] = await prepareScreenshot(images[index], share);
    remaining -= result[index].size;
  }
  return result;
}

type IssueFormProps = {
  nickname: string;
  onClose: () => void;
  onCreated: (id: number) => void;
};

export function IssueForm({ nickname, onClose, onCreated }: IssueFormProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState<Blob[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const current = dialog.current!;
    current.showModal();
    if (window.matchMedia('(pointer: fine)').matches) current.querySelector('input')?.focus();
    return () => current.close();
  }, []);

  async function addImages(files: File[]) {
    if (sending || preparing || !files.length) return;
    if (images.length + files.length > MAX_IMAGES) {
      setError(`每条 Issue 最多上传 ${MAX_IMAGES} 张截图，请重新选择。`);
      return;
    }
    setPreparing(true);
    setError('');
    try {
      // Decode one file at a time to keep peak memory usage down on mobile.
      const prepared: Blob[] = [];
      for (const file of files) prepared.push(await prepareScreenshot(file));
      setImages(current => [...current, ...prepared]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '图片处理失败，请重新选择。');
    } finally {
      setPreparing(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || preparing) return;
    const data = new FormData(event.currentTarget);
    const read = (key: keyof IssueDraft) => String(data.get(key) ?? '').trim();
    const draft: IssueDraft = {
      title: read('title'), type: read('type'), platform: read('platform'),
      description: read('description'), card: read('card'), gameVersion: read('gameVersion'),
    };
    if (!draft.title || !draft.description) {
      setError('标题和问题描述不能只包含空格。');
      return;
    }
    setSending(true);
    setError('');
    try {
      const id = await issueApi.create(draft, await fitUpload(images));
      onCreated(id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '提交失败，请稍后重试。');
      setSending(false);
    }
  }

  return (
    <dialog ref={dialog} className="issue-compose" aria-labelledby="issue-compose-title"
      onCancel={event => {
        // Escape on a screenshot preview should leave the draft open.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!sending) onClose();
      }}
      onPaste={event => {
        if (!event.clipboardData.files.length) return;
        event.preventDefault();
        void addImages(Array.from(event.clipboardData.files));
      }}>
      <form onSubmit={submit}>
        <div className="issue-compose__head">
          <FilePlus2 aria-hidden="true" size={22} color="#fb694c" />
          <h2 id="issue-compose-title">提交 Issue</h2>
          <button type="button" className="issue-compose__close" aria-label="关闭表单" disabled={sending} onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <fieldset disabled={sending}>
          <label>
            标题
            <input name="title" required maxLength={100} placeholder="一句话概括问题或建议" />
          </label>
          <div className="issue-compose__pair">
            <label>
              问题类型
              <select name="type" required defaultValue="">
                <option value="" disabled>选择类型</option>
                {issueTypes.map(type => <option key={type}>{type}</option>)}
              </select>
            </label>
            <label>
              发生平台
              <select name="platform" required defaultValue="">
                <option value="" disabled>选择平台</option>
                {issuePlatforms.map(platform => <option key={platform}>{platform}</option>)}
              </select>
            </label>
          </div>
          <label>
            问题描述
            <textarea name="description" maxLength={5000} required rows={4}
              placeholder={'请说明复现步骤、实际结果和预期结果。\n如果是优化建议，请描述使用场景和希望改进的地方。'} />
          </label>
          <div className="issue-compose__pair">
            <label>
              关联卡牌<span>选填</span>
              <input name="card" maxLength={100} placeholder="卡名或编号" />
            </label>
            <label>
              游戏版本<span>选填</span>
              <input name="gameVersion" maxLength={40} placeholder="如 v1.2.0" />
            </label>
          </div>
          <div className="issue-compose__screens">
            <div>截图<span>选填 · {images.length} / {MAX_IMAGES}</span></div>
            {images.length > 0 && (
              <ul className="issue-shots" aria-label="截图预览">
                {images.map((image, index) => (
                  <li key={index}>
                    <IssueScreenshot image={image} index={index} onRemove={() => {
                      setImages(current => current.filter(entry => entry !== image));
                      setError('');
                    }} />
                  </li>
                ))}
              </ul>
            )}
            <input ref={fileInput} type="file" multiple hidden accept={acceptedImages.join(',')}
              onChange={event => {
                void addImages(Array.from(event.currentTarget.files ?? []));
                event.currentTarget.value = '';
              }} />
            {images.length < MAX_IMAGES && (
              <button type="button" className="issue-compose__add" disabled={preparing} onClick={() => fileInput.current?.click()}>
                {preparing ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <ImagePlus aria-hidden="true" size={18} />}
                {preparing ? '正在处理截图…' : '选择或粘贴截图'}
                <small>JPG / PNG / WebP · 每张最多 16 MB</small>
              </button>
            )}
          </div>
          <p className="issue-compose__notice">
            <Eye size={16} aria-hidden="true" />
            <span>所有登录用户都能看到你的昵称 <b>{nickname}</b>、问题详情和截图。请遮挡房间码等敏感信息。</span>
          </p>
        </fieldset>
        <div className="issue-compose__foot">
          {error && <p role="alert">{error}</p>}
          <button type="button" disabled={sending} onClick={onClose}>取消</button>
          <button type="submit" disabled={sending || preparing}>
            {sending ? <LoaderCircle aria-hidden="true" className="animate-spin" size={16} /> : <Send aria-hidden="true" size={16} />}
            {sending ? '提交中…' : '提交 Issue'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
