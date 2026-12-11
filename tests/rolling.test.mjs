// The VA by Game chart's trend line (app/lib/rolling.js).
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { rollingAverage, rollingWindowsFor } from "../app/lib/rolling.js";

test("averages the last n games, starting at the n-th game", () => {
  assert.deepEqual(rollingAverage([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
});

test("a game sat out has no point and does not count as zero", () => {
  assert.deepEqual(rollingAverage([3, null, 6, 9, null, 12], 3), [null, null, null, 6, null, 9]);
});

test("a window of 1 returns the games unchanged", () => {
  assert.deepEqual(rollingAverage([1, null, -2], 1), [1, null, -2]);
});

test("windows are offered once the line is twice their length", () => {
  assert.deepEqual(rollingWindowsFor([1, 2, 3, 4, 5]), []);
  assert.deepEqual(rollingWindowsFor([1, 2, 3, 4, 5, 6]), [3]);
  assert.deepEqual(rollingWindowsFor(Array(10).fill(1)), [3, 5]);
  assert.deepEqual(rollingWindowsFor([...Array(9).fill(1), null, null]), [3]);
});
