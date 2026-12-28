import { useCallback, useEffect, useState } from 'react';
import { chatApi } from '../api/client';
import type { Chat, User } from '../api/types';
import { useChats } from '../hooks/useChats';
import ChatView from './ChatView';
import Sidebar from './Sidebar';
import { MenuIcon, PlusIcon } from './Icons';

/** The active chat lives in the URL hash (#/c/<id>) so refresh keeps it. */
function readHash(): string | null {
  const m = window.location.hash.match(/^#\/c\/([a-f\d]{24})$/i);
  return m ? m[1] : null;
}

export default function ChatApp({ user, onLogout }: { user: User; onLogout: () => void }) {
  const chats = useChats();
  const [activeId, setActiveId] = useState<string | null>(readHash);
  // Changes only when the user explicitly switches chats. When a new chat is
  // created by sending the first message, the id changes but the view (and
  // its in-flight stream) must not be remounted.
  const [viewKey, setViewKey] = useState(() => readHash() ?? 'new');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const select = useCallback((id: string | null) => {
    setActiveId(id);
    setViewKey(id ?? `new-${Date.now()}`);
    setSidebarOpen(false);
    window.location.hash = id ? `/c/${id}` : '';
  }, []);

  useEffect(() => {
    const onHash = () => {
      const id = readHash();
      setActiveId((cur) => {
        if (cur !== id) setViewKey(id ?? `new-${Date.now()}`);
        return id;
      });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const onChatCreated = useCallback(
    (chat: Chat) => {
      chats.upsert(chat);
      setActiveId(chat.id);
      window.history.replaceState(null, '', `#/c/${chat.id}`);
    },
    [chats.upsert]
  );

  const rename = async (id: string, title: string) => {
    setActionError(null);
    try {
      chats.upsert(await chatApi.rename(id, title));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Rename failed');
    }
  };

  const remove = async (id: string) => {
    setActionError(null);
    try {
      await chatApi.remove(id);
      chats.remove(id);
      if (id === activeId) select(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const activeChat = chats.chats.find((c) => c.id === activeId) ?? null;

  return (
    <div className={`layout ${sidebarOpen ? 'sidebar-open' : ''}`}>
      <Sidebar
        user={user}
        chats={chats}
        activeId={activeId}
        actionError={actionError}
        onDismissError={() => setActionError(null)}
        onSelect={select}
        onNew={() => select(null)}
        onRename={rename}
        onDelete={remove}
        onLogout={onLogout}
        onClose={() => setSidebarOpen(false)}
      />
      <div className="backdrop" onClick={() => setSidebarOpen(false)} aria-hidden />

      <main className="main">
        <header className="topbar">
          <button className="icon-btn mobile-only" onClick={() => setSidebarOpen(true)} aria-label="Open chat list">
            <MenuIcon />
          </button>
          <h1 className="topbar-title" title={activeChat?.title}>
            {activeChat?.title ?? 'New chat'}
          </h1>
          <button className="icon-btn mobile-only" onClick={() => select(null)} aria-label="New chat">
            <PlusIcon />
          </button>
        </header>

        <ChatView
          key={viewKey}
          chatId={activeId}
          userName={user.fullName.firstName}
          onChatCreated={onChatCreated}
          onChatUpdated={chats.upsert}
          onChatMissing={() => {
            if (activeId) chats.remove(activeId);
            select(null);
          }}
        />
      </main>
    </div>
  );
}
