import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgress, GOALS, tidyData } from '../src/progress.js';
import { FREE_SKINS, SKINS } from '../src/config.js';

const memory = (seed = {}) => {
  const box = { ...seed };
  return { getItem: (k) => box[k] ?? null, setItem: (k, v) => { box[k] = v; }, box };
};
const ME = 7;

test('hedef tamamlanır, saklanır ve sıradaki açılır', () => {
  const store = memory();
  const p = createProgress(store);
  p.begin('serbest');
  assert.deepEqual(p.open().map((g) => g.id), ['tuz60', 'siyir1', 'kir1']);
  p.event({ type: 'eat', id: ME, value: 61 }, ME);
  p.event({ type: 'eat', id: 1, value: 500 }, ME); // başkasının yediği sayılmaz
  assert.equal(p.run.salt, 61);
  assert.deepEqual(p.tick(0.1, null).map((g) => g.id), ['tuz60']);
  assert.deepEqual(p.tick(0.1, null), []);
  assert.deepEqual(p.open().map((g) => g.id), ['siyir1', 'kir1', 'dayan3']);
  assert.equal(createProgress(store).done, 1);
});

test('kabuk üçüncü hedefte açılır', () => {
  const p = createProgress(memory());
  assert.ok(p.unlocked(FREE_SKINS - 1));
  assert.ok(!p.unlocked(FREE_SKINS));
  p.begin('serbest');
  p.event({ type: 'eat', id: ME, value: 61 }, ME);
  p.event({ type: 'skim', id: ME }, ME);
  p.event({ type: 'death', id: 2, killerId: ME, streak: 1 }, ME);
  const won = p.tick(0.1, null);
  assert.equal(won.length, 3);
  assert.deepEqual(won.at(-1).skins.map((s) => s.id), ['kor']);
  assert.ok(p.unlocked(FREE_SKINS));
});

test('tür hedefi yalnız kendi türünde, sıralama yalnız bitişte sayılır', () => {
  const upTo = (id) => GOALS.slice(0, GOALS.findIndex((g) => g.id === id)).map((g) => g.id);
  const store = memory({ 'sandmaw.ilerleme': JSON.stringify({ done: upTo('ilk3') }) });
  const p = createProgress(store);
  p.begin('serbest');
  assert.ok(!p.end({ rank: 1 }).earned.some((g) => g.id === 'ilk3'));
  p.begin('firtina');
  assert.deepEqual(p.tick(1, null), []);
  assert.ok(p.end({ rank: 2 }).earned.some((g) => g.id === 'ilk3'));
});

test('rekor türe göre tutulur; bozuk kayıt oyunu durdurmaz', () => {
  const p = createProgress(memory());
  p.begin('sure');
  assert.equal(p.end({ score: 300 }).record, true);
  p.begin('sure');
  assert.equal(p.end({ score: 200 }).record, false);
  assert.equal(p.data.best.sure, 300);
  assert.equal(p.data.best.serbest, 0);
  assert.equal(p.end().record, false); // iki kez bitmez
  assert.equal(p.data.runs, 2);
  assert.equal(createProgress(memory({ 'sandmaw.ilerleme': '{bozuk' })).done, 0);
  assert.equal(tidyData({ done: ['yok', 'kir1'], kills: 'x', best: null }).done.length, 1);
  assert.equal(new Set(GOALS.map((g) => g.id)).size, GOALS.length);
  assert.ok(SKINS.every((s) => !s.need || s.need <= GOALS.length));
});
