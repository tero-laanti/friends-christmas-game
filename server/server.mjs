// The game server. One process holds every room; each room is a GameRoom from the page's own
// simulation code. Slopfest passes WebSocket connections on /ws to PORT and adds the player's
// name as the slopfest_name query parameter.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, extname, join } from 'node:path';
import { WebSocketServer } from 'ws';
import { GameRoom } from './sim.gen.mjs';

const MAX_ROOMS = 32;
const rooms = new Map();

// For play on your own machine: SITE is the folder with the page. Slopfest serves the page itself.
const site = process.env.SITE;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const http = createServer(async (req, res) => {
  const name = basename(req.url.split('?')[0]) || 'index.html';
  try {
    if (!site) throw new Error('no site');
    const body = await readFile(join(site, name));
    res.writeHead(200, { 'content-type': TYPES[extname(name)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});

const wss = new WebSocketServer({ server: http, maxPayload: 2048 });
wss.on('connection', (ws, req) => {
  const name = new URL(req.url, 'http://localhost').searchParams.get('slopfest_name') ?? '';
  let room = null, conn = null;
  const send = (msg) => {
    if (ws.readyState !== 1) return;
    if (ws.bufferedAmount > 1 << 20) ws.terminate();              // a client that stopped reading
    else ws.send(JSON.stringify(msg));
  };
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    let m; try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (!room) {                                                   // the first join_lobby or spectate picks the room
      if (m.t !== 'join_lobby' && m.t !== 'spectate') return;
      const code = String(m.roomCode ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'LOBBY';
      if (!rooms.has(code)) {
        if (rooms.size >= MAX_ROOMS) { send({ t: 'error', message: 'The server is full. Join a room that is open.' }); return; }
        rooms.set(code, new GameRoom(code));
      }
      room = rooms.get(code); conn = room.connect(send, name);
    }
    room.receive(conn, m);
  });
  ws.on('close', () => {
    if (!room) return;
    room.disconnect(conn);
    if (!room.conns.size) { room.shutdown(); rooms.delete(room.roomCode); }
  });
  ws.on('error', () => {});                                        // 'close' follows
});

process.on('SIGTERM', () => process.exit(0));
http.listen(Number(process.env.PORT) || 8080, '0.0.0.0');
