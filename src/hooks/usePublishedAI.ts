import { useEffect, useState } from 'react';

export function usePublishedAI() {
  const [version, setVersion] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch((import.meta.env.VITE_BACKEND_URL || '') + '/api/ai/version', {
          signal: controller.signal, cache: 'no-store',
        });
        if (!response.ok) return;
        const { active, fairFallback } = await response.json();
        setVersion(active ? fairFallback ? '公平基础策略' : '自训练模型 ' + active.slice(0, 8) : '');
      } catch { /* Older websites do not expose this route. */ }
    }
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); };
  }, []);
  return version;
}
