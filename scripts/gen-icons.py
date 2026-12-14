"""
Icon generator: builds every size the app, the PWA, the Windows build and the
Android build need from the yellow linocut raven.

Run with:  python scripts/gen-icons.py

Sources of truth (see BRAND.md):
  build/logo/raven-tile.png       the textured tile, cropped from the owner's
                                  artwork sheet (transparent corners). Used
                                  for every icon 64 px and up.
  build/logo/mark-tile.svg        a flat trace of the same tile (raven black,
                                  cream wing, flat mustard). Used from 33 to
                                  63 px, where the paper texture turns to mud.
  build/logo/mark-tile-small.svg  the flat tile with the bird 16% larger, for
                                  16 to 32 px, where every pixel of margin
                                  counts. Also the browser-tab favicon.
  build/logo/mark-glyph.svg       the flat bird with no tile; the in-app
                                  logo (src/components/shared/KinRookLogo.tsx)
                                  draws these same paths.
  build/logo/raven-bird.png       the textured bird alone, for print and docs.
To change the logo, replace those files and re-run; everything below is
derived from them.

Renders SVGs with headless Edge/Chrome/Chromium (set KINROOK_CHROME to point
at a specific binary), then downsamples with Pillow. Deliberately avoids
`sharp`: the npm tree has a peer conflict (vite-plugin-pwa wants vite <=7,
the project is on vite 8), so `npm i` of anything fails without
--legacy-peer-deps.

Outputs:
  public/favicon.svg             copy of mark-tile-small (browser tabs)
  public/icon-192.svg            copy of mark-tile (PWA vector)
  public/apple-touch-icon.png    180  full-bleed and opaque; iOS rounds the corners
  public/icon-192.png            192  Android/Chrome install
  public/icon-512.png            512  Android/Chrome install, splash
  public/icon-maskable-512.png   512  full-bleed, bird inside the 80% safe zone
  build/icon.png                1024  electron-builder source
  build/icon.ico                      16-48 flat, 64-256 textured, Windows exe
  android/.../mipmap-*/ic_launcher.png             48-192  legacy launcher (tile)
  android/.../mipmap-*/ic_launcher_round.png       48-192  legacy round launcher
  android/.../mipmap-*/ic_launcher_foreground.png 108-432  adaptive foreground
  android/.../drawable*/splash.png                         launch splash, every size
"""
import base64, glob, io, os, shutil, struct, subprocess, sys, tempfile
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOGO = os.path.join(ROOT, "build", "logo")
TILE_PNG = os.path.join(LOGO, "raven-tile.png")
FLAT = os.path.join(LOGO, "mark-tile.svg")
FLAT_SMALL = os.path.join(LOGO, "mark-tile-small.svg")
GLYPH = os.path.join(LOGO, "mark-glyph.svg")
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")
INK = "#21252f"          # brand ink; also STONE_FOG.bgPage and the manifest colours
MUSTARD = (0xe4, 0xa5, 0x3a)  # BRAND.mustard: the tile, and the full-bleed fill
TEXTURE_FROM = 64        # below this the paper texture turns to mud: use the flat trace
SMALL_UP_TO = 32         # at or below this, the flat tile with the larger bird
RENDER_AT = 1024

BROWSERS = [
    os.environ.get("KINROOK_CHROME", ""),
    r"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    r"C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    r"C:/Program Files/Google/Chrome/Application/chrome.exe",
    r"C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/opt/pw-browsers/chromium",
    "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]


def svg_uri(path):
    return "data:image/svg+xml;base64," + base64.b64encode(open(path, "rb").read()).decode()


def render(body, w, h, bg="transparent"):
    """Screenshot an HTML body at w x h with headless Chromium.

    Only ever called at large sizes: Chromium cannot create windows small
    enough for icon sizes and hangs if asked, so small sizes are produced by
    downsampling instead. A transparent background keeps alpha in the PNG.
    """
    browser = next((b for b in BROWSERS if b and os.path.exists(b)), None)
    if not browser:
        sys.exit("No Edge, Chrome or Chromium found; set KINROOK_CHROME.")
    tmp = tempfile.mkdtemp(prefix="kinrook-icons-")
    try:
        page = os.path.join(tmp, "p.html")
        with open(page, "w", encoding="utf-8") as f:
            f.write(
                "<style>html,body{margin:0;padding:0;overflow:hidden;background:%s;"
                "width:%dpx;height:%dpx}img{display:block}</style>%s" % (bg, w, h, body)
            )
        out = os.path.join(tmp, "out.png")
        args = [browser, "--headless", "--disable-gpu", "--hide-scrollbars",
                "--force-device-scale-factor=1",
                "--default-background-color=00000000",
                "--user-data-dir=" + tmp,          # own profile: shared ones deadlock
                "--window-size=%d,%d" % (w, h),
                "--screenshot=" + out,
                "file:///" + page.replace(os.sep, "/").lstrip("/")]
        if sys.platform.startswith("linux"):
            args.insert(1, "--no-sandbox")
        subprocess.run(args, check=True, timeout=120,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return Image.open(out).convert("RGBA").copy()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def centred(svg, canvas, box, bg="transparent", round_bg=False):
    """`svg` drawn `box` px wide, centred on a `canvas` px square."""
    off = (canvas - box) // 2
    shape = "border-radius:50%;" if round_bg else ""
    body = ('<div style="position:absolute;inset:0;background:%s;%s"></div>'
            '<img src="%s" width="%d" height="%d" style="position:absolute;left:%dpx;top:%dpx">'
            % (bg, shape, svg_uri(svg), box, box, off, off))
    return render(body, canvas, canvas)


def textured_at(img, size):
    """The textured art at `size` px. Normally a Lanczos downscale; if the
    source is ever smaller than an output, that output is an upscale: Lanczos, then a light unsharp mask to
    bring the print's edges and grain back without halos. Alpha is resized
    but not sharpened (the RGB under transparent pixels is the tile colour,
    so sharpening there adds no fringe)."""
    out = img.resize((size, size), Image.LANCZOS)
    if size <= img.width:
        return out
    rgb = out.convert("RGB").filter(ImageFilter.UnsharpMask(radius=2.2, percent=90, threshold=2))
    rgb.putalpha(out.getchannel("A"))
    return rgb


def tile_at(size, flat, flat_small, textured):
    """The app tile at `size` px: flat trace when small, textured art when large."""
    if size <= SMALL_UP_TO:
        return flat_small.resize((size, size), Image.LANCZOS)
    if size < TEXTURE_FROM:
        return flat.resize((size, size), Image.LANCZOS)
    return textured_at(textured, size)


def bleed(tile, canvas, scale):
    """Full-bleed square: mustard to every edge, the textured tile `scale` of
    the width in the middle. The tile's own edge is eroded and feathered into
    the flat fill so no seam shows where a launcher cuts its shape."""
    n = tile.width
    mask = tile.getchannel("A").point(lambda v: 255 if v > 127 else 0)
    mask = mask.filter(ImageFilter.MinFilter((int(n * 0.10) | 1)))
    mask = mask.filter(ImageFilter.GaussianBlur(n * 0.05))
    soft = tile.copy()
    soft.putalpha(mask)
    box = int(canvas * scale)
    out = Image.new("RGBA", (canvas, canvas), MUSTARD + (255,))
    out.alpha_composite(soft.resize((box, box), Image.LANCZOS), ((canvas - box) // 2, (canvas - box) // 2))
    return out


def save_img(img, path, opaque=False, palette=False):
    """`palette`: save as a 256-colour PNG. Used for the web icons, which the
    PWA precaches on every install: the paper grain makes full-colour PNGs
    ~6x larger, and three inks lose nothing visible at 256 colours."""
    if opaque:
        img = img.convert("RGB")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if palette:
        q = img.quantize(256, method=Image.FASTOCTREE, dither=Image.FLOYDSTEINBERG)
        if img.mode == "RGBA":
            # The octree averages alpha, leaving "opaque" entries at 253-254.
            # Snap each palette entry so the tile stays fully opaque.
            pal = q.getpalette("RGBA")
            for i in range(3, len(pal), 4):
                pal[i] = 255 if pal[i] >= 250 else (0 if pal[i] <= 5 else pal[i])
            q.putpalette(pal, "RGBA")
        q.save(path, optimize=True)
    else:
        img.save(path)
    print("wrote %s (%dx%d)" % (os.path.relpath(path, ROOT), img.width, img.height))


def write_ico_sizes(images, path):
    """Multi-resolution .ico with PNG-compressed entries, one image per size."""
    pngs = []
    for img in images:
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        pngs.append((img.width, buf.getvalue()))
    header = struct.pack("<HHH", 0, 1, len(pngs))
    offset = 6 + 16 * len(pngs)
    entries, data = b"", b""
    for s, png in pngs:
        dim = 0 if s >= 256 else s
        entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png), offset + len(data))
        data += png
    with open(path, "wb") as f:
        f.write(header + entries + data)
    print("wrote %s (%s)" % (os.path.relpath(path, ROOT), ", ".join(str(s) for s, _ in pngs)))


# ── Sources ──────────────────────────────────────────────────────────────────
textured = Image.open(TILE_PNG).convert("RGBA")
flat = centred(FLAT, RENDER_AT, RENDER_AT)
flat_small = centred(FLAT_SMALL, RENDER_AT, RENDER_AT)
print("rendered the flat tiles at %d; textured tile is %dpx" % (RENDER_AT, textured.width))

# ── Web and desktop ──────────────────────────────────────────────────────────
pub = os.path.join(ROOT, "public")
shutil.copyfile(FLAT_SMALL, os.path.join(pub, "favicon.svg"))
shutil.copyfile(FLAT, os.path.join(pub, "icon-192.svg"))
print("wrote public/favicon.svg, public/icon-192.svg")

T = lambda size: tile_at(size, flat, flat_small, textured)
save_img(T(192), os.path.join(pub, "icon-192.png"), palette=True)
save_img(T(512), os.path.join(pub, "icon-512.png"), palette=True)
save_img(T(1024), os.path.join(ROOT, "build", "icon.png"))
write_ico_sizes([T(s) for s in (16, 24, 32, 48, 64, 128, 256)], os.path.join(ROOT, "build", "icon.ico"))

# Full-bleed mustard square: iOS and maskable launchers cut their own shape,
# and a transparent corner would turn black. The bird stays inside the 80% circle.
big_bleed = bleed(textured, RENDER_AT, 0.74)
save_img(big_bleed.resize((180, 180), Image.LANCZOS), os.path.join(pub, "apple-touch-icon.png"), opaque=True, palette=True)
save_img(big_bleed.resize((512, 512), Image.LANCZOS), os.path.join(pub, "icon-maskable-512.png"), opaque=True, palette=True)

# ── Android ──────────────────────────────────────────────────────────────────
DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
# Adaptive foreground: 108dp, opaque mustard, so the launcher's own mask
# shape never shows the background layer. The launcher keeps the inner 66dp
# circle, so the tile is drawn smaller than on the maskable web icon.
foreground = bleed(textured, RENDER_AT, 0.56)
# Flat round icon for mdpi (48px), textured above it.
flat_round = centred(GLYPH, RENDER_AT, int(RENDER_AT * 0.74),
                     bg="rgb(%d,%d,%d)" % MUSTARD, round_bg=True)
circle = Image.new("L", (RENDER_AT, RENDER_AT), 0)
ImageDraw.Draw(circle).ellipse((0, 0, RENDER_AT - 1, RENDER_AT - 1), fill=255)
textured_round = big_bleed.copy()
textured_round.putalpha(circle)
for d, scale in DENSITIES.items():
    folder = os.path.join(RES, "mipmap-" + d)
    size = int(48 * scale)
    save_img(T(size), os.path.join(folder, "ic_launcher.png"))
    rnd = flat_round if size < TEXTURE_FROM else textured_round
    save_img(rnd.resize((size, size), Image.LANCZOS), os.path.join(folder, "ic_launcher_round.png"))
    fg = int(108 * scale)
    save_img(foreground.resize((fg, fg), Image.LANCZOS), os.path.join(folder, "ic_launcher_foreground.png"), opaque=True)

# Splash: ink with the textured tile centred, at every size the project ships.
for path in sorted(glob.glob(os.path.join(RES, "drawable*", "splash.png"))):
    w, h = Image.open(path).size
    box = int(min(w, h) * 0.36)
    splash = Image.new("RGBA", (w, h), INK)
    splash.alpha_composite(textured_at(textured, box), ((w - box) // 2, (h - box) // 2))
    save_img(splash, path, opaque=True)
