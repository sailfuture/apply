// Run with: node --experimental-strip-types --test lib/transcript/rules.test.ts
// Every grade here is made up.
import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error Node's own test runner needs the file extension.
import { gradeCourse, gradeTranscript, letterFor, pointsFor } from "./rules.ts";

test("letters use the unrounded percentage", () => {
  const cases: [number, string][] = [
    [100, "A+"], [97, "A+"], [96.99, "A"], [93, "A"], [92.99, "A-"],
    [90, "A-"], [87, "B+"], [83, "B"], [80, "B-"], [77, "C+"], [73, "C"],
    [70, "C-"], [69.99, "D+"], [63, "D"], [62.99, "D-"], [60, "D-"],
    [59.99, "F"], [0, "F"],
  ];
  for (const [p, l] of cases) assert.equal(letterFor(p), l, String(p));
  assert.equal(pointsFor(97), 4);
  assert.equal(pointsFor(62), 0.7);
});

test("terms group into semesters 1-2 and 3-5", () => {
  const c = gradeCourse({ name: "x", credits: 1, terms: [90, 80, 70, 60, 50] });
  assert.equal(c.semester1, "B"); // 85
  assert.equal(c.semester2, "D-"); // 60
  assert.equal(c.finalPercent, 70);
});

test("credit goes to any course that is not failed", () => {
  const credit = (terms: number[]) =>
    gradeCourse({ name: "x", credits: 1, terms }).creditEarned;
  assert.equal(credit([60, 60, 60, 60, 60]), 1);
  assert.equal(credit([100, 100, 40, 30, 30]), 1); // final 60
  assert.equal(credit([70, 70, 70, 40, 49]), 0); // final 59.8
  assert.equal(credit([]), 0);
});

test("a term at sea is left out of the averages", () => {
  const c = gradeCourse({ name: "x", credits: 1, terms: [90, 90, "EXP", 80, 80] });
  assert.equal(c.finalPercent, 85);
  assert.equal(c.semester2, "B-");
  assert.equal(c.terms[2], "EXP");
});

test("a year in progress shows a GPA but no final or credit", () => {
  const c = gradeCourse({ name: "x", credits: 1, terms: [95, 91] }, true);
  assert.equal(c.finalPercent, null);
  assert.equal(c.creditEarned, null);
  assert.equal(c.semester2, null);
  assert.equal(c.gpa, 3.85);
});

test("GPA averages every term grade, without credit weights", () => {
  const t = gradeTranscript(
    [
      { gradeLevel: "10", label: "a", courses: [
        { name: "one", credits: 2, terms: [95, 95, 95, 95, 95] },
        { name: "sea", credits: 1, terms: [null, null, 75, null, null] },
      ] },
      { gradeLevel: "11", label: "b", inProgress: true, courses: [
        { name: "two", credits: 1, terms: [85, 85] },
      ] },
    ],
    5
  );
  assert.equal(t.cumulativeGpa, 3.5); // (4*5 + 2 + 3*2) / 8
  assert.equal(t.years[0].creditsEarned, 3);
  assert.equal(t.years[1].creditsEarned, null);
  assert.equal(t.totalCredits, 8);
});
