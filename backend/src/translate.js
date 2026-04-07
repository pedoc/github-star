// 使用 MyMemory API - 完全免费，无需认证
const MYMEMORY_API = 'https://api.mymemory.translated.net/get';

function containsCjk(text) {
  return /[\u3400-\u9FFF\uF900-\uFAFF]/.test(String(text || ''));
}

async function translateOne(text, targetLang = 'zh-CN') {
  const source = String(text || '').trim();
  if (!source) return '';
  if (containsCjk(source)) {
    console.log('[翻译] 跳过 CJK 文本:', source.slice(0, 50));
    return source;
  }

  try {
    console.log('[翻译] 发送请求:', source.slice(0, 50) + '...');
    
    // MyMemory API 调用
    const params = new URLSearchParams({
      q: source,
      langpair: `en|${targetLang}`
    });

    const response = await fetch(`${MYMEMORY_API}?${params}`, {
      headers: {
        'User-Agent': 'github-star-manager'
      }
    });

    if (!response.ok) {
      throw new Error(`API error ${response.status}`);
    }

    const data = await response.json();
    
    if (data?.responseStatus === 200 && data?.responseData?.translatedText) {
      const translated = data.responseData.translatedText.trim();
      console.log('[翻译] 成功:', source.slice(0, 40) + ' -> ' + translated.slice(0, 40));
      return translated;
    }
    
    console.log('[翻译] 无有效翻译结果，返回原文');
    return source;
  } catch (err) {
    console.error('[翻译] 请求失败:', err.message);
    return source; // 失败时返回原文
  }
}

async function translateBatch(texts, targetLang = 'zh-CN') {
  const list = Array.isArray(texts) ? texts : [];
  const unique = new Map();

  for (const raw of list) {
    const source = String(raw || '').trim();
    if (!source || unique.has(source)) continue;
    unique.set(source, source);
  }

  console.log(`[翻译] 批量翻译: ${list.length} 条输入，${unique.size} 条唯一`);
  const translatedMap = new Map();

  // 依次翻译（避免 API 限流）
  for (const source of unique.keys()) {
    try {
      const translated = await translateOne(source, targetLang);
      translatedMap.set(source, translated);
      // 延迟 200ms 避免被限流
      await new Promise(resolve => setTimeout(resolve, 200));
    } catch (err) {
      console.error('[翻译] 单条翻译异常:', err.message);
      translatedMap.set(source, source);
    }
  }

  return list.map((raw) => {
    const source = String(raw || '');
    const normalized = source.trim();
    if (!normalized) return { source, translated: '' };
    return {
      source,
      translated: translatedMap.get(normalized) || source
    };
  });
}

module.exports = {
  translateBatch
};
