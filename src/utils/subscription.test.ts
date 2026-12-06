import { describe, it, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { DatabaseService } from '../services/database';
import { MatcherService } from '../services/matcher';
import { keywordSubSchema, keywordSubUpdateSchema } from './validation';
import { parseExcludedKeywords, hasExcludedKeyword, parseKeywordAliases, parseSubscriptionCommand, formatKeywordGroups } from './subscription';
import type { Post, KeywordSub, BaseConfig } from '../types';
import { readFileSync } from 'fs';

const post: Post = { post_id: 1, title: 'DMIT LAX 特价 出', memo: '年付 10G', category: 'trade', creator: 'seller', push_status: 0, pub_date: '2026-12-06' };
const config = { only_title: 0 } as BaseConfig;
function matches(p: Post, sub: KeywordSub, onlyTitle = false) {
    const db = { getAllKeywordSubs: () => [sub], getBaseConfig: () => ({ ...config, only_title: onlyTitle ? 1 : 0 }) } as unknown as DatabaseService;
    return new MatcherService(db).checkPostMatches(p).length > 0;
}

describe('extended subscriptions', () => {
    it('requires all five positive keywords', () => {
        const sub = { keyword1: 'DMIT', keyword2: 'LAX', keyword3: '特价', keyword4: '年付', keyword5: '10G' };
        expect(matches(post, sub)).toBe(true);
        expect(matches(post, { ...sub, keyword5: '20G' })).toBe(false);
        expect(matches(post, { keyword1: 'DMIT' })).toBe(true);
    });
    it('blocks literal words in title or body, including title-only mode', () => {
        const sub = { keyword1: 'DMIT', exclude_keywords: '收，求购;WANTED' };
        expect(matches(post, sub)).toBe(true);
        expect(matches({ ...post, title: '收 DMIT' }, sub)).toBe(false);
        expect(matches({ ...post, memo: '求购' }, sub, true)).toBe(false);
        expect(matches({ ...post, memo: 'Wanted' }, sub)).toBe(false);
        expect(matches(post, { keyword1: 'DMIT', exclude_keywords: ' ,  ' })).toBe(true);
        expect(matches(post, { exclude_keywords: '收' })).toBe(false);
    });
    it('normalizes separators and treats regex characters literally', () => {
        expect(parseExcludedKeywords('收, 收； WANTED\n求购')).toEqual(['收', 'wanted', '求购']);
        expect(hasExcludedKeyword(post, '.*')).toBe(false);
        expect(hasExcludedKeyword({ ...post, memo: '100% 已出' }, '%')).toBe(true);
    });
    it('accepts keyword4/5 and rejects an exclusion-only rule', () => {
        expect(keywordSubSchema.safeParse({ keyword5: 'DMIT', exclude_keywords: '收' }).success).toBe(true);
        expect(keywordSubSchema.safeParse({ exclude_keywords: '收' }).success).toBe(false);
        expect(keywordSubUpdateSchema.safeParse({ keyword5: '', exclude_keywords: '' }).success).toBe(true);
    });
    it('matches any alias within one group, requires all groups and honors exclusions', () => {
        const sub = { keyword1: 'DMIT', keyword2: '圣何塞', keyword2_aliases: 'SJC, San Jose', exclude_keywords: '收,求购' };
        for (const title of ['出 DMIT 圣何塞', '出 DMIT sjc', '出 DMIT San Jose', '出 DMIT SJC 圣何塞']) {
            expect(matches({...post,title,memo:''},sub)).toBe(true);
        }
        for (const title of ['收 DMIT SJC','出 SJC','出 DMIT LAX']) {
            expect(matches({...post,title,memo:''},sub)).toBe(false);
        }
        expect(matches({...post,title:'出 DMIT',memo:'SJC'},sub)).toBe(true);
        expect(matches({...post,title:'出 DMIT',memo:'SJC'},sub,true)).toBe(false);
        expect(matches({...post,title:'出 DMIT SJC',memo:'求购'},sub,true)).toBe(false);
        expect(matches({...post,title:'出 DMIT 100%',memo:''},{keyword1:'DMIT',keyword2:'rare',keyword2_aliases:'100%'})).toBe(true);
        expect(matches({...post,title:'出 DMIT LAX',memo:''},{keyword1:'DMIT',keyword2:'rare',keyword2_aliases:'.*'})).toBe(false);
        expect(matches({...post,title:'出 DMIT LAX',memo:''},{keyword1:'/DMIT/i',keyword2:'/LAX|SJC/i'})).toBe(true);
    });
    it('validates aliases and parses Telegram OR command without changing ordinary commands', () => {
        expect(parseKeywordAliases(' SJC，sjc;San Jose')).toEqual(['SJC','San Jose']);
        const sub = parseSubscriptionCommand(['DMIT','圣何塞','--or2','SJC,','San','Jose','--exclude','收,求购']);
        expect(sub.keyword2_aliases).toBe('SJC, San Jose');
        expect(formatKeywordGroups(sub)).toEqual(['DMIT','(圣何塞 OR SJC OR San Jose)']);
        expect(parseSubscriptionCommand(['DMIT','--exclude','收']).keyword1).toBe('DMIT');
        expect(() => parseSubscriptionCommand(['DMIT','--or2','SJC'])).toThrow();
        expect(keywordSubSchema.safeParse({keyword1:'DMIT',keyword2_aliases:'SJC'}).success).toBe(false);
        expect(keywordSubSchema.safeParse({keyword1:'DMIT',keyword1_aliases:'a,b,c,d,e,f'}).success).toBe(false);
        expect(keywordSubSchema.safeParse(sub).success).toBe(true);
    });
    it('migrates existing subscriptions and saves, edits, filters, and clears new fields', () => {
        const db = new Database(':memory:');
        try {
            db.exec(readFileSync(new URL('../database/migrations/001_initial.sql', import.meta.url), 'utf8'));
            db.exec("INSERT INTO keywords_sub (keyword1) VALUES ('old')");
            db.exec(readFileSync(new URL('../database/migrations/004_extend_keyword_subscriptions.sql', import.meta.url), 'utf8'));
            db.exec(readFileSync(new URL('../database/migrations/006_keyword_aliases.sql', import.meta.url), 'utf8'));
            const service = new DatabaseService(db);
            expect(service.getAllKeywordSubs()[0].keyword1).toBe('old');
            const sub = service.createKeywordSub({ keyword1: 'DMIT', keyword4: '年付', keyword5: '10G', exclude_keywords: '收,求购' });
            expect(service.getAllKeywordSubs().find(item => item.id === sub.id)?.keyword5).toBe('10G');
            db.query('INSERT INTO posts (post_id,title,memo,category,creator,pub_date) VALUES (?,?,?,?,?,?)').run(1, post.title, post.memo, post.category, post.creator, post.pub_date);
            db.query('INSERT INTO posts (post_id,title,memo,category,creator,pub_date) VALUES (?,?,?,?,?,?)').run(2, '收 DMIT', post.memo, post.category, post.creator, post.pub_date);
            expect(service.getPostsWithPagination(1, 10, { subId: sub.id }).total).toBe(1);
            service.updateKeywordSub(sub.id!, { keyword5: '', exclude_keywords: '' });
            const updated = service.getAllKeywordSubs().find(item => item.id === sub.id);
            expect(updated?.keyword5).toBeNull();
            expect(updated?.exclude_keywords).toBeNull();
            expect(service.getPostsWithPagination(1, 10, { subId: sub.id }).total).toBe(2);
            const aliasSub = service.createKeywordSub({keyword1:'DMIT',keyword2:'圣何塞',keyword2_aliases:'SJC,LAX',exclude_keywords:'收'});
            expect(service.getPostsWithPagination(1, 10, {subId:aliasSub.id}).total).toBe(1);
            expect(service.getKeywordSubById(aliasSub.id!)?.keyword2_aliases).toBe('SJC,LAX');
            service.updateKeywordSub(aliasSub.id!, {keyword2_aliases:''});
            expect(service.getPostsWithPagination(1, 10, {subId:aliasSub.id}).total).toBe(0);
            expect(service.getKeywordSubById(aliasSub.id!)?.keyword2_aliases).toBeNull();
        } finally {
            db.close();
        }
    });
});
