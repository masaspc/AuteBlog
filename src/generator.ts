// ===========================================
// 記事生成モジュール（Claude API連携）
// ===========================================

import Anthropic from '@anthropic-ai/sdk';
import type { Keyword, GeneratedArticle, Article } from './types';
import { env, settings, getPromptTemplate, getPersona, getCategoryConfig } from './config';
import { recordApiUsage } from './database';
import { logInfo, logError, logDebug, createTimer } from './logger';

// Anthropicクライアントを初期化
const anthropic = new Anthropic({
  apiKey: env.anthropicApiKey,
});

// リトライ付きAPI呼び出し
async function callWithRetry<T>(
  operation: () => Promise<T>,
  maxRetries: number = settings.claude.retryAttempts,
  delayMs: number = settings.claude.retryDelayMs
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error as Error;
      logError(`API呼び出し失敗 (${attempt}/${maxRetries})`, lastError);

      if (attempt < maxRetries) {
        const waitTime = delayMs * Math.pow(2, attempt - 1); // 指数バックオフ
        logInfo(`${waitTime}ms 待機後に再試行します`);
        await sleep(waitTime);
      }
    }
  }

  throw lastError;
}

// スリープ関数
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// プロンプトを構築
function buildPrompt(keyword: Keyword): string {
  const categoryConfig = getCategoryConfig(keyword.category);
  const templateKey = keyword.promptTemplate || categoryConfig.promptTemplate;
  const template = getPromptTemplate(templateKey);
  const persona = getPersona(categoryConfig.persona);

  // プレースホルダーを置換
  let prompt = template
    .replace('{{KEYWORD}}', keyword.keyword)
    .replace('{{CATEGORY}}', categoryConfig.name)
    .replace('{{PERSONA}}', persona);

  // カスタムパラメータがあれば置換
  if (keyword.customParams) {
    for (const [key, value] of Object.entries(keyword.customParams)) {
      prompt = prompt.replace(`{{${key.toUpperCase()}}}`, value);
    }
  }

  return prompt;
}

// Claude APIを呼び出して記事を生成
export async function generateArticle(keyword: Keyword): Promise<GeneratedArticle> {
  const timer = createTimer('記事生成');
  logInfo('記事生成を開始します', { keyword: keyword.keyword, category: keyword.category });

  const prompt = buildPrompt(keyword);
  logDebug('プロンプト構築完了', { promptLength: prompt.length });

  const response = await callWithRetry(async () => {
    return anthropic.messages.create({
      model: settings.claude.model,
      max_tokens: settings.claude.maxTokens,
      temperature: settings.claude.temperature,
      messages: [
        {
          role: 'user',
          content: prompt,
        },
      ],
    });
  });

  // トークン使用量を記録
  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;
  recordApiUsage(inputTokens, outputTokens);
  logInfo('API使用量', { inputTokens, outputTokens });

  // レスポンスからテキストを抽出
  const textContent = response.content.find(c => c.type === 'text');
  if (!textContent || textContent.type !== 'text') {
    throw new Error('APIレスポンスにテキストが含まれていません');
  }

  // JSONをパース
  const article = parseArticleResponse(textContent.text);

  timer();

  return {
    ...article,
    keyword: keyword.keyword,
    category: keyword.category,
    generatedAt: new Date().toISOString(),
    tokensUsed: inputTokens + outputTokens,
    promptTemplate: keyword.promptTemplate || getCategoryConfig(keyword.category).promptTemplate,
  };
}

// APIレスポンスからJSONをパース
function parseArticleResponse(responseText: string): Article {
  // JSONブロックを抽出
  const jsonMatch = responseText.match(/```json\s*([\s\S]*?)\s*```/);
  let jsonStr = jsonMatch ? jsonMatch[1] : responseText;

  // JSONオブジェクトを直接探す（```なしの場合）
  if (!jsonMatch) {
    const objectMatch = responseText.match(/\{[\s\S]*"title"[\s\S]*"content"[\s\S]*\}/);
    if (objectMatch) {
      jsonStr = objectMatch[0];
    }
  }

  try {
    const parsed = JSON.parse(jsonStr);

    // フィールド名のバリエーションに対応
    return {
      title: parsed.title || parsed.タイトル || '',
      metaDescription: parsed.meta_description || parsed.metaDescription || parsed.メタディスクリプション || '',
      content: parsed.content || parsed.本文 || '',
      tags: parsed.tags || parsed.タグ || [],
    };
  } catch (error) {
    logError('JSONパースエラー', error as Error, { responseText: responseText.substring(0, 500) });
    throw new Error('記事生成レスポンスのパースに失敗しました');
  }
}

// 記事を再生成（バリデーション失敗時）
export async function regenerateArticle(
  keyword: Keyword,
  previousErrors: string[]
): Promise<GeneratedArticle> {
  logInfo('記事を再生成します', { keyword: keyword.keyword, errors: previousErrors });

  const categoryConfig = getCategoryConfig(keyword.category);
  const templateKey = keyword.promptTemplate || categoryConfig.promptTemplate;
  const template = getPromptTemplate(templateKey);
  const persona = getPersona(categoryConfig.persona);

  // 修正指示を追加したプロンプト
  const feedbackPrompt = `
${template
  .replace('{{KEYWORD}}', keyword.keyword)
  .replace('{{CATEGORY}}', categoryConfig.name)
  .replace('{{PERSONA}}', persona)}

【重要な修正指示】
前回の生成結果に以下の問題がありました。これらを修正してください：
${previousErrors.map((e, i) => `${i + 1}. ${e}`).join('\n')}
`;

  const response = await callWithRetry(async () => {
    return anthropic.messages.create({
      model: settings.claude.model,
      max_tokens: settings.claude.maxTokens,
      temperature: settings.claude.temperature,
      messages: [
        {
          role: 'user',
          content: feedbackPrompt,
        },
      ],
    });
  });

  // トークン使用量を記録
  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;
  recordApiUsage(inputTokens, outputTokens);

  const textContent = response.content.find(c => c.type === 'text');
  if (!textContent || textContent.type !== 'text') {
    throw new Error('APIレスポンスにテキストが含まれていません');
  }

  const article = parseArticleResponse(textContent.text);

  return {
    ...article,
    keyword: keyword.keyword,
    category: keyword.category,
    generatedAt: new Date().toISOString(),
    tokensUsed: inputTokens + outputTokens,
    promptTemplate: keyword.promptTemplate || categoryConfig.promptTemplate,
  };
}

// API接続テスト
export async function testApiConnection(): Promise<boolean> {
  try {
    logInfo('Claude API接続テストを実行します');

    const response = await anthropic.messages.create({
      model: settings.claude.model,
      max_tokens: 100,
      messages: [
        {
          role: 'user',
          content: 'Say "Connection successful" in Japanese.',
        },
      ],
    });

    const textContent = response.content.find(c => c.type === 'text');
    if (textContent && textContent.type === 'text') {
      logInfo('API接続テスト成功', { response: textContent.text });
      return true;
    }

    return false;
  } catch (error) {
    logError('API接続テスト失敗', error as Error);
    return false;
  }
}
