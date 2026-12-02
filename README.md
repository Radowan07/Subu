# Drone Show

Turn a photo into a night-sky drone light show:
the swarm launches, spins into a vortex, becomes a glowing sphere, then morphs into the portrait,
with fireworks, twinkling stars, a city skyline and a slow camera sway.

There are two versions:

| | What it is | How to run |
|---|---|---|
| **Web** (`index.html`, `js/`, `css/`) | Runs in the browser | Live Server, or GitHub Pages |
| **Python** (`drone_show.py`) | Desktop window, or exports an MP4 | `python drone_show.py` |

## Web version

### Run locally with VS Code Live Server
1. Install the **Live Server** extension in VS Code.
2. Open this folder in VS Code.
3. Right-click `index.html` and choose **Open with Live Server**.
4. Pick a photo (or drag one onto the page) and press **Start show**.

Opening `index.html` by double-clicking it does not work, because browsers block reading
image pixels from `file://` pages. Use a server.

### Default photo and music
- With no photo chosen, the page uses `photo.jpg` (or `.jpeg` / `.png` / `.webp`) from this folder,
  and falls back to `samples/demo.png`.
- With no music chosen, it plays `music.mp3` from this folder if there is one.

### Controls
`Space` pause · `R` restart · `F` fullscreen · `S` screenshot (PNG) · `Esc` settings.
The buttons in the bottom-right corner do the same on phones.

### URL options
Settings can go in the link, which is handy for sharing:

```
index.html?text=AARZOO&color=photo&drones=8000&autostart=1
```

| Option | Meaning |
|---|---|
| `text` | Caption made of drones under the portrait |
| `color` | `warm` (default), `photo` or `white` |
| `drones` | Number of drones (default 7000) |
| `dark` | % of the darkest pixels left empty, 0 to 60 (default 16). Higher means more contrast |
| `invert=1` | Use when a bright background or dark subject looks wrong |
| `keepbg=1` | Keep the whole photo instead of cutting out the subject |
| `loop=1` | Restart automatically after 40 s |
| `photo` / `music` | File names to load from the site |
| `autostart=1` | Start without showing the settings panel (music may stay silent until you click, because browsers block autoplay) |
| `t` | Start at this second, e.g. `t=14` |

### Publish with GitHub Pages
After pushing: repository **Settings → Pages → Build and deployment → Deploy from a branch**,
choose `main` and `/ (root)`. The show will be at `https://<user>.github.io/<repo>/`.

## Python version

```
pip install -r requirements.txt
python drone_show.py                    # live window, uses the newest photo in this folder
python drone_show.py --photo me.jpg     # pick a specific photo
python drone_show.py --export show.mp4  # render a 1080x1920 video
python drone_show.py --help             # all options
```

On Windows you can also double-click `run.bat` (live) or `export_video.bat` (video).
`requirements.txt` uses `pygame-ce`, because the original `pygame` has no build for Python 3.14.
