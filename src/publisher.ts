// ===========================================
// WordPress投稿モジュール
// ===========================================

import type { GeneratedArticle, WpPostResponse, WpMediaResponse, PostStatus, UnsplashPhoto } from './types';
import { env, settings, getWordPressCategoryId } from './config';
import { logInfo, logError, logDebug, createTimer } from './logger';
import {
  generateArticleImages,
  uploadImageToWordPress as uploadAiImageToWordPress,
  insertImagesIntoContent,
  extractH2Headings,
  type ImageProvider,
  type GeneratedImage,
} from './imageGenerator';

// Basic認証ヘッダーを生成
function getAuthHeader(): string {
  const credentials = `${env.wpUser}:${env.wpAppPassword}`;
  return `Basic ${Buffer.from(credentials).toString('base64')}`;
}

// APIリクエストを実行
async function wpApiRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${env.wpUrl}/wp-json/wp/v2${endpoint}`;

  const response = await fetch(url, {
    ...options,
    headers: {
      'Authorization': getAuthHeader(),
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`WordPress API Error (${response.status}): ${errorText}`);
  }

  return response.json() as Promise<T>;
}

// スラッグを生成（日本語対応）
function generateSlug(keyword: string): string {
  // 日本語をローマ字に変換せず、URLエンコードしてもいいが、
  // ここでは簡易的にキーワードから英数字のみを抽出してスラッグを生成
  const slug = keyword
    .toLowerCase()
    .replace(/[^\w\s-]/g, '') // 英数字、スペース、ハイフン以外を除去
    .replace(/\s+/g, '-') // スペースをハイフンに
    .replace(/-+/g, '-') // 連続ハイフンを単一に
    .trim();

  // スラッグが空の場合はタイムスタンプを使用
  if (!slug) {
    return `post-${Date.now()}`;
  }

  return slug;
}

// タグを取得または作成
async function getOrCreateTags(tagNames: string[]): Promise<number[]> {
  const tagIds: number[] = [];

  for (const tagName of tagNames) {
    try {
      // 既存のタグを検索
      const searchUrl = `/tags?search=${encodeURIComponent(tagName)}`;
      const existingTags = await wpApiRequest<Array<{ id: number; name: string }>>(searchUrl);

      const matchingTag = existingTags.find(
        t => t.name.toLowerCase() === tagName.toLowerCase()
      );

      if (matchingTag) {
        tagIds.push(matchingTag.id);
      } else {
        // タグを新規作成
        const newTag = await wpApiRequest<{ id: number }>('/tags', {
          method: 'POST',
          body: JSON.stringify({ name: tagName }),
        });
        tagIds.push(newTag.id);
        logDebug('タグを作成しました', { tagName, tagId: newTag.id });
      }
    } catch (error) {
      logError(`タグの取得/作成に失敗: ${tagName}`, error as Error);
    }
  }

  return tagIds;
}

// Unsplashから画像を取得
async function fetchUnsplashImage(keyword: string): Promise<UnsplashPhoto | null> {
  if (!env.unsplashAccessKey) {
    logDebug('Unsplash APIキーが設定されていません');
    return null;
  }

  try {
    const response = await fetch(
      `https://api.unsplash.com/search/photos?query=${encodeURIComponent(keyword)}&per_page=1&orientation=landscape`,
      {
        headers: {
          'Authorization': `Client-ID ${env.unsplashAccessKey}`,
        },
      }
    );

    if (!response.ok) {
      throw new Error(`Unsplash API Error: ${response.status}`);
    }

    const data = await response.json() as { results: UnsplashPhoto[] };

    if (data.results && data.results.length > 0) {
      logInfo('Unsplashから画像を取得しました', { keyword });
      return data.results[0];
    }

    return null;
  } catch (error) {
    logError('Unsplash画像取得エラー', error as Error);
    return null;
  }
}

// 画像をWordPressにアップロード
async function uploadImageToWordPress(
  imageUrl: string,
  filename: string,
  altText: string
): Promise<number | null> {
  try {
    // 画像をダウンロード
    const imageResponse = await fetch(imageUrl);
    if (!imageResponse.ok) {
      throw new Error(`画像ダウンロードエラー: ${imageResponse.status}`);
    }

    const imageBuffer = await imageResponse.arrayBuffer();
    const contentType = imageResponse.headers.get('content-type') || 'image/jpeg';

    // WordPressにアップロード
    const uploadUrl = `${env.wpUrl}/wp-json/wp/v2/media`;

    const uploadResponse = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Authorization': getAuthHeader(),
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
      body: imageBuffer,
    });

    if (!uploadResponse.ok) {
      const errorText = await uploadResponse.text();
      throw new Error(`アップロードエラー: ${errorText}`);
    }

    const media = await uploadResponse.json() as WpMediaResponse;

    // 代替テキストを設定
    await wpApiRequest(`/media/${media.id}`, {
      method: 'POST',
      body: JSON.stringify({ alt_text: altText }),
    });

    logInfo('画像をアップロードしました', { mediaId: media.id });
    return media.id;
  } catch (error) {
    logError('画像アップロードエラー', error as Error);
    return null;
  }
}

// 画像生成オプション
export interface PublishImageOptions {
  enableAiImages?: boolean;
  imageProvider?: ImageProvider;
  imageStyle?: string;
  insertContentImages?: boolean;
}

// 記事を投稿
export async function publishArticle(
  article: GeneratedArticle,
  options: {
    status?: PostStatus;
    scheduleDate?: Date;
    imageOptions?: PublishImageOptions;
  } = {}
): Promise<{
  success: boolean;
  postId?: number;
  postUrl?: string;
  slug: string;
  featuredImageId?: number;
  contentImageIds?: number[];
  error?: string;
}> {
  const timer = createTimer('WordPress投稿');
  const status = options.status || env.postStatus || 'draft';
  const imageOptions = options.imageOptions || {};

  logInfo('WordPress投稿を開始します', {
    title: article.title,
    status,
    category: article.category,
    enableAiImages: imageOptions.enableAiImages,
  });

  try {
    // スラッグを生成
    const slug = generateSlug(article.keyword);

    // タグIDを取得
    const tagIds = await getOrCreateTags(article.tags);

    // カテゴリIDを取得
    const categoryId = getWordPressCategoryId(article.category);

    // 画像処理
    let featuredImageId: number | undefined;
    let contentImageIds: number[] = [];
    let finalContent = article.content;

    if (imageOptions.enableAiImages) {
      // AI画像生成を使用
      logInfo('AI画像生成を使用します', { provider: imageOptions.imageProvider });

      const headings = extractH2Headings(article.content);
      const imageSet = await generateArticleImages(
        article.keyword,
        headings,
        {
          provider: imageOptions.imageProvider,
          style: imageOptions.imageStyle,
        }
      );

      // アイキャッチ画像をアップロード
      if (imageSet.featuredImage) {
        const authHeader = getAuthHeader();
        featuredImageId = await uploadAiImageToWordPress(
          imageSet.featuredImage,
          env.wpUrl,
          authHeader
        ) || undefined;
      }

      // コンテンツ内画像をアップロード・挿入
      if (imageOptions.insertContentImages && imageSet.contentImages.length > 0) {
        const authHeader = getAuthHeader();

        for (const image of imageSet.contentImages) {
          const mediaId = await uploadAiImageToWordPress(image, env.wpUrl, authHeader);
          if (mediaId) {
            contentImageIds.push(mediaId);
          }
        }

        // コンテンツに画像を挿入
        if (contentImageIds.length > 0) {
          finalContent = insertImagesIntoContent(
            article.content,
            imageSet.contentImages,
            contentImageIds
          );
        }
      }
    } else if (settings.wordpress.enableFeaturedImage) {
      // 従来のUnsplash画像を使用
      const unsplashPhoto = await fetchUnsplashImage(article.keyword);
      if (unsplashPhoto) {
        const filename = `${slug}-${Date.now()}.jpg`;
        const altText = unsplashPhoto.alt_description || article.title;
        featuredImageId = await uploadImageToWordPress(
          unsplashPhoto.urls.regular,
          filename,
          altText
        ) || undefined;
      }
    }

    // 投稿データを構築
    const postData: Record<string, unknown> = {
      title: article.title,
      content: finalContent,
      excerpt: article.metaDescription,
      status,
      slug,
      categories: [categoryId],
      tags: tagIds,
      meta: {
        _yoast_wpseo_metadesc: article.metaDescription,
      },
    };

    if (featuredImageId) {
      postData.featured_media = featuredImageId;
    }

    // 予約投稿の場合は日時を設定
    if (status === 'future' && options.scheduleDate) {
      postData.date = options.scheduleDate.toISOString();
    }

    // 投稿を実行
    const response = await wpApiRequest<WpPostResponse>('/posts', {
      method: 'POST',
      body: JSON.stringify(postData),
    });

    timer();

    logInfo('投稿が完了しました', {
      postId: response.id,
      postUrl: response.link,
      slug: response.slug,
      featuredImageId,
      contentImagesCount: contentImageIds.length,
    });

    return {
      success: true,
      postId: response.id,
      postUrl: response.link,
      slug: response.slug,
      featuredImageId,
      contentImageIds,
    };
  } catch (error) {
    const errorMessage = (error as Error).message;
    logError('投稿エラー', error as Error);

    return {
      success: false,
      slug: generateSlug(article.keyword),
      error: errorMessage,
    };
  }
}

// WordPress接続テスト
export async function testWordPressConnection(): Promise<boolean> {
  try {
    logInfo('WordPress接続テストを実行します');

    // サイト情報を取得
    const response = await fetch(`${env.wpUrl}/wp-json/wp/v2/users/me`, {
      headers: {
        'Authorization': getAuthHeader(),
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const user = await response.json() as { name: string };
    logInfo('WordPress接続テスト成功', { username: user.name });
    return true;
  } catch (error) {
    logError('WordPress接続テスト失敗', error as Error);
    return false;
  }
}

// 投稿を下書きに戻す
export async function revertToDraft(postId: number): Promise<boolean> {
  try {
    await wpApiRequest(`/posts/${postId}`, {
      method: 'POST',
      body: JSON.stringify({ status: 'draft' }),
    });

    logInfo('投稿を下書きに戻しました', { postId });
    return true;
  } catch (error) {
    logError('投稿の下書き変更に失敗', error as Error);
    return false;
  }
}

// 投稿を削除
export async function deletePost(postId: number): Promise<boolean> {
  try {
    await wpApiRequest(`/posts/${postId}?force=true`, {
      method: 'DELETE',
    });

    logInfo('投稿を削除しました', { postId });
    return true;
  } catch (error) {
    logError('投稿の削除に失敗', error as Error);
    return false;
  }
}

// 投稿一覧を取得
export async function getRecentPosts(count: number = 10): Promise<WpPostResponse[]> {
  try {
    const posts = await wpApiRequest<WpPostResponse[]>(`/posts?per_page=${count}&status=any`);
    return posts;
  } catch (error) {
    logError('投稿一覧の取得に失敗', error as Error);
    return [];
  }
}
