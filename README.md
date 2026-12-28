# Honeycomb-Surfels: Compact Hexagonal Primitives for Efficient Scene Rendering and Reconstruction

Source of the project page <https://honeycomb-surfels.github.io/> for the paper by Prakhar Kaushik\*, Soumava Paul\*
and Alan Yuille (Johns Hopkins University; \* equal contribution).

Hexels (Honeycomb-Surfels) are planar hexagonal surface elements that carry a first-order (linear) color field, so
fewer, larger primitives can represent locally planar regions with smoothly varying appearance. The site is a static
page in the style of Nerfies: plain HTML, CSS and JavaScript modules, with no build step.

## Pages

- `index.html`, the project page: demo videos, the abstract, the method, a primitive visualization, a novel-view
  comparison player with equal-memory, equal-primitive and native settings, the quantitative results, the Hexels
  variants, depth and normal renders, surface reconstruction, 2D image representation, the Hexel Edge app preview
  and the BibTeX entry.
- `theory.html`, "Why Hexels? The theory, animated": eight short animations, each beside its explanation and math.
- [Hexel Studio](https://honeycomb-surfels.github.io/studio/) fits a single image on the visitor's device.
  [HXM Viewer](https://honeycomb-surfels.github.io/studio/#viewer) opens saved 2D models and exports PNGs.
- `viewer.html`, "Explore Hexels in 3D": a WebGL2 viewer (`viewer/`) that renders trained Hexels live on the
  visitor's own GPU, and opens Hexels models from disk without uploading them.

The pages read their data from `static/data/` and load videos, meshes and viewer models from the media host set in
`static/js/config.js`. `stats/` holds the optional visitor counter of the page footer (see `stats/README.md`).

The Hexel Edge announcement links to the app preview at `#hexel-edge`. Its copy lives in `index.html`, styles in
`static/css/edge.css`, and the app icon/public DTU screenshot in `static/images/hexel-edge/`. The assets come from
the [Hexel Edge app](https://github.com/honeycomb-surfels/hexels/tree/main/hexel_edge); its MIT license is included
beside them. “Try it Out!” opens the build instructions; “Contribute” opens the repository's issues.

The footer map uses MapMyVisitors for visitor data and a complete local, unlabeled basemap in
`static/images/visitor-world-map.svg`. Its metadata records the Natural Earth India-view boundaries and the
custom dashed Tibet boundary. `static/js/visitor-map.js` places the artwork in the marker canvas's coordinate
system. Clicking the map opens the provider's visitor statistics page. The separate "Enlarge map" control opens
the same canvas in a local dialog, so the enlarged map retains the same borders and dots. The external provider
controls the map displayed on its own statistics page.

## Hexel Studio and HXM Viewer

Drop a JPEG, PNG or WebP into Studio. The example starts on an early frame so you can see the shapes.
Drag the divider, press play, or scrub the timeline. The two-second GIF shows the fit alone, once,
at up to 448 pixels on the longest side. PNG and HXM always contain the final result.
The browser composites transparency on white and scales images larger than 16 MP or 8192 pixels per edge.
The size readout compares the packed HXM to the original input, including any rescaling.

For each new image, the automatic count starts at `round(10000 × (width × height / 2048²)^0.75)`
using the output dimensions. This gives 1,250 Hexels at 512², 3,536 at 1024² and 10,000 at 2048².
Studio caps the count at 16,000 and reduces it where possible to fit 70% of the input bytes,
including the HXM header and padding. It keeps at least 64 Hexels unless the fitting grid is too small.
Changing mode keeps the current count for a direct comparison. The slider overrides the automatic
count and Reset restores the Detailed preset and automatic count. Small files and manual settings can grow.

**JPEG vs. Hexels** searches the browser's integer JPEG quality settings for a file close to the
actual HXM size. The byte counts can differ, particularly at the ends of the quality range. Both
decoders are compared to the same input at the output dimensions. The JPEG slider re-encodes the
image and repeats the scan. Save JPEG downloads the exact file used for that comparison.

The scan compares the input and JPEG alone. It looks for jumps along 8-pixel block boundaries,
axis-aligned steps on previously diagonal edges and regions with high RGB error. These are
candidate artifacts. Suggested crops are biased toward JPEG errors, so check the full-image
PSNR as well. Higher PSNR means lower mean squared RGB error. It cannot predict visual preference.
Use the thumbnail or arrow keys to examine other locations. For a source without prior JPEG
compression, try the built-in PNG chart with lines, curves and gradients.

The Web Worker in `studio/worker.js` uses an interactive CPU fit. It initializes staggered Hexels,
subdivides high-error regions, solves for color locally, and refines the geometry and appearance with
sampled RGB gradients. Fitting uses finite supports. Final rendering uses the decoded parameters, a
normalized top-ten blend and the reference tile conventions. The browser fit differs from the paper's
CUDA optimizer and is intended for exploration. The paper's training and quality results apply to the
[research implementation](https://github.com/honeycomb-surfels/hexels).

The [mixed-bit codec](https://github.com/honeycomb-surfels/hexels/blob/main/scripts/image_compression_precision.py)
uses `HXIMG004` with a 1024-byte header. Compact writes flat8 / balanced (102 bits per Hexel) and Detailed
writes dense15 / mixed14 (202 bits per Hexel). The image file is a standalone **.hxm**. It holds the final
parameters only. Open it in the viewer, drop it onto either tool, or use the repository's
`python -m scripts.decode_image input.hxm output.png` in the Hexels CUDA environment.
The viewer supports up to 100,000 primitives and checks dimensions, field data and tile counts.
Its optional offline download packages the same viewer and decoder as a single HTML file. Open that
file in a browser and select an HXM. Packaging reads the static assets from this site and includes no
user data. No build step, backend or third-party request is required by either tool.

Run `node --experimental-default-type=module --test studio/*.test.mjs` with Node 22 to check the codec,
image fitter, example, count limits and JPEG analysis. For end-to-end checks, serve the site below,
compare the photo and test chart, change JPEG quality, and verify that the saved JPEG matches the
displayed byte count. Reopen the HXM online and offline and compare the exported PNGs.

The example and its derived HXM use
[Wilfredor's CC0 honeybee photo](https://commons.wikimedia.org/wiki/File:Honeybee_on_a_yellow_composite_flower_in_the_Jardin_botanique_Roger-Van_den_Hende.jpg)
from Wikimedia Commons at 1280 pixels. The vendored GIF encoder is
[gifenc 1.0.3](https://github.com/mattdesl/gifenc) by Matt DesLauriers. See `studio/vendor/` for the
encoder, codec and renderer license notices.

## Preview locally

Serve the repository root over HTTP, since browsers refuse to load JavaScript modules and JSON from pages opened
from disk:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000/>. Python's server ignores HTTP byte-range requests, so videos cannot seek and the
comparison player's paused frames fall back to the first frame; any static file server that answers byte ranges
avoids that. On `localhost` the pages look for media in local folders (`MEDIA_BASE_URL_LOCAL` in
`static/js/config.js` and `local_mirror` in `static/data/viewer_scenes.json`); add `?media=<media host URL>` to the
address to preview with hosted media instead.

## License

The code in this repository is released under the [MIT License](LICENSE). The page design follows the
[Nerfies project page template](https://github.com/nerfies/nerfies.github.io) and, as the page footer states, is
licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
