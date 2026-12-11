# Not So Silent Night

16 elves on one glacier, with screaming snowflakes. A browser game for Slopfest with its own game
server.

- `site/index.html` is the whole game. The code between its `SIM-BEGIN` and `SIM-END` markers is
  the simulation and `GameRoom`, the authoritative server for one room.
- `server/server.mjs` is the game server. It holds the rooms and passes WebSocket messages to
  them. `npm run build` copies the marked block out of the page into the server, so both always
  run the same simulation.
- `slopfest.json` tells Slopfest how to build and run both.

## Run it

```sh
npm install
npm start        # http://localhost:8080, the page and the server together
npm test         # builds, then plays through the server as two players
```

Open the page in two tabs, enter the same room code in both, and join. The first player in a
room is its host and starts the match. Bots fill the seats that players leave open. A player who
joins during a match gets in when it ends. An empty room code means the room `LOBBY`.

**Join as spectator** watches a room without taking a seat, for a shared screen. The camera
circles the glacier by itself, and the scores and name tags are larger. A spectator can join in
the middle of a match. Click the picture and use the keys to fly the camera yourself.

On a phone, hold the phone sideways: the left thumb moves, the right thumb looks, and the
buttons shove, jump and drop the trap.

## Deploy

A push to `main` builds and deploys the game through `.github/workflows/slopfest.yml`. The game
is added and connected to this repository in the Slopfest catalog first, and an admin approves
its server once.
