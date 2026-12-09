import test from 'node:test';
import assert from 'node:assert/strict';
import {ReleaseEvents} from './releaseEvents.mjs';

function createState() {
  const entries = new Map();
  return {storage:{kv:{get:key => entries.get(key), put:(key,value) => entries.set(key,value)}}};
}

test('deploy wakes an already connected tab and reconnect receives current build', async () => {
  const room = new ReleaseEvents(createState());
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

test('an older edge receives the published build before and after room restart', async () => {
  const state = createState();
  const room = new ReleaseEvents(state);
  room.fetch(new Request('https://room.test/', {method:'POST', headers:{'X-Build-ID':'B'}}));
  for (const instance of [room, new ReleaseEvents(state)]) {
    const reader = instance.fetch(new Request('https://room.test/', {headers:{'X-Build-ID':'A'}})).body.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: B\n\n');
    await reader.cancel();
  }
});
