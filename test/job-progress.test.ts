import { expect, it } from 'vitest';
import { jobCompletionPercent } from '@/lib/job-progress';

it('does not display a completed task queue as completed transcript analysis', () => {
  expect(jobCompletionPercent(true, 100, {analyzedCalls: 0, snapshotCalls: 51})).toBe(0);
  expect(jobCompletionPercent(true, 100, {analyzedCalls: 19, snapshotCalls: 51})).toBe(37);
  expect(jobCompletionPercent(true, 100, {analyzedCalls: 51, snapshotCalls: 51})).toBe(100);
});

it('keeps running task progress and clamps invalid or empty coverage', () => {
  expect(jobCompletionPercent(false, 37)).toBe(37);
  expect(jobCompletionPercent(true, 100)).toBe(100);
  expect(jobCompletionPercent(true, 100, {analyzedCalls: 0, snapshotCalls: 0})).toBe(0);
  expect(jobCompletionPercent(false, Infinity)).toBe(0);
});
