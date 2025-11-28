// ===========================================
// AI画像生成モジュール
// ===========================================

import * as fs from 'fs';
import * as path from 'path';
import { env } from './config';
import { logInfo, logError, logDebug } from './logger';

// 画像生成プロバイダーの型
export type ImageProvider = 'dalle' | 'stability' | 'leonardo' | 'unsplash';

// 画像生成結果
export interface GeneratedImage {
  url: string;
  localPath?: string;
  provider: ImageProvider;
  prompt: string;
  altText: string;
  attribution?: string;
}

// 画像生成オプション
export interface ImageGenerationOptions {
  provider?: ImageProvider;
  style?: string;
  size?: 'small' | 'medium' | 'large';
  quality?: 'standard' | 'hd';
}

// 環境変数から画像生成設定を取得
const imageConfig = {
  dalleApiKey: process.env.OPENAI_API_KEY || '',
  stabilityApiKey: process.env.STABILITY_API_KEY || '',
  leonardoApiKey: process.env.LEONARDO_API_KEY || '',
  unsplashAccessKey: process.env.UNSPLASH_ACCESS_KEY || '',
  defaultProvider: (process.env.IMAGE_PROVIDER || 'unsplash') as ImageProvider,
  imagesPerArticle: parseInt(process.env.IMAGES_PER_ARTICLE || '3', 10),
};

// ===========================================
// DALL-E 3 (OpenAI)
// ===========================================
async function generateWithDalle(
  prompt: string,
  options: ImageGenerationOptions = {}
): Promise<GeneratedImage | null> {
  if (!imageConfig.dalleApiKey) {
    logDebug('OpenAI APIキーが設定されていません');
    return null;
  }

  const size = options.size === 'small' ? '1024x1024' :
               options.size === 'large' ? '1792x1024' : '1024x1024';

  const quality = options.quality || 'standard';

  try {
    const response = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${imageConfig.dalleApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'dall-e-3',
        prompt: prompt,
        n: 1,
        size: size,
        quality: quality,
        style: options.style === 'natural' ? 'natural' : 'vivid',
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error?.message || `HTTP ${response.status}`);
    }

    const data = await response.json() as {
      data: Array<{ url: string; revised_prompt: string }>;
    };

    logInfo('DALL-E 3で画像を生成しました', { prompt: prompt.substring(0, 50) });

    return {
      url: data.data[0].url,
      provider: 'dalle',
      prompt: prompt,
      altText: data.data[0].revised_prompt || prompt,
    };
  } catch (error) {
    logError('DALL-E画像生成エラー', error as Error);
    return null;
  }
}

// ===========================================
// Stability AI (Stable Diffusion)
// ===========================================
async function generateWithStability(
  prompt: string,
  options: ImageGenerationOptions = {}
): Promise<GeneratedImage | null> {
  if (!imageConfig.stabilityApiKey) {
    logDebug('Stability APIキーが設定されていません');
    return null;
  }

  const width = options.size === 'small' ? 512 :
                options.size === 'large' ? 1344 : 1024;
  const height = options.size === 'large' ? 768 : width;

  try {
    const response = await fetch(
      'https://api.stability.ai/v1/generation/stable-diffusion-xl-1024-v1-0/text-to-image',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${imageConfig.stabilityApiKey}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({
          text_prompts: [
            {
              text: prompt,
              weight: 1,
            },
            {
              text: 'blurry, bad quality, distorted, ugly, text, watermark',
              weight: -1,
            },
          ],
          cfg_scale: 7,
          width: width,
          height: height,
          samples: 1,
          steps: 30,
        }),
      }
    );

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || `HTTP ${response.status}`);
    }

    const data = await response.json() as {
      artifacts: Array<{ base64: string; seed: number }>;
    };

    // Base64画像をデータURLに変換
    const imageDataUrl = `data:image/png;base64,${data.artifacts[0].base64}`;

    logInfo('Stability AIで画像を生成しました', { prompt: prompt.substring(0, 50) });

    return {
      url: imageDataUrl,
      provider: 'stability',
      prompt: prompt,
      altText: prompt,
    };
  } catch (error) {
    logError('Stability AI画像生成エラー', error as Error);
    return null;
  }
}

// ===========================================
// Leonardo AI
// ===========================================
async function generateWithLeonardo(
  prompt: string,
  options: ImageGenerationOptions = {}
): Promise<GeneratedImage | null> {
  if (!imageConfig.leonardoApiKey) {
    logDebug('Leonardo APIキーが設定されていません');
    return null;
  }

  const width = options.size === 'small' ? 512 :
                options.size === 'large' ? 1344 : 1024;
  const height = options.size === 'large' ? 768 : width;

  try {
    // 生成リクエスト
    const generateResponse = await fetch('https://cloud.leonardo.ai/api/rest/v1/generations', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${imageConfig.leonardoApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: prompt,
        negative_prompt: 'blurry, bad quality, distorted, ugly, text, watermark',
        modelId: '6bef9f1b-29cb-40c7-b9df-32b51c1f67d3', // Leonardo Creative
        width: width,
        height: height,
        num_images: 1,
      }),
    });

    if (!generateResponse.ok) {
      throw new Error(`生成リクエスト失敗: ${generateResponse.status}`);
    }

    const generateData = await generateResponse.json() as {
      sdGenerationJob: { generationId: string };
    };

    const generationId = generateData.sdGenerationJob.generationId;

    // 生成完了を待機（ポーリング）
    let imageUrl = '';
    for (let i = 0; i < 30; i++) {
      await sleep(2000);

      const statusResponse = await fetch(
        `https://cloud.leonardo.ai/api/rest/v1/generations/${generationId}`,
        {
          headers: {
            'Authorization': `Bearer ${imageConfig.leonardoApiKey}`,
          },
        }
      );

      if (!statusResponse.ok) continue;

      const statusData = await statusResponse.json() as {
        generations_by_pk: {
          status: string;
          generated_images: Array<{ url: string }>;
        };
      };

      if (statusData.generations_by_pk?.status === 'COMPLETE') {
        imageUrl = statusData.generations_by_pk.generated_images[0]?.url;
        break;
      }
    }

    if (!imageUrl) {
      throw new Error('画像生成がタイムアウトしました');
    }

    logInfo('Leonardo AIで画像を生成しました', { prompt: prompt.substring(0, 50) });

    return {
      url: imageUrl,
      provider: 'leonardo',
      prompt: prompt,
      altText: prompt,
    };
  } catch (error) {
    logError('Leonardo AI画像生成エラー', error as Error);
    return null;
  }
}

// ===========================================
// Unsplash（フォールバック）
// ===========================================
async function fetchFromUnsplash(
  query: string,
  options: ImageGenerationOptions = {}
): Promise<GeneratedImage | null> {
  if (!imageConfig.unsplashAccessKey) {
    logDebug('Unsplash APIキーが設定されていません');
    return null;
  }

  try {
    const orientation = options.size === 'large' ? 'landscape' : 'squarish';

    const response = await fetch(
      `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=1&orientation=${orientation}`,
      {
        headers: {
          'Authorization': `Client-ID ${imageConfig.unsplashAccessKey}`,
        },
      }
    );

    if (!response.ok) {
      throw new Error(`Unsplash API Error: ${response.status}`);
    }

    const data = await response.json() as {
      results: Array<{
        urls: { regular: string };
        alt_description: string;
        user: { name: string; links: { html: string } };
      }>;
    };

    if (!data.results || data.results.length === 0) {
      return null;
    }

    const photo = data.results[0];

    logInfo('Unsplashから画像を取得しました', { query });

    return {
      url: photo.urls.regular,
      provider: 'unsplash',
      prompt: query,
      altText: photo.alt_description || query,
      attribution: `Photo by ${photo.user.name} on Unsplash`,
    };
  } catch (error) {
    logError('Unsplash画像取得エラー', error as Error);
    return null;
  }
}

// ===========================================
// メイン画像生成関数
// ===========================================
export async function generateImage(
  prompt: string,
  options: ImageGenerationOptions = {}
): Promise<GeneratedImage | null> {
  const provider = options.provider || imageConfig.defaultProvider;

  logInfo('画像生成を開始', { provider, prompt: prompt.substring(0, 50) });

  let result: GeneratedImage | null = null;

  switch (provider) {
    case 'dalle':
      result = await generateWithDalle(prompt, options);
      break;
    case 'stability':
      result = await generateWithStability(prompt, options);
      break;
    case 'leonardo':
      result = await generateWithLeonardo(prompt, options);
      break;
    case 'unsplash':
      result = await fetchFromUnsplash(prompt, options);
      break;
  }

  // フォールバック: AI生成が失敗したらUnsplashを試す
  if (!result && provider !== 'unsplash') {
    logInfo('フォールバック: Unsplashから画像を取得します');
    result = await fetchFromUnsplash(prompt, options);
  }

  return result;
}

// ===========================================
// 記事用画像セット生成
// ===========================================
export interface ArticleImageSet {
  featuredImage: GeneratedImage | null;
  contentImages: GeneratedImage[];
}

export async function generateArticleImages(
  keyword: string,
  headings: string[],
  options: ImageGenerationOptions = {}
): Promise<ArticleImageSet> {
  const imagesCount = Math.min(imageConfig.imagesPerArticle, headings.length + 1);

  logInfo('記事用画像セットを生成します', { keyword, imagesCount });

  // アイキャッチ画像用プロンプトを生成
  const featuredPrompt = createImagePrompt(keyword, 'featured', options.style);

  // アイキャッチ画像を生成
  const featuredImage = await generateImage(featuredPrompt, {
    ...options,
    size: 'large',
    quality: 'hd',
  });

  // コンテンツ内画像を生成
  const contentImages: GeneratedImage[] = [];

  // 見出しごとに画像を生成（最大数まで）
  const headingsToProcess = headings.slice(0, imagesCount - 1);

  for (const heading of headingsToProcess) {
    const contentPrompt = createImagePrompt(heading, 'content', options.style);

    const image = await generateImage(contentPrompt, {
      ...options,
      size: 'medium',
    });

    if (image) {
      contentImages.push(image);
    }

    // API制限を考慮して待機
    await sleep(1000);
  }

  logInfo('画像セット生成完了', {
    hasFeatured: !!featuredImage,
    contentCount: contentImages.length,
  });

  return {
    featuredImage,
    contentImages,
  };
}

// ===========================================
// 画像プロンプト生成
// ===========================================
function createImagePrompt(
  topic: string,
  type: 'featured' | 'content',
  style?: string
): string {
  const baseStyle = style || 'modern, professional, clean design';

  if (type === 'featured') {
    return `A visually striking blog header image about "${topic}". ${baseStyle}, suitable for a featured image, no text overlay, high quality photography or illustration style, 16:9 aspect ratio`;
  }

  return `An informative illustration about "${topic}". ${baseStyle}, clean and simple, suitable for blog content, no text, professional look`;
}

// ===========================================
// 画像をWordPressにアップロード
// ===========================================
export async function uploadImageToWordPress(
  image: GeneratedImage,
  wpUrl: string,
  authHeader: string
): Promise<number | null> {
  try {
    let imageBuffer: ArrayBuffer;
    let contentType: string;
    let filename: string;

    if (image.url.startsWith('data:')) {
      // Base64データの場合
      const base64Data = image.url.split(',')[1];
      imageBuffer = Buffer.from(base64Data, 'base64');
      contentType = 'image/png';
      filename = `ai-generated-${Date.now()}.png`;
    } else {
      // URLの場合はダウンロード
      const imageResponse = await fetch(image.url);
      if (!imageResponse.ok) {
        throw new Error(`画像ダウンロードエラー: ${imageResponse.status}`);
      }
      imageBuffer = await imageResponse.arrayBuffer();
      contentType = imageResponse.headers.get('content-type') || 'image/jpeg';
      const ext = contentType.includes('png') ? 'png' : 'jpg';
      filename = `${image.provider}-${Date.now()}.${ext}`;
    }

    // WordPressにアップロード
    const uploadResponse = await fetch(`${wpUrl}/wp-json/wp/v2/media`, {
      method: 'POST',
      headers: {
        'Authorization': authHeader,
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
      body: imageBuffer,
    });

    if (!uploadResponse.ok) {
      const errorText = await uploadResponse.text();
      throw new Error(`アップロードエラー: ${errorText}`);
    }

    const media = await uploadResponse.json() as { id: number };

    // 代替テキストとキャプションを設定
    await fetch(`${wpUrl}/wp-json/wp/v2/media/${media.id}`, {
      method: 'POST',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        alt_text: image.altText,
        caption: image.attribution || '',
      }),
    });

    logInfo('画像をWordPressにアップロードしました', { mediaId: media.id });
    return media.id;
  } catch (error) {
    logError('WordPress画像アップロードエラー', error as Error);
    return null;
  }
}

// ===========================================
// HTMLコンテンツに画像を挿入
// ===========================================
export function insertImagesIntoContent(
  htmlContent: string,
  images: GeneratedImage[],
  mediaIds: number[]
): string {
  if (images.length === 0 || mediaIds.length === 0) {
    return htmlContent;
  }

  // H2見出しを検出
  const h2Regex = /<h2[^>]*>/g;
  const h2Matches = [...htmlContent.matchAll(h2Regex)];

  if (h2Matches.length === 0) {
    return htmlContent;
  }

  let result = htmlContent;
  let offset = 0;

  // 各H2の後に画像を挿入
  const imagesToInsert = Math.min(images.length, mediaIds.length, h2Matches.length);

  for (let i = 0; i < imagesToInsert; i++) {
    const match = h2Matches[i];
    const image = images[i];
    const mediaId = mediaIds[i];

    // H2タグの終了位置を見つける
    const h2End = result.indexOf('</h2>', match.index! + offset) + 5;

    // 次の段落の後に画像を挿入
    const nextPEnd = result.indexOf('</p>', h2End);

    if (nextPEnd === -1) continue;

    const insertPosition = nextPEnd + 4;

    // WordPress Gutenbergブロック形式の画像
    const imageBlock = `

<!-- wp:image {"id":${mediaId},"sizeSlug":"large","linkDestination":"none"} -->
<figure class="wp-block-image size-large"><img src="${image.url}" alt="${escapeHtml(image.altText)}" class="wp-image-${mediaId}"/>${
      image.attribution ? `<figcaption class="wp-element-caption">${escapeHtml(image.attribution)}</figcaption>` : ''
    }</figure>
<!-- /wp:image -->

`;

    result = result.slice(0, insertPosition) + imageBlock + result.slice(insertPosition);
    offset += imageBlock.length;
  }

  return result;
}

// ===========================================
// ヘルパー関数
// ===========================================
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// H2見出しを抽出
export function extractH2Headings(htmlContent: string): string[] {
  const h2Regex = /<h2[^>]*>(.*?)<\/h2>/gi;
  const matches = [...htmlContent.matchAll(h2Regex)];
  return matches.map(match => match[1].replace(/<[^>]*>/g, '').trim());
}
