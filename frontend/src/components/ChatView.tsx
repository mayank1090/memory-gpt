import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiError, chatApi, streamMessage } from '../api/client';
import type { Chat, Message } from '../api/types';
import Composer from './Composer';
import Markdown from './Markdown';
import { Spinner } from './Icons';

type UIMessage = Message & { pending?: boolean; stopped?: boolean };

interface Props {
  chatId: string | null;
  userName: string;
  onChatCreated: (chat: Chat) => void;
  onChatUpdated: (chat: Chat) => void;
  onChatMissing: () => void;
}

const PAGE_SIZE = 30;
const TMP_USER = 'tmp-user';
const TMP_REPLY = 'tmp-reply';

const SUGGESTIONS = [
  'Explain how JWT authentication works',
  'Write a Node.js function to debounce calls',
  'What is the difference between SQL and NoSQL?',
  'Give me 3 ideas for a weekend project',
];

export default function ChatView({ chatId, userName, onChatCreated, onChatUpdated, onChatMissing }: Props) {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(chatId ? 'loading' : 'ready');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [sendError, setSendError] = useState<{ message: string; content: string } | null>(null);
  const [restoreText, setRestoreText] = useState('');

  const chatIdRef = useRef(chatId);
  const pageRef = useRef(1);
  const controllerRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const prependAnchor = useRef<number | null>(null);

  useEffect(() => {
    chatIdRef.current = chatId;
  }, [chatId]);

  // Stop an in-flight reply if the user leaves this chat (the partial reply is saved server-side).
  useEffect(() => () => controllerRef.current?.abort(), []);

  // ---------- loading history ----------
  const loadInitial = useCallback(async () => {
    const id = chatIdRef.current;
    if (!id) return;
    setStatus('loading');
    setLoadError(null);
    try {
      const res = await chatApi.messages(id, 1, PAGE_SIZE);
      pageRef.current = 1;
      setMessages(res.items);
      setHasMore(res.hasMore);
      setStatus('ready');
      stickToBottom.current = true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return onChatMissing();
      setLoadError(err instanceof Error ? err.message : 'Failed to load messages');
      setStatus('error');
    }
  }, [onChatMissing]);

  useEffect(() => {
    loadInitial();
    // Only on mount: the parent remounts this view (via key) when switching chats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadOlder = async () => {
    const id = chatIdRef.current;
    if (!id) return;
    setLoadingOlder(true);
    try {
      const res = await chatApi.messages(id, pageRef.current + 1, PAGE_SIZE);
      pageRef.current += 1;
      prependAnchor.current = scrollRef.current?.scrollHeight ?? null;
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...res.items.filter((m) => !seen.has(m.id)), ...prev];
      });
      setHasMore(res.hasMore);
    } catch (err) {
      setSendError({ message: err instanceof Error ? err.message : 'Failed to load older messages', content: '' });
    } finally {
      setLoadingOlder(false);
    }
  };

  // ---------- scrolling ----------
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prependAnchor.current !== null) {
      // Keep the viewport on the same message after older ones are prepended.
      el.scrollTop += el.scrollHeight - prependAnchor.current;
      prependAnchor.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sendError]);

  // ---------- sending ----------
  const replaceMessage = (id: string, next: UIMessage | null) =>
    setMessages((prev) => (next ? prev.map((m) => (m.id === id ? next : m)) : prev.filter((m) => m.id !== id)));

  const send = async (content: string) => {
    if (streaming) return;
    setSendError(null);
    setRestoreText('');
    stickToBottom.current = true;

    const now = new Date().toISOString();
    setMessages((prev) => [
      ...prev,
      { id: TMP_USER, chatId: chatIdRef.current ?? '', role: 'user', content, createdAt: now },
      { id: TMP_REPLY, chatId: chatIdRef.current ?? '', role: 'model', content: '', createdAt: now, pending: true },
    ]);
    setStreaming(true);

    const controller = new AbortController();
    controllerRef.current = controller;
    let userSaved = false;

    try {
      let id = chatIdRef.current;
      if (!id) {
        const chat = await chatApi.create();
        id = chat.id;
        chatIdRef.current = id;
        onChatCreated(chat);
      }

      const result = await streamMessage(
        id,
        content,
        {
          onMeta: ({ chat, userMessage }) => {
            userSaved = true;
            replaceMessage(TMP_USER, userMessage);
            onChatUpdated(chat);
          },
          onToken: (text) =>
            setMessages((prev) => prev.map((m) => (m.id === TMP_REPLY ? { ...m, content: m.content + text } : m))),
        },
        controller.signal
      );

      if (result.chat) onChatUpdated(result.chat);
      if (result.reply) {
        replaceMessage(TMP_REPLY, { ...result.reply, stopped: result.stopped });
      } else {
        // Stopped: keep whatever text arrived (it was saved server-side if non-empty).
        setMessages((prev) =>
          prev
            .map((m) => (m.id === TMP_REPLY ? { ...m, pending: false, stopped: true } : m))
            .filter((m) => !(m.id === TMP_REPLY && !m.content))
        );
        if (!userSaved) {
          replaceMessage(TMP_USER, null);
          setRestoreText(content);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Something went wrong';
      setMessages((prev) =>
        prev
          .filter((m) => !(m.id === TMP_REPLY && !m.content))
          .map((m) => (m.id === TMP_REPLY ? { ...m, pending: false } : m))
          .filter((m) => userSaved || m.id !== TMP_USER)
      );
      if (err instanceof ApiError && err.status === 404) return onChatMissing();
      setSendError({ message, content });
      if (!userSaved) setRestoreText(content);
    } finally {
      controllerRef.current = null;
      setStreaming(false);
    }
  };

  const stop = () => controllerRef.current?.abort();

  // ---------- render ----------
  const isEmpty = status === 'ready' && messages.length === 0;

  return (
    <div className="chat-view">
      <div className="messages" ref={scrollRef} onScroll={onScroll}>
        {status === 'loading' && (
          <div className="thread" aria-busy="true">
            {[60, 85, 40].map((w, i) => (
              <div key={i} className={`skeleton skeleton-msg ${i % 2 ? '' : 'right'}`} style={{ width: `${w}%` }} />
            ))}
          </div>
        )}

        {status === 'error' && (
          <div className="center-fill">
            <div className="state-card">
              <h2>Couldn't load this chat</h2>
              <p className="muted">{loadError}</p>
              <button className="btn btn-primary" onClick={loadInitial}>
                Retry
              </button>
            </div>
          </div>
        )}

        {isEmpty && (
          <div className="center-fill">
            <div className="empty">
              <h2>How can I help, {userName}?</h2>
              <div className="suggestions">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="suggestion" onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {status === 'ready' && messages.length > 0 && (
          <div className="thread">
            {hasMore && (
              <div className="load-older">
                <button className="btn btn-ghost btn-small" onClick={loadOlder} disabled={loadingOlder}>
                  {loadingOlder ? <Spinner size={14} /> : 'Load older messages'}
                </button>
              </div>
            )}

            {messages.map((m) => (
              <MessageItem key={m.id} message={m} streaming={streaming && m.id === TMP_REPLY} />
            ))}

            {sendError && (
              <div className="alert send-error" role="alert">
                <span>{sendError.message}</span>
                {sendError.content && (
                  <button className="btn btn-small" onClick={() => send(sendError.content)}>
                    Try again
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <Composer
        streaming={streaming}
        disabled={status !== 'ready'}
        onSend={send}
        onStop={stop}
        initialText={restoreText}
      />
    </div>
  );
}

function MessageItem({ message, streaming }: { message: UIMessage; streaming: boolean }) {
  if (message.role === 'user') {
    return (
      <div className="msg msg-user">
        <div className="bubble">{message.content}</div>
      </div>
    );
  }
  const waiting = message.pending && !message.content;
  return (
    <div className="msg msg-model">
      <div className="model-avatar" aria-hidden>
        <img src="/favicon.svg" alt="" width={26} height={26} />
      </div>
      <div className={`model-body ${streaming ? 'is-streaming' : ''}`}>
        {waiting ? (
          <div className="typing" aria-label="Assistant is typing">
            <span />
            <span />
            <span />
          </div>
        ) : (
          <Markdown text={message.content} />
        )}
        {message.stopped && <div className="stopped-note">Stopped</div>}
      </div>
    </div>
  );
}
