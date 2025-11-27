// ===========================================
// 設定ローダー
// ===========================================

import * as fs from 'fs';
import * as path from 'path';
import { config as dotenvConfig } from 'dotenv';
import type { Settings, PromptsConfig, CategoriesConfig } from './types';

// 環境変数を読み込み
dotenvConfig();

const CONFIG_DIR = path.join(__dirname, '..', 'config');

// 設定ファイルを読み込む
function loadJsonFile<T>(filename: string): T {
  const filePath = path.join(CONFIG_DIR, filename);
  if (!fs.existsSync(filePath)) {
    throw new Error(`設定ファイルが見つかりません: ${filePath}`);
  }
  const content = fs.readFileSync(filePath, 'utf-8');
  return JSON.parse(content) as T;
}

// 環境変数の取得（必須）
function getRequiredEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`環境変数 ${key} が設定されていません`);
  }
  return value;
}

// 環境変数の取得（オプション）
function getOptionalEnv(key: string, defaultValue: string = ''): string {
  return process.env[key] || defaultValue;
}

// 設定をエクスポート
export const settings: Settings = loadJsonFile<Settings>('settings.json');
export const promptsConfig: PromptsConfig = loadJsonFile<PromptsConfig>('prompts.json');
export const categoriesConfig: CategoriesConfig = loadJsonFile<CategoriesConfig>('categories.json');

// 環境変数をエクスポート
export const env = {
  // Claude API
  anthropicApiKey: getRequiredEnv('ANTHROPIC_API_KEY'),

  // WordPress
  wpUrl: getRequiredEnv('WP_URL'),
  wpUser: getRequiredEnv('WP_USER'),
  wpAppPassword: getRequiredEnv('WP_APP_PASSWORD'),

  // Unsplash（オプション）
  unsplashAccessKey: getOptionalEnv('UNSPLASH_ACCESS_KEY'),

  // 通知（オプション）
  slackWebhookUrl: getOptionalEnv('SLACK_WEBHOOK_URL'),
  discordWebhookUrl: getOptionalEnv('DISCORD_WEBHOOK_URL'),

  // 投稿設定
  postsPerDay: parseInt(getOptionalEnv('POSTS_PER_DAY', '1'), 10),
  postStatus: getOptionalEnv('POST_STATUS', 'draft') as 'draft' | 'publish' | 'future',

  // ログ設定
  logLevel: getOptionalEnv('LOG_LEVEL', 'info'),
};

// カテゴリからWordPressカテゴリIDを取得
export function getWordPressCategoryId(categoryKey: string): number {
  const category = categoriesConfig.categories[categoryKey];
  return category?.wordpressCategoryId || settings.wordpress.defaultCategory;
}

// キーワードからカテゴリを推定
export function inferCategory(keyword: string): string {
  // カテゴリマッピングから検索
  for (const [key, categoryKey] of Object.entries(categoriesConfig.categoryMapping)) {
    if (keyword.toLowerCase().includes(key.toLowerCase())) {
      return categoryKey;
    }
  }

  // カテゴリのキーワードリストから検索
  for (const [categoryKey, categoryConfig] of Object.entries(categoriesConfig.categories)) {
    for (const kw of categoryConfig.keywords) {
      if (keyword.toLowerCase().includes(kw.toLowerCase())) {
        return categoryKey;
      }
    }
  }

  return 'general';
}

// プロンプトテンプレートを取得
export function getPromptTemplate(templateKey: string): string {
  const template = promptsConfig.templates[templateKey];
  if (!template) {
    return promptsConfig.templates['standard'].prompt;
  }
  return template.prompt;
}

// ペルソナを取得
export function getPersona(personaKey: string): string {
  return promptsConfig.personas[personaKey] || promptsConfig.personas['general'];
}

// 禁止ワードリストを取得
export function getForbiddenWords(): string[] {
  return promptsConfig.forbiddenWords;
}

// カテゴリ設定を取得
export function getCategoryConfig(categoryKey: string): {
  name: string;
  wpCategoryId: number;
  promptTemplate: string;
  persona: string;
} {
  const category = categoriesConfig.categories[categoryKey] || categoriesConfig.categories['general'];
  return {
    name: category.name,
    wpCategoryId: category.wordpressCategoryId,
    promptTemplate: category.defaultPromptTemplate,
    persona: category.persona,
  };
}
