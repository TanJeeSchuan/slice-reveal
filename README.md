# Slice reveal

Turns any image into a video of a jelly slab being chopped into smaller and smaller blocks until the picture appears.

![Four stages of the animation, from four blocks to the finished picture](docs/preview.jpg)

**[Try it in your browser](https://tanjeeschuan.github.io/slice-reveal/)**. Images stay on your device.

```sh
npm install
npm run dev                          # open the app
npm run render -- photo.jpg -o out.mp4   # or render from the command line
```

Command-line options: `--title "Ta-da!"`, `--detail 8-15`, `--speed 0.5-2.5`, `--crop square|whole`,
`--size 1080x1080|1080x1920|1920x1080`, `--mute`, `--stills 2,10,20` (PNGs at those seconds instead of a video).
It needs Chromium (set `CHROMIUM=/path` if it isn't found), and ffmpeg only if that Chromium can't write H.264.

- `src/image.js`: average colour of any block (the picture halved over and over, played backwards)
- `src/timeline.js`: when each cut happens and where the knife is
- `src/scene.js`: the 3D scene
- `src/sound.js`: the soundtrack, from Kenney's CC0 RPG sounds
- `src/export.js`: MP4 encoding in the browser

## Licence

[MIT](LICENSE). The sounds are by [Kenney](https://www.kenney.nl) (CC0). Libraries keep their own licences;
the build collects them in `licenses.txt` and `licenses-ffmpeg.txt`.
