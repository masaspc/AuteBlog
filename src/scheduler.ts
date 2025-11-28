// ===========================================
// スケジューラーモジュール
// ===========================================

import * as cron from 'node-cron';
import { settings, env } from './config';
import { getNextKeyword, updateKeywordStatus, getTodayPostCount, addPostRecord, getKeywordStats, getApiStats } from './database';
import { generateArticle, regenerateArticle } from './generator';
import { validateArticle, autoFixContent, getCharacterCount } from './validator';
import { publishArticle, type PublishImageOptions } from './publisher';
import { notifyPostSuccess, notifyPostError, notifyDailyReport } from './notifier';
import { logInfo, logError, logWarn, createTimer } from './logger';
import type { PostStatus } from './types';
import type { ImageProvider } from './imageGenerator';

// 画像設定を取得
function getImageOptions(): PublishImageOptions {
  const imageSettings = (settings as Record<string, unknown>).images as {
    enableAiImages?: boolean;
    provider?: string;
    insertContentImages?: boolean;
    style?: string;
  } | undefined;

  if (!imageSettings) {
    return { enableAiImages: false };
  }

  // 環境変数による上書きをサポート
  const enableAiImages = process.env.ENABLE_AI_IMAGES === 'true' || imageSettings.enableAiImages;
  const provider = (process.env.IMAGE_PROVIDER || imageSettings.provider || 'unsplash') as ImageProvider;

  return {
    enableAiImages,
    imageProvider: provider,
    insertContentImages: imageSettings.insertContentImages ?? true,
    imageStyle: imageSettings.style,
  };
}

// スケジュールされたジョブを保持
const scheduledJobs: cron.ScheduledTask[] = [];

// 記事を1件生成して投稿
export async function processOneArticle(): Promise<{
  success: boolean;
  keyword?: string;
  postId?: number;
  error?: string;
}> {
  const timer = createTimer('単一記事処理');

  // 1. キーワードを取得
  const keyword = getNextKeyword();
  if (!keyword) {
    logWarn('未使用のキーワードがありません');
    return { success: false, error: '未使用のキーワードがありません' };
  }

  logInfo('処理開始', { keyword: keyword.keyword, category: keyword.category });

  try {
    // 2. 記事を生成
    let article = await generateArticle(keyword);

    // 3. バリデーション
    let validation = validateArticle(article);

    // 4. バリデーション失敗時は自動修正を試行
    if (!validation.isValid) {
      logWarn('バリデーション失敗、自動修正を試行します', { errors: validation.errors });

      // まず自動修正
      article = autoFixContent(article);
      validation = validateArticle(article);

      // それでもダメなら再生成
      if (!validation.isValid) {
        logWarn('自動修正後もバリデーション失敗、再生成を試行します');
        article = await regenerateArticle(keyword, validation.errors);
        validation = validateArticle(article);

        // 再生成後も失敗の場合
        if (!validation.isValid) {
          updateKeywordStatus(keyword.id, 'failed');
          await notifyPostError(keyword.keyword, `バリデーションエラー: ${validation.errors.join(', ')}`);

          addPostRecord({
            keywordId: keyword.id,
            keyword: keyword.keyword,
            title: article.title,
            slug: '',
            status: 'draft',
            category: keyword.category,
            tags: article.tags.join(','),
            characterCount: getCharacterCount(article.content),
            tokensUsed: article.tokensUsed,
            errorMessage: validation.errors.join(', '),
          });

          return {
            success: false,
            keyword: keyword.keyword,
            error: `バリデーションエラー: ${validation.errors.join(', ')}`,
          };
        }
      }
    }

    // 5. WordPress投稿（AI画像生成オプション付き）
    const imageOptions = getImageOptions();
    const publishResult = await publishArticle(article, {
      status: env.postStatus as PostStatus,
      imageOptions,
    });

    if (!publishResult.success) {
      updateKeywordStatus(keyword.id, 'failed');
      await notifyPostError(keyword.keyword, publishResult.error || '不明なエラー');

      addPostRecord({
        keywordId: keyword.id,
        keyword: keyword.keyword,
        title: article.title,
        slug: publishResult.slug,
        status: 'draft',
        category: keyword.category,
        tags: article.tags.join(','),
        characterCount: getCharacterCount(article.content),
        tokensUsed: article.tokensUsed,
        errorMessage: publishResult.error,
      });

      return {
        success: false,
        keyword: keyword.keyword,
        error: publishResult.error,
      };
    }

    // 6. 成功処理
    updateKeywordStatus(keyword.id, 'used');

    addPostRecord({
      keywordId: keyword.id,
      keyword: keyword.keyword,
      wpPostId: publishResult.postId,
      title: article.title,
      slug: publishResult.slug,
      status: env.postStatus as PostStatus,
      category: keyword.category,
      tags: article.tags.join(','),
      characterCount: getCharacterCount(article.content),
      tokensUsed: article.tokensUsed,
      featuredImageId: publishResult.featuredImageId,
      publishedAt: new Date().toISOString(),
    });

    await notifyPostSuccess(keyword.keyword, article.title, publishResult.postUrl || '');

    timer();

    return {
      success: true,
      keyword: keyword.keyword,
      postId: publishResult.postId,
    };
  } catch (error) {
    const errorMessage = (error as Error).message;
    logError('記事処理エラー', error as Error);

    updateKeywordStatus(keyword.id, 'failed');
    await notifyPostError(keyword.keyword, errorMessage);

    return {
      success: false,
      keyword: keyword.keyword,
      error: errorMessage,
    };
  }
}

// 日次処理を実行
export async function runDailyProcess(): Promise<void> {
  const timer = createTimer('日次処理');
  logInfo('日次処理を開始します');

  const postsPerDay = env.postsPerDay || settings.schedule.postsPerDay;
  let successCount = 0;
  let failureCount = 0;

  for (let i = 0; i < postsPerDay; i++) {
    // 既に今日の目標投稿数に達していないかチェック
    const todayCount = getTodayPostCount();
    if (todayCount >= postsPerDay) {
      logInfo('本日の投稿数に達しました', { todayCount, target: postsPerDay });
      break;
    }

    const result = await processOneArticle();
    if (result.success) {
      successCount++;
    } else {
      failureCount++;
    }

    // API呼び出し間隔を確保
    if (i < postsPerDay - 1) {
      await sleep(settings.claude.apiCallIntervalMs);
    }
  }

  // 日次レポートを送信
  const keywordStats = getKeywordStats();
  const apiStats = getApiStats(1);
  const todayStats = apiStats[0] || { totalTokensInput: 0, totalTokensOutput: 0, estimatedCost: 0 };

  await notifyDailyReport({
    postsToday: successCount + failureCount,
    successCount,
    failureCount,
    remainingKeywords: keywordStats.unused,
    tokensUsed: todayStats.totalTokensInput + todayStats.totalTokensOutput,
    estimatedCost: todayStats.estimatedCost,
  });

  timer();
  logInfo('日次処理が完了しました', { successCount, failureCount });
}

// スケジューラーを開始
export function startScheduler(): void {
  const scheduleSettings = settings.schedule;

  // 既存のジョブをクリア
  stopScheduler();

  // 各投稿時刻にジョブを設定
  for (const time of scheduleSettings.postTimes) {
    const [hour, minute] = time.split(':');
    let cronExpression = `${minute} ${hour} * * *`;

    // 平日のみの場合
    if (scheduleSettings.enableWeekdaysOnly) {
      cronExpression = `${minute} ${hour} * * 1-5`;
    }

    const job = cron.schedule(
      cronExpression,
      async () => {
        logInfo(`スケジュールされた投稿を実行します (${time})`);
        await processOneArticle();
      },
      {
        timezone: scheduleSettings.timezone,
      }
    );

    scheduledJobs.push(job);
    logInfo(`スケジュールを設定しました: ${time}`, {
      cronExpression,
      timezone: scheduleSettings.timezone,
    });
  }

  logInfo('スケジューラーを開始しました', {
    postTimes: scheduleSettings.postTimes,
    postsPerDay: scheduleSettings.postsPerDay,
    weekdaysOnly: scheduleSettings.enableWeekdaysOnly,
  });
}

// スケジューラーを停止
export function stopScheduler(): void {
  for (const job of scheduledJobs) {
    job.stop();
  }
  scheduledJobs.length = 0;
  logInfo('スケジューラーを停止しました');
}

// 次回実行時刻を取得
export function getNextScheduledTime(): Date | null {
  const scheduleSettings = settings.schedule;
  const now = new Date();

  // タイムゾーンを考慮した現在時刻
  const nowInTz = new Date(
    now.toLocaleString('en-US', { timeZone: scheduleSettings.timezone })
  );

  const times = scheduleSettings.postTimes
    .map(time => {
      const [hour, minute] = time.split(':').map(Number);
      const scheduled = new Date(nowInTz);
      scheduled.setHours(hour, minute, 0, 0);
      return scheduled;
    })
    .filter(time => time > nowInTz)
    .sort((a, b) => a.getTime() - b.getTime());

  if (times.length > 0) {
    return times[0];
  }

  // 今日の予定がない場合は明日の最初の時刻
  const tomorrow = new Date(nowInTz);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const [hour, minute] = scheduleSettings.postTimes[0].split(':').map(Number);
  tomorrow.setHours(hour, minute, 0, 0);
  return tomorrow;
}

// スリープ関数
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
