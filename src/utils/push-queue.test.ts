import { describe, it, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';
import { DatabaseService } from '../services/database';
import { MatcherService } from '../services/matcher';
import { parseRetryAfter } from '../services/rss';
import type { TelegramPushService } from '../services/telegram/push';

function setup() {
  const db = new Database(':memory:');
  for (const name of ['001_initial.sql','002_add_rss_config.sql','003_add_telegram_mode.sql','004_extend_keyword_subscriptions.sql','005_push_retry_queue.sql','006_keyword_aliases.sql']) {
    db.exec(readFileSync(new URL('../database/migrations/' + name, import.meta.url), 'utf8'));
  }
  db.exec("INSERT INTO base_config (username,password,bot_token,chat_id) VALUES ('u','p','test-token','123')");
  db.exec("INSERT INTO keywords_sub (keyword1,exclude_keywords) VALUES ('DMIT','收')");
  return { db, service: new DatabaseService(db) };
}
const post = { post_id: 1, title: '出 DMIT', memo: '', category: 'trade', creator: 'test', push_status: 0, pub_date: new Date().toISOString() };

describe('low latency push queue', () => {
  it('honors Retry-After seconds and HTTP dates', () => {
    expect(parseRetryAfter('12')).toBe(12000);
    expect(parseRetryAfter('Thu, 01 Jan 1970 00:00:10 GMT', 0)).toBe(10000);
    expect(parseRetryAfter('invalid')).toBe(0);
  });
  it('deduplicates insertion and never retries legacy status 1', () => {
    const { db, service } = setup();
    try {
      expect(service.batchCreatePosts([post,post])).toBe(1);
      service.updatePostPushStatus(1,1,1);
      expect(service.getDuePushPosts()).toHaveLength(0);
    } finally { db.close(); }
  });
  it('sends a new match immediately and retries a temporary failure', async () => {
    const { db, service } = setup();
    let calls = 0;
    const telegram = { deliverPost: async () => {
      calls++;
      if (calls === 1) return { kind: 'retry' };
      service.updatePostPushStatus(1,3,1,new Date().toISOString());
      return { kind: 'sent' };
    }} as unknown as TelegramPushService;
    try {
      service.batchCreatePosts([post, {...post,post_id:2,title:'收 DMIT'}]);
      const matcher = new MatcherService(service,telegram);
      await matcher.processUnpushedPosts();
      expect(calls).toBe(1);
      expect(service.getPostByPostId(1)?.push_attempts).toBe(1);
      expect(service.getPostByPostId(2)?.push_status).toBe(2);
      expect(service.getDuePushPosts()).toHaveLength(0);
      service.reschedulePush(1,1,Date.now()-1);
      await matcher.processUnpushedPosts();
      expect(calls).toBe(2);
      expect(service.getPostByPostId(1)?.push_status).toBe(3);
      await matcher.processUnpushedPosts();
      expect(calls).toBe(2);
    } finally { db.close(); }
  });
  it('does not deliver expired, permanently failed, or paused posts', async () => {
    const { db, service } = setup();
    let calls = 0;
    const telegram = { deliverPost: async () => { calls++; return { kind: 'permanent' }; }} as unknown as TelegramPushService;
    try {
      service.batchCreatePosts([post]);
      const matcher = new MatcherService(service,telegram);
      await matcher.processUnpushedPosts();
      expect(calls).toBe(1);
      expect(service.getDuePushPosts()).toHaveLength(0);
      service.batchCreatePosts([{...post,post_id:2}]);
      db.exec('UPDATE base_config SET stop_push=1');
      await matcher.processUnpushedPosts();
      db.exec('UPDATE base_config SET stop_push=0');
      await matcher.processUnpushedPosts();
      expect(calls).toBe(1);
      service.batchCreatePosts([{...post,post_id:3}]);
      service.batchUpdatePostPushStatus([{postId:3,pushStatus:1,subId:1,retryAt:Date.now()-2000,retryUntil:Date.now()-1000}]);
      await matcher.processUnpushedPosts();
      expect(calls).toBe(1);
    } finally { db.close(); }
  });
  it('honors newly edited exclusions before a retry', async () => {
    const { db, service } = setup();
    let calls = 0;
    const telegram = { deliverPost: async () => { calls++; return { kind: 'retry' }; }} as unknown as TelegramPushService;
    try {
      service.batchCreatePosts([post]);
      const matcher = new MatcherService(service,telegram);
      await matcher.processUnpushedPosts();
      db.exec("UPDATE keywords_sub SET exclude_keywords='DMIT'");
      service.reschedulePush(1,1,Date.now()-1);
      await matcher.processUnpushedPosts();
      expect(calls).toBe(1);
      expect(service.getPostByPostId(1)?.push_status).toBe(2);
    } finally { db.close(); }
  });
});
