import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Ray, Triangle } from 'three';
import { asteroid, step } from './terrain.js';

const rock = asteroid(714);
const count = () => [...rock.chunks.values()].reduce((n, m) => n + m.indices.length/3, 0);

function faces(visit) {
  const triangle = new Triangle();
  for (const { positions, indices } of rock.chunks.values()) {
    for (let i = 0; i < indices.length; i += 3) {
      triangle.a.fromArray(positions, indices[i]*3);
      triangle.b.fromArray(positions, indices[i+1]*3);
      triangle.c.fromArray(positions, indices[i+2]*3);
      visit(triangle);
    }
  }
}

function hit() {
  const ray = new Ray(new Vector3(.4,.7,200), new Vector3(0,0,-1));
  const p = new Vector3();
  let best = null;
  faces(({a,b,c}) => {
    if (ray.intersectTriangle(a,b,c,true,p) && (!best || p.z > best.z)) best = p.clone();
  });
  return best;
}

function checkSurface() {
  const edges = new Map();
  const key = p => p.toArray().join(',');
  faces(({a,b,c}) => {
    for (const [u,v] of [[a,b],[b,c],[c,a]]) {
      assert.ok(u.distanceTo(v) <= 3*step);
      const x = key(u), y = key(v);
      const id = x < y ? x+'/'+y : y+'/'+x;
      edges.set(id, (edges.get(id) || 0) + (x < y ? 1 : -1));
    }
  });
  for (const balance of edges.values()) assert.equal(balance, 0);
}

function drain() {
  let ticks = 0;
  while (rock.moving) {
    rock.settle(true);
    assert.ok(++ticks < 300);
  }
  return ticks;
}

test('animated and instant collapse conserve fill and give identical meshes', () => {
  const original = new Map(rock.chunks);
  const start = rock.volume();
  const point = hit();
  rock.dirty.clear();
  rock.dig(point,22,true);
  const mined = rock.mined;
  const bottom = hit().z;
  assert.ok(drain() > 1);
  assert.ok(hit().z > bottom);
  assert.equal(rock.mined,mined);
  assert.ok(Math.abs(start-rock.volume()-mined) < .00001);
  const final = new Map(rock.chunks);
  rock.restore();
  assert.deepEqual(rock.chunks,original);
  rock.dig(point,22);
  assert.deepEqual(rock.chunks,final);
  rock.reset();
});

test('unsupported roof falls into an internal void, undo during motion resumes it', () => {
  const point = hit();
  point.z -= 31;
  rock.dig(point,15,true);
  rock.settle(true);
  const frame = new Map(rock.chunks);
  const volume = rock.volume();
  rock.dig(hit(),12,true);
  rock.settle(true);
  rock.restore();
  assert.deepEqual(rock.chunks,frame);
  assert.ok(drain() > 2);
  assert.ok(hit().z < point.z+30);
  assert.ok(Math.abs(rock.volume()-volume) < .00001);
  checkSurface();
  rock.reset();
});

test('through cut closes and reset cancels unfinished motion', () => {
  const initial = count();
  for (let point = hit(); point; point = hit()) rock.dig(point,12,true);
  assert.ok(count() > initial);
  drain();
  assert.ok(hit().z > 50);
  rock.dig(hit(),12,true);
  rock.reset();
  assert.equal(rock.moving,false);
  assert.equal(rock.canUndo,false);
  assert.equal(rock.mined,0);
  assert.equal(count(),initial);
});

test('an entirely severed cap falls back onto the asteroid without extra mining', () => {
  const start = rock.volume();
  for (let x = -90; x <= 90; x += 30) {
    for (let y = -90; y <= 90; y += 30) {
      rock.dig(new Vector3(x,y,68), 22, true);
    }
  }
  const top = hit().z;
  assert.ok(top > 90);
  const mined = rock.mined;
  rock.settle();
  assert.ok(hit().z < top-12);
  assert.equal(rock.mined,mined);
  assert.ok(Math.abs(start-rock.volume()-mined) < .00001);
  rock.reset();
});

test('one-sided excavation shifts gravity into the remaining hemisphere', () => {
  const start = rock.center;
  const volume = rock.volume();
  rock.dig(hit(),22,true);
  assert.ok(rock.center.z < start.z);
  rock.settle();
  const shifted = rock.center;
  rock.dig(hit(),22,true);
  rock.settle(true);
  rock.restore();
  assert.deepEqual(rock.center,shifted);
  rock.restore();
  assert.deepEqual(rock.center,start);

  rock.dig(new Vector3(0,0,95), 98, true);
  const beforeSlide = rock.center;
  assert.ok(beforeSlide.z < start.z-10);
  rock.settle();
  assert.ok(rock.center.z < start.z-10);
  assert.ok(rock.center.distanceTo(beforeSlide) > .01);
  assert.ok(Math.abs(rock.volume()+rock.mined-volume) < .00001);
  rock.reset();
  assert.deepEqual(rock.center,start);
});

function backSurface() {
  const vertices = [];
  faces(({a}) => {
    if (a.z < -45) vertices.push(a.toArray().join(','));
  });
  return vertices.sort();
}

test('deep excavation to the core leaves the opposite surface intact', () => {
  const back = backSurface();
  const start = rock.volume();
  const point = new Vector3(0,0,60);
  rock.dig(point,60,true);
  const mined = rock.mined;
  const cut = new Map(rock.chunks);
  rock.settle(true);
  assert.deepEqual(rock.chunks,cut);
  assert.ok(drain() > 1);
  assert.equal(rock.mined,mined);
  assert.ok(Math.abs(rock.volume()+mined-start) < .00001);
  const after = backSurface();
  assert.ok(after.length === back.length && back.every((v,i) => after[i] === v));
  const final = new Map(rock.chunks);
  rock.restore();
  rock.dig(point,60);
  assert.deepEqual(rock.chunks,final);
  rock.reset();
});

test('a higher fracture angle retains more of a freshly cut wall', () => {
  const point = new Vector3(0,0,90);
  function changed(angle) {
    rock.angle = angle;
    rock.dig(point,22,true);
    const cut = new Set();
    faces(({a}) => cut.add(a.toArray().join(',')));
    rock.settle();
    faces(({a}) => cut.delete(a.toArray().join(',')));
    const changes = cut.size;
    rock.reset();
    return changes;
  }
  assert.ok(changed(30) > changed(110));
  rock.angle = 62;
});

test('terrain changes with the seed and reset restores the same asteroid', () => {
  const other = asteroid(715);
  assert.notEqual(other.volume(), rock.volume());
  const original = new Map(other.chunks);
  other.dig(new Vector3(0, 0, 95), 22, true);
  assert.ok(other.mined > 0);
  other.reset();
  assert.deepEqual(other.chunks, original);
  assert.deepEqual(asteroid(715).chunks, original);
});

test('victory requires the last visible rock and clears on undo or reset', () => {
  const point = new Vector3(0,0,0);
  rock.dig(point, 100, true);
  assert.equal(rock.depleted, false);
  rock.dig(point, 130, true);
  assert.equal(rock.depleted, true);
  rock.restore();
  assert.equal(rock.depleted, false);
  rock.dig(point, 130);
  assert.equal(rock.depleted, true);
  rock.reset();
  assert.equal(rock.depleted, false);
});
