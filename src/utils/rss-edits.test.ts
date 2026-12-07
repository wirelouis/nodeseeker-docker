import { describe, it, expect, beforeAll } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { DatabaseService } from '../services/database';
import { RSSService } from '../services/rss';
import { MatcherService } from '../services/matcher';
import { loadEnvConfig } from '../config/env';
import type { RSSItem } from '../types';
import type { TelegramPushService } from '../services/telegram/push';

beforeAll(async () => { await loadEnvConfig(); });
function setup() {
  const db = new Database(':memory:');
  for (const name of ['001_initial.sql','002_add_rss_config.sql','003_add_telegram_mode.sql','004_extend_keyword_subscriptions.sql','005_push_retry_queue.sql','006_keyword_aliases.sql']) {
    db.exec(readFileSync(new URL('../database/migrations/' + name, import.meta.url), 'utf8'));
  }
  db.exec("INSERT INTO base_config (username,password,bot_token,chat_id,only_title) VALUES ('u','p','test-token','123',1)");
  db.exec("INSERT INTO keywords_sub (keyword1,keyword2,keyword3,keyword3_aliases,keyword4,category,exclude_keywords) VALUES ('出','akko','sjc','圣何塞','299','trade','收')");
  const service = new DatabaseService(db);
  const rss = new RSSService(service);
  let items: RSSItem[] = [];
  rss.fetchAndParseRSS = async () => items;
  let calls = 0;
  const telegram = { deliverPost: async (post: any, sub: any) => {
    calls++;
    service.updatePostPushStatus(post.post_id,3,sub.id,new Date().toISOString());
    return { kind: 'sent' };
  }} as unknown as TelegramPushService;
  return { db, service, rss, matcher: new MatcherService(service,telegram),
    setItems: (...next: RSSItem[]) => { items = next; }, calls: () => calls };
}
function item(title: string, content = '', id = 1113738): RSSItem {
  const link = 'https://www.nodeseek.com/post-' + id + '-1';
  return { title, content, contentSnippet: content, link, guid: link,
    category: 'trade', creator: 'kuddy', pubDate: '2026-12-07T15:30:00Z' };
}

describe('RSS edited post rematching', () => {
  it('reproduces AKKO missing SJC, matches after edit, and never sends again', async () => {
    const t = setup();
    try {
      t.setItems(item('【出】AKKO 299/年'));
      expect(await t.rss.processNewRSSData()).toEqual({new:1,updated:0,skipped:0});
      await t.matcher.processUnpushedPosts();
      expect(t.service.getPostByPostId(1113738)?.push_status).toBe(2);
      expect(t.calls()).toBe(0);
      t.setItems(item('【出】AKKO SJC 299/年'));
      expect(await t.rss.processNewRSSData()).toEqual({new:0,updated:1,skipped:0});
      expect(t.service.getPostByPostId(1113738)?.push_status).toBe(0);
      await t.matcher.processUnpushedPosts();
      expect(t.calls()).toBe(1);
      const sent = t.service.getPostByPostId(1113738)!;
      expect(sent.push_status).toBe(3);
      t.setItems(item('【出】AKKO 圣何塞 299/年', 'new body'));
      expect(await t.rss.processNewRSSData()).toEqual({new:0,updated:1,skipped:0});
      await t.matcher.processUnpushedPosts();
      const edited = t.service.getPostByPostId(1113738)!;
      expect(edited.title).toContain('圣何塞');
      expect(edited.push_status).toBe(3);
      expect(edited.push_date).toBe(sent.push_date);
      expect(edited.sub_id).toBe(sent.sub_id);
      expect(edited.pub_date).toBe(sent.pub_date);
      expect(await t.rss.processNewRSSData()).toEqual({new:0,updated:0,skipped:1});
      await t.matcher.processUnpushedPosts();
      expect(t.calls()).toBe(1);
      expect(t.service.getPostsCount()).toBe(1);
    } finally { t.db.close(); }
  });
  it('rechecks body edits and exclusions even in title-only mode', async () => {
    const t = setup();
    try {
      t.setItems(item('出 AKKO SJC 299', '收'));
      await t.rss.processNewRSSData();
      await t.matcher.processUnpushedPosts();
      expect(t.calls()).toBe(0);
      t.setItems(item('出 AKKO SJC 299', '出售'));
      expect((await t.rss.processNewRSSData()).updated).toBe(1);
      await t.matcher.processUnpushedPosts();
      expect(t.calls()).toBe(1);
    } finally { t.db.close(); }
  });
  it('keeps queued retries and terminal failures, ignores timestamp-only edits and absent history', async () => {
    const t = setup();
    try {
      t.setItems(item('出 AKKO SJC 299','',1),item('出 AKKO SJC 299','',2),item('unmatched','',3));
      await t.rss.processNewRSSData();
      const now = Date.now();
      t.service.batchUpdatePostPushStatus([
        {postId:1,pushStatus:1,subId:1,retryAt:now+5000,retryUntil:now+600000},
        {postId:2,pushStatus:1,subId:1},
        {postId:3,pushStatus:2},
      ]);
      t.service.reschedulePush(1,2,now+5000);
      t.setItems(item('出 AKKO SJC 299 changed','',1),item('出 AKKO SJC 299 changed','',2));
      expect(await t.rss.processNewRSSData()).toEqual({new:0,updated:2,skipped:0});
      const queued = t.service.getPostByPostId(1)!;
      expect(queued.push_status).toBe(1);
      expect(queued.push_attempts).toBe(2);
      expect(queued.push_retry_at).toBe(now+5000);
      expect(queued.push_retry_until).toBe(now+600000);
      expect(t.service.getPostByPostId(2)?.push_status).toBe(1);
      expect(t.service.getPostByPostId(2)?.push_retry_at).toBeNull();
      expect(t.service.getPostByPostId(3)?.push_status).toBe(2);
      t.setItems({...item('出 AKKO SJC 299 changed','',1),pubDate:'2026-12-08T00:00:00Z'});
      expect(await t.rss.processNewRSSData()).toEqual({new:0,updated:0,skipped:1});
    } finally { t.db.close(); }
  });
});
