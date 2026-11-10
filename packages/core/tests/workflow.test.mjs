import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLinearWorkflow } from '../dist/index.js';
const createFlow = () => ({
  schemaVersion: 1, id: 'my_first_flow', name: 'Email to task',
  nodes: [
    { id: 'trigger', kind: 'trigger', operation: 'gmail.new_message', config: {} },
    { id: 'extract', kind: 'action', operation: 'ai.extract_deadline', config: {} },
    { id: 'task', kind: 'action', operation: 'tasks.create', config: {} },
  ],
  edges: [{from: 'trigger',to:'extract'},{from:'extract',to:'task'}],
});
test('accepts linear path with deterministic ordering', () => {
  const result=validateLinearWorkflow(createFlow());
  assert.equal(result.valid,true); assert.deepEqual(result.orderedNodeIds,['trigger','extract','task']);
});
test('rejects branching', () => {
  const flow=createFlow(); flow.edges.push({from:'trigger',to:'task'});
  assert.equal(validateLinearWorkflow(flow).valid,false);
});
test('rejects cycles', () => {
  const flow=createFlow(); flow.edges=[{from:'trigger',to:'extract'},{from:'extract',to:'task'},{from:'task',to:'extract'}];
  assert.equal(validateLinearWorkflow(flow).valid,false);
});
test('rejects duplicate node IDs', () => {
  const flow=createFlow(); flow.nodes[1].id='trigger';
  assert.equal(validateLinearWorkflow(flow).valid,false);
});
test('rejects unknown operation', () => {
  const flow=createFlow(); flow.nodes[2].operation='os.exec_shell';
  assert.equal(validateLinearWorkflow(flow).valid,false);
});
test('rejects disconnected action and broken links', () => {
  const flow=createFlow(); flow.edges=[{from:'trigger',to:'extract'}];
  assert.equal(validateLinearWorkflow(flow).valid,false);
});
test('rejects second trigger', () => {
  const flow=createFlow(); flow.nodes[2]={...flow.nodes[2],kind:'trigger',operation:'gmail.new_message'};
  assert.equal(validateLinearWorkflow(flow).valid,false);
});
