import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Chat, User } from '../api/types';
import type { useChats } from '../hooks/useChats';
import { ChatIcon, CloseIcon, LogoutIcon, PencilIcon, PlusIcon, Spinner, TrashIcon } from './Icons';

interface Props {
  user: User;
  chats: ReturnType<typeof useChats>;
  activeId: string | null;
  actionError: string | null;
  onDismissError: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onLogout: () => void;
  onClose: () => void;
}

export default function Sidebar(props: Props) {
  const { user, chats, activeId, actionError } = props;

  return (
    <aside className="sidebar" aria-label="Chats">
      <div className="sidebar-head">
        <button className="btn btn-new" onClick={props.onNew}>
          <PlusIcon size={16} /> New chat
        </button>
        <button className="icon-btn mobile-only" onClick={props.onClose} aria-label="Close chat list">
          <CloseIcon />
        </button>
      </div>

      {actionError && (
        <div className="alert alert-inline" role="alert">
          <span>{actionError}</span>
          <button className="icon-btn" onClick={props.onDismissError} aria-label="Dismiss">
            <CloseIcon size={14} />
          </button>
        </div>
      )}

      <nav className="chat-list">
        {chats.status === 'loading' && (
          <ul aria-busy="true">
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="skeleton skeleton-row" />
            ))}
          </ul>
        )}

        {chats.status === 'error' && (
          <div className="sidebar-state">
            <p>{chats.error}</p>
            <button className="btn btn-small" onClick={chats.reload}>
              Retry
            </button>
          </div>
        )}

        {chats.status === 'ready' && chats.chats.length === 0 && (
          <div className="sidebar-state">
            <ChatIcon size={22} />
            <p>No chats yet.</p>
            <p className="small">Your conversations will show up here.</p>
          </div>
        )}

        {chats.status === 'ready' && chats.chats.length > 0 && (
          <ul>
            {chats.chats.map((chat) => (
              <ChatRow
                key={chat.id}
                chat={chat}
                active={chat.id === activeId}
                onSelect={() => props.onSelect(chat.id)}
                onRename={(t) => props.onRename(chat.id, t)}
                onDelete={() => props.onDelete(chat.id)}
              />
            ))}
          </ul>
        )}

        {chats.hasMore && chats.status === 'ready' && (
          <button className="btn btn-ghost btn-block" onClick={chats.loadMore} disabled={chats.loadingMore}>
            {chats.loadingMore ? <Spinner size={14} /> : 'Load more'}
          </button>
        )}
      </nav>

      <div className="sidebar-foot">
        <div className="avatar" aria-hidden>
          {(user.fullName.firstName[0] || '?').toUpperCase()}
        </div>
        <div className="user-meta">
          <div className="user-name">
            {user.fullName.firstName} {user.fullName.lastName}
          </div>
          <div className="user-email">{user.email}</div>
        </div>
        <button className="icon-btn" onClick={props.onLogout} aria-label="Log out" title="Log out">
          <LogoutIcon size={16} />
        </button>
      </div>
    </aside>
  );
}

function ChatRow({
  chat,
  active,
  onSelect,
  onRename,
  onDelete,
}: {
  chat: Chat;
  active: boolean;
  onSelect: () => void;
  onRename: (title: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [mode, setMode] = useState<'view' | 'edit' | 'confirm' | 'busy'>('view');
  const [draft, setDraft] = useState(chat.title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === 'edit') inputRef.current?.select();
  }, [mode]);

  const save = async () => {
    const title = draft.trim();
    if (!title || title === chat.title) {
      setMode('view');
      setDraft(chat.title);
      return;
    }
    setMode('busy');
    await onRename(title);
    setMode('view');
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') save();
    if (e.key === 'Escape') {
      setDraft(chat.title);
      setMode('view');
    }
  };

  if (mode === 'edit') {
    return (
      <li className={`chat-row editing ${active ? 'active' : ''}`}>
        <input
          ref={inputRef}
          className="rename-input"
          value={draft}
          maxLength={100}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          onBlur={save}
          aria-label="Chat title"
        />
      </li>
    );
  }

  if (mode === 'confirm') {
    return (
      <li className={`chat-row confirm ${active ? 'active' : ''}`}>
        <span className="confirm-text">Delete this chat?</span>
        <button
          className="btn btn-danger btn-small"
          onClick={async () => {
            setMode('busy');
            await onDelete();
            setMode('view');
          }}
        >
          Delete
        </button>
        <button className="btn btn-small" onClick={() => setMode('view')}>
          Cancel
        </button>
      </li>
    );
  }

  return (
    <li className={`chat-row ${active ? 'active' : ''}`}>
      <button className="chat-title" onClick={onSelect} aria-current={active ? 'page' : undefined} title={chat.title}>
        {chat.title}
      </button>
      {mode === 'busy' ? (
        <span className="row-actions visible">
          <Spinner size={14} />
        </span>
      ) : (
        <span className="row-actions">
          <button
            className="icon-btn"
            onClick={() => {
              setDraft(chat.title);
              setMode('edit');
            }}
            aria-label={`Rename "${chat.title}"`}
            title="Rename"
          >
            <PencilIcon size={14} />
          </button>
          <button className="icon-btn" onClick={() => setMode('confirm')} aria-label={`Delete "${chat.title}"`} title="Delete">
            <TrashIcon size={14} />
          </button>
        </span>
      )}
    </li>
  );
}
