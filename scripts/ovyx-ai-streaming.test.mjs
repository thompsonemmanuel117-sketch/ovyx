import assert from 'node:assert/strict';
import { createJsonTextFieldDecoder } from '../functions/_lib/ai-streaming.js';

const decoder = createJsonTextFieldDecoder();
const chunks = [
  '{ "te',
  'xt" : "First ',
  'part\\nsecond ',
  '\\u00',
  '4fVYX ',
  '\\\"quoted\\\"',
  '" , "plan": ["must not appear in the chat"] }',
];
const visible = chunks.map(chunk => decoder.push(chunk)).join('');
assert.equal(visible, 'First part\nsecond OVYX "quoted"');
assert.equal(decoder.complete, true);
assert.equal(decoder.push('ignored after end'), '');

const wrongField = createJsonTextFieldDecoder();
assert.equal(wrongField.push('{"summary":"not the visible field"}'), '');
assert.equal(wrongField.complete, false);

console.log('OVYX structured Ask stream decoder tests passed.');
