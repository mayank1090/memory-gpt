export interface User {
  id: string;
  email: string;
  fullName: { firstName: string; lastName: string };
}

export interface Chat {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export type Role = 'user' | 'model' | 'system';

export interface Message {
  id: string;
  chatId: string;
  role: Role;
  content: string;
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
}
