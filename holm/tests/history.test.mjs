import test from 'node:test';
import assert from 'node:assert/strict';
import {AnnotationHistory} from '../web-src/history.js';
const marker={type:'marker',complete:true,points:[[1,2]]};
test('gesture checkpoints become one creation, and redo restores all points under a fresh id',()=>{
  const h=new AnnotationHistory(),line={type:'line',points:[[0,0]],complete:false};
  h.record('create','a',line,1);assert.equal(h.undo.length,0);
  const final={...line,complete:true,points:[[0,0],[1,2],[2,3]]};
  h.record('create','a',final,2);h.record('create','a',{...final,name:'Route'},3);
  assert.equal(h.undo.length,1);assert.equal(h.plan('undo',new Map([['a',4]]),()=>''),null);
  const undo=h.plan('undo',new Map([['a',3]]),()=>'');assert.deepEqual(undo.op,{op:'remove',key:'a',base:3});h.acknowledge(undo,5);
  const redo=h.plan('redo',new Map(),()=>'copy');assert.equal(redo.op.shape.name,'Route');assert.deepEqual(redo.op.shape.points,final.points);h.acknowledge(redo,6);
  assert.equal(h.plan('undo',new Map([['copy',6]]),()=>'').op.key,'copy');
});
test('undo erase then undo creation works; an unrelated peer deletion removes only its own entries',()=>{
  const h=new AnnotationHistory();h.record('create','a',marker,2);h.record('create','b',marker,3);h.record('delete','a',marker,4);
  h.invalidate('b');const restore=h.plan('undo',new Map(),()=>'restored');h.acknowledge(restore,5);
  const remove=h.plan('undo',new Map([['restored',5]]),()=>'');assert.equal(remove.op.base,5);h.acknowledge(remove,6);
  assert.equal(h.undo.length,0);assert.equal(h.redo.length,2);h.record('create','c',marker,7);assert.equal(h.redo.length,0);
});
