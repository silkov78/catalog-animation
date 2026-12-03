(() => {
  const mapWidth = 1000;
  const mapHeight = 871;
  const fontWidth = 1.12;
  const hoverZoom = 0.10;
  const hoverDuration = 320;
  const variant = document.body.dataset.mapVariant;
  const canHover = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  const regions = Object.entries(belarusGeometry.regions).map(([id, outline]) => ({ id, path: new Path2D(outline) }));
  const countryPath = new Path2D();
  regions.forEach(({ path }) => countryPath.addPath(path));

  const details = new Image();
  details.src = 'assets/map-details.svg';

  function getRegionBounds(path, context) {
    context.clearRect(0, 0, mapWidth, mapHeight);
    context.fill(path);
    const { data } = context.getImageData(0, 0, mapWidth, mapHeight);
    let left = mapWidth;
    let right = 0;
    let top = mapHeight;
    let bottom = 0;

    for (let y = 0; y < mapHeight; y += 2) {
      for (let x = 0; x < mapWidth; x += 2) {
        if (data[(y * mapWidth + x) * 4 + 3] < 128) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }

    return { left, right, top, bottom };
  }

  const mask = document.createElement('canvas');
  mask.width = mapWidth;
  mask.height = mapHeight;
  const maskContext = mask.getContext('2d', { willReadFrequently: true });
  for (const region of regions) region.bounds = getRegionBounds(region.path, maskContext);

  function attachMap(canvas) {
    const ctx = canvas.getContext('2d');
    const mapLayer = document.createElement('canvas');
    const mapCtx = mapLayer.getContext('2d');
    if (!ctx || !mapCtx) return;

    let view;
    let activeRegion;
    let animationFrame;
    let lastFrameTime;
    const movingRegions = new Map();

    function showMapLayer() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(mapLayer, 0, 0);
    }

    function transformMap(context) {
      const { ratio, scale, x, y } = view;
      context.setTransform(scale * ratio, 0, 0, scale * ratio, x * ratio, y * ratio);
    }

    function zoomFor(progress) {
      return 1 + hoverZoom * smoothProgress(progress);
    }

    function smoothProgress(progress) {
      return progress * progress * (3 - 2 * progress);
    }

    function styleBoundary(context) {
      context.strokeStyle = '#7ccd8e';
      context.lineWidth = 1.25 / view.scale;
      context.lineJoin = 'round';
    }

    function drawMapDetails(context, path) {
      context.fillStyle = 'rgba(124, 205, 142, 0.06)';
      context.fill(path);
      if (details.complete && details.naturalWidth) {
        context.save();
        context.clip(path);
        const height = mapHeight * 0.9;
        const width = height * details.naturalWidth / details.naturalHeight;
        context.drawImage(details, (mapWidth - width) / 2 - 56, (mapHeight - height) / 2, width, height);
        context.restore();
      }
    }

    function refreshMapLayer() {
      if (!view) return;
      mapCtx.clearRect(0, 0, mapLayer.width, mapLayer.height);
      mapCtx.save();
      transformMap(mapCtx);
      drawMapDetails(mapCtx, countryPath);
      styleBoundary(mapCtx);
      for (const { path } of regions) mapCtx.stroke(path);
      mapCtx.restore();
      if (!movingRegions.size) showMapLayer();
    }

    function buildRows(region, layer) {
      const { left, right, top, bottom } = region.bounds;
      const height = (bottom - top) * view.scale;
      const baseRowCount = Math.max(7, Math.min(10, Math.round(height / 18)));
      const baseRowHeight = height / (baseRowCount + 1);
      const cityFontSize = Math.min(height / baseRowCount, 21) * 0.813;
      const villageFontSize = Math.min(9.5, view.scale * 23) * 1.056;
      const places = settlementsByRegion[region.id].filter(place => !layer || Boolean(place.isVillage) === (layer === 'villages'));
      let ascent = 0;
      let descent = 0;
      ctx.save();
      ctx.textBaseline = 'middle';
      const measuredPlaces = places.map(({ name, size, isVillage }) => {
        const fontSize = isVillage ? villageFontSize : cityFontSize * size;
        const font = `900 ${fontSize}px "Arial Black", Arial, sans-serif`;
        ctx.font = font;
        const metrics = ctx.measureText(name);
        ascent = Math.max(ascent, metrics.actualBoundingBoxAscent);
        descent = Math.max(descent, metrics.actualBoundingBoxDescent);
        return { name, font, width: metrics.width * fontWidth };
      });
      ctx.restore();

      const inkHeight = ascent + descent;
      const gap = Math.max(0, baseRowHeight - inkHeight);
      let rowSpacing = baseRowHeight - gap * (1 - 0.75 ** 3);
      let count = Math.max(baseRowCount + 1, 1 + Math.floor((height - inkHeight) / rowSpacing));
      if (variant === 'poster') {
        count = Math.max(12, Math.min(17, Math.round(height / Math.max(10, inkHeight + 1))));
        rowSpacing = height / count;
      }
      if (layer === 'cities') {
        count = 4;
        rowSpacing = height / 5;
      }
      const firstRowY = top + (height - (count - 1) * rowSpacing) / (2 * view.scale);
      const groups = Array.from({ length: count }, () => []);
      measuredPlaces.forEach((place, index) => groups[index % count].push(place));

      const staggeredGroups = groups.map((group, index) => {
        const shift = index % 2 * (1 + Math.floor(index / 2) % 3) % group.length;
        const split = group.length - shift;
        return [...group.slice(split), ...group.slice(0, split)];
      });

      return Array.from({ length: count }, (_, index) => {
        const mapY = firstRowY + index * rowSpacing / view.scale;
        let visibleLeft = left;
        while (visibleLeft < right && !ctx.isPointInPath(region.path, visibleLeft, mapY)) visibleLeft += 3;
        let visibleRight = right;
        while (visibleRight > visibleLeft && !ctx.isPointInPath(region.path, visibleRight, mapY)) visibleRight -= 3;
        let length = 0;
        // Each pass brings the previous track's group into this row.
        const track = Array.from({ length: count }, (_, pass) => staggeredGroups[(index + count - pass) % count]).flat();
        const labels = track.map((place) => {
          const label = { ...place, x: length };
          length += place.width + baseRowHeight * (variant === 'poster' ? 0.3 : 0.52);
          return label;
        });

        const stagger = (index * 37 % 97) / 97;
        const startX = visibleLeft + (visibleRight - visibleLeft) * stagger * 0.42;
        return {
          labels,
          length,
          left: view.x + left * view.scale,
          right: view.x + right * view.scale,
          visibleLeft: view.x + visibleLeft * view.scale,
          visibleRight: view.x + visibleRight * view.scale,
          y: view.y + mapY * view.scale,
          phase: ((startX - left) * view.scale + 4) % length,
          speed: (20 + index % 4 * 3.5) * 0.9,
        };
      });
    }

    function prepareMovement(region, movement) {
      if (variant === 'atlas') {
        movement.rows = buildRows(region, 'villages');
        movement.cityRows = buildRows(region, 'cities');
      } else {
        movement.rows = buildRows(region);
      }
    }

    function transformText() {
      const { x, y, scale } = view;
      ctx.transform(fontWidth / scale, 0, 0, 1 / scale, -x / scale, -y / scale);
      ctx.textBaseline = 'middle';
    }

    function drawNames(path, rows, seconds, opacity, { fill = '#0c8955', focus } = {}) {
      ctx.save();
      ctx.clip(path);
      transformText();
      ctx.fillStyle = focus ? makeSpotlight(focus) : fill;

      for (const row of rows) {
        const shift = (row.phase + row.speed * seconds) % row.length;
        for (let start = row.left + shift - row.length; start < row.right; start += row.length) {
          for (const { name, font, width, x } of row.labels) {
            const labelX = start + x;
            if (labelX + width < row.left || labelX > row.right) continue;
            const visibleWidth = Math.min(row.visibleRight, labelX + width) - Math.max(row.visibleLeft, labelX);
            ctx.globalAlpha = opacity * Math.max(0, Math.min(1, visibleWidth / Math.min(width, 24)));
            ctx.font = font;
            ctx.fillText(name, labelX / fontWidth, row.y);
          }
        }
      }

      ctx.restore();
    }

    function makeSpotlight({ x, y, radius }) {
      const mask = ctx.createRadialGradient(x, y, radius * 0.18, x, y, radius);
      mask.addColorStop(0, '#08734a');
      mask.addColorStop(0.55, '#08734acc');
      mask.addColorStop(1, '#08734a00');
      return mask;
    }

    function drawVariant(path, movement, elapsed, opacity, zoom) {
      const seconds = elapsed / 1000;
      if (variant === 'atlas') {
        drawNames(path, movement.rows, seconds * 1.28, opacity * 0.63, { fill: '#3a9d77' });
        drawNames(path, movement.cityRows, seconds * 0.65, opacity, { fill: '#104a35' });
      } else if (variant === 'spotlight') {
        const { centerX, centerY, pointer } = movement;
        const x = centerX + (pointer.x - centerX) / zoom;
        const y = centerY + (pointer.y - centerY) / zoom;
        const focus = { x: (view.x + x * view.scale) / fontWidth, y: view.y + y * view.scale, radius: 57 / zoom };
        drawNames(path, movement.rows, seconds, opacity, { focus });
      } else {
        drawNames(path, movement.rows, seconds, opacity);
      }
    }

    function drawMovingRegion(region, movement, time) {
      const { centerX, centerY, progress, startedAt } = movement;
      const zoom = zoomFor(progress);
      const opacity = smoothProgress(progress);
      const { path } = region;

      ctx.save();
      transformMap(ctx);
      ctx.translate(centerX, centerY);
      ctx.scale(zoom, zoom);
      ctx.translate(-centerX, -centerY);

      // Reveal the grid through the moving outline while covering neighboring details below it.
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      ctx.fill(path);
      ctx.globalCompositeOperation = 'source-over';
      if (variant === 'atlas') {
        ctx.save();
        ctx.shadowColor = `rgb(24 79 56 / ${opacity * 0.26})`;
        ctx.shadowBlur = 18 * view.ratio;
        ctx.shadowOffsetY = 4 * view.ratio;
        ctx.fillStyle = `rgb(236 250 242 / ${opacity * 0.86})`;
        ctx.fill(path);
        ctx.restore();
      }

      const detailOpacity = variant === 'spotlight' ? 0.38 : 0;
      const geography = 1 - opacity * (1 - detailOpacity);
      if (geography > 0) {
        ctx.globalAlpha = geography;
        drawMapDetails(ctx, path);
        ctx.globalAlpha = 1;
      }

      drawVariant(path, movement, time - startedAt, opacity, zoom);
      styleBoundary(ctx);
      ctx.stroke(path);
      ctx.restore();
    }

    function animate(time) {
      animationFrame = undefined;
      if (!view) return;

      const delta = Math.min(time - (lastFrameTime ?? time), 50) / hoverDuration;
      lastFrameTime = time;
      for (const [region, movement] of movingRegions) {
        const hovered = region === activeRegion;
        movement.progress = hovered ? Math.min(1, movement.progress + delta) : Math.max(0, movement.progress - delta);
        if (!hovered && movement.progress === 0) movingRegions.delete(region);
      }

      showMapLayer();
      if (!movingRegions.size) {
        lastFrameTime = undefined;
        return;
      }

      // Remove the flat outlines before painting the transitioning regions in front of the map.
      ctx.save();
      transformMap(ctx);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      styleBoundary(ctx);
      for (const { path } of movingRegions.keys()) {
        ctx.fill(path);
        ctx.stroke(path);
      }
      ctx.restore();

      for (const [region, movement] of movingRegions) {
        if (region !== activeRegion) drawMovingRegion(region, movement, time);
      }
      if (activeRegion) drawMovingRegion(activeRegion, movingRegions.get(activeRegion), time);
      animationFrame = requestAnimationFrame(animate);
    }

    function activate(region, pointer) {
      if (region === activeRegion) {
        if (region) movingRegions.get(region).pointer = pointer;
        return;
      }
      activeRegion = region;
      if (region) {
        canvas.dataset.region = region.id;
        if (!movingRegions.has(region)) {
          const { left, right, top, bottom } = region.bounds;
          const movement = {
            centerX: (left + right) / 2,
            centerY: (top + bottom) / 2,
            progress: 0,
            pointer,
            startedAt: performance.now(),
          };
          prepareMovement(region, movement);
          movingRegions.set(region, movement);
        } else {
          movingRegions.get(region).pointer = pointer;
        }
      } else {
        delete canvas.dataset.region;
      }

      animationFrame ??= requestAnimationFrame(animate);
    }

    function resize() {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) {
        cancelAnimationFrame(animationFrame);
        animationFrame = undefined;
        lastFrameTime = undefined;
        activeRegion = undefined;
        movingRegions.clear();
        delete canvas.dataset.region;
        view = undefined;
        return;
      }

      const ratio = window.devicePixelRatio || 1;
      const padding = Math.min(width, height) * 0.035;
      const scale = Math.min((width - 2 * padding) / mapWidth, (height - 2 * padding) / mapHeight);
      view = { ratio, scale, x: (width - mapWidth * scale) / 2, y: (height - mapHeight * scale) / 2 };
      canvas.width = mapLayer.width = Math.round(width * ratio);
      canvas.height = mapLayer.height = Math.round(height * ratio);
      for (const [region, movement] of movingRegions) prepareMovement(region, movement);
      refreshMapLayer();
    }

    canvas.addEventListener('pointermove', (event) => {
      if (!canHover.matches || event.pointerType !== 'mouse' || !view) return;
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left - view.x) / view.scale;
      const y = (event.clientY - rect.top - view.y) / view.scale;
      if (activeRegion) {
        const { progress, centerX, centerY } = movingRegions.get(activeRegion);
        const zoom = zoomFor(progress);
        const resizedX = centerX + (x - centerX) / zoom;
        const resizedY = centerY + (y - centerY) / zoom;
        if (ctx.isPointInPath(activeRegion.path, resizedX, resizedY)) {
          activate(activeRegion, { x, y });
          return;
        }
      }
      activate(regions.find(({ path }) => ctx.isPointInPath(path, x, y)), { x, y });
    });
    canvas.addEventListener('pointerleave', () => activate(undefined));
    canHover.addEventListener('change', () => {
      activate(undefined);
      movingRegions.clear();
      if (view) showMapLayer();
    });
    details.addEventListener('load', refreshMapLayer);
    new ResizeObserver(resize).observe(canvas);
  }

  document.querySelectorAll('.prototype-map').forEach(attachMap);
})();
