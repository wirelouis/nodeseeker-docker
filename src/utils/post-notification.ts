import type { Post, KeywordSub, BaseConfig } from '../types';
import { escapeHtml } from './helpers';
import { getMatchedNotificationKeywords } from './keyword-match';

export function formatPostNotification(
    post: Post,
    sub: KeywordSub,
    config: Pick<BaseConfig, 'only_title'>,
    categoryName: string
): string {
    const keywords = getMatchedNotificationKeywords(post, sub, config).join(' ');
    const labels = [
        keywords ? `🎯 ${keywords}` : '',
        sub.creator ? `👤 ${sub.creator}` : '',
        sub.category ? `🗂️ ${categoryName}` : '',
    ].filter(Boolean).join(' ');
    const postUrl = `https://www.nodeseek.com/post-${post.post_id}-1`;
    return `${labels ? '<b>' + escapeHtml(labels.slice(0, 700)) + '</b>\n\n' : ''}<b><a href="${postUrl}">${escapeHtml(post.title.slice(0, 1000))}</a></b>`;
}
