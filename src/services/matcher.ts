import { DatabaseService } from './database';
import { TelegramPushService } from './telegram/push';
import { logger } from '../utils/logger';
import { hasExcludedKeyword } from '../utils/subscription';
import type { Post, KeywordSub, BaseConfig, PushResult } from '../types';

export interface MatchResult {
  matched: boolean;
  subscription?: KeywordSub;
  matchedKeywords: string[];
  matchType: 'title' | 'content' | 'author' | 'category' | 'mixed';
  matchDetails: {
    titleMatches: string[];
    contentMatches: string[];
    authorMatches: string[];
    categoryMatches: string[];
  };
}

export class MatcherService {
  constructor(
    private dbService: DatabaseService,
    private telegramService: TelegramPushService | null = null
  ) {}

  /**
   * 检查文章是否匹配任何订阅
   */
  checkPostMatches(post: Post): MatchResult[] {
    const subscriptions = this.dbService.getAllKeywordSubs();
    const config = this.dbService.getBaseConfig();
    
    if (!config) {
      return [];
    }

    return this.checkPostMatchesWithData(post, subscriptions, config);
  }

  /**
   * 检查文章是否匹配任何订阅 - 带缓存数据版本
   */
  private checkPostMatchesWithData(post: Post, subscriptions: KeywordSub[], config: BaseConfig): MatchResult[] {
    const results: MatchResult[] = [];

    // 预处理文章内容以提高匹配性能
    const preprocessedPost = {
      ...post,
      titleLower: post.title.toLowerCase(),
      memoLower: post.memo.toLowerCase(),
      creatorLower: post.creator.toLowerCase(),
      categoryLower: post.category.toLowerCase()
    };

    for (const sub of subscriptions) {
      const matchResult = this.matchPostWithSubscription(preprocessedPost, sub, config);
      if (matchResult.matched) {
        results.push(matchResult);
      }
    }

    return results;
  }

  /**
   * 检测关键字是否为正则表达式格式
   */
  private isRegexKeyword(keyword: string): { isRegex: boolean; pattern?: string; flags?: string } {
    if (!keyword || keyword.trim().length === 0) {
      return { isRegex: false };
    }

    // 检测 /pattern/flags 格式（如 /pattern/i, /pattern/gi 等）
    if (keyword.startsWith('/')) {
      const lastSlashIndex = keyword.lastIndexOf('/');
      if (lastSlashIndex > 0) {
        const pattern = keyword.slice(1, lastSlashIndex);
        const flags = keyword.slice(lastSlashIndex + 1);
        return { isRegex: true, pattern, flags };
      }
    }

    // 检测 regex: 前缀格式
    if (keyword.toLowerCase().startsWith('regex:')) {
      return { isRegex: true, pattern: keyword.slice(6), flags: 'i' };
    }

    return { isRegex: false };
  }

  /**
   * 执行匹配检查（字符串或正则）
   */
  private performMatch(text: string, keyword: string): boolean {
    const regexInfo = this.isRegexKeyword(keyword);
    
    if (regexInfo.isRegex && regexInfo.pattern) {
      try {
        const flags = regexInfo.flags || 'i'; // 默认不区分大小写
        const regex = new RegExp(regexInfo.pattern, flags);
        return regex.test(text);
      } catch (error) {
        logger.warn(`正则表达式语法错误，回退到字符串匹配: ${keyword}`, error);
        // 回退到字符串匹配
        return text.toLowerCase().includes(keyword.toLowerCase());
      }
    } else {
      // 标准字符串匹配
      return text.toLowerCase().includes(keyword.toLowerCase());
    }
  }

  /**
   * 匹配单个文章与单个订阅
   */
  private matchPostWithSubscription(post: Post & {
    titleLower?: string;
    memoLower?: string;
    creatorLower?: string;
    categoryLower?: string;
  }, subscription: KeywordSub, config: BaseConfig): MatchResult {
    const keywords = [subscription.keyword1, subscription.keyword2, subscription.keyword3, subscription.keyword4, subscription.keyword5]
      .filter(k => k && k.trim().length > 0);

    // 屏蔽词始终检查标题和 RSS 正文，不受仅标题模式影响。
    if (hasExcludedKeyword(post, subscription.exclude_keywords) ||
        (keywords.length === 0 && !subscription.creator && !subscription.category)) {
      return {
        matched: false,
        matchedKeywords: [],
        matchType: 'title',
        matchDetails: {
          titleMatches: [],
          contentMatches: [],
          authorMatches: [],
          categoryMatches: []
        }
      };
    }

    // 使用预处理的文本或实时转换
    const titleText = post.titleLower || post.title.toLowerCase();
    const contentText = post.memoLower || post.memo.toLowerCase();
    const creatorText = post.creatorLower || post.creator.toLowerCase();
    const categoryText = post.categoryLower || post.category.toLowerCase();

    // 检查作者精确匹配过滤（如果指定了creator，必须精确匹配）
    if (subscription.creator && subscription.creator.trim().length > 0) {
      const targetCreator = subscription.creator.toLowerCase().trim();
      if (!creatorText.includes(targetCreator)) {
        return {
          matched: false,
          matchedKeywords: [],
          matchType: 'title',
          matchDetails: {
            titleMatches: [],
            contentMatches: [],
            authorMatches: [],
            categoryMatches: []
          }
        };
      }
    }

    // 检查分类精确匹配过滤（如果指定了category，必须精确匹配）
    if (subscription.category && subscription.category.trim().length > 0) {
      const targetCategory = subscription.category.toLowerCase().trim();
      if (!categoryText.includes(targetCategory)) {
        return {
          matched: false,
          matchedKeywords: [],
          matchType: 'title',
          matchDetails: {
            titleMatches: [],
            contentMatches: [],
            authorMatches: [],
            categoryMatches: []
          }
        };
      }
    }

    // 关键词匹配（扩展到标题、内容、作者、分类）
    const matchDetails = {
      titleMatches: [] as string[],
      contentMatches: [] as string[],
      authorMatches: [] as string[],
      categoryMatches: [] as string[]
    };

    const matchedKeywords: string[] = [];
    let totalMatchedKeywords = 0;

    for (const keyword of keywords) {
      if (!keyword) continue;
      
      let keywordMatched = false;
      
      // 检查标题匹配
      if (this.performMatch(titleText, keyword)) {
        matchDetails.titleMatches.push(keyword);
        keywordMatched = true;
      }
      
      // 检查内容匹配（如果不是仅标题模式）
      if (!keywordMatched && !config.only_title && this.performMatch(contentText, keyword)) {
        matchDetails.contentMatches.push(keyword);
        keywordMatched = true;
      }
      
      // 检查作者匹配（如果没有指定具体的creator过滤条件）
      if (!keywordMatched && !subscription.creator && this.performMatch(creatorText, keyword)) {
        matchDetails.authorMatches.push(keyword);
        keywordMatched = true;
      }
      
      // 检查分类匹配（如果没有指定具体的category过滤条件）
      if (!keywordMatched && !subscription.category && this.performMatch(categoryText, keyword)) {
        matchDetails.categoryMatches.push(keyword);
        keywordMatched = true;
      }

      if (keywordMatched) {
        matchedKeywords.push(keyword);
        totalMatchedKeywords++;
      }
    }

    // 判断是否匹配（所有关键词都必须匹配）
    const matched = totalMatchedKeywords === keywords.length;

    if (!matched) {
      return {
        matched: false,
        matchedKeywords: [],
        matchType: 'title',
        matchDetails
      };
    }

    // 确定匹配类型
    let matchType: 'title' | 'content' | 'author' | 'category' | 'mixed';
    if (matchDetails.titleMatches.length === keywords.length) {
      matchType = 'title';
    } else if (matchDetails.contentMatches.length === keywords.length) {
      matchType = 'content';
    } else if (matchDetails.authorMatches.length === keywords.length) {
      matchType = 'author';
    } else if (matchDetails.categoryMatches.length === keywords.length) {
      matchType = 'category';
    } else {
      matchType = 'mixed';
    }

    return {
      matched: true,
      subscription,
      matchedKeywords,
      matchType,
      matchDetails
    };
  }

  /**
   * 处理待处理的文章：先匹配订阅，再尝试推送 Telegram
   * 
   * push_status 语义：
   *   0 = 待处理（未比对过订阅）
   *   1 = 已匹配但未推送（命中订阅，推送失败或未配置推送）
   *   2 = 未匹配（没有命中任何订阅）
   *   3 = 已匹配且已推送成功
   */
  async processUnpushedPosts(): Promise<PushResult> {
    const config = this.dbService.getBaseConfig();
    const result: PushResult = { pushed: 0, failed: 0, skipped: 0 };
    if (!config) return result;

    const subscriptions = this.dbService.getAllKeywordSubs();
    const now = Date.now();
    const canQueue = !!(config.bot_token && config.chat_id && config.stop_push !== 1);
    const pending = this.dbService.getUnpushedPosts();
    const updates: Array<{ postId: number; pushStatus: number; subId?: number; retryAt?: number; retryUntil?: number }> = [];
    for (const post of pending) {
      try {
        const match = this.checkPostMatchesWithData(post, subscriptions, config)[0];
        if (!match?.subscription) {
          updates.push({ postId: post.post_id, pushStatus: 2 });
          result.skipped++;
          continue;
        }
        updates.push({
          postId: post.post_id,
          pushStatus: 1,
          subId: match.subscription.id,
          // Do not replay historical matches or posts first matched while paused.
          retryAt: canQueue ? now : undefined,
          retryUntil: canQueue ? now + 10 * 60 * 1000 : undefined
        });
      } catch (error) {
        result.failed++;
        logger.error(`匹配失败: ${post.post_id}`, error);
      }
    }

    // Persist the queue before sending; a failed database write must not send messages.
    if (updates.length) this.dbService.batchUpdatePostPushStatus(updates);
    if (!canQueue || !this.telegramService) return result;

    // A short, bounded batch keeps newly discovered trade posts responsive.
    for (const post of this.dbService.getDuePushPosts(Date.now(), 5)) {
      const currentConfig = this.dbService.getBaseConfig();
      if (!currentConfig || currentConfig.stop_push === 1 || !currentConfig.bot_token || !currentConfig.chat_id) break;
      const latest = this.dbService.getPostByPostId(post.post_id);
      if (!latest || latest.push_status !== 1 || (latest.push_retry_until || 0) < Date.now()) continue;
      const match = this.checkPostMatchesWithData(latest, this.dbService.getAllKeywordSubs(), currentConfig)[0];
      if (!match?.subscription) {
        this.dbService.updatePostPushStatus(post.post_id, 2);
        result.skipped++;
        continue;
      }
      const delivery = await this.telegramService.deliverPost(latest, match.subscription, true);
      if (delivery.kind === 'sent') {
        result.pushed++;
        continue;
      }
      const attempts = (latest.push_attempts || 0) + (delivery.kind === 'deferred' ? 0 : 1);
      const delay = delivery.kind === 'deferred' ? delivery.retryAfterMs : Math.max(delivery.retryAfterMs || 0, [5000, 15000, 45000][Math.min(attempts - 1, 2)]);
      const retryAt = Date.now() + delay;
      const retryable = delivery.kind !== 'permanent' && attempts < 4 && retryAt <= (latest.push_retry_until || 0);
      this.dbService.reschedulePush(latest.post_id, attempts, retryable ? retryAt : null);
      if (delivery.kind !== 'deferred') result.failed++;
      if (delivery.kind === 'deferred' || delivery.retryAfterMs) break;
    }
    return result;
  }

  /**
   * 获取匹配统计信息
   */
  getMatchStats(): {
    totalPosts: number;
    pendingPosts: number;      // 待处理 (状态 0)
    matchedNotPushed: number;  // 已匹配但未推送 (状态 1)
    skippedPosts: number;      // 无需推送 (状态 2)
    pushedPosts: number;       // 已推送成功 (状态 3)
    totalSubscriptions: number;
  } {
    try {
      const totalPosts = this.dbService.getPostsCount();
      const pendingPosts = this.dbService.getPostsCountByStatus(0); // 待处理
      const matchedNotPushed = this.dbService.getPostsCountByStatus(1); // 已匹配但未推送
      const skippedPosts = this.dbService.getPostsCountByStatus(2); // 无需推送
      const pushedPosts = this.dbService.getPostsCountByStatus(3); // 已推送成功
      const totalSubscriptions = this.dbService.getSubscriptionsCount();

      return {
        totalPosts,
        pendingPosts,
        matchedNotPushed,
        skippedPosts,
        pushedPosts,
        totalSubscriptions
      };
    } catch (error) {
      logger.error('获取匹配统计失败:', error);
      return {
        totalPosts: 0,
        pendingPosts: 0,
        matchedNotPushed: 0,
        skippedPosts: 0,
        pushedPosts: 0,
        totalSubscriptions: 0
      };
    }
  }

  /**
   * 手动推送指定文章
   */
  async manualPushPost(postId: number, subscriptionId: number): Promise<{
    success: boolean;
    message: string;
  }> {
    try {
      if (!this.telegramService) {
        return { success: false, message: '未配置 Telegram 服务' };
      }

      const post = this.dbService.getPostByPostId(postId);
      const subscription = this.dbService.getKeywordSubById(subscriptionId);

      if (!post) {
        return { success: false, message: '文章不存在' };
      }

      if (!subscription) {
        return { success: false, message: '订阅不存在' };
      }

      if (hasExcludedKeyword(post, subscription.exclude_keywords)) {
        return { success: false, message: '文章命中屏蔽词，已取消推送' };
      }

      const pushSuccess = await this.telegramService.pushPost(post, subscription);

      if (pushSuccess) {
        return {
          success: true,
          message: '推送成功'
        };
      } else {
        return {
          success: false,
          message: '推送失败'
        };
      }
    } catch (error) {
      return {
        success: false,
        message: `推送失败: ${error}`
      };
    }
  }
}