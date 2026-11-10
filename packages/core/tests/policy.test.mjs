import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAction } from '../dist/index.js';
const action=(operation='read',capability='gmail.read')=>({id:'intent-1',resourceRef:'gmail/msg-1',operation,capability,initiatedBy:'assistant'});
test('denies ungranted capability',()=>{
  assert.equal(classifyAction(action(),new Set()).result,'deny');
});
test('allows explicitly granted read',()=>{
  assert.equal(classifyAction(action(),new Set(['gmail.read'])).result,'allow');
});
test('mutating action requires approval even with capability',()=>{
  assert.equal(classifyAction(action('send','gmail.send'),new Set(['gmail.send'])).result,'needs_approval');
});
test('export is never silently allowed',()=>{
  assert.equal(classifyAction(action('export','files.export'),new Set(['files.export'])).result,'needs_approval');
});
test('rejects incomplete intent',()=>{
  assert.equal(classifyAction({...action(),resourceRef:''},new Set(['gmail.read'])).result,'deny');
});

test('unknown operation fails closed even at runtime',()=>{
  assert.equal(classifyAction(action('root_shell'),new Set(['gmail.read'])).result,'deny');
});
