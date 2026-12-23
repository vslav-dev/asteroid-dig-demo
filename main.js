import * as T from "three";
import { version } from "./package.json";
import { asteroid } from "./terrain.js";

const $ = (selector) => document.querySelector(selector);
$("#version").textContent = "v" + version;
const canvas = $("canvas");
const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
const camera = new T.PerspectiveCamera(40, 1, 0.5, 2000);
const scene = new T.Scene();
const body = new T.Group();
const pivot = new T.Group();
pivot.add(body);
scene.add(pivot);

const stars = new T.BufferGeometry();
const sky = [];
for (let i = 0; i < 14000; i++) {
  sky.push(...new T.Vector3().randomDirection().multiplyScalar(950).toArray());
}
stars.setAttribute("position", new T.Float32BufferAttribute(sky, 3));
scene.add(
  new T.Points(
    stars,
    new T.PointsMaterial({
      sizeAttenuation: false,
      size: 1,
      color: 0xb9d6ff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    }),
  ),
);

const rock = asteroid();
const initialCenter = rock.center;
const gravityCenter = { value: initialCenter.clone() };
const brush = { value: new T.Vector3() };
const radius = { value: 12 };
const material = new T.ShaderMaterial({
  uniforms: { brush, radius, gravityCenter },
  vertexShader: `
    varying vec3 local, eye;
    void main(){
      local = position;
      eye = (modelViewMatrix * vec4(position,1.)).xyz;
      gl_Position = projectionMatrix * vec4(eye,1.);
    }`,
  fragmentShader: `
    uniform vec3 brush, gravityCenter;
    uniform float radius;
    varying vec3 local, eye;
    void main(){
      vec3 n = normalize(cross(dFdx(eye), dFdy(eye)));
      vec3 view = normalize(-eye);
      float sun = max(0., dot(n, normalize(vec3(-.75,.84,.52))));
      float rim = pow(1. - clamp(dot(n,view),0.,1.), 3.);
      vec3 color = vec3(.38,.39,.40)*(.24 + sun*1.38);
      color += vec3(.16,.19,.22)*rim;
      color *= .28 + .72*smoothstep(30.,100.,length(local-gravityCenter));
      float d = length(local-brush) - radius;
      float aa = max(.015,fwidth(d));
      float edge = 1.-smoothstep(.65*aa,1.65*aa,abs(d));
      color = mix(color,vec3(.20,1.,.74),max(edge,.16*(1.-smoothstep(-aa,aa,d))));
      gl_FragColor = vec4(color,1.);
      #include <colorspace_fragment>
    }`,
});
const meshes = new Map();
function syncSurface() {
  const center = rock.center;
  gravityCenter.value.copy(center);
  body.position.copy(center).negate();
  $("#shift").textContent = rock.chunks.size
    ? center.distanceTo(initialCenter).toFixed(2) + " м"
    : "—";
  for (const key of rock.dirty) {
    const old = meshes.get(key);
    if (old) {
      body.remove(old);
      old.geometry.dispose();
      meshes.delete(key);
    }
    const data = rock.chunks.get(key);
    if (!data) continue;
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.BufferAttribute(data.positions, 3));
    geometry.setIndex(new T.BufferAttribute(data.indices, 1));
    geometry.computeBoundingSphere();
    const mesh = new T.Mesh(geometry, material);
    meshes.set(key, mesh);
    body.add(mesh);
  }
  rock.dirty.clear();
}
syncSurface();

const ray = new T.Raycaster();
const pointer = new T.Vector2();
let distance = 0,
  home;
let press, cursor;
function hit(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.set(
    (2 * (e.clientX - rect.left)) / rect.width - 1,
    1 - (2 * (e.clientY - rect.top)) / rect.height,
  );
  camera.updateMatrixWorld();
  pivot.updateMatrixWorld();
  ray.setFromCamera(pointer, camera);
  const pick = ray.intersectObject(body)[0];
  return pick && body.worldToLocal(pick.point);
}
function draw(e) {
  cursor = e;
  const point = e && press?.button !== 2 && hit(e);
  if (point) brush.value.copy(point);
  else brush.value.setScalar(1000);
  canvas.style.cursor =
    press?.button === 2 ? "grabbing" : point ? "crosshair" : "default";
  renderer.render(scene, camera);
}
function resize() {
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const { clientWidth, clientHeight } = canvas;
  renderer.setSize(clientWidth, clientHeight, false);
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
  const overview = !distance || distance === home;
  home = Math.max(448, 365 / camera.aspect);
  distance = camera.position.z = overview ? home : Math.min(home, distance);
  draw();
}
window.addEventListener("resize", resize);
resize();

let animated = true;
let frame = 0;
let lastTick = 0;

function animate(time) {
  frame = 0;
  if (!rock.moving) return;
  if (time - lastTick < 32) {
    frame = requestAnimationFrame(animate);
    return;
  }
  lastTick = time;
  rock.settle(true);
  refresh(cursor);
}

function setMode(enabled) {
  animated = enabled;
  $("#instant").setAttribute("aria-pressed", !animated);
  $("#animated").setAttribute("aria-pressed", animated);
  if (!animated && rock.moving) {
    rock.settle();
    refresh();
  }
}
$("#instant").onclick = () => setMode(false);
$("#animated").onclick = () => setMode(true);

const victory = $("#victory");
$("#next").onclick = () => location.reload();

function refresh(e) {
  syncSurface();
  $("output").textContent = Math.round(rock.mined).toLocaleString("ru");
  $("#undo").disabled = $("#reset").disabled = !rock.canUndo;
  if (rock.depleted && victory.hidden) {
    endPress();
    $("#result").textContent = $("output").textContent;
    victory.hidden = false;
    $("#next").focus({ preventScroll: true });
  } else if (!rock.depleted) {
    victory.hidden = true;
  }
  if (rock.moving && !frame) frame = requestAnimationFrame(animate);
  draw(e);
}
const angle = $("#angle");
angle.oninput = () => {
  rock.angle = angle.valueAsNumber;
  $("#degrees").textContent = angle.value + "°";
};
angle.oninput();

const speed = $("#speed");
speed.oninput = () => {
  $("#rate").textContent = speed.value + "/с";
};
speed.oninput();

function scoop() {
  const point = hit(press);
  if (!point) return;
  if (!rock.dig(point, radius.value, animated)) return;
  refresh(press);
}

function endPress() {
  if (!press) return;
  clearTimeout(press.delay);
  clearInterval(press.repeat);
  press = null;
}

function stop(e) {
  if (!press || (e.pointerId !== undefined && e.pointerId !== press.pointerId))
    return;
  endPress();
  draw(e.type === "pointerup" ? e : undefined);
}

canvas.oncontextmenu = (e) => e.preventDefault();
canvas.onpointerdown = (e) => {
  if (rock.depleted || press || (e.button !== 0 && e.button !== 2)) return;
  canvas.setPointerCapture(e.pointerId);
  press = {
    pointerId: e.pointerId,
    button: e.button,
    clientX: e.clientX,
    clientY: e.clientY,
  };
  if (e.button === 2) {
    draw();
    return;
  }
  scoop();
  if (!press) return;
  const interval = 1000 / speed.valueAsNumber;
  press.delay = setTimeout(
    () => {
      scoop();
      if (press) press.repeat = setInterval(scoop, interval);
    },
    Math.max(200, interval),
  );
};
canvas.onpointermove = (e) => {
  if (press) {
    if (press.pointerId !== e.pointerId) return;
    if (!(e.buttons & (press.button === 2 ? 2 : 1))) return stop(e);
    if (press.button === 2) {
      const scale = (0.0073 * (distance - 100)) / canvas.clientHeight;
      pivot.rotateOnWorldAxis(
        new T.Vector3(0, 1, 0),
        (e.clientX - press.clientX) * scale,
      );
      pivot.rotateOnWorldAxis(
        new T.Vector3(1, 0, 0),
        (e.clientY - press.clientY) * scale,
      );
    }
    press.clientX = e.clientX;
    press.clientY = e.clientY;
  }
  draw(e);
};
canvas.onpointerup =
  canvas.onpointercancel =
  canvas.onlostpointercapture =
    stop;
window.addEventListener("blur", stop);
canvas.onpointerleave = () => draw();
canvas.onwheel = (e) => {
  e.preventDefault();
  const delta = e.deltaY * (e.deltaMode ? 16 : 1);
  const next = T.MathUtils.clamp(
    100 + (distance - 100) * Math.exp(delta * 0.0016),
    129,
    home,
  );
  distance = camera.position.z = next;
  draw(e);
};
const sizes = document.querySelectorAll("[data-size]");
for (const button of sizes)
  button.onclick = () => {
    radius.value = Number(button.dataset.size);
    for (const b of sizes) b.setAttribute("aria-pressed", b === button);
    draw();
  };
$("#undo").onclick = () => {
  rock.restore();
  if (!animated) rock.settle();
  refresh();
};
$("#reset").onclick = () => {
  rock.reset();
  refresh();
};
