import { DatabaseService } from './database';
import { RSSService, RSSHttpError } from './rss';
import { TelegramPushService } from './telegram/push';
import { MatcherService } from './matcher';
import { getEnvConfig } from '../config/env';
import { logger } from '../utils/logger';
import type { RSSProcessResult } from '../types';

export class SchedulerService {
    private rssIntervalId?: NodeJS.Timeout;
    private pushIntervalId?: NodeJS.Timeout;
    private rssFlight?: Promise<RSSProcessResult>;
    private pushFlight?: Promise<void>;
    private isRunning = false;
    private rssFailures = 0;
    private activeIntervalSeconds = 60;
    private rssBackoffUntil = 0;
    private telegramService: TelegramPushService | null = null;
    private telegramToken?: string;

    constructor(private dbService: DatabaseService) {}

    private getRSSIntervalSeconds(): number {
        const config = this.dbService.getBaseConfig();
        return Math.min(3600, Math.max(10, config?.rss_interval_seconds || 60));
    }

    start(): void {
        if (this.isRunning || !getEnvConfig().RSS_CHECK_ENABLED) return;
        this.startRSSTask();
        this.pushIntervalId = setInterval(() => this.triggerPush(), 2000);
        this.triggerPush();
        logger.success('RSS 与推送任务已启动');
    }

    stop(): void {
        this.isRunning = false;
        if (this.rssIntervalId) clearInterval(this.rssIntervalId);
        if (this.pushIntervalId) clearInterval(this.pushIntervalId);
        this.rssIntervalId = undefined;
        this.pushIntervalId = undefined;
        // In-flight tasks finish without starting a duplicate cycle.
        logger.scheduler('定时任务服务已停止');
    }

    private startRSSTask(): void {
        const seconds = this.getRSSIntervalSeconds();
        this.activeIntervalSeconds = seconds;
        this.isRunning = true;
        logger.rss(`启动 RSS 任务，间隔: ${seconds} 秒`);
        const tick = () => {
            if (!this.isRunning || this.rssFlight || Date.now() < this.rssBackoffUntil || !this.dbService.getBaseConfig()) return;
            void this.fetchNow().catch(() => {});
        };
        this.rssIntervalId = setInterval(tick, seconds * 1000);
        tick();
    }

    // Manual refresh and scheduled polling share a single in-flight request.
    async fetchNow(): Promise<RSSProcessResult> {
        if (this.rssFlight) return this.rssFlight;
        if (Date.now() < this.rssBackoffUntil) {
            throw new Error(`RSS 暂停重试，请在 ${Math.ceil((this.rssBackoffUntil - Date.now()) / 1000)} 秒后再试`);
        }
        const task = this.performFetch();
        this.rssFlight = task;
        try {
            return await task;
        } finally {
            if (this.rssFlight === task) this.rssFlight = undefined;
        }
    }

    private async performFetch(): Promise<RSSProcessResult> {
        const started = Date.now();
        try {
            if (!this.dbService.getBaseConfig()) throw new Error('系统未配置');
            const result = await new RSSService(this.dbService).processNewRSSData();
            this.rssFailures = 0;
            this.rssBackoffUntil = 0;
            if (result.new || result.updated) logger.rss(`新增 ${result.new} 篇 | 更新 ${result.updated} 篇 | 抓取及入库 ${Date.now() - started}ms`);
            this.triggerPush(); // Never wait for Telegram before the next RSS cycle.
            return result;
        } catch (error) {
            this.rssFailures++;
            const backoff = Math.min(120000, Math.max(10000, this.getRSSIntervalSeconds() * 1000) * 2 ** Math.min(this.rssFailures - 1, 4));
            const serverDelay = error instanceof RSSHttpError ? Math.max(error.retryAfterMs, error.status === 429 ? 60000 : 0) : 0;
            const delay = Math.max(backoff, serverDelay);
            this.rssBackoffUntil = Date.now() + delay;
            logger.warn(`RSS 抓取失败，退避 ${Math.ceil(delay / 1000)} 秒: ${error instanceof Error ? error.message : String(error)}`);
            throw error;
        }
    }

    private triggerPush(): void {
        if (this.pushFlight) return;
        const task = this.runPush().catch(error => logger.error('匹配或推送任务失败:', error));
        this.pushFlight = task;
        void task.finally(() => {
            if (this.pushFlight === task) this.pushFlight = undefined;
        });
    }

    private async runPush(): Promise<void> {
        const config = this.dbService.getBaseConfig();
        if (!config) return;
        const token = config.bot_token || undefined;
        if (token !== this.telegramToken) {
            this.telegramService = null;
            this.telegramToken = undefined;
            if (token) {
                try {
                    this.telegramService = new TelegramPushService(this.dbService, token);
                    this.telegramToken = token;
                } catch {
                    logger.warn('Telegram 初始化失败');
                }
            }
        }
        const result = await new MatcherService(this.dbService, this.telegramService).processUnpushedPosts();
        if (result.pushed || result.failed || result.skipped) {
            logger.task.info(`推送成功: ${result.pushed} | 未匹配: ${result.skipped} | 失败: ${result.failed}`);
        }
    }

    async manualRSSTask(): Promise<{ success: boolean; message: string; data?: RSSProcessResult }> {
        try {
            const data = await this.fetchNow();
            return { success: true, message: 'RSS 任务执行成功', data };
        } catch (error) {
            return { success: false, message: `RSS 任务执行失败: ${error}` };
        }
    }

    getStatus() {
        return {
            rssTask: {
                running: this.isRunning,
                intervalSeconds: this.isRunning ? this.activeIntervalSeconds : this.getRSSIntervalSeconds(),
                fetching: !!this.rssFlight,
                pushing: !!this.pushFlight,
                backoffUntil: this.rssBackoffUntil || null
            }
        };
    }

    restartRSSTask(): void {
        this.stop();
        this.start();
    }

    async updateIntervalAndRestart(newIntervalSeconds: number): Promise<{ success: boolean; message: string }> {
        try {
            const validInterval = Math.min(3600, Math.max(10, Math.floor(newIntervalSeconds)));
            this.dbService.updateBaseConfig({ rss_interval_seconds: validInterval });
            this.restartRSSTask();
            return { success: true, message: `RSS 间隔已更新为 ${validInterval} 秒` };
        } catch (error) {
            return { success: false, message: `更新间隔失败: ${error}` };
        }
    }
}

// Shared instance avoids importing the executable server entrypoint from API handlers.
let activeScheduler: SchedulerService | null = null;
export function setActiveScheduler(service: SchedulerService): void { activeScheduler = service; }
export function getActiveScheduler(): SchedulerService | null { return activeScheduler; }
