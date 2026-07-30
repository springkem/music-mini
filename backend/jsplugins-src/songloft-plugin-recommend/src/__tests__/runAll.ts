/// <reference types="@songloft/plugin-sdk" />
// __tests__/runAll.ts — 跑所有单元测试

import { runTests as testLangDetect } from './langDetect.test';
import { runTests as testDiversity } from './diversity.test';
import { runTests as testRecency } from './recencyFilter.test';
import { runTests as testSimilarity } from './similarity.test';
import { runTests as testRanker } from './ranker.test';
import { runTests as testExplainer } from './explainer.test';
import { runTests as testUserPref } from './userPref.test';
import { runTests as testStreamCache } from './streamCache.test';
import { runTests as testPoolManager } from './poolManager.test';

export async function runAllTests(): Promise<{ total: { passed: number; failed: number } }> {
  songloft.log.info('[test:runAll] starting...');
  const results = await Promise.all([
    testLangDetect(),
    testDiversity(),
    testRecency(),
    testSimilarity(),
    testRanker(),
    testExplainer(),
    testUserPref(),
    testStreamCache(),
    testPoolManager(),
  ]);
  const total = {
    passed: results.reduce((s, r) => s + r.passed, 0),
    failed: results.reduce((s, r) => s + r.failed, 0),
  };
  songloft.log.info(`[test:runAll] total: ${total.passed} passed, ${total.failed} failed`);
  return { total };
}
