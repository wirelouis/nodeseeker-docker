import type { Post, KeywordSub, BaseConfig } from '../types';
import { logger } from './logger';
import { getKeywordGroups } from './subscription';

function isRegexKeyword(keyword: string): { isRegex: boolean; pattern?: string; flags?: string } {
    if (!keyword || keyword.trim().length === 0) return { isRegex: false };
    if (keyword.startsWith('/')) {
        const lastSlashIndex = keyword.lastIndexOf('/');
        if (lastSlashIndex > 0) {
            return { isRegex: true, pattern: keyword.slice(1, lastSlashIndex), flags: keyword.slice(lastSlashIndex + 1) };
        }
    }
    if (keyword.toLowerCase().startsWith('regex:')) {
        return { isRegex: true, pattern: keyword.slice(6), flags: 'i' };
    }
    return { isRegex: false };
}

// Match using the existing matcher semantics. Undefined means no match;
// an empty regex result still counts as a match, but is not a displayable word.
export function matchPrimaryKeyword(text: string, keyword: string): string | undefined {
    const regexInfo = isRegexKeyword(keyword);
    if (regexInfo.isRegex && regexInfo.pattern) {
        try {
            const regex = new RegExp(regexInfo.pattern, regexInfo.flags || 'i');
            return regex.exec(text)?.[0];
        } catch (error) {
            logger.warn(`正则表达式语法错误，回退到字符串匹配: ${keyword}`, error);
        }
    }
    return text.toLowerCase().includes(keyword.toLowerCase()) ? keyword : undefined;
}

// Notification labels reflect the actual matching terms, not the AND/OR expression.
// Keep the subscription's group order, and list only distinct hits. Alias matching
// remains literal, including aliases that contain characters such as | or .*.
export function getMatchedNotificationKeywords(
    post: Pick<Post, 'title' | 'memo' | 'creator' | 'category'>,
    sub: KeywordSub,
    config: Pick<BaseConfig, 'only_title'>
): string[] {
    const fields = [
        post.title.toLowerCase(),
        ...(!config.only_title ? [post.memo.toLowerCase()] : []),
        ...(!sub.creator ? [post.creator.toLowerCase()] : []),
        ...(!sub.category ? [post.category.toLowerCase()] : []),
    ];
    const results: string[] = [];
    const seen = new Set<string>();
    function add(word: string) {
        const label = word.trim();
        const key = label.toLowerCase();
        if (label && !seen.has(key)) {
            results.push(label);
            seen.add(key);
        }
    }
    for (const { keyword, aliases } of getKeywordGroups(sub)) {
        for (const text of fields) {
            const hit = matchPrimaryKeyword(text, keyword);
            if (hit !== undefined) {
                add(hit);
                break;
            }
        }
        for (const alias of aliases) {
            if (fields.some(text => text.includes(alias.toLowerCase()))) add(alias);
        }
    }
    return results;
}
