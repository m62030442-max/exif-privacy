// The globe. Land is drawn as dots; a photo's GPS position becomes a red pin
// the globe turns to face, and wiping the photo pulls the pin out again.
import * as THREE from "../vendor/three.module.min.js";
import { LAND } from "./land.js";

const R = 1.5;
const DEG = Math.PI / 180;

function toVec(lat, lon, r = R) {
  const phi = (90 - lat) * DEG, th = (lon + 180) * DEG;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
}

function dotTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.55, "rgba(255,255,255,0.9)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function createScene(canvas, { onPin } = {}) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    document.documentElement.classList.add("no-webgl");
    return null;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  camera.position.set(0, 0, 8);

  const glow = new THREE.Color("#45c4ff");

  const root = new THREE.Group();   // placement + mouse parallax
  const tilt = new THREE.Group();   // latitude
  const spin = new THREE.Group();   // longitude
  scene.add(root);
  root.add(tilt);
  tilt.add(spin);

  // ocean: dark body with a rim that takes the glow colour
  const ocean = new THREE.Mesh(
    new THREE.SphereGeometry(R, 96, 96),
    new THREE.ShaderMaterial({
      uniforms: { uGlow: { value: glow } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uGlow; varying vec3 vN; varying vec3 vV;
        void main(){ float f = pow(1. - max(dot(vN, vV), 0.), 2.6);
          vec3 base = vec3(0.018, 0.04, 0.08);
          gl_FragColor = vec4(base + uGlow*f*0.75, 1.); }`,
    }),
  );
  spin.add(ocean);

  // atmosphere halo
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(R * 1.16, 64, 64),
    new THREE.ShaderMaterial({
      uniforms: { uGlow: { value: glow } },
      vertexShader: `varying vec3 vN; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uGlow; varying vec3 vN; varying vec3 vV;
        void main(){ float f = pow(max(dot(vN, vV), 0.), 3.0); gl_FragColor = vec4(uGlow, f*0.55); }`,
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  root.add(halo);

  // land dots
  const pos = new Float32Array(LAND.length / 2 * 3);
  for (let i = 0; i < LAND.length; i += 2) {
    const v = toVec(LAND[i] / 10, LAND[i + 1] / 10, R * 1.004);
    pos.set([v.x, v.y, v.z], (i / 2) * 3);
  }
  const landGeo = new THREE.BufferGeometry();
  landGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const landMat = new THREE.PointsMaterial({
    size: 0.034, map: dotTexture(), transparent: true, depthWrite: false,
    color: glow.clone().lerp(new THREE.Color("#ffffff"), 0.35), opacity: 0.9,
  });
  spin.add(new THREE.Points(landGeo, landMat));

  // background stars
  const starPos = new Float32Array(900 * 3);
  for (let i = 0; i < 900; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(18 + Math.random() * 20);
    starPos.set([v.x, v.y, v.z], i * 3);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ size: 0.07, map: dotTexture(), transparent: true, opacity: 0.5, depthWrite: false }));
  scene.add(stars);

  // pin: beam + head + pulse rings, built once and moved around
  const RED = new THREE.Color("#ff4d6a");
  const pin = new THREE.Group();
  const beamMat = new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.004, 1, 12, 1, true), beamMat);
  beam.position.y = 0.5;
  const beamWrap = new THREE.Group();
  beamWrap.add(beam);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.045, 24, 24), new THREE.MeshBasicMaterial({ color: "#ffd0d8" }));
  const rings = [0, 1, 2].map(() => {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(0.06, 0.075, 48),
      new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    m.rotation.x = -Math.PI / 2;
    pin.add(m);
    return m;
  });
  pin.add(beamWrap, head);
  pin.visible = false;
  spin.add(pin);
  const pinState = { len: 0, ring: 0 };
  let locTl = null;

  function placePin(lat, lon) {
    const p = toVec(lat, lon, R * 1.002);
    pin.position.copy(p);
    pin.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().normalize());
  }

  // layout: globe beside the panel on wide screens, above it on narrow ones
  let wide = true;
  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const halfH = Math.tan((camera.fov / 2) * DEG) * camera.position.z;
    const halfW = halfH * camera.aspect;
    wide = w >= 900;
    const rtl = document.documentElement.dir === "rtl";
    if (wide) {
      root.position.set((rtl ? -1 : 1) * halfW * 0.48, 0, 0);
      root.scale.setScalar(Math.min(halfW * 0.36, halfH * 0.75) / R);
    } else {
      root.position.set(0, halfH * 0.58, 0);
      root.scale.setScalar(Math.min(halfW * 0.72, halfH * 0.36) / R);
    }
  }
  addEventListener("resize", resize);
  resize();

  // gentle parallax
  const mouse = { x: 0, y: 0 };
  addEventListener("pointermove", (e) => {
    mouse.x = e.clientX / innerWidth - 0.5;
    mouse.y = e.clientY / innerHeight - 0.5;
  });

  let idleSpin = true;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tmp = new THREE.Vector3(), nrm = new THREE.Vector3(), camDir = new THREE.Vector3();
  const clock = new THREE.Clock();

  function frame() {
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    if (idleSpin && !reduce) spin.rotation.y += dt * 0.12;
    root.rotation.y += (mouse.x * 0.25 - root.rotation.y) * 0.05;
    root.rotation.x += (mouse.y * 0.15 - root.rotation.x) * 0.05;
    stars.rotation.y = t * 0.004;

    if (pin.visible) {
      beamWrap.scale.set(1, Math.max(pinState.len, 0.0001) * 0.55, 1);
      head.position.y = pinState.len * 0.55;
      head.scale.setScalar(Math.max(pinState.len, 0.0001));
      rings.forEach((m, i) => {
        const k = ((t * 0.6 + i / 3) % 1);
        m.scale.setScalar(1 + k * 3.5);
        m.material.opacity = (1 - k) * 0.85 * pinState.ring;
      });
      // label follows the pin head on screen
      head.getWorldPosition(tmp);
      pin.getWorldPosition(nrm);
      root.getWorldPosition(camDir);
      const facing = nrm.sub(camDir).normalize().dot(camera.position.clone().sub(tmp).normalize());
      tmp.project(camera);
      onPin?.({ x: (tmp.x + 1) / 2 * innerWidth, y: (1 - tmp.y) / 2 * innerHeight, visible: facing > 0.15 && pinState.len > 0.6 });
    } else {
      onPin?.({ visible: false });
    }

    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  const shortest = (from, to) => from + ((((to - from) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;

  return {
    relayout: resize,
    setGlow(hex) {
      const c = new THREE.Color(hex);
      gsap.to(glow, { r: c.r, g: c.g, b: c.b, duration: 0.8, ease: "power2.out" });
      const lc = c.clone().lerp(new THREE.Color("#ffffff"), 0.35);
      gsap.to(landMat.color, { r: lc.r, g: lc.g, b: lc.b, duration: 0.8 });
    },
    /** Quick spin while a file is read. */
    scan() {
      gsap.to(spin.rotation, { y: spin.rotation.y + Math.PI * 0.8, duration: 0.9, ease: "power2.inOut" });
    },
    /** Turn the globe to face the position, then raise the pin. */
    locate(lat, lon) {
      idleSpin = false;
      placePin(lat, lon);
      pin.visible = true;
      pinState.len = 0; pinState.ring = 0;
      const targetY = shortest(spin.rotation.y, -Math.PI / 2 - lon * DEG);
      const zoom = wide ? 1.08 : 1.05;
      locTl?.kill();
      const tl = locTl = gsap.timeline();
      tl.to(spin.rotation, { y: targetY, duration: reduce ? 0 : 1.8, ease: "power3.inOut" }, 0)
        .to(tilt.rotation, { x: lat * DEG, duration: reduce ? 0 : 1.8, ease: "power3.inOut" }, 0)
        .to(tilt.scale, { x: zoom, y: zoom, z: zoom, duration: reduce ? 0 : 1.8, ease: "power3.inOut" }, 0)
        .to(halo.scale, { x: zoom, y: zoom, z: zoom, duration: reduce ? 0 : 1.8, ease: "power3.inOut" }, 0)
        .to(pinState, { len: 1, duration: reduce ? 0 : 0.7, ease: "back.out(2.2)" }, reduce ? 0 : 1.5)
        .to(pinState, { ring: 1, duration: 0.4 }, reduce ? 0 : 1.7);
      return tl;
    },
    /** Pull the pin back into the ground. */
    wipe() {
      locTl?.kill();
      locTl = null;
      if (!pin.visible) return gsap.timeline();
      return gsap.timeline()
        .to(pinState, { ring: 0, duration: 0.3 })
        .to(pinState, { len: 0, duration: reduce ? 0 : 0.6, ease: "back.in(2)" }, 0)
        .add(() => { pin.visible = false; });
    },
    /** Back to the idle spinning globe. */
    reset() {
      locTl?.kill();
      pin.visible = false;
      idleSpin = true;
      gsap.to(tilt.rotation, { x: 0.35, duration: 1.2, ease: "power2.inOut" });
      gsap.to([tilt.scale, halo.scale], { x: 1, y: 1, z: 1, duration: 1.2, ease: "power2.inOut" });
    },
    init() { tilt.rotation.x = 0.35; spin.rotation.y = -Math.PI / 2 - 40 * DEG; },
  };
}
