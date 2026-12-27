const test = require('node:test');
const assert = require('node:assert/strict');
const courses = require('../public/xiangqi-courses.js');

test('中国象棋课程恰好 500 节且 ID 唯一连续', () => {
  assert.equal(courses.total, 500);
  assert.equal(courses.lessons.length, 500);
  courses.lessons.forEach((lesson, i) => {
    assert.equal(lesson.id, i + 1);
    assert.ok(lesson.title && lesson.goal && lesson.task);
    assert.ok(Array.isArray(lesson.points) && lesson.points.length >= 3);
    assert.ok(lesson.stageId >= 1 && lesson.stageId <= 10);
  });
  assert.equal(new Set(courses.lessons.map(l => l.id)).size, 500);
});

test('课程分为 10 个阶段，每阶段 50 节', () => {
  assert.equal(courses.stages.length, 10);
  for (let stage = 1; stage <= 10; stage++) {
    assert.equal(courses.lessons.filter(l => l.stageId === stage).length, 50);
  }
});

test('课程搜索和按阶段过滤可用', () => {
  assert.ok(courses.search('铁门栓').some(l => l.title.includes('铁门栓')));
  assert.equal(courses.search('', 3).every(l => l.stageId === 3), true);
  assert.equal(courses.get(500).id, 500);
  assert.equal(courses.get(999).id, 1);
});
