// 测试翻译库
const { translateBatch } = require('./src/translate');

async function test() {
  console.log('开始测试翻译...\n');
  
  const texts = [
    'A curated list of awesome Joplin themes and tools.',
    'Soothing pastel theme for Joplin',
    'This is a test'
  ];
  
  try {
    const result = await translateBatch(texts, 'zh-CN');
    console.log('\n\n=== 翻译结果 ===');
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error('翻译失败:', err.message);
  }
}

test();

