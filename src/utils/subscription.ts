import type { Post, KeywordSub } from '../types';

// 屏蔽词按字面量匹配；支持中英文逗号、分号和换行。
export function parseExcludedKeywords(value?: string | null): string[] {
    return [...new Set((value || '').split(/[,，;；\r\n]+/).map(word => word.trim().toLowerCase()).filter(Boolean))];
}

export function hasExcludedKeyword(post: Pick<Post, 'title' | 'memo'>, value?: string | null): boolean {
    const title = post.title.toLowerCase();
    const memo = post.memo.toLowerCase();
    return parseExcludedKeywords(value).some(word => title.includes(word) || memo.includes(word));
}

// Each filled primary keyword is an AND group. Its optional aliases are literal OR alternatives.
export const KEYWORD_FIELDS = ['keyword1','keyword2','keyword3','keyword4','keyword5'] as const;
export type KeywordField = typeof KEYWORD_FIELDS[number];
export const MAX_ALIASES_PER_KEYWORD = 5;
export const MAX_ALIAS_FIELD_LENGTH = 600;

export function parseKeywordAliases(value?: string | null): string[] {
    const seen = new Set<string>();
    return (value || '').split(/[,，;；\r\n]+/).map(word => word.trim()).filter(word => {
        const key = word.toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export function validAliasValue(value?: string | null): boolean {
    const aliases = parseKeywordAliases(value);
    return (value || '').length <= MAX_ALIAS_FIELD_LENGTH &&
        aliases.length <= MAX_ALIASES_PER_KEYWORD && aliases.every(word => word.length <= 100);
}

export function hasOrphanAliases(sub: KeywordSub): boolean {
    return KEYWORD_FIELDS.some(field => !sub[field]?.trim() && parseKeywordAliases(sub[`${field}_aliases`]).length > 0);
}

export function getKeywordGroups(sub: KeywordSub): Array<{ keyword: string; aliases: string[] }> {
    return KEYWORD_FIELDS.flatMap(field => {
        const keyword = sub[field]?.trim();
        if (!keyword) return [];
        return [{ keyword, aliases: parseKeywordAliases(sub[`${field}_aliases`]).filter(alias => alias.toLowerCase() !== keyword.toLowerCase()) }];
    });
}

export function formatKeywordGroups(sub: KeywordSub): string[] {
    return getKeywordGroups(sub).map(({ keyword, aliases }) => aliases.length ? '(' + [keyword, ...aliases].join(' OR ') + ')' : keyword);
}

// Telegram supports --or1 ... --or5 followed by comma-separated aliases.
// Keep primary keywords and --exclude backwards compatible; aliases may contain spaces.
export function parseSubscriptionCommand(args: string[]): KeywordSub {
    const isFlag = (value: string) => value === '--exclude' || /^--or[1-5]$/.test(value);
    const firstFlag = args.findIndex(isFlag);
    const count = firstFlag < 0 ? args.length : firstFlag;
    const keywords = args.slice(0, count);
    if (keywords.length < 1 || keywords.length > 5 || keywords.some(k => !k.trim() || k.length > 100 || /^--or\d+$/.test(k))) {
        throw new Error('请提供 1–5 个关键词（每个最多100字符）');
    }
    const result: KeywordSub = {};
    keywords.forEach((keyword, i) => { result[KEYWORD_FIELDS[i]] = keyword; });
    const used = new Set<string>();
    for (let i = count; i < args.length;) {
        const flag = args[i++];
        if (!isFlag(flag) || used.has(flag)) throw new Error('无效或重复的参数：' + flag);
        used.add(flag);
        const values: string[] = [];
        while (i < args.length && !isFlag(args[i])) {
            if (/^--or\d+$/.test(args[i])) throw new Error('无效 OR 组：' + args[i]);
            values.push(args[i++]);
        }
        const value = values.join(' ').trim();
        if (flag === '--exclude') {
            if (!parseExcludedKeywords(value).length || value.length > 500) throw new Error('屏蔽词不能为空且最多500字符');
            result.exclude_keywords = value;
        } else {
            const index = Number(flag.slice(-1)) - 1;
            if (!result[KEYWORD_FIELDS[index]]) throw new Error('OR 同义词必须对应已填写的关键词');
            if (!parseKeywordAliases(value).length || !validAliasValue(value)) throw new Error('每组最多5个同义词，每个最多100字符');
            result[`${KEYWORD_FIELDS[index]}_aliases`] = value;
        }
    }
    return result;
}
