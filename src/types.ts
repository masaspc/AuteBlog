// ===========================================
// 型定義
// ===========================================

// キーワード関連
export type Priority = 'high' | 'medium' | 'low';
export type KeywordStatus = 'unused' | 'used' | 'failed';

export interface Keyword {
  id: number;
  keyword: string;
  category: string;
  priority: Priority;
  status: KeywordStatus;
  promptTemplate?: string;
  customParams?: Record<string, string>;
  createdAt: string;
  usedAt?: string;
}

export interface KeywordInput {
  keyword: string;
  category: string;
  priority?: Priority;
  promptTemplate?: string;
  customParams?: Record<string, string>;
}

// 記事関連
export interface Article {
  title: string;
  metaDescription: string;
  content: string;
  tags: string[];
}

export interface GeneratedArticle extends Article {
  keyword: string;
  category: string;
  generatedAt: string;
  tokensUsed: number;
  promptTemplate: string;
}

// 投稿関連
export type PostStatus = 'draft' | 'publish' | 'future' | 'pending';

export interface PostRecord {
  id: number;
  keywordId: number;
  keyword: string;
  wpPostId?: number;
  title: string;
  slug: string;
  status: PostStatus;
  category: string;
  tags: string;
  characterCount: number;
  tokensUsed: number;
  featuredImageId?: number;
  publishedAt?: string;
  createdAt: string;
  errorMessage?: string;
}

// 設定関連
export interface Settings {
  claude: {
    model: string;
    maxTokens: number;
    temperature: number;
    retryAttempts: number;
    retryDelayMs: number;
    apiCallIntervalMs: number;
  };
  wordpress: {
    postStatus: PostStatus;
    defaultCategory: number;
    enableFeaturedImage: boolean;
  };
  article: {
    minCharacters: number;
    targetCharacters: {
      min: number;
      max: number;
    };
    minH2Headings: number;
    titleMaxLength: number;
    metaDescriptionLength: number;
  };
  schedule: {
    postsPerDay: number;
    postTimes: string[];
    enableWeekdaysOnly: boolean;
    timezone: string;
  };
  quality: {
    similarityThreshold: number;
    enableForbiddenWordFilter: boolean;
    enableDuplicateCheck: boolean;
    enableStructureCheck: boolean;
  };
  notifications: {
    enableSlack: boolean;
    enableDiscord: boolean;
    enableEmail: boolean;
    notifyOnSuccess: boolean;
    notifyOnError: boolean;
  };
  logging: {
    level: string;
    maxFileSize: string;
    maxFiles: number;
  };
}

// プロンプト関連
export interface PromptTemplate {
  name: string;
  description: string;
  prompt: string;
}

export interface PromptsConfig {
  templates: Record<string, PromptTemplate>;
  personas: Record<string, string>;
  forbiddenWords: string[];
}

// カテゴリ関連
export interface CategoryConfig {
  name: string;
  wordpressCategoryId: number;
  keywords: string[];
  defaultPromptTemplate: string;
  persona: string;
}

export interface CategoriesConfig {
  categories: Record<string, CategoryConfig>;
  categoryMapping: Record<string, string>;
}

// バリデーション結果
export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

// API統計
export interface ApiStats {
  totalCalls: number;
  totalTokensInput: number;
  totalTokensOutput: number;
  estimatedCost: number;
  date: string;
}

// ログエントリ
export interface LogEntry {
  id: number;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  metadata?: string;
}

// WordPress API レスポンス
export interface WpPostResponse {
  id: number;
  link: string;
  slug: string;
  status: string;
  title: {
    rendered: string;
  };
}

export interface WpMediaResponse {
  id: number;
  source_url: string;
}

// Unsplash API レスポンス
export interface UnsplashPhoto {
  id: string;
  urls: {
    raw: string;
    full: string;
    regular: string;
    small: string;
  };
  alt_description: string;
  user: {
    name: string;
    links: {
      html: string;
    };
  };
}

// 通知メッセージ
export interface NotificationMessage {
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  message: string;
  details?: Record<string, unknown>;
}
