import test from 'node:test';
import assert from 'node:assert/strict';
import {ReleaseEvents} from './releaseEvents.mjs';

test('deploy wakes an already connected tab and reconnect receives current build', async () => {
  const room = new ReleaseEvents();
  const send = (method, build) => room.fetch(new Request('https://room.test/', {method,headers:{'X-Build-ID':build}}));
  const read = async reader => new TextDecoder().decode((await reader.read()).value);
  const tab = send('GET','first').body.getReader();
  assert.equal(await read(tab),'data: first\n\n');
  send('POST','first');
  send('POST','second');
  assert.equal(await read(tab),'data: second\n\n');
  await tab.cancel();
  const restored = send('GET','second').body.getReader();
  assert.equal(await read(restored),'data: second\n\n');
  await restored.cancel();
});
