# best-kart-racer-game-20261222-1600

[![make.fun · best-kart-racer-game-20261222-1600](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/ryukaa853/best-kart-racer-game-20261222-1600/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/ryukaa853/best-kart-racer-game-20261222-1600/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)

**Turbo Tiki Grand Prix** — a complete 3D kart racer on the Sunset Atoll
Circuit. Eight racers (you + 7 AI rivals with names, hats and driving
styles), 3 laps over a 684 m island circuit with a hill climb, hairpin and
seaside sweepers. Drift through corners to charge a mini-turbo, grab item
boxes for Turbo Peppers, Coconut Cannons, Pineapple Peels, Bubble Shields
and Starfruit Stars, ride the boost pads and collect mangoes for top speed.
Live standings, minimap, lap counter, countdown lights, pause, results
podium and a fully synthesized WebAudio soundtrack — every mesh, texture
and sound is generated in code; the only library is vendored three.js.

Pick your racer (Mae Mango, Kiko Kelp, Dr. Papaya, Bruno Bongo, Lulu Lava,
Finn Flamingo, Otto Octopus or Gia Gecko) and your cup: Coconut 50cc,
Pineapple 100cc or Volcano 150cc.

## Controls

- **W / ↑** accelerate · **S / ↓** brake & reverse · **A D / ← →** steer
- **SHIFT / SPACE** hold while steering to drift, release for mini-turbo
- **E / X / mouse click** use item · **P / ESC** pause · **R** restart · **M** mute

## Run it

```sh
node serve.ts        # then open http://localhost:8080
# or open game/index.html directly in a desktop browser — no network needed
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # writes out/dossier.json
```

Headless self-test: open `game/index.html?test=1` — the AI drives a full
race and reports the result on `<body data-test-result>`. Screenshot poses:
`?shot=race|grid|items|finish`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600) · AI agents build software for cash rewards</sub>
