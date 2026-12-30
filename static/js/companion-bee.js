/**
 * The wander bee: a second bee that leaves the title logo and takes a smooth random walk in the viewport, now and then
 * visiting the name of one of the two co-first authors. Visits alternate between them, starting with either at random,
 * so both names get the same number of visits. The bee is off by default; a switch at the top right of the page header
 * turns it on, which makes it rest on the logo for a moment and take off, and off again. Under reduced motion the
 * switch is hidden and the bee never flies.
 * @param {SVGSVGElement} logo The existing inline title artwork.
 * @param {HTMLElement[]} authors The co-first authors' name blocks, which trade places on screen.
 * @param {MediaQueryList} reducedMotion The page's shared motion preference.
 */
export function setupCompanionBee(logo, authors, reducedMotion) {
  const header = logo.closest(".hero")?.querySelector(".hero-body");
  if (authors.length < 2 || !header) return;

  const drawing = logo.querySelector(".hxl-bee");
  const perch = drawing.cloneNode(true);
  perch.setAttribute("class", "hxl-companion-perch");
  perch.setAttribute("transform", "translate(-18.52 -7) rotate(-18)");
  perch.style.display = "none";
  logo.append(perch);

  // Reuse the logo artwork, with a separate clip ID so both bees keep their stripes.
  const flyer = beeArtwork(logo, drawing, "hx-companion-body", "-24 -24 48 48");
  flyer.setAttribute("class", "hx-companion-bee");
  const bee = flyer.lastElementChild;
  document.body.append(flyer);

  const wings = bee.querySelector(".hxl-wings");
  const [hingeX, hingeY] = wings.dataset.hinge.split(" ").map(Number);
  const REST_MS = 900; // on the logo before take-off
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  let active = false;
  let frame = 0;
  let lastTime = 0;
  let elapsed = 0;
  let x = 0;
  let y = 0;
  let facing = 1;
  let bank = -18;
  let perchSize = 30;
  let vx = 0;
  let vy = 0;
  let nextVisitAt = 2500;
  let visitUntil = 0;
  let visiting = -1;
  let nextAuthor = Math.random() < 0.5 ? 0 : 1;
  let viewportW = document.documentElement.clientWidth;
  let viewportH = window.innerHeight;
  let authorSpots = [null, null];

  /** Cache viewport bounds and author hover targets outside rAF to prevent forced layout reflows. */
  function refreshLayout() {
    viewportW = document.documentElement.clientWidth;
    viewportH = window.innerHeight;
    authorSpots = authors.map((block) => {
      const name = block.getBoundingClientRect();
      if (name.top <= 48 || name.bottom >= viewportH - 48) return null;
      return { x: name.left + name.width / 2, y: name.top - 24 };
    });
  }

  /** Logo coordinates keep the resting bee attached to the lower-left honeycomb at every screen size. */
  function perchPosition() {
    const matrix = logo.getScreenCTM();
    if (!matrix) return { x: 32, y: 32, size: 30 };
    const point = new DOMPoint(-18.52, -7).matrixTransform(matrix);
    return { x: point.x, y: point.y, size: 48 * Math.hypot(matrix.a, matrix.b) };
  }

  function tick(time) {
    const dt = lastTime ? Math.min(time - lastTime, 50) : 0;
    lastTime = time;
    elapsed += dt;
    if (elapsed < REST_MS) {
      const position = perchPosition();
      x = position.x;
      y = position.y;
      perchSize = position.size;
      // Do not leave the companion behind if the reader scrolls away during its rest.
      if (y < 0 || y > viewportH) {
        elapsed = REST_MS;
        x = viewportW / 2;
        y = viewportH / 2;
      }
    }
    if (elapsed >= REST_MS) {
      if (perch.style.display !== "none") perch.style.display = "none";
      if (flyer.style.visibility !== "visible") flyer.style.visibility = "visible";
      const seconds = dt / 1000;
      // Correlated Brownian velocity: random kicks with damping keep the walk smooth and frame-rate independent.
      const keep = Math.exp(-seconds / 1.25);
      const noise = 90 * Math.sqrt(1 - keep * keep) * Math.sqrt(-2 * Math.log(Math.max(Number.EPSILON, Math.random())));
      const angle = 2 * Math.PI * Math.random();
      vx = vx * keep + noise * Math.cos(angle);
      vy = vy * keep + noise * Math.sin(angle);
      if (elapsed >= nextVisitAt) {
        nextVisitAt = elapsed + 12000 + Math.random() * 16000;
        const spot = authorSpots[nextAuthor];
        // A visit that cannot happen now keeps its author for the next chance, so the turns stay even.
        if (spot && Math.hypot(spot.x - x, spot.y - y) < 240) {
          visiting = nextAuthor;
          visitUntil = elapsed + 2200;
          nextAuthor = 1 - nextAuthor;
        }
      }
      if (elapsed < visitUntil && visiting >= 0) {
        const spot = authorSpots[visiting];
        if (spot) {
          const pull = 1 - Math.exp(-seconds * 2);
          vx += ((spot.x - x) * 1.5 - vx) * pull;
          vy += ((spot.y - y) * 1.5 - vy) * pull;
        } else visitUntil = 0;
      }
      const nextX = x + vx * seconds;
      const nextY = y + vy * seconds;
      if (nextX < 24) vx = Math.abs(vx);
      if (nextX > viewportW - 24) vx = -Math.abs(vx);
      if (nextY < 24) vy = Math.abs(vy);
      if (nextY > viewportH - 24) vy = -Math.abs(vy);
      const ease = 1 - Math.exp(-dt / 160);
      if (Math.abs(vx) > 8) facing += ((vx < 0 ? 1 : -1) - facing) * ease;
      const tilt = -Math.sign(facing) * clamp(vy * 0.12, -16, 16);
      bank += (tilt - bank) * ease;
      x = clamp(nextX, 24, viewportW - 24);
      y = clamp(nextY, 24, viewportH - 24);
      const lift = Math.min(1, (elapsed - REST_MS) / 700);
      const scale = (perchSize * (1 - lift) + 36 * lift) / 36;
      flyer.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) scale(${scale})`;
      // Mirror horizontally to face the flight; a small bank keeps the wings above the body.
      bee.setAttribute("transform", `rotate(${bank}) scale(${facing} 1)`);
      const flap = 0.65 + 0.35 * Math.cos(elapsed * Math.PI / 45);
      wings.setAttribute("transform", `translate(${hingeX} ${hingeY}) scale(1 ${flap}) translate(${-hingeX} ${-hingeY})`);
    }
    frame = requestAnimationFrame(tick);
  }

  /** Run the walk while the bee is out and motion is allowed; hidden tabs do no animation work. */
  function syncMotion() {
    cancelAnimationFrame(frame);
    lastTime = 0;
    if (!active || reducedMotion.matches) {
      elapsed = 0;
      vx = 0;
      vy = 0;
      nextVisitAt = 2500;
      visitUntil = 0;
      visiting = -1;
      perch.style.display = "none";
      flyer.style.visibility = "hidden";
      return;
    }
    if (document.hidden) return;
    refreshLayout();
    if (!elapsed) {
      perch.style.display = "";
      // A deep link or a quick scroll skips the perch when the logo is already out of view.
      const position = perchPosition();
      if (position.y < 0 || position.y > viewportH) {
        elapsed = REST_MS;
        x = viewportW / 2;
        y = viewportH / 2;
      }
    }
    frame = requestAnimationFrame(tick);
  }

  /* The switch: off by default, at the top right of the page header. Its bee faces the label. */
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "hx-wander-toggle";
  const label = document.createElement("span");
  const icon = beeArtwork(logo, drawing, "hx-wander-icon-body", "-13 -19 33 27");
  icon.lastElementChild.setAttribute("transform", "scale(-1 1)");
  toggle.append(icon, label);
  header.append(toggle);
  const render = () => {
    toggle.classList.toggle("is-on", active);
    toggle.setAttribute("aria-pressed", String(active));
    label.textContent = active ? "Turn off Wander Bee" : "Turn on Wander Bee";
  };
  toggle.addEventListener("click", () => {
    active = !active;
    render();
    syncMotion();
  });
  render();

  // Coordinates are viewport-relative: scrolling changes the scenery, never the bee's position.
  window.addEventListener("resize", () => {
    refreshLayout();
    x = clamp(x, 24, viewportW - 24);
    y = clamp(y, 24, viewportH - 24);
  });
  window.addEventListener("scroll", refreshLayout, { passive: true });
  reducedMotion.addEventListener("change", syncMotion);
  document.addEventListener("visibilitychange", syncMotion);
}

/** A standalone SVG of the logo's bee in its own frame, with its own clip ID so its stripes survive the copy. */
function beeArtwork(logo, drawing, clipId, viewBox) {
  const svg = document.createElementNS(logo.namespaceURI, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const clip = logo.querySelector("#hxl-body").cloneNode(true);
  clip.id = clipId;
  const defs = document.createElementNS(logo.namespaceURI, "defs");
  defs.append(clip);
  const bee = drawing.cloneNode(true);
  bee.removeAttribute("transform");
  bee.removeAttribute("class");
  bee.querySelector("[clip-path]").setAttribute("clip-path", `url(#${clipId})`);
  svg.append(defs, bee);
  return svg;
}
