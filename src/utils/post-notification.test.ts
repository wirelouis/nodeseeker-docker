import { describe, it, expect } from 'bun:test';
import type { Post } from '../types';
import { getMatchedNotificationKeywords, matchPrimaryKeyword } from './keyword-match';
import { formatPostNotification } from './post-notification';

const post: Post = {
    post_id: 123,
    title: '【剩余价值出】PPF lift s2 年付49刀',
    memo: '',
    creator: 'seller',
    category: 'trade',
    push_status: 1,
    pub_date: '2026-12-06T00:00:00Z',
};
const config = { only_title: 0 };

describe('actual keyword labels in Telegram post notifications', () => {
    it('uses spaces rather than AND and preserves the linked title and category', () => {
        const message = formatPostNotification(post, {keyword1:'出',keyword2:'lift',keyword3:'s2',category:'trade'}, config, '交易');
        expect(message).toBe('<b>🎯 出 lift s2 🗂️ 交易</b>\n\n<b><a href="https://www.nodeseek.com/post-123-1">【剩余价值出】PPF lift s2 年付49刀</a></b>');
    });
    it('shows only matching aliases and includes both when both really match', () => {
        const sub = {keyword1:'出',keyword2:'圣何塞',keyword2_aliases:'SJC, San Jose'};
        expect(getMatchedNotificationKeywords({...post,title:'出 PPF sjc'},sub,config)).toEqual(['出','SJC']);
        expect(getMatchedNotificationKeywords({...post,title:'出 PPF 圣何塞 SJC'},sub,config)).toEqual(['出','圣何塞','SJC']);
        expect(getMatchedNotificationKeywords({...post,title:'出 PPF San Jose'},sub,config)).toEqual(['出','San Jose']);
    });
    it('honors the configured matching fields and manual partial matches', () => {
        const sub = {keyword1:'出',keyword2:'圣何塞',keyword2_aliases:'SJC',keyword3:'不存在'};
        expect(getMatchedNotificationKeywords({...post,memo:'SJC'},sub,config)).toEqual(['出','SJC']);
        expect(getMatchedNotificationKeywords({...post,memo:'SJC'},sub,{only_title:1})).toEqual(['出']);
        expect(getMatchedNotificationKeywords(post,{keyword1:'seller',creator:'seller'},config)).toEqual([]);
        expect(getMatchedNotificationKeywords(post,{keyword1:'seller'},config)).toEqual(['seller']);
        expect(formatPostNotification(post,{keyword1:'不存在',category:'trade'},config,'交易')).toStartWith('<b>🗂️ 交易</b>');
    });
    it('shows regex match text, keeps literal aliases literal, and escapes HTML', () => {
        expect(getMatchedNotificationKeywords(post,{keyword1:'/lift|s2/i'},config)).toEqual(['lift']);
        expect(matchPrimaryKeyword('test','/a*/i')).toBe('');
        expect(matchPrimaryKeyword('abc','/z/i')).toBeUndefined();
        expect(getMatchedNotificationKeywords(post,{keyword1:'none',keyword1_aliases:'.*'},config)).toEqual([]);
        const message = formatPostNotification({...post,title:'出 <s2>&'}, {keyword1:'<s2>&'}, config, '');
        expect(message).toContain('🎯 &lt;s2&gt;&amp;');
        expect(message).toContain('出 &lt;s2&gt;&amp;');
    });
    it('deduplicates repeated hits and leaves an unmatched header empty', () => {
        expect(getMatchedNotificationKeywords(post,{keyword1:'lift',keyword2:'LIFT'},config)).toEqual(['lift']);
        expect(formatPostNotification(post,{keyword1:'unmatched'},config,'')).toStartWith('<b><a href=');
    });
});
