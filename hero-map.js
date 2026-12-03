(() => {
  const mapWidth = 1000;
  const mapHeight = 871;
  const fontWidth = 1.12;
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
    let rows = [];
    let animationFrame = 0;
    let startedAt = 0;

    function showMapLayer() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(mapLayer, 0, 0);
    }

    function transformMap(context) {
      const { ratio, scale, x, y } = view;
      context.setTransform(scale * ratio, 0, 0, scale * ratio, x * ratio, y * ratio);
    }

    function styleBoundary(context) {
      context.strokeStyle = '#7ccd8e';
      context.lineWidth = 1.25 / view.scale;
      context.lineJoin = 'round';
    }

    function refreshMapLayer() {
      if (!view) return;
      mapCtx.clearRect(0, 0, mapLayer.width, mapLayer.height);
      mapCtx.save();
      transformMap(mapCtx);

      mapCtx.fillStyle = 'rgba(124, 205, 142, 0.06)';
      mapCtx.fill(countryPath);
      if (details.complete && details.naturalWidth) {
        mapCtx.save();
        mapCtx.clip(countryPath);
        const height = mapHeight * 0.9;
        const width = height * details.naturalWidth / details.naturalHeight;
        mapCtx.drawImage(details, (mapWidth - width) / 2 - 56, (mapHeight - height) / 2, width, height);
        mapCtx.restore();
      }

      if (activeRegion) {
        mapCtx.globalCompositeOperation = 'destination-out';
        mapCtx.fillStyle = '#000';
        mapCtx.fill(activeRegion.path);
        mapCtx.globalCompositeOperation = 'source-over';
      }

      styleBoundary(mapCtx);
      for (const region of regions) {
        if (region !== activeRegion) mapCtx.stroke(region.path);
      }
      mapCtx.restore();
      if (!activeRegion) showMapLayer();
    }

    function buildRows(region) {
      const { left, right, top, bottom } = region.bounds;
      const height = (bottom - top) * view.scale;
      const baseRowCount = Math.max(7, Math.min(10, Math.round(height / 18)));
      const count = baseRowCount + 1;
      const rowHeight = height / count;
      const fontSize = Math.min(height / baseRowCount, 21) * 0.8649;
      const places = settlementsByRegion[region.id];
      const groups = Array.from({ length: count }, () => []);
      places.forEach(({ name, size }, index) => {
        const font = `900 ${fontSize * size}px "Arial Black", Arial, sans-serif`;
        ctx.font = font;
        groups[index % count].push({ name, font, width: ctx.measureText(name).width * fontWidth });
      });

      const staggeredGroups = groups.map((group, index) => {
        const shift = index % 2 * (1 + Math.floor(index / 2) % 3);
        const split = group.length - shift;
        return [...group.slice(split), ...group.slice(0, split)];
      });

      return Array.from({ length: count }, (_, index) => {
        const mapY = top + (index + 0.5) * (bottom - top) / count;
        let visibleLeft = left;
        while (visibleLeft < right && !ctx.isPointInPath(region.path, visibleLeft, mapY)) visibleLeft += 3;
        let visibleRight = right;
        while (visibleRight > visibleLeft && !ctx.isPointInPath(region.path, visibleRight, mapY)) visibleRight -= 3;
        let length = 0;
        // Each pass brings the previous track's group into this row.
        const track = Array.from({ length: count }, (_, pass) => staggeredGroups[(index + count - pass) % count]).flat();
        const labels = track.map((place) => {
          const label = { ...place, x: length };
          length += place.width + rowHeight * 0.52;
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
          speed: 20 + index % 4 * 3.5,
        };
      });
    }

    function drawNames(time) {
      if (!activeRegion || !view) return;
      showMapLayer();
      ctx.save();
      transformMap(ctx);
      ctx.clip(activeRegion.path);
      ctx.setTransform(view.ratio * fontWidth, 0, 0, view.ratio, 0, 0);
      ctx.fillStyle = '#0c8955';
      ctx.textBaseline = 'middle';

      const seconds = (time - startedAt) / 1000;
      for (const row of rows) {
        const shift = (row.phase + row.speed * seconds) % row.length;
        for (let start = row.left + shift - row.length; start < row.right; start += row.length) {
          for (const { name, font, width, x } of row.labels) {
            const labelX = start + x;
            if (labelX + width < row.left || labelX > row.right) continue;
            const visibleWidth = Math.min(row.visibleRight, labelX + width) - Math.max(row.visibleLeft, labelX);
            ctx.globalAlpha = Math.max(0, Math.min(1, visibleWidth / Math.min(width, 24)));
            ctx.font = font;
            ctx.fillText(name, labelX / fontWidth, row.y);
          }
        }
      }

      ctx.restore();
      ctx.save();
      transformMap(ctx);
      styleBoundary(ctx);
      ctx.stroke(activeRegion.path);
      ctx.restore();
      animationFrame = requestAnimationFrame(drawNames);
    }

    function activate(region) {
      if (region === activeRegion) return;
      cancelAnimationFrame(animationFrame);
      activeRegion = region;
      refreshMapLayer();
      if (!region) {
        delete canvas.dataset.region;
        return;
      }

      canvas.dataset.region = region.id;
      rows = buildRows(region);
      startedAt = performance.now();
      drawNames(startedAt);
    }

    function resize() {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) {
        activate(undefined);
        view = undefined;
        return;
      }

      const ratio = window.devicePixelRatio || 1;
      const padding = Math.min(width, height) * 0.035;
      const scale = Math.min((width - 2 * padding) / mapWidth, (height - 2 * padding) / mapHeight);
      view = { ratio, scale, x: (width - mapWidth * scale) / 2, y: (height - mapHeight * scale) / 2 };
      canvas.width = mapLayer.width = Math.round(width * ratio);
      canvas.height = mapLayer.height = Math.round(height * ratio);
      if (activeRegion) rows = buildRows(activeRegion);
      refreshMapLayer();
    }

    canvas.addEventListener('pointermove', (event) => {
      if (!canHover.matches || event.pointerType !== 'mouse' || !view) return;
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left - view.x) / view.scale;
      const y = (event.clientY - rect.top - view.y) / view.scale;
      activate(regions.find(({ path }) => ctx.isPointInPath(path, x, y)));
    });
    canvas.addEventListener('pointerleave', () => activate(undefined));
    canHover.addEventListener('change', () => activate(undefined));
    details.addEventListener('load', refreshMapLayer);
    new ResizeObserver(resize).observe(canvas);
  }

  document.querySelectorAll('.prototype-map').forEach(attachMap);

  const search = document.querySelector('#home input');
  document.querySelectorAll('#home button').forEach((button) => {
    button.addEventListener('click', () => {
      search.value = button.textContent.trim();
      search.focus();
    });
  });
})();
