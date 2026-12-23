export interface TaskItem {
  id: string;
  title: string;
  description: string;
  status: 'open' | 'in_progress' | 'closed' | 'solved' | string;
  difficulty: 'easy' | 'medium' | 'hard' | string;
  labels: string[];
  role: string;
  category?: string;
  subcategory?: string;
  milestone?: string;
  url?: string;
  updatedAt: string;
  doneAt?: string;
  source: 'gitlab' | 'manual' | string;
}

export interface TaskData {
  updatedAt?: string;
  tasks: TaskItem[];
}

export interface TaskComment {
  id: string;
  kind: 'comment' | 'apply';
  author: string;
  username?: string;
  adm?: boolean;
  verified?: boolean;
  parentId?: string;
  text: string;
  createdAt: string;
}

export interface Profile {
  username: string;
  displayName: string;
  bio: string;
  adm: boolean;
  verified: boolean;
  avatarUrl: string;
  bannerUrl: string;
  pageBackgroundUrl: string;
  createdAt: string;
  stats: { solved: number; applies: number; comments: number };
  calendar: Record<string, number>;
  solved: { taskId: string; date: string; title: string }[];
}

export interface ForumThread {
  id: string;
  title: string;
  body?: string;
  preview?: string;
  taskId: string;
  pinned: boolean;
  locked: boolean;
  author: string;
  username: string;
  adm: boolean;
  verified: boolean;
  createdAt: string;
  updatedAt: string;
  postCount: number;
}

export interface ForumPost {
  id: string;
  threadId: string;
  parentId: string;
  author: string;
  username: string;
  adm: boolean;
  verified: boolean;
  text: string;
  createdAt: string;
}

export const DIFF_ORDER: Record<string, number> = { easy: 0, medium: 1, hard: 2 };
