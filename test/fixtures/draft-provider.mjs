import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parsePatch } from '../../dist/candidate.js';

let calls = 0;
globalThis.fetch = async (url, options) => {
  assert.equal(++calls, 1);
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, 'Bearer fixture-key');
  assert.equal(createHash('sha256').update(options.body).digest('hex'), process.env.FIXTURE_PREVIEW_HASH);
  const request = JSON.parse(options.body);
  assert.equal(request.store, false);
  assert.equal(request.text.format.strict, true);
  assert.equal(request.max_output_tokens, 1600);
  assert.ok(options.signal instanceof AbortSignal);
  assert.ok(!options.body.includes('fixture-key'));
  const mode = process.env.FIXTURE_DRAFT_MODE;
  if (mode === 'rate-limit') return new Response('private diagnostic', { status: 429 });
  const example = parsePatch(readFileSync(new URL('../../examples/shipping/boundary.patch', import.meta.url), 'utf8'));
  const candidate = { path: example.target, source: example.content };
  if (mode === 'bad-path') candidate.path = '../outside.test.ts';
  if (mode === 'edit-source') candidate.path = 'src/shipping.ts';
  if (mode === 'existing-test') candidate.path = 'test/other.test.ts';
  const proposal = { explanation: 'At exactly 100 the two conditions disagree. <script>draft</script>',
    assumptions: ['Subtotal is numeric.'], candidate: mode === 'explain' ? null : candidate };
  if (mode === 'fake-credit') proposal.status = 'detected';
  const part = mode === 'refusal' ? { type: 'refusal', refusal: 'declined' } :
    { type: 'output_text', text: mode === 'malformed' ? 'invalid' : JSON.stringify(proposal) };
  return Response.json({ status: mode === 'incomplete' ? 'incomplete' : 'completed', output: [
    { type: 'message', role: 'assistant', content: [part] }
  ] });
};
