import * as THREE from 'three';
import { WEATHER_THEMES } from '../physics/Scenarios.js';

/**
 * Full-Scale 1:1 London Heathrow Airport (EGLL) Environment!
 * Coordinate System (Heading 270° West = -Z):
 *   -Z = West  (Terminal 5, M25, Queen Mother & Wraysbury Reservoirs)
 *   +Z = East  (Myrtle Avenue / Hounslow suburban approach, Hatton Cross, Central London)
 *   +X = North (Bath Road hotels, Northern Perimeter)
 *   -X = South (Central Terminal Area T2/T3, Iconic 87m ATC Tower, Parallel Runway 27L/09R, Terminal 4)
 *
 * Authentic EGLL Geometry:
 *   - Active Northern Runway 27R / 09L : 3,902 m × 50 m (z = 0 .. -3902 m, x = 0)
 *   - Parallel Southern Runway 27L / 09R : 3,660 m × 50 m (z = -240 .. -3900 m, x = -1415 m)
 *   - Iconic 87 m Heathrow Control Tower (2007 slanted glass cab + fluted white mast + guy struts)
 *   - Terminal 5 (T5A wavy single-span arched roof + T5B & T5C satellites)
 *   - Terminal 2 (Queen's Terminal wave roof + T2B), Terminal 3 piers, Terminal 4 south concourse
 *   - British Airways Engineering Hangars + Concorde G-BOAB static display
 *   - Parallel Taxiways Alpha/Bravo + 30° High-Speed Rapid Exit Taxiways (RETs) + Parked Airliners
 *   - LIVE 4-Light PAPI (27R), Calvert / ALSF-2 900 m Approach Lights + Sequential Rabbit Strobes
 *   - West London / Myrtle Avenue approach houses, M25 motorway & shimmering western reservoirs!
 */

export const EGLL_RWY_LEN = 3902;   // Real Heathrow RWY 27R/09L length (m)
export const EGLL_RWY_WIDTH = 50;   // Real Heathrow RWY 27R/09L width (m)

export class AirportWorld {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.time = 0;
    this.nightFactor = 0.5;

    this.papiLights = [];       // 4 dynamic PAPI lamp meshes on 27R
    this.rabbitStrobes = [];    // Sequential flashing approach strobes on 27R
    this.towerBeacon = null;    // Flashing red obstacle beacon atop 87 m ATC Tower
    this.smokeParticles = [];
    this.maxSmokeParticles = 45;
    this.cloudGroup = new THREE.Group();
    this.cloudClusters = [];
    this.managedTextures = [];
    this.parkedAirlinersGroup = null;
    this.housesInst = null;
    this.treesInst = null;
    this.fullHouseCount = 0;
    this.fullTreeCount = 0;
    this.skylineGroup = null;
    this.swellsGroup = null;
    this.iblEnabled = true;
    this.currentWeatherKey = 'sunset';
    this.currentAirportId = 'egll';
    this.currentSurface = 'dry';
    this.activeRunwayMesh = null;
    this.activeRunwayMat = null;
    this.activeShoulderMesh = null;
    this.rwy27LGroup = new THREE.Group();
    this.reservoirsGroup = new THREE.Group();
    this.airportGroups = {};
    this.endBarMesh = null;
    this.runwayTexturesCache = new Map();

    this._setupSkyAndLights();
    this._buildTerrainAndRunways();
    this._buildHeathrowTerminalsAndTower();
    this._buildParkedAirliners();
    this._buildWestLondonSurroundings();
    this._buildRunwayLighting();
    this._buildExtraAirportEnvironments();
    this._buildClouds();
    this._initSmokePool();
  }

  _setupSkyAndLights() {
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();
    this.envRT = null;

    // Atmospheric Gradient Sky Dome (depthTest=false & renderOrder=-1000 so it never clips at low draw distance or fights depth!)
    const skyGeo = new THREE.SphereGeometry(1200, 28, 18);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uTopColor:     { value: new THREE.Color(0x1b3058) },
        uHorizonColor: { value: new THREE.Color(0xf0a068) },
        uBottomColor:  { value: new THREE.Color(0x3b3a4a) },
        uSunDir:       { value: new THREE.Vector3(-0.3, 0.1, -0.9).normalize() },
        uSunColor:     { value: new THREE.Color(0xffc68a) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = position;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uBottomColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying vec3 vWorldPos;
        void main() {
          vec3 dir = normalize(vWorldPos);
          float h = dir.y;
          vec3 col = h >= 0.0
            ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.52))
            : mix(uHorizonColor, uBottomColor, pow(clamp(-h * 3.0, 0.0, 1.0), 0.7));
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          col += uSunColor * pow(sunDot, 22.0) * 0.42;
          col += uSunColor * smoothstep(0.9985, 0.9996, sunDot) * 2.2;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.renderOrder = -1000;
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);

    this.scene.fog = new THREE.FogExp2(0xd8a17d, 0.00010);

    // Directional Sun Light with acne-free crisp shadows following the aircraft
    this.sunLight = new THREE.DirectionalLight(0xffc68a, 2.6);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 15;
    this.sunLight.shadow.camera.far = 260;
    const d = 38;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00012;
    this.sunLight.shadow.normalBias = 0.08;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(0x9ec5ff, 0.72);
    this.fillLight.position.set(80, 50, 90);
    this.scene.add(this.fillLight);

    this.hemiLight = new THREE.HemisphereLight(0x9fc4f5, 0x665850, 1.25);
    this.scene.add(this.hemiLight);
  }

  _rebuildEnvironmentIBL(theme, sunDir) {
    if (this.envRT) this.envRT.dispose();
    const envScene = new THREE.Scene();
    const envMat = this.skyMat.clone();
    envMat.uniforms = {
      uTopColor:     { value: new THREE.Color(theme.skyTop) },
      uHorizonColor: { value: new THREE.Color(theme.skyHorizon) },
      uBottomColor:  { value: new THREE.Color(theme.skyBottom).lerp(new THREE.Color(0x5a606a), 0.35) },
      uSunDir:       { value: sunDir.clone() },
      uSunColor:     { value: new THREE.Color(theme.sunColor) },
    };
    const envSphere = new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), envMat);
    envScene.add(envSphere);
    this.envRT = this.pmremGenerator.fromScene(envScene, 0.03);
    this.scene.environment = this.envRT.texture;
    envSphere.geometry.dispose();
    envMat.dispose();
  }

  applyWeather(weatherKey) {
    this.currentWeatherKey = weatherKey;
    const theme = WEATHER_THEMES[weatherKey] || WEATHER_THEMES.sunset;
    this.nightFactor = theme.lightsNightFactor;

    this.skyMat.uniforms.uTopColor.value.setHex(theme.skyTop);
    this.skyMat.uniforms.uHorizonColor.value.setHex(theme.skyHorizon);
    this.skyMat.uniforms.uBottomColor.value.setHex(theme.skyBottom);
    this.skyMat.uniforms.uSunColor.value.setHex(theme.sunColor);
    const sp = new THREE.Vector3(...theme.sunPos);
    const sunDir = sp.clone().normalize();
    this.skyMat.uniforms.uSunDir.value.copy(sunDir);

    const shadowDir = sunDir.clone();
    shadowDir.y = Math.max(0.32, shadowDir.y);
    shadowDir.normalize();
    this.sunOffset = shadowDir.multiplyScalar(115);

    this.sunLight.color.setHex(theme.sunColor);
    this.sunLight.intensity = theme.sunIntensity * (this.iblEnabled ? 0.88 : 1.05);

    this.fillLight.color.setHex(theme.hemiSky);
    this.fillLight.intensity = weatherKey === 'night' ? 0.35 : (this.iblEnabled ? 0.78 : 0.95);
    this.fillLight.position.copy(sunDir).multiplyScalar(-90);
    this.fillLight.position.y = 45;

    this.hemiLight.color.setHex(theme.hemiSky);
    this.hemiLight.groundColor.setHex(theme.hemiGround);
    this.hemiLight.intensity = theme.hemiIntensity * (this.iblEnabled ? 1.15 : 1.45);

    this.scene.fog.color.setHex(theme.fogColor);
    this.scene.fog.density = theme.fogDensity;
    this.renderer.toneMappingExposure = theme.exposure;

    if (this.iblEnabled) {
      this._rebuildEnvironmentIBL(theme, sunDir);
    } else {
      this.scene.environment = null;
    }

    const cloudCol = new THREE.Color(theme.skyHorizon).lerp(new THREE.Color(0xffffff), weatherKey === 'night' ? 0.08 : 0.55);
    this.cloudGroup.traverse((c) => {
      if (c.isMesh) {
        c.material.color.copy(cloudCol);
        c.material.opacity = weatherKey === 'storm' ? 0.88 : (weatherKey === 'night' ? 0.25 : 0.72);
      }
    });
  }

  _createRunwayTexture(eastNum = '27', eastLetter = 'R', westNum = '09', westLetter = 'L', lenM = EGLL_RWY_LEN) {
    // High-res UK/ICAO Heathrow runway asphalt texture (safely clamped to device maxTextureSize for mobile GPUs!)
    const maxTex = this.renderer.capabilities.maxTextureSize || 2048;
    const W = 512;
    const H = Math.min(4096, maxTex >= 4096 ? 4096 : 2048);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');

    ctx.fillStyle = '#2a2e33';
    ctx.fillRect(0, 0, W, H);

    // Subtle weathered British asphalt grain (low contrast to avoid grazing-angle shimmer on mobile)
    const grainCount = H >= 4096 ? 12000 : 6000;
    for (let i = 0; i < grainCount; i++) {
      const x = Math.random() * W;
      const y = Math.random() * H;
      const g = 39 + Math.floor(Math.random() * 14);
      ctx.fillStyle = `rgb(${g},${g + 2},${g + 4})`;
      ctx.fillRect(x, y, 3, 5);
    }

    const zToY = (distFromEastM) => H * (1 - distFromEastM / lenM);

    // Heavy Heathrow rubber touchdown buildup at BOTH ends (busiest 2-runway airport in Europe!)
    const drawRubber = (zStart, zEnd) => {
      const grad = ctx.createLinearGradient(0, zToY(zEnd), 0, zToY(zStart));
      grad.addColorStop(0.0, 'rgba(10,11,13,0.0)');
      grad.addColorStop(0.45, 'rgba(10,11,13,0.74)');
      grad.addColorStop(0.82, 'rgba(10,11,13,0.58)');
      grad.addColorStop(1.0, 'rgba(10,11,13,0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(W * 0.28, zToY(zEnd), W * 0.44, zToY(zStart) - zToY(zEnd));
    };
    drawRubber(170, 760);
    drawRubber(lenM - 760, lenM - 170);

    // ICAO Runway Paint (weathered aviation white)
    ctx.fillStyle = '#e5e8ed';

    // 1. Solid Side Edge Stripes
    ctx.fillRect(14, 0, 9, H);
    ctx.fillRect(W - 23, 0, 9, H);

    // 2. 12-stripe ICAO Threshold Piano Keys (50 m wide Code 4F runway!)
    const drawThreshold = (zStart) => {
      const y0 = zToY(zStart + 38);
      const hPx = zToY(zStart) - y0;
      const nBars = 14;
      const margin = 38;
      const usable = W - 2 * margin;
      for (let i = 0; i < nBars; i++) {
        if (i === 6 || i === 7) continue;
        const bx = margin + (i / nBars) * usable;
        ctx.fillRect(bx, y0, usable / nBars * 0.56, hPx);
      }
    };
    drawThreshold(8);
    drawThreshold(lenM - 46);

    // 3. Heathrow Runway Designators: "27" + "R" (or "L") at East end, "09" + "L" (or "R") at West end!
    const drawDesignator = (numStr, letterStr, zCenter, flipped) => {
      ctx.save();
      ctx.translate(W * 0.5, zToY(zCenter));
      if (flipped) ctx.rotate(Math.PI);
      const yScale = (H / 4096) * 2.35;
      ctx.scale(1.0, yScale);
      ctx.font = 'bold 68px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // Letter closer to threshold (+Y in local non-flipped coords), Number further down (-Y)
      ctx.fillText(letterStr, 0, +24);
      ctx.fillText(numStr, 0, -28);
      ctx.restore();
    };
    drawDesignator(eastNum, eastLetter, 86, false);
    drawDesignator(westNum, westLetter, lenM - 86, true);

    // 4. Touchdown Zone (TDZ) Markers & Iconic 300 m Aiming Point Captain's Bars (both ends)
    const drawPairBars = (zDist, lenBarM, widthPx, offsetPx) => {
      const yTop = zToY(zDist + lenBarM);
      const yBot = zToY(zDist);
      ctx.fillRect(W * 0.5 - offsetPx - widthPx, yTop, widthPx, yBot - yTop);
      ctx.fillRect(W * 0.5 + offsetPx, yTop, widthPx, yBot - yTop);
    };
    // East 27R/27L end aiming point + TDZ
    drawPairBars(285, 52, 48, 72);
    for (const [zd, bw] of [[150, 24], [450, 22], [600, 16], [750, 16], [900, 16]]) {
      drawPairBars(zd, 26, bw, 86);
    }
    // West 09L/09R end aiming point + TDZ
    drawPairBars(lenM - 337, 52, 48, 72);
    for (const [zd, bw] of [[150, 24], [450, 22], [600, 16], [750, 16], [900, 16]]) {
      drawPairBars(lenM - zd - 26, 26, bw, 86);
    }

    // 5. Centerline Dashed Stripes (30 m dash / 20 m gap along full Heathrow length)
    for (let z = 148; z < lenM - 158; z += 52) {
      const yTop = zToY(z + 30);
      const yBot = zToY(z);
      ctx.fillRect(W * 0.5 - 5, yTop, 10, yBot - yTop);
    }

    const tex = new THREE.CanvasTexture(cv);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    tex.colorSpace = THREE.SRGBColorSpace;
    this.managedTextures.push(tex);
    return tex;
  }

  _createRoughnessMap() {
    const rghCv = document.createElement('canvas');
    rghCv.width = 128; rghCv.height = 512;
    const rctx = rghCv.getContext('2d');
    const rg = rctx.createLinearGradient(0, 0, 128, 0);
    rg.addColorStop(0.0, '#e8e8e8');
    rg.addColorStop(0.28, '#b8b8b8');
    rg.addColorStop(0.50, '#969696');
    rg.addColorStop(0.72, '#b8b8b8');
    rg.addColorStop(1.0, '#e8e8e8');
    rctx.fillStyle = rg;
    rctx.fillRect(0, 0, 128, 512);
    const tex = new THREE.CanvasTexture(rghCv);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.managedTextures.push(tex);
    return tex;
  }

  _createGrassTexture() {
    // Lush British Thames Valley airfield grass with smooth mowed stripes (anti-shimmer for mobile mipmaps)
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 512;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#385230';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(66,94,52,0.16)' : 'rgba(40,60,34,0.16)';
      ctx.fillRect(i * 64, 0, 64, 512);
    }
    for (let i = 0; i < 3200; i++) {
      const x = Math.random() * 512, y = Math.random() * 512;
      const g = 60 + Math.floor(Math.random() * 22);
      ctx.fillStyle = `rgba(${Math.floor(g * 0.70)},${g},${Math.floor(g * 0.52)},0.45)`;
      ctx.fillRect(x, y, 4, 4);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(140, 140);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    tex.colorSpace = THREE.SRGBColorSpace;
    this.managedTextures.push(tex);
    return tex;
  }

  _buildTerrainAndRunways() {
    // Layered ground geometry with explicit Y separation + polygonOffset + renderOrder
    // to eliminate Z-fighting & flickering completely on 16-bit and 24-bit mobile depth buffers!

    // 1. Flat Thames Valley Airfield Ground Plain (34 km × 34 km, Y = -0.36 m)
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(34000, 34000),
      new THREE.MeshStandardMaterial({
        map: this._createGrassTexture(),
        roughness: 0.95,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: 4,
        polygonOffsetUnits: 4,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(-700, -0.36, -1950);
    ground.receiveShadow = true;
    ground.renderOrder = 0;
    this.scene.add(ground);

    const rghTex = this._createRoughnessMap();
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x62676e,
      roughness: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: 3,
      polygonOffsetUnits: 3,
    });
    const shoulderMat = new THREE.MeshStandardMaterial({
      color: 0x34383f,
      roughness: 0.92,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    const twyCrossMat = new THREE.MeshStandardMaterial({
      color: 0x3b4047,
      roughness: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: 1.5,
      polygonOffsetUnits: 1.5,
    });
    const twyMat = new THREE.MeshStandardMaterial({
      color: 0x3b4047,
      roughness: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const yelMat = new THREE.MeshBasicMaterial({
      color: 0xf0be26,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const addFlat = (w, l, x, z, y, mat, rotY = 0, recvShadow = true, order = 2) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), mat);
      m.rotation.order = 'YXZ';
      m.rotation.x = -Math.PI / 2;
      m.rotation.y = rotY;
      m.position.set(x, y, z);
      m.receiveShadow = recvShadow;
      m.renderOrder = order;
      this.scene.add(m);
      return m;
    };

    // 2. ACTIVE RUNWAY (default EGLL 27R/09L, dynamically scaled/retextured for EPWA/EPGD/LOWI/LPMA!)
    const initRwyTex = this._createRunwayTexture('27', 'R', '09', 'L', EGLL_RWY_LEN);
    this.runwayTexturesCache.set('egll', initRwyTex);
    this.activeRunwayMat = new THREE.MeshStandardMaterial({
      map: initRwyTex,
      roughnessMap: rghTex,
      roughness: 0.78,
      metalness: 0.06,
      envMapIntensity: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.activeRunwayMesh = addFlat(EGLL_RWY_WIDTH, EGLL_RWY_LEN, 0, -EGLL_RWY_LEN / 2, 0.0, this.activeRunwayMat, 0, true, 7);
    // Shoulders (7.5 m each side) & Blast Pads
    this.activeShoulderMesh = addFlat(66, EGLL_RWY_LEN + 140, 0, -EGLL_RWY_LEN / 2, -0.16, shoulderMat, 0, true, 2);

    // 3. PARALLEL SOUTHERN RUNWAY 27L / 09R (EGLL only — hidden at single-runway airports!)
    const len27L = 3660;
    const zStart27L = -240;
    const zMid27L = zStart27L - len27L / 2;
    const rwy27LMat = new THREE.MeshStandardMaterial({
      map: this._createRunwayTexture('27', 'L', '09', 'R', len27L),
      roughnessMap: rghTex,
      roughness: 0.80,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const r27l = new THREE.Mesh(new THREE.PlaneGeometry(50, len27L), rwy27LMat);
    r27l.rotation.x = -Math.PI / 2;
    r27l.position.set(-1415, -0.01, zMid27L);
    r27l.renderOrder = 6;
    const r27lSh = new THREE.Mesh(new THREE.PlaneGeometry(66, len27L + 130), shoulderMat);
    r27lSh.rotation.x = -Math.PI / 2;
    r27lSh.position.set(-1415, -0.16, zMid27L);
    r27lSh.renderOrder = 2;
    this.rwy27LGroup.add(r27l, r27lSh);
    this.scene.add(this.rwy27LGroup);

    // 4. Taxiway Network!
    for (const tx of [-155, -245, +145, -1255, -1570]) {
      addFlat(25, 3860, tx, -1950, -0.06, twyMat, 0, false, 4);
      addFlat(0.55, 3840, tx, -1950, -0.025, yelMat, 0, false, 5);
    }

    for (const cz of [-40, -520, -1100, -2950, -3450, -3865]) {
      addFlat(290, 24, -125, cz, -0.09, twyCrossMat, 0, true, 3);
    }
    for (const rz of [-1580, -2050, -2480]) {
      addFlat(210, 24, -85, rz, -0.075, twyMat, THREE.MathUtils.degToRad(32), true, 4);
      addFlat(205, 0.55, -85, rz, -0.028, yelMat, THREE.MathUtils.degToRad(32), false, 5);
    }
    for (const cz of [-40, -1200, -2400, -3865]) {
      addFlat(145, 22, +78, cz, -0.09, twyCrossMat, 0, true, 3);
    }
    for (const cz of [-250, -1020, -2380, -3780]) {
      addFlat(1420, 28, -710, cz, -0.12, twyCrossMat, 0, false, 3);
      addFlat(1400, 0.6, -710, cz, -0.032, yelMat, 0, false, 5);
    }

    // 5. Massive Concrete Aprons
    addFlat(920, 1420, -700, -1720, -0.24, apronMat, 0, false, 1);
    addFlat(940, 1320, -710, -3150, -0.24, apronMat, 0, false, 1);
    addFlat(480, 920, -1820, -1420, -0.24, apronMat, 0, false, 1);
    addFlat(360, 620, -490, -520,   -0.24, apronMat, 0, false, 1);
    addFlat(210, 880, +270, -1750,  -0.24, apronMat, 0, false, 1);
  }

  _createTerminalFacadeTexture() {
    // Crisp modern airport curtain-wall glass facade with mullions + subtle warm interior lights
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 128;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#152e45';
    ctx.fillRect(0, 0, 256, 128);
    // Warm lit window panes
    for (let y = 0; y < 128; y += 16) {
      for (let x = 0; x < 256; x += 16) {
        const seed = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const r = seed - Math.floor(seed);
        if (r > 0.68) {
          ctx.fillStyle = r > 0.88 ? 'rgba(255,222,158,0.68)' : 'rgba(130,195,235,0.42)';
          ctx.fillRect(x + 2, y + 2, 12, 12);
        } else {
          ctx.fillStyle = 'rgba(28,62,92,0.85)';
          ctx.fillRect(x + 2, y + 2, 12, 12);
        }
      }
    }
    // Steel vertical & horizontal mullions
    ctx.fillStyle = '#475569';
    for (let x = 0; x < 256; x += 16) ctx.fillRect(x, 0, 2, 128);
    for (let y = 0; y < 128; y += 32) ctx.fillRect(0, y, 256, 3);
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.managedTextures.push(tex);
    return tex;
  }

  _buildHeathrowTerminalsAndTower() {
    const grp = new THREE.Group();
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0xd6dbe2, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const silverMat   = new THREE.MeshStandardMaterial({ color: 0xbac4d0, roughness: 0.34, metalness: 0.62 });
    const glassMat    = new THREE.MeshStandardMaterial({
      map: this._createTerminalFacadeTexture(),
      color: 0xffffff,
      roughness: 0.16,
      metalness: 0.68,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const roofDarkMat = new THREE.MeshStandardMaterial({ color: 0x3d4550, roughness: 0.72, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const redMat      = new THREE.MeshStandardMaterial({ color: 0xc81c28, roughness: 0.42, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const baBlueMat   = new THREE.MeshStandardMaterial({ color: 0x0d2858, roughness: 0.38, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 });
    const warmWindow  = new THREE.MeshBasicMaterial({ color: 0xffdf9e });

    const addBox = (w, h, d, x, y, z, mat, cast = false) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = true;
      grp.add(m);
      return m;
    };

    // =========================================================================
    // 1. ICONIC 87-METER LONDON HEATHROW ATC CONTROL TOWER (Central Terminal Area!)
    //    Positioned at X = -690 m, Z = -1,840 m — unmistakable silhouette visible from RWY 27R!
    // =========================================================================
    const tx = -690, tz = -1840;
    // Base technical building
    addBox(52, 12, 46, tx, 6, tz, concreteMat, false);
    // Tall slender white fluted steel shaft (height 72 m)
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 5.2, 72, 16), silverMat);
    mast.position.set(tx, 42, tz);
    grp.add(mast);

    // 3 External Structural Tension Cable Struts bracing the famous Heathrow mast!
    const strutGeo = new THREE.CylinderGeometry(0.42, 0.42, 62, 6);
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2 + 0.4;
      const sx = tx + Math.cos(ang) * 14;
      const sz = tz + Math.sin(ang) * 14;
      const st = new THREE.Mesh(strutGeo, silverMat);
      st.position.set((tx + sx) * 0.5, 38, (tz + sz) * 0.5);
      st.lookAt(tx, 72, tz);
      st.rotateX(Math.PI / 2);
      grp.add(st);
    }

    // Iconic Slanted Circular/Octagonal Heathrow Visual Control Room (VCR) at 80–87 m!
    const vcrUnder = new THREE.Mesh(new THREE.CylinderGeometry(11.5, 4.4, 7.5, 16), silverMat);
    vcrUnder.position.set(tx, 76.5, tz);
    grp.add(vcrUnder);
    const vcrGlass = new THREE.Mesh(new THREE.CylinderGeometry(13.8, 11.4, 6.8, 16), glassMat);
    vcrGlass.position.set(tx, 83.2, tz);
    grp.add(vcrGlass);
    // Warm interior ATC glow ring inside cab!
    const vcrGlow = new THREE.Mesh(new THREE.CylinderGeometry(11.0, 10.2, 3.0, 16), warmWindow);
    vcrGlow.position.set(tx, 83.0, tz);
    grp.add(vcrGlow);
    // Cantilevered flared Heathrow crown roof
    const vcrRoof = new THREE.Mesh(new THREE.CylinderGeometry(15.2, 14.0, 2.2, 16), silverMat);
    vcrRoof.position.set(tx, 87.4, tz);
    grp.add(vcrRoof);
    // Surface Movement Radar Dome + Flashing Red Aviation Obstacle Beacon atop tower!
    const radar = new THREE.Mesh(new THREE.SphereGeometry(2.6, 12, 10), concreteMat);
    radar.position.set(tx, 90.2, tz);
    grp.add(radar);
    this.towerBeacon = new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff2020 }));
    this.towerBeacon.position.set(tx, 94.2, tz);
    grp.add(this.towerBeacon);

    // =========================================================================
    // 2. TERMINAL 5 (T5A ICONIC WAVY ARCHED ROOF + T5B & T5C SATELLITES!)
    //    Located at the Western end between 27R & 27L (X = -710 m, Z = -2550 .. -3600 m)
    // =========================================================================
    // T5A Main Building (396 m North-South × 176 m East-West × 38 m tall!)
    const t5x = -710, t5z = -3520;
    addBox(380, 26, 140, t5x, 13, t5z, glassMat, false);
    // Iconic Richard Rogers sweeping arched single-span silver roof (curved extruded cylinder cap!)
    const archRoof = new THREE.Mesh(
      new THREE.CylinderGeometry(96, 96, 404, 24, 1, false, -Math.PI * 0.28, Math.PI * 0.56),
      silverMat
    );
    archRoof.rotation.z = Math.PI / 2;
    archRoof.scale.set(1.0, 1.0, 0.24);
    archRoof.position.set(t5x, 14, t5z);
    grp.add(archRoof);
    // Signature exterior diagonal steel roof trusses along T5A
    for (let ox = -170; ox <= 170; ox += 42.5) {
      addBox(3.5, 30, 152, t5x + ox, 16, t5z, silverMat);
    }
    // T5B & T5C Satellite Concourses (parallel to T5A to the east!)
    for (const sz of [-3060, -2640]) {
      addBox(360, 16, 46, t5x, 8, sz, concreteMat);
      addBox(364, 9, 48, t5x, 9, sz, glassMat);
      addBox(372, 2.2, 54, t5x, 17, sz, silverMat);
      // Jetbridges extending east & west off satellite
      for (let jx = -140; jx <= 140; jx += 56) {
        addBox(5, 4, 34, t5x + jx, 5.2, sz + 38, silverMat);
        addBox(5, 4, 34, t5x + jx, 5.2, sz - 38, silverMat);
      }
    }

    // =========================================================================
    // 3. TERMINAL 2 (THE QUEEN'S TERMINAL, T2A + T2B) — Central North (X = -500 m, Z = -1480 m)
    // =========================================================================
    addBox(160, 22, 240, -510, 11, -1480, glassMat);
    // Iconic undulating silver wave roof of T2A!
    for (let k = 0; k < 3; k++) {
      const wave = new THREE.Mesh(new THREE.CylinderGeometry(42, 42, 172, 16, 1, false, -0.6, 1.2), silverMat);
      wave.rotation.z = Math.PI / 2;
      wave.scale.set(1, 1, 0.22);
      wave.position.set(-510, 17, -1555 + k * 75);
      grp.add(wave);
    }
    // T2B Satellite Pier (East of T2A, X = -520 m, Z = -1140 m)
    addBox(240, 14, 38, -530, 7, -1140, concreteMat);
    addBox(244, 8, 40, -530, 8, -1140, glassMat);
    for (let jx = -95; jx <= 95; jx += 48) {
      addBox(5, 4, 32, -530 + jx, 5.2, -1108, silverMat);
      addBox(5, 4, 32, -530 + jx, 5.2, -1172, silverMat);
    }

    // =========================================================================
    // 4. TERMINAL 3 — Central South-West (X = -890 m, Z = -1820 .. -2200 m)
    // =========================================================================
    addBox(175, 19, 250, -880, 9.5, -1860, concreteMat);
    addBox(178, 10, 240, -880, 10, -1860, glassMat);
    addBox(182, 2, 258, -880, 19.5, -1860, roofDarkMat);
    // T3 Pier 6 (famous A380 pier extending toward 27L!)
    addBox(42, 13, 290, -1040, 6.5, -2060, concreteMat);
    addBox(44, 7, 286, -1040, 7.5, -2060, glassMat);
    for (let jz = -1940; jz >= -2180; jz -= 58) {
      addBox(34, 4, 5, -1076, 5.2, jz, silverMat);
    }

    // =========================================================================
    // 5. TERMINAL 4 — South of RWY 27L (X = -1,920 m, Z = -1,420 m)
    // =========================================================================
    addBox(115, 17, 560, -1920, 8.5, -1420, concreteMat);
    addBox(118, 9, 550, -1920, 9.5, -1420, glassMat);
    addBox(122, 2.2, 570, -1920, 17.5, -1420, roofDarkMat);

    // =========================================================================
    // 6. BRITISH AIRWAYS ENGINEERING HANGARS (Hatton Cross / East Base, X = -510 m, Z = -480 m)
    //    + ICONIC RETIRED CONCORDE G-BOAB DISPLAY!
    // =========================================================================
    for (let i = 0; i < 2; i++) {
      const hz = -380 - i * 165;
      addBox(115, 26, 130, -520, 13, hz, concreteMat);
      addBox(117, 4.5, 132, -520, 23, hz, baBlueMat);
      addBox(118, 1.5, 132, -520, 20.2, hz, redMat);
      // Giant dark hangar bay doors
      addBox(116, 17, 92, -518, 8.5, hz, roofDarkMat);
    }

    // Iconic Retired Concorde (G-BOAB) parked near East Maintenance Ramp (X = -325 m, Z = -280 m)!
    const conc = new THREE.Group();
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f6fa, roughness: 0.28 });
    const cFuse = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 56, 12), whiteMat);
    cFuse.rotation.x = Math.PI / 2;
    cFuse.position.set(0, 4.2, 0);
    conc.add(cFuse);
    const cNose = new THREE.Mesh(new THREE.ConeGeometry(1.4, 12, 12), whiteMat);
    cNose.rotation.x = Math.PI / 2;
    cNose.position.set(0, 3.8, 34);
    conc.add(cNose);
    // Ogival delta wing
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 14);
    wingShape.lineTo(13, -18);
    wingShape.lineTo(0, -16);
    wingShape.lineTo(-13, -18);
    wingShape.closePath();
    const cWing = new THREE.Mesh(new THREE.ExtrudeGeometry(wingShape, { depth: 0.45, bevelEnabled: false }), whiteMat);
    cWing.rotation.x = Math.PI / 2;
    cWing.position.set(0, 3.6, -2);
    conc.add(cWing);
    const cTail = new THREE.Mesh(new THREE.BoxGeometry(0.4, 7.5, 8.5), baBlueMat);
    cTail.position.set(0, 7.8, -22);
    conc.add(cTail);
    conc.position.set(-325, 0, -280);
    conc.rotation.y = THREE.MathUtils.degToRad(38);
    grp.add(conc);

    // =========================================================================
    // 7. NORTH SIDE BATH ROAD AIRPORT HOTELS & RADAR (X = +310 .. +440 m)
    // =========================================================================
    const hotelConfigs = [
      [340, -650,  75, 22, 130],
      [360, -1120, 68, 26, 110],
      [350, -1680, 82, 24, 150],
      [370, -2300, 74, 28, 120],
      [355, -2950, 78, 22, 140],
      [340, -3520, 70, 20, 115],
    ];
    for (const [hx, hz, hw, hh, hd] of hotelConfigs) {
      addBox(hw, hh, hd, hx, hh / 2, hz, concreteMat);
      addBox(hw + 2, hh * 0.55, hd - 10, hx, hh * 0.55, hz, glassMat);
    }

    this.scene.add(grp);
  }

  _buildParkedAirliners() {
    // Lightweight parked airliners at Heathrow T5, T2, and T3 gates so the hub feels genuinely alive!
    const fuseGeo = new THREE.CylinderGeometry(2.1, 2.1, 40, 10);
    fuseGeo.rotateX(Math.PI / 2);
    const wingGeo = new THREE.BoxGeometry(38, 0.65, 6.2);
    const tailGeo = new THREE.BoxGeometry(0.55, 7.5, 5.2);

    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xedf0f5, roughness: 0.32 });
    const tailMats = [
      new THREE.MeshStandardMaterial({ color: 0x0d2858, roughness: 0.35 }), // British Airways
      new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.35 }), // Virgin Atlantic
      new THREE.MeshStandardMaterial({ color: 0xd80073, roughness: 0.35 }), // Wizz Air
      new THREE.MeshStandardMaterial({ color: 0x123b7a, roughness: 0.35 }), // Lufthansa / KLM
    ];

    const stands = [
      // Terminal 5B & 5C stands (mostly British Airways!)
      [-580, -3010,  0.0, 0], [-660, -3010,  0.0, 0], [-760, -3010, 0.0, 0], [-840, -3010, 0.0, 0],
      [-590, -2590,  0.0, 0], [-710, -2590,  0.0, 0], [-830, -2590, 0.0, 0],
      // Terminal 2B stands
      [-450, -1085,  0.0, 3], [-530, -1085,  0.0, 2], [-610, -1085, 0.0, 3],
      [-480, -1195, Math.PI, 0], [-580, -1195, Math.PI, 3],
      // Terminal 3 Pier 6 widebody stands
      [-1105, -1950, -Math.PI / 2, 1], [-1105, -2065, -Math.PI / 2, 0], [-1105, -2180, -Math.PI / 2, 1],
    ];

    const grp = new THREE.Group();
    for (const [sx, sz, yaw, liveryIdx] of stands) {
      const ac = new THREE.Group();
      const f = new THREE.Mesh(fuseGeo, whiteMat);
      f.position.y = 3.8;
      ac.add(f);
      const w = new THREE.Mesh(wingGeo, whiteMat);
      w.position.set(0, 3.2, -2);
      ac.add(w);
      const t = new THREE.Mesh(tailGeo, tailMats[liveryIdx]);
      t.position.set(0, 7.6, -17.5);
      ac.add(t);
      ac.position.set(sx, 0, sz);
      ac.rotation.y = yaw;
      grp.add(ac);
    }
    this.parkedAirlinersGroup = grp;
    this.scene.add(grp);
  }

  _buildWestLondonSurroundings() {
    // 1. ICONIC WESTERN RESERVOIRS (Queen Mother Reservoir, Wraysbury Reservoir & Staines Reservoir!)
    //    Immediately WEST of Heathrow past 09L/09R — signature landmark visible straight ahead on 27R landing!
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x1d4b6e,
      roughness: 0.14,
      metalness: 0.55,
      envMapIntensity: 1.35,
    });
    const bankMat = new THREE.MeshStandardMaterial({ color: 0x4b5c43, roughness: 0.92 });
    const reservoirs = [
      // [x, z, radiusX, radiusZ]
      [-2100, -5600, 950, 780],   // Staines / King George VI Reservoir (SW)
      [ +450, -6100, 1250, 920],  // Wraysbury / Queen Mother Reservoir (W/NW)
      [-2800, -3400, 820, 650],   // Queen Mary Reservoir (S/SW)
    ];
    for (const [rx, rz, sx, sz] of reservoirs) {
      const bank = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.07, 7, 24), bankMat);
      bank.scale.set(sx, 1, sz);
      bank.position.set(rx, 3.2, rz);
      this.reservoirsGroup.add(bank);
      const water = new THREE.Mesh(new THREE.CircleGeometry(1, 24), waterMat);
      water.rotation.x = -Math.PI / 2;
      water.scale.set(sx * 0.97, sz * 0.97, 1);
      water.position.set(rx, 6.8, rz);
      this.reservoirsGroup.add(water);
    }
    this.scene.add(this.reservoirsGroup);

    // 2. M25 London Orbital Motorway (running North–South right behind Terminal 5 at Z = -4,280 m)
    //    & A4 Bath Road (North perimeter at X = +520 m)
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x2f333a,
      roughness: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: 3,
      polygonOffsetUnits: 3,
    });
    const m25 = new THREE.Mesh(new THREE.PlaneGeometry(14000, 38), roadMat);
    m25.rotation.x = -Math.PI / 2;
    m25.position.set(-700, -0.22, -4280);
    m25.renderOrder = 1;
    this.scene.add(m25);

    const a4 = new THREE.Mesh(new THREE.PlaneGeometry(24, 10000), roadMat);
    a4.rotation.x = -Math.PI / 2;
    a4.position.set(+520, -0.22, -1600);
    a4.renderOrder = 1;
    this.scene.add(a4);

    // 3. West London / Hounslow / Myrtle Avenue Approach Suburbs (under 27R & 27L final approach!)
    //    Single fast InstancedMesh of British red-brick houses + trees!
    const rng = (seed) => {
      const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    };

    const housePositions = [];
    // East of Heathrow (Hounslow / Cranford / Myrtle Ave, Z = +280 .. +3600 m, avoiding ALS strip |X| < 75 m!)
    for (let i = 0; i < 420; i++) {
      const hx = (rng(i * 5 + 1) - 0.5) * 4400 - 450;
      const hz = 320 + rng(i * 5 + 2) * 3400;
      // Leave clean corridor for 27R approach lighting system & Myrtle Avenue green!
      if (Math.abs(hx) < 82 && hz < 1050) continue;
      if (Math.abs(hx + 1415) < 82 && hz < 950) continue;
      housePositions.push([
        hx,
        hz,
        10 + rng(i * 5 + 3) * 14,
        6 + rng(i * 5 + 4) * 7,
        12 + rng(i * 5 + 5) * 18,
      ]);
    }
    // North of Bath Road (Harlington / Hayes suburbs)
    for (let i = 0; i < 160; i++) {
      const hx = 620 + rng(i * 7 + 101) * 2200;
      const hz = -3800 + rng(i * 7 + 102) * 5200;
      housePositions.push([
        hx,
        hz,
        12 + rng(i * 7 + 103) * 18,
        7 + rng(i * 7 + 104) * 9,
        14 + rng(i * 7 + 105) * 22,
      ]);
    }

    const houseGeo = new THREE.BoxGeometry(1, 1, 1);
    const houseMat = new THREE.MeshStandardMaterial({ color: 0x9c7260, roughness: 0.88 });
    const housesInst = new THREE.InstancedMesh(houseGeo, houseMat, housePositions.length);
    const dummy = new THREE.Object3D();
    housePositions.forEach(([x, z, w, h, d], idx) => {
      dummy.position.set(x, h * 0.5, z);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      housesInst.setMatrixAt(idx, dummy.matrix);
    });
    housesInst.instanceMatrix.needsUpdate = true;
    this.housesInst = housesInst;
    this.fullHouseCount = housePositions.length;
    this.scene.add(housesInst);

    // British Oak / Park Tree Clusters around Myrtle Avenue, reservoirs & perimeter!
    const treeGeo = new THREE.DodecahedronGeometry(1, 0);
    const treeMat = new THREE.MeshStandardMaterial({ color: 0x2b4a26, roughness: 0.94, flatShading: true });
    const treePts = [];
    for (let i = 0; i < 320; i++) {
      const side = i % 3;
      let tx, tz;
      if (side === 0) {
        tx = (rng(i * 9 + 21) - 0.5) * 3800 - 400;
        tz = 260 + rng(i * 9 + 22) * 3200;
        if (Math.abs(tx) < 70 && tz < 1000) continue;
      } else if (side === 1) {
        tx = 560 + rng(i * 9 + 23) * 1800;
        tz = -4200 + rng(i * 9 + 24) * 5200;
      } else {
        tx = -2600 + rng(i * 9 + 25) * 4200;
        tz = -4450 - rng(i * 9 + 26) * 2600;
      }
      treePts.push([tx, tz, 6 + rng(i * 9 + 27) * 9]);
    }
    const treesInst = new THREE.InstancedMesh(treeGeo, treeMat, treePts.length);
    treePts.forEach(([x, z, s], idx) => {
      dummy.position.set(x, s * 0.65, z);
      dummy.scale.set(s, s * 1.15, s);
      dummy.updateMatrix();
      treesInst.setMatrixAt(idx, dummy.matrix);
    });
    treesInst.instanceMatrix.needsUpdate = true;
    this.treesInst = treesInst;
    this.fullTreeCount = treePts.length;
    this.scene.add(treesInst);

    // 4. Gentle Low Surrey / Berkshire Horizon Swells (very subtle — Thames Valley is flat, no sharp mountains!)
    const swellsGrp = new THREE.Group();
    const swellMat = new THREE.MeshStandardMaterial({ color: 0x3b4d3e, roughness: 0.96, flatShading: true });
    for (const [hx, hz, rx, ry, rz] of [
      [-6500, -10500, 4800, 95, 3600],
      [ 4800, -11000, 5200, 110, 3800],
      [-8500,  -2000, 4200, 85, 5200],
      [ 7500,  -3000, 4600, 90, 5400],
    ]) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 12), swellMat);
      m.scale.set(rx, ry, rz);
      m.position.set(hx, ry * 0.32, hz);
      swellsGrp.add(m);
    }
    this.swellsGroup = swellsGrp;
    this.scene.add(swellsGrp);

    // 5. Distant Central London Skyline Silhouette far to the East (Z = +11,500 m, X = +1,400 m: The Shard + City towers!)
    const skylineGrp = new THREE.Group();
    const skylineMat = new THREE.MeshStandardMaterial({ color: 0x4b586a, roughness: 0.65, metalness: 0.4 });
    const shard = new THREE.Mesh(new THREE.ConeGeometry(28, 310, 4), skylineMat);
    shard.position.set(1600, 155, 11500);
    skylineGrp.add(shard);
    for (const [bx, bz, bh, bw] of [
      [1350, 11600, 225, 42], [1850, 11400, 240, 45], [2100, 11700, 195, 38],
      [1100, 11500, 175, 40], [2450, 11550, 235, 52],
    ]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bw), skylineMat);
      b.position.set(bx, bh * 0.5, bz);
      skylineGrp.add(b);
    }
    this.skylineGroup = skylineGrp;
    this.scene.add(skylineGrp);
  }

  _buildRunwayLighting() {
    // 1. LIVE 4-Light PAPI on LEFT of Active Heathrow RWY 27R at Aiming Point z = -300 m!
    const papiBoxMat = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.7 });
    for (let i = 0; i < 4; i++) {
      const px = -38 - i * 7.2;
      const pz = -300;
      const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.2, 1.4), papiBoxMat);
      box.position.set(px, 0.6, pz);
      this.scene.add(box);

      const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.18, 12, 10), lampMat);
      lamp.position.set(px, 0.9, pz + 0.85);
      this.scene.add(lamp);
      this.papiLights.push({ mesh: lamp, mat: lampMat });
    }

    // 2. Instanced Lighting Batches for BOTH Heathrow Runways (27R & 27L), Taxiways, and M25!
    const bulbGeo = new THREE.SphereGeometry(0.55, 8, 6);
    const addLightBatch = (positions, colorHex, scale = 1.0) => {
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });
      const inst = new THREE.InstancedMesh(bulbGeo, mat, positions.length);
      const dummy = new THREE.Object3D();
      positions.forEach((p, idx) => {
        dummy.position.set(p[0], p[1], p[2]);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      this.scene.add(inst);
    };

    // RWY 27R Edge Lights (every 60 m; last 600 m amber!) + Centerline Inset Lights
    const edgeWhite = [], edgeAmber = [], centerPts = [];
    for (let z = 0; z >= -EGLL_RWY_LEN; z -= 60) {
      const arr = z < -(EGLL_RWY_LEN - 600) ? edgeAmber : edgeWhite;
      arr.push([-26.5, 0.55, z], [26.5, 0.55, z]);
      // Parallel Runway 27L edge lights (z = -240 .. -3900)
      if (z <= -240 && z >= -3900) {
        edgeWhite.push([-1415 - 26.5, 0.55, z], [-1415 + 26.5, 0.55, z]);
      }
    }
    for (let z = -30; z >= -EGLL_RWY_LEN + 30; z -= 60) {
      centerPts.push([0, 0.12, z]);
    }
    addLightBatch(edgeWhite, 0xfff8e6, 1.0);
    addLightBatch(edgeAmber, 0xffaa22, 1.05);
    addLightBatch(centerPts, 0xfffdf2, 0.62);

    // Green Threshold Bars (27R at z=+2 & 27L at z=-238) + Red End Bars
    const greenPts = [];
    for (let x = -24; x <= 24; x += 3.5) {
      greenPts.push([x, 0.45, 2], [-1415 + x, 0.45, -238]);
    }
    addLightBatch(greenPts, 0x22ff66, 1.15);

    // Movable active-runway Red End Bar (repositioned dynamically for shorter runways!)
    const endPositions = [];
    for (let x = -24; x <= 24; x += 3.5) endPositions.push(x);
    const endMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
    const endInst = new THREE.InstancedMesh(bulbGeo, endMat, endPositions.length);
    const endDummy = new THREE.Object3D();
    endPositions.forEach((x, idx) => {
      endDummy.position.set(x, 0.45, 0);
      endDummy.scale.setScalar(1.15);
      endDummy.updateMatrix();
      endInst.setMatrixAt(idx, endDummy.matrix);
    });
    endInst.instanceMatrix.needsUpdate = true;
    endInst.position.set(0, 0, -EGLL_RWY_LEN - 2);
    this.endBarMesh = endInst;
    this.scene.add(endInst);

    // Green Taxiway Centerline / Blue Edge Lights along Alpha & Bravo
    const bluePts = [];
    for (let z = 0; z >= -3860; z -= 95) {
      bluePts.push([-142, 0.42, z], [-168, 0.42, z], [132, 0.42, z], [158, 0.42, z]);
    }
    addLightBatch(bluePts, 0x2c82ff, 0.85);

    // Warm Amber Highway Streetlights along M25 & A4 Bath Road!
    const highwayAmber = [];
    for (let x = -2600; x <= 1200; x += 140) highwayAmber.push([x, 9.5, -4280]);
    for (let z = -3900; z <= 600; z += 140) highwayAmber.push([520, 9.5, z]);
    addLightBatch(highwayAmber, 0xffb85c, 1.35);

    // 3. Heathrow Calvert / ALSF-2 Approach Lighting System (900 m before 27R threshold: z = +30 .. +900 m!)
    //    Includes Heathrow's famous 5-crossbar Calvert approach geometry + red side-row barrettes!
    const alsWhite = [], alsRed = [];
    for (let z = 30; z <= 900; z += 30) {
      for (let bx = -4; bx <= 4; bx += 2) alsWhite.push([bx, 1.2, z]);
      // Classic UK Calvert 5 tapering crossbars at 150, 300, 450, 600, 750 m!
      if (z === 150 || z === 300 || z === 450 || z === 600 || z === 750) {
        const halfW = 12 + (z / 750) * 24;
        for (let bx = -halfW; bx <= halfW; bx += 3.0) alsWhite.push([bx, 1.45, z]);
      }
      if (z <= 270) {
        alsRed.push([-15, 1.2, z], [-13, 1.2, z], [13, 1.2, z], [15, 1.2, z]);
      }
    }
    // Parallel 27L Approach Lights too (visible out left window!)
    for (let z = -210; z <= 600; z += 60) {
      alsWhite.push([-1415, 1.2, z], [-1419, 1.2, z], [-1411, 1.2, z]);
    }
    addLightBatch(alsWhite, 0xfff6e0, 1.12);
    addLightBatch(alsRed, 0xff2828, 1.12);

    // Sequential Flashing "Rabbit" Strobe Lights racing toward 27R Threshold!
    for (let z = 900; z >= 90; z -= 45) {
      const sMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const sMesh = new THREE.Mesh(new THREE.SphereGeometry(1.35, 8, 6), sMat);
      sMesh.position.set(0, 1.85, z);
      sMesh.visible = false;
      this.scene.add(sMesh);
      this.rabbitStrobes.push(sMesh);
    }
  }

  _buildClouds() {
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.72 });
    const geo = new THREE.IcosahedronGeometry(1, 1);

    const rng = (seed) => {
      const x = Math.sin(seed * 127.1) * 43758.5453;
      return x - Math.floor(x);
    };

    for (let i = 0; i < 44; i++) {
      const cluster = new THREE.Group();
      const cx = (rng(i * 3 + 1) - 0.5) * 16000;
      const cz = (rng(i * 3 + 2) - 0.5) * 16000 - 1500;
      const cy = 620 + rng(i * 3 + 3) * 880;
      cluster.position.set(cx, cy, cz);

      const nPuffs = 4 + Math.floor(rng(i * 7) * 4);
      for (let p = 0; p < nPuffs; p++) {
        const m = new THREE.Mesh(geo, mat);
        const s = 120 + rng(i * 11 + p) * 200;
        m.scale.set(s * 1.8, s * 0.48, s * 1.4);
        m.position.set(
          (rng(i * 13 + p) - 0.5) * 320,
          (rng(i * 17 + p) - 0.5) * 45,
          (rng(i * 19 + p) - 0.5) * 240
        );
        cluster.add(m);
      }
      this.cloudClusters.push(cluster);
      this.cloudGroup.add(cluster);
    }
    this.scene.add(this.cloudGroup);
  }

  _initSmokePool() {
    const geo = new THREE.IcosahedronGeometry(0.65, 1);
    for (let i = 0; i < 45; i++) {
      const mat = new THREE.MeshLambertMaterial({ color: 0xeef2f6, transparent: true, opacity: 0.0, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.smokeParticles.push({
        mesh,
        vel: new THREE.Vector3(),
        age: 99,
        maxAge: 2.2,
      });
    }
  }

  applyGraphicsSettings(settings, shadowConfig) {
    // 1. Shadows (resolution + enable + type)
    const maxTex = this.renderer.capabilities.maxTextureSize || 2048;
    const wantShadows = Boolean(shadowConfig && shadowConfig.enabled);
    this.renderer.shadowMap.enabled = wantShadows;
    this.sunLight.castShadow = wantShadows;
    if (wantShadows) {
      const targetSize = Math.min(shadowConfig.size || 1024, maxTex);
      const nextType = shadowConfig.soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
      if (this.renderer.shadowMap.type !== nextType) {
        this.renderer.shadowMap.type = nextType;
      }
      if (this.sunLight.shadow.mapSize.x !== targetSize) {
        this.sunLight.shadow.mapSize.set(targetSize, targetSize);
        if (this.sunLight.shadow.map) {
          this.sunLight.shadow.map.dispose();
          this.sunLight.shadow.map = null;
        }
      }
      this.renderer.shadowMap.needsUpdate = true;
    }

    // 2. Texture Anisotropy (eliminates runway/grass grazing-angle shimmer cleanly)
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy() || 1;
    const targetAniso = Math.min(Math.max(1, settings.anisotropy || 1), maxAniso);
    for (const tex of this.managedTextures) {
      if (tex.anisotropy !== targetAniso) {
        tex.anisotropy = targetAniso;
        tex.needsUpdate = true;
      }
    }

    // 3. Clouds density
    const cloudRatios = { off: 0, low: 0.32, medium: 0.65, high: 1.0 };
    const ratio = cloudRatios[settings.clouds] ?? 0.65;
    this.cloudGroup.visible = ratio > 0;
    const visibleClouds = Math.round(this.cloudClusters.length * ratio);
    for (let i = 0; i < this.cloudClusters.length; i++) {
      this.cloudClusters[i].visible = i < visibleClouds;
    }

    // 4. Scenery detail (suburbs, trees, parked airliners, distant skyline)
    const sc = settings.scenery || 'high';
    this.lastScenerySetting = sc;
    if (this.housesInst) {
      this.housesInst.count = sc === 'low' ? Math.round(this.fullHouseCount * 0.15)
        : (sc === 'medium' ? Math.round(this.fullHouseCount * 0.55) : this.fullHouseCount);
    }
    if (this.treesInst) {
      this.treesInst.count = sc === 'low' ? 0
        : (sc === 'medium' ? Math.round(this.fullTreeCount * 0.45) : this.fullTreeCount);
    }
    if (this.parkedAirlinersGroup) {
      this.parkedAirlinersGroup.visible = sc !== 'low';
    }
    if (this.skylineGroup) {
      this.skylineGroup.visible = (sc === 'high') && (this.currentAirportId === 'egll');
    }
    if (this.swellsGroup) {
      this.swellsGroup.visible = sc !== 'low';
    }

    // 5. PBR Environment IBL toggle
    const nextIbl = Boolean(settings.ibl);
    if (this.iblEnabled !== nextIbl) {
      this.iblEnabled = nextIbl;
      this.applyWeather(this.currentWeatherKey);
    }

    // 6. Tire smoke particle budget
    this.maxSmokeParticles = settings.smokeMax || 45;
  }

  _buildExtraAirportEnvironments() {
    // 1. INNSBRUCK (LOWI) — Dramatic snow-capped Alpine valley peaks surrounding both sides of the runway!
    const lowiGrp = new THREE.Group();
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.92, flatShading: true });
    const snowMat = new THREE.MeshStandardMaterial({
      color: 0xeef4fa,
      roughness: 0.85,
      flatShading: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const alpinePeaks = [
      // North wall (Nordkette range!)
      [1150, -600, 680, 950], [1400, -1600, 820, 1150], [1280, -2700, 760, 1020],
      [1500, -3900, 900, 1250], [1350, 800, 640, 880], [1600, 2200, 700, 1050],
      // South wall (Patscherkofel range!)
      [-1250, -400, 620, 920], [-1450, -1500, 780, 1100], [-1320, -2600, 840, 1180],
      [-1550, -3800, 740, 1080], [-1280, 900, 580, 840], [-1520, 2100, 660, 980],
      // Far west valley ridge
      [0, -6800, 1100, 1900], [-900, -6200, 940, 1500], [950, -6400, 960, 1550],
    ];
    for (const [x, z, h, r] of alpinePeaks) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), rockMat);
      m.position.set(x, h * 0.44, z);
      lowiGrp.add(m);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.47, h * 0.44, 7), snowMat);
      cap.position.set(x, h * 0.72 + 12, z);
      lowiGrp.add(cap);
    }
    lowiGrp.visible = false;
    this.airportGroups.lowi = lowiGrp;
    this.scene.add(lowiGrp);

    // 2. MADEIRA / FUNCHAL (LPMA) — Atlantic Ocean along East/South side + Towering Volcanic Cliffs on North!
    const lpmaGrp = new THREE.Group();
    const oceanMat = new THREE.MeshStandardMaterial({
      color: 0x0b4b75,
      roughness: 0.16,
      metalness: 0.52,
      envMapIntensity: 1.25,
    });
    const ocean = new THREE.Mesh(new THREE.PlaneGeometry(24000, 24000), oceanMat);
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(-12085, -0.18, -1200);
    lpmaGrp.add(ocean);
    const oceanSouth = new THREE.Mesh(new THREE.PlaneGeometry(24000, 12000), oceanMat);
    oceanSouth.rotation.x = -Math.PI / 2;
    oceanSouth.position.set(0, -0.20, 6200);
    lpmaGrp.add(oceanSouth);
    const cliffMat = new THREE.MeshStandardMaterial({ color: 0x3f4a3c, roughness: 0.94, flatShading: true });
    for (const [x, z, h, r] of [
      [820, -400, 320, 520], [960, -1400, 410, 620], [880, -2500, 360, 540], [1050, 900, 290, 480],
    ]) {
      const cliff = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8), cliffMat);
      cliff.position.set(x, h * 0.42, z);
      lpmaGrp.add(cliff);
    }
    lpmaGrp.visible = false;
    this.airportGroups.lpma = lpmaGrp;
    this.scene.add(lpmaGrp);

    // 3. WARSAW CHOPIN (EPWA) — Downtown Warsaw Skyline + Palace of Culture & Science silhouette!
    const epwaGrp = new THREE.Group();
    const cityMat = new THREE.MeshStandardMaterial({ color: 0x526073, roughness: 0.55, metalness: 0.38 });
    const pkinMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.72 });
    const pkinBase = new THREE.Mesh(new THREE.BoxGeometry(110, 145, 110), pkinMat);
    pkinBase.position.set(400, 72.5, -5200);
    epwaGrp.add(pkinBase);
    const pkinSpire = new THREE.Mesh(new THREE.ConeGeometry(28, 92, 4), pkinMat);
    pkinSpire.position.set(400, 191, -5200);
    epwaGrp.add(pkinSpire);
    for (const [bx, bz, bh, bw] of [
      [150, -5100, 210, 44], [640, -5300, 240, 48], [860, -5150, 185, 42],
      [-120, -5250, 195, 45], [280, -5450, 260, 46],
    ]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bw), cityMat);
      b.position.set(bx, bh * 0.5, bz);
      epwaGrp.add(b);
    }
    // Red & white EPWA ATC tower accent
    const epwaTower = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 5.4, 52, 10), pkinMat);
    epwaTower.position.set(-420, 26, -1550);
    epwaGrp.add(epwaTower);
    epwaGrp.visible = false;
    this.airportGroups.epwa = epwaGrp;
    this.scene.add(epwaGrp);

    // 4. GDAŃSK (EPGD) — Amber terminal accent + Pomeranian pine tree border!
    const epgdGrp = new THREE.Group();
    const amberMat = new THREE.MeshStandardMaterial({ color: 0xd98a2b, roughness: 0.35, metalness: 0.32 });
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x1e3f22, roughness: 0.94, flatShading: true });
    const gdaRoof = new THREE.Mesh(new THREE.BoxGeometry(190, 6, 48), amberMat);
    gdaRoof.position.set(-340, 18, -1100);
    epgdGrp.add(gdaRoof);
    const pineGeo = new THREE.ConeGeometry(8, 22, 6);
    const pineInst = new THREE.InstancedMesh(pineGeo, pineMat, 90);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 90; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const px = side * (95 + ((i * 37) % 240));
      const pz = -2800 + ((i * 97) % 4200);
      dummy.position.set(px, 10, pz);
      const sc = 0.8 + ((i * 19) % 10) * 0.08;
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      pineInst.setMatrixAt(i, dummy.matrix);
    }
    pineInst.instanceMatrix.needsUpdate = true;
    epgdGrp.add(pineInst);
    epgdGrp.visible = false;
    this.airportGroups.epgd = epgdGrp;
    this.scene.add(epgdGrp);
  }

  setAirport(airport, surfaceCondition = 'dry') {
    if (!airport) return;
    this.currentAirportId = airport.id;

    // 1. Reuse or generate crisp runway texture with matching designators & length!
    let tex = this.runwayTexturesCache.get(airport.id);
    if (!tex) {
      tex = this._createRunwayTexture(
        airport.eastNum,
        airport.eastLetter,
        airport.westNum,
        airport.westLetter,
        airport.runwayLenM
      );
      this.runwayTexturesCache.set(airport.id, tex);
    }
    if (this.activeRunwayMat) {
      this.activeRunwayMat.map = tex;
      this.activeRunwayMat.needsUpdate = true;
    }

    // 2. Scale & reposition active runway & shoulder plane (base PlaneGeometry is EGLL 50 x 3902)
    if (this.activeRunwayMesh) {
      this.activeRunwayMesh.scale.set(
        airport.runwayWidthM / EGLL_RWY_WIDTH,
        airport.runwayLenM / EGLL_RWY_LEN,
        1
      );
      this.activeRunwayMesh.position.set(0, 0.0, -airport.runwayLenM / 2);
    }
    if (this.activeShoulderMesh) {
      this.activeShoulderMesh.scale.set(
        (airport.runwayWidthM + 16) / 66,
        (airport.runwayLenM + 140) / (EGLL_RWY_LEN + 140),
        1
      );
      this.activeShoulderMesh.position.set(0, -0.16, -airport.runwayLenM / 2);
    }
    if (this.endBarMesh) {
      this.endBarMesh.position.set(0, 0, -airport.runwayLenM - 2);
    }

    // 3. Toggle Heathrow-specific parallel runway / reservoirs vs. other airport landmarks!
    const isEgll = airport.id === 'egll';
    this.rwy27LGroup.visible = isEgll;
    this.reservoirsGroup.visible = isEgll;
    if (this.skylineGroup) {
      this.skylineGroup.visible = isEgll && (this.lastScenerySetting !== 'low');
    }
    for (const [id, grp] of Object.entries(this.airportGroups)) {
      grp.visible = (id === airport.id);
    }

    this.setSurfaceCondition(surfaceCondition);
  }

  setSurfaceCondition(cond = 'dry') {
    this.currentSurface = cond;
    if (!this.activeRunwayMat) return;
    if (cond === 'wet') {
      this.activeRunwayMat.roughness = 0.24;
      this.activeRunwayMat.metalness = 0.32;
      this.activeRunwayMat.envMapIntensity = 1.65;
    } else if (cond === 'icy') {
      this.activeRunwayMat.roughness = 0.14;
      this.activeRunwayMat.metalness = 0.42;
      this.activeRunwayMat.envMapIntensity = 1.85;
    } else {
      this.activeRunwayMat.roughness = 0.78;
      this.activeRunwayMat.metalness = 0.06;
      this.activeRunwayMat.envMapIntensity = 0.90;
    }
    this.activeRunwayMat.needsUpdate = true;
  }

  spawnTireSmoke(worldPos, impactFpm = 180) {
    const count = Math.min(9, Math.max(3, Math.round(impactFpm / 45)));
    let spawned = 0;
    const limit = Math.min(this.smokeParticles.length, this.maxSmokeParticles);
    for (let i = 0; i < limit; i++) {
      const p = this.smokeParticles[i];
      if (p.age >= p.maxAge) {
        p.age = 0;
        p.maxAge = 1.6 + Math.random() * 1.2;
        p.mesh.visible = true;
        p.mesh.position.set(
          worldPos.x + (Math.random() - 0.5) * 0.7,
          0.35 + Math.random() * 0.3,
          worldPos.z + (Math.random() - 0.5) * 1.0
        );
        p.mesh.scale.setScalar(0.8 + Math.random() * 0.6);
        p.vel.set((Math.random() - 0.5) * 3.5, 0.8 + Math.random() * 1.5, 4.0 + Math.random() * 4.0);
        spawned++;
        if (spawned >= count) break;
      }
    }
  }

  update(dt, aircraftPos) {
    this.time += dt;

    // 1. Keep Sky Dome & Shadow Camera centered smoothly on the aircraft
    this.skyMesh.position.copy(aircraftPos);
    if (this.sunOffset) {
      this.sunLight.position.copy(aircraftPos).add(this.sunOffset);
      this.sunLight.target.position.copy(aircraftPos);
    }

    // 2. Dynamic 4-Light PAPI Glideslope Indicator on Heathrow RWY 27R
    const distToPapi = Math.max(10, aircraftPos.z - (-300));
    const angleDeg = Math.atan2(Math.max(0, aircraftPos.y), distToPapi) * (180 / Math.PI);
    const thresholds = [3.45, 3.15, 2.85, 2.55];
    for (let i = 0; i < 4; i++) {
      const isWhite = angleDeg >= thresholds[i];
      this.papiLights[i].mat.color.setHex(isWhite ? 0xffffff : 0xff1c1c);
      const s = THREE.MathUtils.clamp(1.0 + distToPapi / 1400, 1.0, 3.8);
      this.papiLights[i].mesh.scale.setScalar(s);
    }

    // 3. Sequential Flashing "Rabbit" Strobe Lights + 87 m Heathrow Tower Beacon!
    const nRab = this.rabbitStrobes.length;
    const activeIdx = Math.floor((this.time * 28) % nRab);
    for (let i = 0; i < nRab; i++) {
      this.rabbitStrobes[i].visible = (i === activeIdx);
    }
    if (this.towerBeacon) {
      this.towerBeacon.visible = Math.sin(this.time * 4.2) > -0.25;
    }

    // 4. Update Tire Smoke Puffs
    for (const p of this.smokeParticles) {
      if (p.age < p.maxAge) {
        p.age += dt;
        const frac = p.age / p.maxAge;
        p.mesh.position.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(Math.max(0, 1 - dt * 1.4));
        const sc = 0.9 + frac * 4.6;
        p.mesh.scale.setScalar(sc);
        p.mesh.material.opacity = (1 - frac) * (1 - frac) * 0.58;
        if (p.age >= p.maxAge) p.mesh.visible = false;
      }
    }
  }
}
