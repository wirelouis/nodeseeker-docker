import { Bot, GrammyError } from 'grammy';
import { TelegramBaseService } from './base';
import { DatabaseService } from '../database';
import type { Post, KeywordSub } from '../../types';
import { logger } from '../../utils/logger';
import { escapeHtml } from '../../utils/helpers';
import { hasExcludedKeyword } from '../../utils/subscription';

export type DeliveryResult =
  | { kind: 'sent' }
  | { kind: 'deferred'; retryAfterMs: number }
  | { kind: 'retry'; retryAfterMs?: number }
  | { kind: 'permanent'; retryAfterMs?: number };

export class TelegramPushService extends TelegramBaseService {
  // One configured chat per installation; serialize manual and automatic sends.
  private static sending = false;
  private static nextSendAt = 0;
  private static blockedUntil = 0;

  constructor(dbService: DatabaseService, botToken: string) {
    super(dbService, botToken);
    // Only push requests have a short timeout; webhook/polling retain their defaults.
    this.bot = new Bot(botToken, { client: { timeoutSeconds: 10 } });
  }

  async sendMessage(chatId: string | number, text: string): Promise<boolean> {
    try {
      await this.bot.api.sendMessage(chatId, text, { parse_mode: 'Markdown' });
      return true;
    } catch (error) {
      logger.error('发送 Telegram 消息时出错:', error);
      return false;
    }
  }

  async deliverPost(post: Post, matchedSub: KeywordSub, automatic = false): Promise<DeliveryResult> {
    const blockedFor = TelegramPushService.blockedUntil - Date.now();
    if (blockedFor > 0) return { kind: 'deferred', retryAfterMs: blockedFor };
    if (TelegramPushService.sending) return { kind: 'deferred', retryAfterMs: 1000 };
    TelegramPushService.sending = true;
    try {
      const wait = TelegramPushService.nextSendAt - Date.now();
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));

      const config = this.dbService.getBaseConfig();
      if (!config?.bot_token || !config.chat_id || config.stop_push === 1 || config.bot_token !== this.botToken) {
        return { kind: 'deferred', retryAfterMs: 2000 };
      }
      if (automatic) {
        const latest = this.dbService.getPostByPostId(post.post_id);
        if (latest?.push_status === 3) return { kind: 'sent' };
        if (!latest || latest.push_status !== 1 || (latest.push_retry_until || 0) < Date.now()) return { kind: 'permanent' };
        const currentSub = matchedSub.id ? this.dbService.getKeywordSubById(matchedSub.id) : null;
        if (!currentSub || JSON.stringify(currentSub) !== JSON.stringify(matchedSub)) return { kind: 'deferred', retryAfterMs: 1000 };
      }
      if (hasExcludedKeyword(post, matchedSub.exclude_keywords)) return { kind: 'permanent' };

      const keywords = [matchedSub.keyword1, matchedSub.keyword2, matchedSub.keyword3, matchedSub.keyword4, matchedSub.keyword5].filter(Boolean).join(' ');
      const labels = [keywords ? `🎯 ${keywords}` : '', matchedSub.creator ? `👤 ${matchedSub.creator}` : '', matchedSub.category ? `🗂️ ${this.getCategoryName(matchedSub.category)}` : ''].filter(Boolean).join(' ');
      const postUrl = `https://www.nodeseek.com/post-${post.post_id}-1`;
      // HTML escaping avoids Telegram formatting errors for regex/special characters.
      const text = `${labels ? '<b>' + escapeHtml(labels.slice(0, 700)) + '</b>\n\n' : ''}<b><a href="${postUrl}">${escapeHtml(post.title.slice(0, 1000))}</a></b>`;
      const started = Date.now();
      // Telegram advises 1 message/s per private chat and 20/min per group.
      TelegramPushService.nextSendAt = started + (String(config.chat_id).startsWith('-') ? 3100 : 1100);
      await this.bot.api.sendMessage(config.chat_id, text, {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true }
      });
      const sent = Date.now();
      this.dbService.updatePostPushStatus(post.post_id, 3, matchedSub.id, new Date(sent).toISOString());
      const published = Date.parse(post.pub_date);
      logger.telegram(`推送成功 #${post.post_id} | Telegram ${sent - started}ms${Number.isFinite(published) ? ` | 发布至发送 ${Math.max(0, Math.round((sent - published) / 1000))}s` : ''}`);
      return { kind: 'sent' };
    } catch (error) {
      if (error instanceof GrammyError) {
        if (error.error_code === 429) {
          const retryAfterMs = Math.max(1000, (error.parameters?.retry_after || 5) * 1000);
          TelegramPushService.blockedUntil = Date.now() + retryAfterMs;
          logger.warn(`Telegram 限流，暂停发送 ${Math.ceil(retryAfterMs / 1000)} 秒`);
          return { kind: 'retry', retryAfterMs };
        }
        if (error.error_code >= 400 && error.error_code < 500) {
          logger.warn(`Telegram 拒绝推送 #${post.post_id}: HTTP ${error.error_code}`);
          return { kind: 'permanent' };
        }
      }
      logger.warn(`Telegram 推送失败 #${post.post_id}: ${error instanceof Error ? error.name : 'unknown'}`);
      return { kind: 'retry' };
    } finally {
      TelegramPushService.sending = false;
    }
  }

  async pushPost(post: Post, matchedSub: KeywordSub): Promise<boolean> {
    return (await this.deliverPost(post, matchedSub)).kind === 'sent';
  }

  async testSendMessage(chatId: string | number, message?: string): Promise<boolean> {
    return this.sendMessage(chatId, message || '🧪 这是一条测试消息，表明 Bot 推送功能正常工作。');
  }
}
