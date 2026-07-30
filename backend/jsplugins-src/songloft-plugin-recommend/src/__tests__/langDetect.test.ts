/// <reference types="@songloft/plugin-sdk" />
// __tests__/langDetect.test.ts

import { detectLang, groupByLang } from '../core/langDetect';

declare const songloft: any;

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error('Assertion failed: ' + msg);
}

export async function runTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0, failed = 0;

  const cases: Array<[string, string]> = [
    ['周杰伦 七里香', 'zh'],
    ['Taylor Swift Blank Space', 'en'],
    ['YOASOBI アイドル', 'ja'],
    ['BTS Dynamite', 'ko'],
    ['Bad Bunny Tití Me Preguntó', 'other'],
  ];

  for (const [text, expected] of cases) {
    const result = detectLang(text);
    if (result === expected) {
      passed++;
    } else {
      failed++;
      console.error(`FAIL: detectLang("${text}") = ${result}, expected ${expected}`);
    }
  }

  // groupByLang test
  const songs = [
    { title: '七里香', artist: '周杰伦' },
    { title: 'Blank Space', artist: 'Taylor Swift' },
    { title: 'Dynamite', artist: 'BTS' },
  ];
  const groups = groupByLang(songs);
  if (groups.zh.length === 1 && groups.en.length === 1 && groups.ko.length === 1) {
    passed++;
  } else {
    failed++;
    console.error('FAIL: groupByLang');
  }

  console.log(`[test:langDetect] ${passed} passed, ${failed} failed`);
  return { passed, failed };
}
