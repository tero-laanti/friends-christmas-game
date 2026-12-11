// Starts the built server and plays through it as two players.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';

const PORT = 18080 + (process.pid % 1000);
let server;
before(async () => {
  server = spawn('node', ['build/server/server.cjs'], { env: { ...process.env, PORT }, stdio: 'inherit' });
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/`); return; } catch { await sleep(100); } }
  throw new Error('the server did not start');
});
after(() => server.kill());

/** A player: every message it got, by type, and a wait for the next one that matches. */
async function player(room, name, query = '') {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws${query}`);
  const got = [], waits = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d); got.push(m);
    for (const w of [...waits]) if (m.t === w.t && w.ok(m)) { waits.splice(waits.indexOf(w), 1); w.resolve(m); }
  });
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  const p = {
    ws, got,
    send: (t, body) => ws.send(JSON.stringify({ t, ...body })),
    next: (t, ok = () => true) => new Promise((resolve, reject) => {
      waits.push({ t, ok, resolve });
      setTimeout(() => reject(new Error(`${name}: no ${t} within 8 s`)), 8000).unref();
    }),
  };
  const lobby = p.next('lobby_state');
  p.send('join_lobby', { name, colorIndex: 3, roomCode: room });
  p.lobby = await lobby;
  return p;
}

test('two players share a room, and only the host starts the match', async () => {
  const a = await player('frost', 'Ada');
  assert.ok(a.lobby.players.every((p) => p.name), 'every bot has a name');
  const seesBea = a.next('lobby_state', (m) => m.players.some((p) => p.name === 'Bea'));
  const b = await player('FROST', 'Bea');
  const lobby = await seesBea;

  assert.equal(lobby.roomCode, 'FROST');
  assert.equal(lobby.players.length, 16);
  assert.deepEqual(lobby.players.slice(0, 2).map((p) => [p.name, p.isBot]), [['Ada', false], ['Bea', false]]);
  assert.equal(new Set(lobby.players.map((p) => p.colorIndex)).size, 16, 'every player has a colour of their own');
  assert.equal(new Set(lobby.players.map((p) => p.name)).size, 16, 'and a name of their own');
  assert.equal(lobby.hostId, a.lobby.yourId);
  assert.notEqual(b.lobby.yourId, a.lobby.yourId);

  b.send('host_start_match');
  await sleep(300);
  assert.equal(b.got.some((m) => m.t === 'match_start'), false, 'a guest cannot start the match');

  const starts = [a.next('match_start'), b.next('match_start')];
  a.send('host_start_match');
  const [sa, sb] = await Promise.all(starts);
  assert.equal(sa.yourId, a.lobby.yourId);
  assert.equal(sb.yourId, b.lobby.yourId);

  // Each player gets the ack of their own inputs, and the server moves them once the round is live.
  const start = sa.players.find((p) => p.id === sa.yourId);
  await a.next('world_snapshot', (m) => m.serverTime > 0.1);
  for (let seq = 1; seq <= 30; seq++) { a.send('input_tick', { seq, yaw: start.yaw, pitch: 0, moveX: 0, moveZ: 1 }); await sleep(16); }
  const snap = await a.next('world_snapshot', (m) => m.ack === 30);
  const me = snap.players.find((p) => p.id === sa.yourId);
  assert.ok(Math.hypot(me.x - start.x, me.z - start.z) > 0.5, 'the player moved');
  assert.equal((await b.next('world_snapshot')).ack, 0);

  // A player who leaves mid-match is out, and the other one becomes the host.
  const out = b.next('player_eliminated', (m) => m.id === sa.yourId);
  a.ws.close();
  await out;
  a.ws.terminate(); b.ws.terminate();
});

test('a late player waits for the match to end, and rooms are separate', async () => {
  const a = await player('ONE', 'Ada');
  const start = a.next('match_start');
  a.send('host_start_match');
  await start;

  const late = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await new Promise((resolve) => late.on('open', resolve));
  const reply = new Promise((resolve) => late.once('message', (d) => resolve(JSON.parse(d))));
  late.send(JSON.stringify({ t: 'join_lobby', name: 'Late', colorIndex: 0, roomCode: 'one' }));
  assert.equal((await reply).t, 'error');

  const other = await player('TWO', 'Cy');
  assert.equal(other.lobby.roomCode, 'TWO');
  assert.equal(other.lobby.players.filter((p) => !p.isBot).length, 1);
  for (const ws of [a.ws, late, other.ws]) ws.terminate();
});

test('a player without a name gets the one Slopfest passes', async () => {
  const p = await player('NAMES', '', '?slopfest_name=Tero%20L');
  assert.equal(p.lobby.players[0].name, 'Tero L');
  p.ws.terminate();
});

test('a spectator sees the lobby and a running match without taking a seat', async () => {
  const a = await player('TV', 'Ada');
  const watch = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`), got = [];
    ws.on('message', (d) => got.push(JSON.parse(d)));
    await new Promise((resolve) => ws.on('open', resolve));
    ws.send(JSON.stringify({ t: 'spectate', roomCode: 'tv' }));
    await sleep(300);
    return { ws, got };
  };

  const early = await watch();
  const lobby = early.got.find((m) => m.t === 'lobby_state');
  assert.equal(lobby.yourId, 0);
  assert.equal(lobby.players.filter((p) => !p.isBot).length, 1, 'the spectator took no seat');
  early.ws.send(JSON.stringify({ t: 'host_start_match' }));
  await sleep(200);
  assert.equal(early.got.some((m) => m.t === 'match_start'), false, 'a spectator cannot start the match');

  a.send('host_start_match');
  await a.next('world_snapshot', (m) => m.serverTime > 1.5);
  assert.equal(early.got.find((m) => m.t === 'match_start').yourId, 0);

  // One who arrives mid-match gets the match as it stands.
  const late = await watch();
  const types = late.got.map((m) => m.t);
  assert.equal(types[0], 'match_start');
  assert.equal(late.got[0].players.length, 16);
  assert.ok(types.includes('spawn_snowflake'), 'the snowflakes already falling');
  assert.ok(types.includes('world_snapshot'));
  for (const ws of [a.ws, early.ws, late.ws]) ws.terminate();
});
