import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Expand, LoaderCircle, RotateCw, X } from 'lucide-react';
import { issueApi } from '../lib/issueApi';
import './issue-attachments.css';

type ScreenshotProps = {
  image: Blob;
  index: number;
  onRemove?: () => void;
};

// Both the draft and the published issue show a local preview of the actual uploaded JPEG.
export function IssueScreenshot({ image, index, onRemove }: ScreenshotProps) {
  const [url, setUrl] = useState('');
  const lightbox = useRef<HTMLDialogElement>(null);
  const label = `截图 ${index + 1}`;

  useLayoutEffect(() => {
    const objectUrl = URL.createObjectURL(image);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [image]);

  return (
    <div className="issue-shot">
      <button type="button" aria-label={`放大${label}`} className="issue-shot__thumb"
        disabled={!url} onClick={() => lightbox.current?.showModal()}>
        {url && <img src={url} alt={label} />}
        <Expand size={20} aria-hidden="true" />
      </button>
      {onRemove && (
        <button type="button" className="issue-shot__close" aria-label={`移除${label}`} onClick={onRemove}>
          <X size={16} aria-hidden="true" />
        </button>
      )}
      <dialog ref={lightbox} aria-label={label} className="issue-shot__lightbox"
        onClick={event => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}>
        {url && <img src={url} alt={label} />}
        <button type="button" className="issue-shot__close" aria-label="关闭大图" onClick={() => lightbox.current?.close()}>
          <X size={22} aria-hidden="true" />
        </button>
      </dialog>
    </div>
  );
}

function SavedScreenshot({ issueId, index }: { issueId: number; index: number }) {
  const [image, setImage] = useState<Blob>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    issueApi.image(issueId, index, controller.signal).then(blob => {
      if (!controller.signal.aborted) setImage(blob);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [issueId, index, attempt]);

  if (image) return <IssueScreenshot image={image} index={index} />;
  return (
    <div className="issue-shot">
      {failed ? (
        <button type="button" className="issue-shot__retry" aria-label={`重新加载截图 ${index + 1}`}
          onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>
          <RotateCw size={16} aria-hidden="true" />重试
        </button>
      ) : <LoaderCircle className="animate-spin" size={18} aria-label="正在加载截图" />}
    </div>
  );
}

export function IssueAttachments({ issueId, count }: { issueId: number; count: number }) {
  if (!count) return null;
  return (
    <ul className="issue-shots" aria-label="问题截图">
      {Array.from({ length: count }, (_, index) => (
        <li key={`${issueId}-${index}`}><SavedScreenshot issueId={issueId} index={index} /></li>
      ))}
    </ul>
  );
}
