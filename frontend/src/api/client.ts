import type { Chat, Message, Page, User } from './types';

/** Error shape returned by the backend: { error: { message, code } }. */
export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code = 'ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Called on any 401 so the app can drop back to the login screen. */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

async function toApiError(res: Response): Promise<ApiError> {
  let message = `Request failed (${res.status})`;
  let code = 'ERROR';
  try {
    const body = await res.json();
    if (body?.error?.message) message = body.error.message;
    if (body?.error?.code) code = body.error.code;
  } catch {
    /* non-JSON error body */
  }
  return new ApiError(res.status, message, code);
}

async function request<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      credentials: 'include',
      ...rest,
      headers: {
        ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Is the backend running?', 'NETWORK_ERROR');
  }

  if (!res.ok) {
    const err = await toApiError(res);
    if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized?.();
    throw err;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ---------- Auth ----------

export const authApi = {
  me: () => request<{ user: User }>('/auth/me').then((r) => r.user),
  login: (email: string, password: string) =>
    request<{ user: User }>('/auth/login', { method: 'POST', json: { email, password } }).then((r) => r.user),
  register: (data: { email: string; password: string; firstName: string; lastName: string }) =>
    request<{ user: User }>('/auth/register', {
      method: 'POST',
      json: {
        email: data.email,
        password: data.password,
        fullName: { firstName: data.firstName, lastName: data.lastName },
      },
    }).then((r) => r.user),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
};

// ---------- Chats ----------

export const chatApi = {
  list: (page = 1, limit = 30) => request<Page<Chat>>(`/chats?page=${page}&limit=${limit}`),
  create: (title?: string) =>
    request<{ chat: Chat }>('/chats', { method: 'POST', json: title ? { title } : {} }).then((r) => r.chat),
  rename: (id: string, title: string) =>
    request<{ chat: Chat }>(`/chats/${id}`, { method: 'PATCH', json: { title } }).then((r) => r.chat),
  remove: (id: string) => request<void>(`/chats/${id}`, { method: 'DELETE' }),
  messages: (id: string, page = 1, limit = 30) =>
    request<Page<Message>>(`/chats/${id}/messages?page=${page}&limit=${limit}`),
};

// ---------- Streaming ----------

export interface StreamHandlers {
  onMeta?: (data: { chat: Chat; userMessage: Message }) => void;
  onToken?: (text: string) => void;
}

export interface StreamResult {
  chat: Chat | null;
  reply: Message | null;
  stopped: boolean;
}

/**
 * Sends a message and streams the reply (Server-Sent Events over a fetch
 * stream). Abort `signal` to stop generation; resolves with stopped: true.
 */
export async function streamMessage(
  chatId: string,
  content: string,
  handlers: StreamHandlers,
  signal: AbortSignal
): Promise<StreamResult> {
  let res: Response;
  try {
    res = await fetch(`/api/chats/${chatId}/messages/stream`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ content }),
      signal,
    });
  } catch (err) {
    if (signal.aborted) return { chat: null, reply: null, stopped: true };
    throw new ApiError(0, 'Cannot reach the server. Is the backend running?', 'NETWORK_ERROR');
  }

  if (!res.ok || !res.body) {
    const err = await toApiError(res);
    if (res.status === 401) onUnauthorized?.();
    throw err;
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let result: StreamResult = { chat: null, reply: null, stopped: false };

  const handleEvent = (block: string) => {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (!data.length) return; // comment / heartbeat
    const payload = JSON.parse(data.join('\n'));
    if (event === 'meta') handlers.onMeta?.(payload);
    else if (event === 'token') handlers.onToken?.(payload.text);
    else if (event === 'done') result = payload;
    else if (event === 'error') throw new ApiError(payload.status, payload.message, payload.code);
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let idx;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        handleEvent(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
      }
    }
  } catch (err) {
    if (signal.aborted) return { ...result, stopped: true };
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, 'The connection was interrupted.', 'NETWORK_ERROR');
  }
  return result;
}
