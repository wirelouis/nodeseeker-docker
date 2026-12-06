import type { Post } from '../types';

// 屏蔽词按字面量匹配；支持中英文逗号、分号和换行。
export function parseExcludedKeywords(value?: string | null): string[] {
    return [...new Set((value || '').split(/[,，;；\r\n]+/).map(word => word.trim().toLowerCase()).filter(Boolean))];
}

export function hasExcludedKeyword(post: Pick<Post, 'title' | 'memo'>, value?: string | null): boolean {
    const title = post.title.toLowerCase();
    const memo = post.memo.toLowerCase();
    return parseExcludedKeywords(value).some(word => title.includes(word) || memo.includes(word));
}
