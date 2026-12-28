import { useCallback, useEffect, useRef, useState } from 'react';
import { chatApi } from '../api/client';
import type { Chat } from '../api/types';

const PAGE_SIZE = 30;

const byNewest = (a: Chat, b: Chat) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();

export function useChats() {
  const [chats, setChats] = useState<Chat[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const page = useRef(1);

  const reload = useCallback(async () => {
    setStatus('loading');
    setError(null);
    try {
      const res = await chatApi.list(1, PAGE_SIZE);
      page.current = 1;
      setChats(res.items);
      setHasMore(res.hasMore);
      setStatus('ready');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chats');
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    try {
      const res = await chatApi.list(page.current + 1, PAGE_SIZE);
      page.current += 1;
      setChats((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...res.items.filter((c) => !seen.has(c.id))];
      });
      setHasMore(res.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load more chats');
    } finally {
      setLoadingMore(false);
    }
  }, []);

  /** Insert or update a chat and keep the list newest-first. */
  const upsert = useCallback((chat: Chat) => {
    setChats((prev) => [chat, ...prev.filter((c) => c.id !== chat.id)].sort(byNewest));
  }, []);

  const remove = useCallback((id: string) => {
    setChats((prev) => prev.filter((c) => c.id !== id));
  }, []);

  return { chats, status, error, hasMore, loadingMore, reload, loadMore, upsert, remove };
}
