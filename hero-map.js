(() => {
  const mapWidth = 1000;
  const mapHeight = 871;
  const fontWidth = 1.12;
  const villageColor = '#418d65';
  const atlasCityColor = '#104a35';
  const atlasVillageColor = '#3a9d77';
  const hoverDuration = 320;
  const variant = document.body.dataset.mapVariant;
  const introName = document.body.dataset.mapIntro;
  const introEffect = introName === 'living' ? livingPosterIntro : undefined;
  const posterFontScale = document.body.dataset.posterFonts === 'living-typographic' ? 1.1 : 1;
  const isContinuous = document.body.dataset.mapDisplay === 'continuous';
  const posterMotion = (introEffect || isContinuous) && matchMedia('(prefers-reduced-motion: no-preference)');
  const continuousFadeDuration = 900;
  const isAtlasSpotlight = variant === 'atlas-spotlight';
  const isSpotlight = variant === 'spotlight' || isAtlasSpotlight;
  const isAtlas = variant === 'atlas' || isAtlasSpotlight;
  const usesAtlasPalette = isAtlas || document.body.dataset.mapPalette === 'atlas';
  const hasVariedRowSpeeds = document.body.dataset.mapRowSpeeds === 'varied';
  const rowSpeedScales = hasVariedRowSpeeds ? [1.095, 1, 1.14, 1.045] : [1];
  const rowTempoScale = hasVariedRowSpeeds ? 0.8 : 1;
  const averageRowSpeedScale = rowSpeedScales.reduce((total, scale) => total + scale, 0) / rowSpeedScales.length;
  // Additional atlas names checked against the GeoNames gazetteer for Belarus (CC BY 4.0).
  // https://download.geonames.org/export/dump/BY.zip
  const atlasDistrictCenters = {
    BYBR: ['Каменец', 'Дрогичин', 'Иваново', 'Ляховичи', 'Ганцевичи', 'Столин', 'Жабинка', 'Малорита'],
    BYVI: ['Докшицы', 'Чашники', 'Миоры', 'Шарковщина', 'Верхнедвинск', 'Россоны', 'Шумилино', 'Сенно'],
    BYHO: ['Брагин', 'Буда-Кошелёво', 'Ветка', 'Ельск', 'Лельчицы', 'Лоев', 'Наровля', 'Петриков'],
    BYHR: ['Дятлово', 'Ивье', 'Кореличи', 'Свислочь', 'Щучин', 'Зельва', 'Островец', 'Большая Берестовица'],
    BYMI: [
      'Воложин', 'Клецк', 'Копыль', 'Крупки', 'Логойск', 'Любань', 'Мядель', 'Несвиж',
      'Березино', 'Смолевичи', 'Старые Дороги', 'Столбцы', 'Узда', 'Червень',
    ],
    BYMA: ['Белыничи', 'Глуск', 'Дрибин', 'Кировск', 'Климовичи', 'Кличев', 'Мстиславль', 'Славгород'],
  };
  const spotlightRadius = 84;
  const canHover = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  const regions = Object.entries(belarusGeometry.regions).map(([id, outline]) => ({ id, path: new Path2D(outline) }));
  const atlasVillageReference = regions.find(({ id }) => id === 'BYBR');
  const posterReferences = regions.filter(({ id }) => id === 'BYMA' || id === 'BYVI');
  const countryPath = new Path2D();
  regions.forEach(({ path }) => countryPath.addPath(path));

  const details = isContinuous ? undefined : new Image();
  if (details) details.src = 'assets/map-details.svg';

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
    let posterTypography;
    let atlasVillageDensity;
    let activeRegion;
    let animationFrame;
    let lastFrameTime;
    let posterScene;
    let posterStartedAt;
    let posterVisible = false;
    let introComplete = !introEffect || !posterMotion.matches;
    const movingRegions = new Map();
    const revealedRegions = new Set();

    function showMapLayer() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(mapLayer, 0, 0);
    }

    function transformMap(context) {
      const { ratio, scale, x, y } = view;
      context.setTransform(scale * ratio, 0, 0, scale * ratio, x * ratio, y * ratio);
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
      if (details?.complete && details.naturalWidth) {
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
      if (!isContinuous) drawMapDetails(mapCtx, countryPath);
      styleBoundary(mapCtx);
      for (const { path } of regions) mapCtx.stroke(path);
      mapCtx.restore();
      if (!isContinuous && !movingRegions.size && introComplete) showMapLayer();
    }

    function baseTypography(height) {
      const baseRowCount = Math.max(7, Math.min(10, Math.round(height / 18)));
      const baseRowHeight = height / (baseRowCount + 1);
      const cityFontSize = Math.min(height / baseRowCount, 21) * 0.813;
      return { baseRowHeight, cityFontSize };
    }

    function measureLabels(places, cityFontSize, sizeScale = 1) {
      const villageFontSize = Math.min(9.5, view.scale * 23) * 1.056;
      let ascent = 0;
      let descent = 0;
      ctx.save();
      ctx.textBaseline = 'middle';
      const labels = places.map(({ name, isRegionalCenter, isVillage }) => {
        const cityScale = isRegionalCenter ? 0.90 : 0.80;
        const fontSize = (isVillage ? villageFontSize : cityFontSize * cityScale) * sizeScale;
        const font = `900 ${fontSize}px "Arial Black", Arial, sans-serif`;
        ctx.font = font;
        const metrics = ctx.measureText(name);
        ascent = Math.max(ascent, metrics.actualBoundingBoxAscent);
        descent = Math.max(descent, metrics.actualBoundingBoxDescent);
        return { name, font, width: metrics.width * fontWidth, isVillage };
      });
      ctx.restore();
      return { labels, inkHeight: ascent + descent };
    }

    function getPosterTypography() {
      const [first, second] = posterReferences.map(({ id, bounds }) => {
        const height = (bounds.bottom - bounds.top) * view.scale;
        const { baseRowHeight, cityFontSize } = baseTypography(height);
        const { inkHeight } = measureLabels(settlementsByRegion[id], cityFontSize);
        const count = Math.max(12, Math.min(17, Math.round(height / Math.max(10, inkHeight + 1))));
        const metrics = { baseRowHeight, cityFontSize, rowSpacing: height / count };
        if (isAtlas) {
          const villages = settlementsByRegion[id].filter(({ isVillage }) => isVillage);
          const { inkHeight: villageInkHeight } = measureLabels(villages, cityFontSize);
          const gap = Math.max(0, baseRowHeight - villageInkHeight);
          const villageSpacing = baseRowHeight - gap * (1 - 0.75 ** 3);
          metrics.atlasVillageSpacing = Math.max(villageInkHeight + 1, villageSpacing * 0.84);
          const cityCount = settlementsByRegion[id].length - villages.length;
          metrics.atlasCitySpacing = height / (cityCount + 1);
        }
        return metrics;
      });
      const typography = {};
      for (const key of Object.keys(first)) typography[key] = (first[key] + second[key]) / 2;
      return typography;
    }

    function buildTracks(region, layer, pointer) {
      const { left, right, top, bottom } = region.bounds;
      const height = (bottom - top) * view.scale;
      const { baseRowHeight, cityFontSize, atlasCitySpacing, atlasVillageSpacing } = posterTypography;
      let rowSpacing = posterTypography.rowSpacing;
      let places = settlementsByRegion[region.id];
      if (layer) {
        places = places.filter(place => Boolean(place.isVillage) === (layer === 'villages'));
        rowSpacing = layer === 'cities' ? atlasCitySpacing : atlasVillageSpacing;
      }
      const cityLayer = layer === 'cities';
      const extraVillages = layer === 'villages' ? atlasVillagesByRegion[region.id] : undefined;
      if (cityLayer) {
        const districtCenters = atlasDistrictCenters[region.id].map(name => ({ name }));
        places = places.concat(districtCenters);
      } else if (extraVillages) {
        places = places.concat(extraVillages);
      }
      const fontScale = cityLayer ? posterFontScale * 0.8925 * 1.07 : posterFontScale;
      const { labels: measuredPlaces } = measureLabels(places, cityFontSize, fontScale);
      const edgeRows = layer === 'villages' ? 1 : 0;
      const rowsThatFit = height / rowSpacing;
      const count = Math.max(1, cityLayer ? Math.round(rowsThatFit) : Math.floor(rowsThatFit + 1e-8) + edgeRows);
      const firstRowY = top + (height - (count - 1) * rowSpacing) / (2 * view.scale);
      const rows = Array.from({ length: count }, (_, index) => {
        const mapY = firstRowY + index * rowSpacing / view.scale;
        let leftEdge = left;
        while (leftEdge < right && !ctx.isPointInPath(region.path, leftEdge, mapY)) leftEdge += 3;
        let rightEdge = right;
        while (rightEdge > leftEdge && !ctx.isPointInPath(region.path, rightEdge, mapY)) rightEdge -= 3;
        if (rightEdge <= leftEdge) return null;

        const visibleLeft = view.x + leftEdge * view.scale;
        const visibleRight = view.x + rightEdge * view.scale;
        return { visibleLeft, visibleRight, y: view.y + mapY * view.scale };
      }).filter(Boolean);

      const target = pointer ?? { x: (left + right) / 2, y: (top + bottom) / 2 };
      const cityMinGap = baseRowHeight * 0.22;
      const cityEdgeSpeed = region.id === 'BYMI' ? 1.65 : 2;
      // Minsk's single loop already staggers its city labels across neighboring rows.
      if (cityLayer && region.id !== 'BYMI' && rows.length > 1) {
        const firstRows = rows.filter((_, index) => index % 2 === 0);
        const secondRows = rows.filter((_, index) => index % 2 !== 0).reverse();
        const firstTowns = measuredPlaces.filter((_, index) => index % 2 === 0);
        const secondTowns = measuredPlaces.filter((_, index) => index % 2 !== 0);
        const anchor = region.id === 'BYHR' ? 0.22 : 0.76;
        const staggeredTarget = { x: left + (right - left) * anchor, y: target.y + rowSpacing / view.scale };
        return [
          makeTrack(firstRows, firstTowns, cityMinGap, 16, { target, edgeSpeed: cityEdgeSpeed }),
          makeTrack(secondRows, secondTowns, cityMinGap, 20, { target: staggeredTarget, edgeSpeed: cityEdgeSpeed }),
        ];
      }

      const towns = measuredPlaces.filter(label => !label.isVillage);
      const villages = measuredPlaces.filter(label => label.isVillage);
      const villagesPerTown = villages.length / towns.length;
      const ordered = towns.length
        ? towns.flatMap((town, index) => [
          town,
          ...villages.slice(Math.round(index * villagesPerTown), Math.round((index + 1) * villagesPerTown)),
        ])
        : villages;
      const villageDensity = layer === 'villages' && region !== atlasVillageReference ? atlasVillageDensity : undefined;
      const villageMinGap = villageDensity ? 0.12 : 0.2;
      const minGap = cityLayer ? cityMinGap : baseRowHeight * (layer === 'villages' ? villageMinGap : 0.3);
      return [makeTrack(rows, ordered, minGap, cityLayer ? 18 : 22.725, {
        target: towns.length ? target : undefined,
        edgeSpeed: cityLayer ? cityEdgeSpeed : 1,
        density: villageDensity,
      })];
    }

    function makeTrack(rowPositions, ordered, minGap, speed, { target, edgeSpeed = 1, density = 1 } = {}) {
      const edgePadding = Math.max(...ordered.map(label => label.width)) / 2 + 2;
      const travelPadding = edgePadding / edgeSpeed;
      let routeLength = 0;
      const rows = rowPositions.map((row, index) => {
        // Scales of at least one preserve the spacing between labels in every row.
        const speedScale = rowSpeedScales[index % rowSpeedScales.length];
        const start = routeLength;
        routeLength += (row.visibleRight - row.visibleLeft + 2 * travelPadding) / speedScale;
        return { ...row, start, end: routeLength, speedScale };
      });

      const inkWidth = ordered.reduce((total, label) => total + label.width, 0);
      // Text coverage over a full loop depends on total label width relative to the loop length.
      const length = Math.max(routeLength, inkWidth + minGap * ordered.length, inkWidth / density);
      const gap = (length - inkWidth) / ordered.length;
      let offset = 0;
      const labels = ordered.map(label => {
        const position = offset + label.width / 2;
        offset += label.width + gap;
        return { ...label, position };
      });

      let phase = length * 0.37;
      if (target && rows.length) {
        const { width, position } = labels[0];
        phase = regionalCenterPhase(rows, target, width, travelPadding) - position;
      }
      return { rows, labels, length, phase, edgePadding, travelPadding, speed: speed * rowTempoScale / averageRowSpeedScale, density: inkWidth / length };
    }

    function regionalCenterPhase(rows, target, width, travelPadding) {
      const targetX = view.x + target.x * view.scale;
      const targetY = view.y + target.y * view.scale;
      const halfWidth = width / 2;
      let best;

      for (const row of rows) {
        const min = row.visibleLeft + halfWidth;
        const max = row.visibleRight - halfWidth;
        const x = min <= max ? Math.max(min, Math.min(targetX, max)) : (min + max) / 2;
        const clippedWidth = Math.max(0, min - max);
        const distance = Math.hypot(x - targetX, row.y - targetY) + clippedWidth * 2;
        if (!best || distance < best.distance) best = { row, x, distance };
      }
      return best.row.start + (best.x - best.row.visibleLeft + travelPadding) / best.row.speedScale;
    }

    function prepareMovement(region, movement) {
      if (isAtlas) {
        [movement.track] = buildTracks(region, 'villages');
        movement.cityTracks = buildTracks(region, 'cities');
      } else {
        [movement.track] = buildTracks(region, undefined, movement.pointer);
      }
    }

    function transformText() {
      const { x, y, scale } = view;
      ctx.transform(fontWidth / scale, 0, 0, 1 / scale, -x / scale, -y / scale);
      ctx.textBaseline = 'middle';
    }

    function drawNames(path, track, seconds, opacity, focus) {
      if (opacity <= 0) return;
      ctx.save();
      ctx.clip(path);
      transformText();
      const cityColor = usesAtlasPalette ? atlasCityColor : focus ? '#08734a' : '#0c8955';
      const ruralColor = usesAtlasPalette ? atlasVillageColor : villageColor;
      const villageOpacity = usesAtlasPalette ? 0.63 : 1;
      const cityFill = focus ? makeSpotlight(focus, cityColor) : cityColor;
      const villageFill = focus ? makeSpotlight(focus, ruralColor) : ruralColor;

      const { rows, labels, length, phase, edgePadding, travelPadding, speed } = track;
      const travel = (phase + speed * seconds) % length;
      for (const label of labels) {
        // Each label has one position on the loop. The padding lets it leave one row
        // completely before it enters the next one.
        const position = (label.position + travel + length) % length;
        const row = rows.find(row => position < row.end);
        if (!row) continue;
        let center = row.visibleLeft + (position - row.start) * row.speedScale - travelPadding;
        if (travelPadding < edgePadding) {
          // Speed up smoothly outside the row. At each end the entire word is offscreen.
          const edge = Math.max(row.visibleLeft, Math.min(center, row.visibleRight));
          const outside = (center - edge) / travelPadding;
          center += Math.sign(outside) * outside ** 2 * (edgePadding - travelPadding);
        }
        const x = center - label.width / 2;
        const visibleWidth = Math.min(row.visibleRight, x + label.width) - Math.max(row.visibleLeft, x);
        if (visibleWidth <= 0) continue;

        const edgeOpacity = Math.min(1, visibleWidth / Math.min(label.width, 24));
        ctx.globalAlpha = opacity * edgeOpacity * (label.isVillage ? villageOpacity : 1);
        ctx.font = label.font;
        ctx.fillStyle = label.isVillage ? villageFill : cityFill;
        ctx.fillText(label.name, x / fontWidth, row.y);
      }

      ctx.restore();
    }

    function createPosterScene() {
      const posterRegions = regions.map((region) => {
        const movement = {};
        prepareMovement(region, movement);
        return { path: region.path, movement };
      });

      function base(opacity) {
        if (opacity <= 0) return;
        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.drawImage(mapLayer, 0, 0);
        ctx.restore();
      }

      function words(seconds, opacity) {
        if (opacity <= 0) return;
        ctx.save();
        transformMap(ctx);
        for (const { path, movement } of posterRegions) {
          drawVariant(path, movement, seconds * 1000, opacity);
        }
        ctx.restore();
      }

      return { base, words };
    }

    function playIntro(time) {
      if (!posterVisible) return;
      posterStartedAt ??= time;
      const elapsed = time - posterStartedAt;
      if (elapsed >= introEffect.duration) {
        introComplete = true;
        showMapLayer();
        return;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      introEffect.draw(posterScene, elapsed);
      animationFrame = requestAnimationFrame(animate);
    }

    function drawContinuousPoster(elapsed) {
      const moving = posterMotion.matches;
      const opacity = moving ? smoothProgress(Math.min(1, elapsed / continuousFadeDuration)) : 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      posterScene.words(moving ? elapsed / 930 : 0, opacity);
      posterScene.base(opacity);
    }

    function playContinuousPoster(time) {
      if (!posterVisible || !posterMotion.matches) return;
      posterStartedAt ??= time;
      drawContinuousPoster(time - posterStartedAt);
      animationFrame = requestAnimationFrame(animate);
    }

    function makeSpotlight({ x, y, radius }, color) {
      const mask = ctx.createRadialGradient(x, y, radius * 0.18, x, y, radius);
      mask.addColorStop(0, color);
      mask.addColorStop(0.55, color + 'cc');
      mask.addColorStop(1, color + '00');
      return mask;
    }

    function drawVariant(path, movement, elapsed, opacity) {
      const seconds = elapsed / 1000;
      let focus;
      if (isSpotlight && movement.pointer) {
        const { x, y } = movement.pointer;
        focus = { x: (view.x + x * view.scale) / fontWidth, y: view.y + y * view.scale, radius: spotlightRadius };
      }
      if (isAtlas) {
        drawNames(path, movement.track, seconds * 1.28, opacity, focus);
        for (const track of movement.cityTracks) {
          drawNames(path, track, seconds * 0.65, opacity, focus);
        }
      } else {
        drawNames(path, movement.track, seconds, opacity, focus);
      }
    }

    function drawMovingRegion(region, movement, time) {
      const { progress, lift, startedAt } = movement;
      const opacity = smoothProgress(progress);
      const { path } = region;

      ctx.save();
      transformMap(ctx);

      // Reveal the grid through the selected region as its details fade out.
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      ctx.fill(path);
      ctx.globalCompositeOperation = 'source-over';
      if (isAtlas && !isSpotlight) {
        ctx.save();
        ctx.shadowColor = `rgb(24 79 56 / ${opacity * 0.26})`;
        ctx.shadowBlur = 18 * view.ratio;
        ctx.shadowOffsetY = 4 * view.ratio;
        ctx.fillStyle = `rgb(236 250 242 / ${opacity * 0.86})`;
        ctx.fill(path);
        ctx.restore();
      }

      const detailOpacity = isSpotlight ? 0.38 : 0;
      const geography = 1 - smoothProgress(lift) * (1 - detailOpacity);
      if (geography > 0) {
        ctx.globalAlpha = geography;
        drawMapDetails(ctx, path);
        ctx.globalAlpha = 1;
      }

      drawVariant(path, movement, time - startedAt, opacity);
      styleBoundary(ctx);
      ctx.stroke(path);
      ctx.restore();
    }

    function animate(time) {
      animationFrame = undefined;
      if (!view) return;
      if (isContinuous) {
        playContinuousPoster(time);
        return;
      }
      if (!introComplete) {
        playIntro(time);
        return;
      }

      const delta = Math.min(time - (lastFrameTime ?? time), 50) / hoverDuration;
      lastFrameTime = time;
      for (const [region, movement] of movingRegions) {
        const revealed = revealedRegions.has(region);
        const hovered = region === activeRegion;
        movement.progress = revealed ? Math.min(1, movement.progress + delta) : Math.max(0, movement.progress - delta);
        movement.lift = hovered ? Math.min(1, movement.lift + delta) : Math.max(0, movement.lift - delta);
        if (!revealed && movement.progress === 0) movingRegions.delete(region);
      }

      showMapLayer();
      if (!movingRegions.size) {
        lastFrameTime = undefined;
        return;
      }

      // Redraw the selected outlines above their transitioning contents.
      ctx.save();
      transformMap(ctx);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      styleBoundary(ctx);
      for (const [{ path }, movement] of movingRegions) {
        if (movement.lift) {
          ctx.fill(path);
          ctx.stroke(path);
        }
      }
      ctx.restore();

      if (isSpotlight) {
        ctx.save();
        transformMap(ctx);
        for (const [{ path }, movement] of movingRegions) {
          if (!movement.lift) drawVariant(path, movement, time - movement.startedAt, smoothProgress(movement.progress));
        }
        ctx.restore();
      }

      for (const [region, movement] of movingRegions) {
        if (region !== activeRegion && movement.lift) drawMovingRegion(region, movement, time);
      }
      const foreground = movingRegions.get(activeRegion);
      if (foreground?.lift) drawMovingRegion(activeRegion, foreground, time);
      animationFrame = requestAnimationFrame(animate);
    }

    function revealSpotlight(pointer) {
      const { x, y } = pointer;
      const radius = spotlightRadius / view.scale;
      ctx.save();
      ctx.lineWidth = radius * 2;
      ctx.lineJoin = 'round';
      for (const region of regions) {
        const { left, right, top, bottom } = region.bounds;
        const dx = Math.max(left - x, x - right, 0);
        const dy = Math.max(top - y, y - bottom, 0);
        if (Math.hypot(dx, dy) > radius) continue;
        if (ctx.isPointInPath(region.path, x, y) || ctx.isPointInStroke(region.path, x, y)) revealedRegions.add(region);
      }
      ctx.restore();
    }

    function activate(region, pointer) {
      if (!isSpotlight && region === activeRegion) return;
      if (region) introComplete = true;
      activeRegion = region;
      revealedRegions.clear();
      if (region) {
        canvas.dataset.region = region.id;
        revealedRegions.add(region);
      } else {
        delete canvas.dataset.region;
      }
      if (isSpotlight && pointer) revealSpotlight(pointer);

      for (const revealed of revealedRegions) {
        if (movingRegions.has(revealed)) continue;
        const movement = {
          progress: 0,
          lift: 0,
          pointer,
          startedAt: performance.now(),
        };
        prepareMovement(revealed, movement);
        movingRegions.set(revealed, movement);
      }

      if (isSpotlight && pointer) {
        for (const movement of movingRegions.values()) movement.pointer = pointer;
      }
      if (movingRegions.size) animationFrame ??= requestAnimationFrame(animate);
    }

    function resize() {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) {
        cancelAnimationFrame(animationFrame);
        animationFrame = undefined;
        lastFrameTime = undefined;
        activeRegion = undefined;
        movingRegions.clear();
        revealedRegions.clear();
        delete canvas.dataset.region;
        view = undefined;
        return;
      }

      const ratio = window.devicePixelRatio || 1;
      const padding = Math.min(width, height) * 0.035;
      const scale = Math.min((width - 2 * padding) / mapWidth, (height - 2 * padding) / mapHeight);
      view = { ratio, scale, x: (width - mapWidth * scale) / 2, y: (height - mapHeight * scale) / 2 };
      posterTypography = getPosterTypography();
      if (isAtlas) {
        const [referenceTrack] = buildTracks(atlasVillageReference, 'villages');
        atlasVillageDensity = referenceTrack.density;
      }
      canvas.width = mapLayer.width = Math.round(width * ratio);
      canvas.height = mapLayer.height = Math.round(height * ratio);
      for (const [region, movement] of movingRegions) prepareMovement(region, movement);
      refreshMapLayer();
      if (isContinuous || !introComplete) {
        posterScene = createPosterScene();
        const now = performance.now();
        const elapsed = now - (posterStartedAt ?? now);
        if (isContinuous) drawContinuousPoster(elapsed);
        else introEffect.draw(posterScene, Math.min(elapsed, introEffect.duration));
        if (posterVisible && posterMotion.matches) animationFrame ??= requestAnimationFrame(animate);
      }
    }

    canvas.addEventListener('pointermove', (event) => {
      if (isContinuous || !canHover.matches || event.pointerType !== 'mouse' || !view) return;
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left - view.x) / view.scale;
      const y = (event.clientY - rect.top - view.y) / view.scale;
      activate(regions.find(({ path }) => ctx.isPointInPath(path, x, y)), { x, y });
    });
    canvas.addEventListener('pointerleave', () => activate(undefined));
    canHover.addEventListener('change', () => {
      if (isContinuous) return;
      activate(undefined);
      movingRegions.clear();
      if (view) showMapLayer();
    });
    details?.addEventListener('load', refreshMapLayer);
    new ResizeObserver(resize).observe(canvas);
    if (posterMotion) {
      new IntersectionObserver(([entry]) => {
        posterVisible = entry.isIntersecting;
        if (posterScene && posterVisible && posterMotion.matches && (isContinuous || !introComplete)) {
          animationFrame ??= requestAnimationFrame(animate);
        }
      }).observe(canvas);
      posterMotion.addEventListener('change', () => {
        if (isContinuous && posterScene) {
          if (posterMotion.matches && posterVisible) animationFrame ??= requestAnimationFrame(animate);
          else if (!posterMotion.matches) drawContinuousPoster(0);
        } else if (!posterMotion.matches && !introComplete) {
          introComplete = true;
          if (view) showMapLayer();
        }
      });
    }
  }

  document.querySelectorAll('.prototype-map').forEach(attachMap);
})();
