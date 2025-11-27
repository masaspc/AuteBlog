// ===========================================
// 通知モジュール
// ===========================================

import type { NotificationMessage } from './types';
import { env, settings } from './config';
import { logInfo, logError, logDebug } from './logger';

// Slackに通知を送信
async function sendSlackNotification(message: NotificationMessage): Promise<boolean> {
  if (!env.slackWebhookUrl) {
    logDebug('Slack Webhook URLが設定されていません');
    return false;
  }

  try {
    const color = {
      success: '#36a64f',
      error: '#ff0000',
      warning: '#ffcc00',
      info: '#0099ff',
    }[message.type];

    const payload = {
      attachments: [
        {
          color,
          title: message.title,
          text: message.message,
          fields: message.details
            ? Object.entries(message.details).map(([key, value]) => ({
                title: key,
                value: String(value),
                short: true,
              }))
            : [],
          footer: 'WP Auto Blogger',
          ts: Math.floor(Date.now() / 1000),
        },
      ],
    };

    const response = await fetch(env.slackWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      throw new Error(`Slack API Error: ${response.status}`);
    }

    logInfo('Slack通知を送信しました');
    return true;
  } catch (error) {
    logError('Slack通知の送信に失敗', error as Error);
    return false;
  }
}

// Discordに通知を送信
async function sendDiscordNotification(message: NotificationMessage): Promise<boolean> {
  if (!env.discordWebhookUrl) {
    logDebug('Discord Webhook URLが設定されていません');
    return false;
  }

  try {
    const color = {
      success: 0x36a64f,
      error: 0xff0000,
      warning: 0xffcc00,
      info: 0x0099ff,
    }[message.type];

    const fields = message.details
      ? Object.entries(message.details).map(([name, value]) => ({
          name,
          value: String(value),
          inline: true,
        }))
      : [];

    const payload = {
      embeds: [
        {
          title: message.title,
          description: message.message,
          color,
          fields,
          footer: {
            text: 'WP Auto Blogger',
          },
          timestamp: new Date().toISOString(),
        },
      ],
    };

    const response = await fetch(env.discordWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      throw new Error(`Discord API Error: ${response.status}`);
    }

    logInfo('Discord通知を送信しました');
    return true;
  } catch (error) {
    logError('Discord通知の送信に失敗', error as Error);
    return false;
  }
}

// 通知を送信（設定に基づいて適切なチャンネルへ）
export async function sendNotification(message: NotificationMessage): Promise<void> {
  const notificationSettings = settings.notifications;

  // 成功通知が無効の場合はスキップ
  if (message.type === 'success' && !notificationSettings.notifyOnSuccess) {
    return;
  }

  // エラー通知が無効の場合はスキップ
  if (message.type === 'error' && !notificationSettings.notifyOnError) {
    return;
  }

  const promises: Promise<boolean>[] = [];

  if (notificationSettings.enableSlack) {
    promises.push(sendSlackNotification(message));
  }

  if (notificationSettings.enableDiscord) {
    promises.push(sendDiscordNotification(message));
  }

  await Promise.all(promises);
}

// 投稿成功通知
export async function notifyPostSuccess(
  keyword: string,
  title: string,
  postUrl: string
): Promise<void> {
  await sendNotification({
    type: 'success',
    title: '記事投稿完了',
    message: `「${title}」を投稿しました`,
    details: {
      キーワード: keyword,
      URL: postUrl,
    },
  });
}

// 投稿失敗通知
export async function notifyPostError(
  keyword: string,
  error: string
): Promise<void> {
  await sendNotification({
    type: 'error',
    title: '記事投稿エラー',
    message: `キーワード「${keyword}」の投稿に失敗しました`,
    details: {
      キーワード: keyword,
      エラー: error,
    },
  });
}

// 日次レポート通知
export async function notifyDailyReport(stats: {
  postsToday: number;
  successCount: number;
  failureCount: number;
  remainingKeywords: number;
  tokensUsed: number;
  estimatedCost: number;
}): Promise<void> {
  await sendNotification({
    type: 'info',
    title: '日次レポート',
    message: `本日の投稿: ${stats.postsToday}件（成功: ${stats.successCount}, 失敗: ${stats.failureCount}）`,
    details: {
      '残りキーワード': stats.remainingKeywords,
      '使用トークン': stats.tokensUsed.toLocaleString(),
      '推定コスト': `$${stats.estimatedCost.toFixed(4)}`,
    },
  });
}

// システムエラー通知
export async function notifySystemError(
  errorType: string,
  errorMessage: string
): Promise<void> {
  await sendNotification({
    type: 'error',
    title: 'システムエラー',
    message: `${errorType}: ${errorMessage}`,
    details: {
      発生時刻: new Date().toLocaleString('ja-JP'),
    },
  });
}

// 通知テスト
export async function testNotifications(): Promise<{
  slack: boolean;
  discord: boolean;
}> {
  const testMessage: NotificationMessage = {
    type: 'info',
    title: '通知テスト',
    message: 'これはテスト通知です。正常に受信できていれば設定は完了しています。',
    details: {
      テスト時刻: new Date().toLocaleString('ja-JP'),
    },
  };

  const results = {
    slack: false,
    discord: false,
  };

  if (env.slackWebhookUrl) {
    results.slack = await sendSlackNotification(testMessage);
  }

  if (env.discordWebhookUrl) {
    results.discord = await sendDiscordNotification(testMessage);
  }

  return results;
}
