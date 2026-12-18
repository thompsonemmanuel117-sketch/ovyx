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

const summaryDecoder = createJsonTextFieldDecoder('summary');
assert.equal(
  ['{"sum', 'mary":"Planning ', 'the site\\n', 'safely","goal":"', 'not visible"}'].map(chunk => summaryDecoder.push(chunk)).join(''),
  'Planning the site\\nsafely',
  'Plan mode may stream only its first user-facing summary field.',
);
assert.equal(summaryDecoder.complete, true);

const messageDecoder = createJsonTextFieldDecoder('message');
assert.equal(
  ['{"message":"Repair ', 'proposal ready","files":'].map(chunk => messageDecoder.push(chunk)).join(''),
  'Repair proposal ready',
  'Fix mode may stream its user-facing message without exposing the structured files field.',
);
assert.equal(messageDecoder.complete, true);

console.log('OVYX structured Ask and Web Studio work stream decoder tests passed.');
