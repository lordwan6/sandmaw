<img src="docs/images/cover.jpg" width="100%" alt="Sandmaw cover: a small rider pulls a black rope hooked into a shell plate on the back of a mountain-sized sand creature. Tagline: It never stops. Hold on.">

# Sandmaw

**[Play it in your browser](https://lordwan6.github.io/sandmaw/)**

A single-player 3D arena game for the browser. You are a small human standing on the back of a mountain-sized creature that never stops moving.
You steer it by pulling its shell plates with hooked ropes, dive under the dunes, follow red mineral veins to grow, and make rivals crash into your body.

The interface is available in English and Turkish. It follows your browser language, and you can switch in the menu.

## Screens

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="docs/images/ride.jpg" width="100%" alt="Riding: turning left, the rider pulls the right rope, which is hooked into a shell plate, while the creature passes between giant ribs."><br>
      <b>Riding</b><br>
      <sub>Turn one way and the plate on the other side lifts.</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="docs/images/far-view.jpg" width="100%" alt="Far view: the whole creature curves past giant ribs across the dunes, with two rivals in the distance."><br>
      <b>Far view</b><br>
      <sub>Hold C to see the whole animal.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="docs/images/roar.jpg" width="100%" alt="The creature roars: its round spiral mouth is open and glows from inside."><br>
      <b>Roar</b><br>
      <sub>Press E and the spiral mouth opens.</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="docs/images/menu.jpg" width="100%" alt="Main menu with the Sandmaw logo, three game modes, a name field and nine shell colours."><br>
      <b>Menu</b><br>
      <sub>Pick a mode, a name and a shell.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="docs/images/storm.jpg" width="100%" alt="Closing storm: the display shows three rivals left and a 750 m arena, and the storm wall is visible at the edge of the round map."><br>
      <b>Closing storm</b><br>
      <sub>The arena shrinks until one worm is left.</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="docs/images/gold.jpg" width="100%" alt="Riding a creature with the gold shell across the dunes."><br>
      <b>Gold shell</b><br>
      <sub>Finish 14 goals to unlock it.</sub>
    </td>
  </tr>
</table>

## Controls

| Key | Action |
|---|---|
| A / D, arrow keys or mouse | Steer |
| Space | Dive / surface |
| Shift or left mouse button | Boost |
| E | Roar |
| C (hold) | Far view |
| Esc or P | Pause |

Gamepad: left stick steers, A dives, RT boosts, B roars, LT far view, Start pauses.

To defeat a rival, cut in front of it: a creature dies when its head hits another body.

## Game modes

- **Free ride:** no timer, just keep growing.
- **Three minutes:** score as much as you can before time runs out.
- **Closing storm:** the storm wall moves in, nobody comes back, and the last one standing wins.

## Tricks

- **Roar** to scare nearby worms. They turn away in panic, and buried ones come up. Much bigger worms ignore you.
- **Graze** past a body without touching it to win stamina and mass. Grazes in a row give more.
- **Watch the map.** A ring marks where redsalt is about to erupt, and a crown marks the sand king, the biggest worm. Breaking it gives extra mass.
- **Finish goals** to unlock three more shells. Records and goals are saved in your browser.

## How it works

- **Path-following body:** every part of the creature follows the path of the head, including its depth. When it surfaces, the whole body crawls out of the same hole.
- **Weight:** turns build up slowly and overshoot a little, the animal sometimes fights the rider, and a heavy landing sends a ring wave through the sand.
- **Sand:** one 2048 x 2048 height field is shared by the physics and the graphics. Bodies leave trails, holes and dust.
- **Sound:** everything you hear is synthesised in the browser with WebAudio. There are no audio files.
- **Computer-controlled rivals** with different skill levels. There is no multiplayer yet.

## Running it locally

You need [Node.js](https://nodejs.org) (developed with version 26).

```
npm install
npm run dev
```

Then open `http://localhost:5173`. If it runs slowly, use `http://localhost:5173/?kalite=dusuk` (low quality).

```
npm test        # simulation tests
npm run build   # production build in dist/
```

## Project layout

| Folder | Contents |
|---|---|
| `src/sim` | Physics, rules and rivals. Runs without a browser. |
| `src/world` | Dunes, trails, dust, sky, storm |
| `src/creature` | Creature, ropes and rider |
| `src/ui`, `src/audio` | Interface and sound |
| `blender` | Python scripts that generate the 3D models |
| `tests` | Simulation tests |

Code comments are in Turkish.

## Privacy

The game has no accounts, no server and no analytics. Your name, settings, goals and records stay in your browser's local storage.

Built with [Three.js](https://threejs.org), [Vite](https://vite.dev) and [Blender](https://www.blender.org).
