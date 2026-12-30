import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { AgentState } from "../types";
import type { AudioQueuePlayer } from "../utils/audioQueue";

interface AvatarCanvasProps {
  avatarUrl: string;
  agentState: AgentState;
  player: AudioQueuePlayer;
}

interface MorphMesh {
  mesh: THREE.Mesh;
  dict: Record<string, number>;
  influences: number[];
}

// Maps phonetic viseme buckets -> Oculus viseme & ARKit fallback morph targets
const VISEME_SHAPES: Record<string, Record<string, number>> = {
  sil: {},
  aa: { viseme_aa: 0.9, jawOpen: 0.62, mouthOpen: 0.55 },
  E: { viseme_E: 0.85, jawOpen: 0.34, mouthSmileLeft: 0.25, mouthSmileRight: 0.25 },
  I: { viseme_I: 0.85, jawOpen: 0.22, mouthSmileLeft: 0.38, mouthSmileRight: 0.38 },
  O: { viseme_O: 0.9, jawOpen: 0.45, mouthFunnel: 0.55, mouthPucker: 0.3 },
  U: { viseme_U: 0.85, jawOpen: 0.22, mouthPucker: 0.68, mouthFunnel: 0.35 },
  PP: { viseme_PP: 0.9, mouthClose: 0.75, mouthPressLeft: 0.5, mouthPressRight: 0.5 },
  FF: { viseme_FF: 0.85, mouthUpperUpLeft: 0.35, mouthUpperUpRight: 0.35, mouthLowerDownLeft: 0.25 },
  TH: { viseme_TH: 0.8, jawOpen: 0.24, tongueOut: 0.3 },
  SS: { viseme_SS: 0.8, jawOpen: 0.14, mouthSmileLeft: 0.22, mouthSmileRight: 0.22 },
  DD: { viseme_DD: 0.78, jawOpen: 0.28 },
  nn: { viseme_nn: 0.75, jawOpen: 0.2 },
  RR: { viseme_RR: 0.78, jawOpen: 0.26, mouthFunnel: 0.28 },
  kk: { viseme_kk: 0.78, jawOpen: 0.32 },
  CH: { viseme_CH: 0.82, jawOpen: 0.26, mouthFunnel: 0.4 },
};

const MOUTH_KEYS = Array.from(
  new Set(Object.values(VISEME_SHAPES).flatMap((m) => Object.keys(m)))
);

export function AvatarCanvas({ avatarUrl, agentState, player }: AvatarCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<AgentState>(agentState);
  stateRef.current = agentState;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    setLoading(true);
    setLoadError(null);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      28,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      50
    );
    camera.position.set(0, 1.56, 1.15);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Studio 3-point portrait lighting
    const hemiLight = new THREE.HemisphereLight(0xf0f6ff, 0x1e293b, 1.05);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4ea, 1.9);
    keyLight.position.set(1.4, 2.2, 2.0);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xb9d9ff, 0.75);
    fillLight.position.set(-1.8, 1.5, 1.2);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
    rimLight.position.set(0, 2.1, -1.8);
    scene.add(rimLight);

    let rootObj: THREE.Object3D | null = null;
    let headBone: THREE.Object3D | null = null;
    let neckBone: THREE.Object3D | null = null;
    const morphMeshes: MorphMesh[] = [];
    const baseHeadRot = new THREE.Euler();
    const baseNeckRot = new THREE.Euler();

    const loader = new GLTFLoader();
    let disposed = false;

    loader.load(
      avatarUrl,
      (gltf) => {
        if (disposed) return;
        rootObj = gltf.scene;
        scene.add(rootObj);

        rootObj.traverse((child) => {
          if (child instanceof THREE.Mesh && child.morphTargetDictionary && child.morphTargetInfluences) {
            morphMeshes.push({
              mesh: child,
              dict: child.morphTargetDictionary,
              influences: child.morphTargetInfluences,
            });
          }
          const name = child.name.toLowerCase();
          if (!headBone && (name === "head" || name.endsWith("head"))) {
            headBone = child;
            baseHeadRot.copy(child.rotation);
          }
          if (!neckBone && (name === "neck" || name.endsWith("neck"))) {
            neckBone = child;
            baseNeckRot.copy(child.rotation);
          }
        });

        // Auto-frame portrait camera on the avatar's head & upper shoulders
        rootObj.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(rootObj);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());

        const focusY = headBone
          ? new THREE.Vector3().setFromMatrixPosition((headBone as THREE.Object3D).matrixWorld).y + 0.03
          : box.max.y - size.y * 0.14;

        const dist = Math.max(0.68, Math.min(1.15, size.y * 0.52));
        camera.position.set(center.x, focusY + 0.02, center.z + dist);
        camera.lookAt(center.x, focusY - 0.02, center.z);

        setLoading(false);
      },
      undefined,
      () => {
        if (disposed) return;
        setLoading(false);
        setLoadError(
          "Could not load 3D avatar model. Place a realistic .glb in frontend/public/models/avatar.glb or upload one below."
        );
      }
    );

    const setMorph = (name: string, target: number, speed: number) => {
      for (const item of morphMeshes) {
        const idx = item.dict[name];
        if (idx !== undefined) {
          item.influences[idx] = THREE.MathUtils.lerp(item.influences[idx], target, speed);
        }
      }
    };

    const clock = new THREE.Clock();
    let nextBlinkTime = 2.4;
    let blinkProgress = 0;
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const currentState = stateRef.current;

      // 1. Real-Time Lip-Sync
      const frame = player.getLipSyncFrame();
      const targetShape = frame.active ? VISEME_SHAPES[frame.viseme] ?? {} : {};
      const lerpSpeed = frame.active ? Math.min(1, dt * 24) : Math.min(1, dt * 18);

      for (const key of MOUTH_KEYS) {
        const baseWeight = targetShape[key] ?? 0;
        let value = frame.active ? baseWeight * frame.weight : 0;
        // Subtle friendly resting smile when listening/idle
        if (!frame.active && (key === "mouthSmileLeft" || key === "mouthSmileRight")) {
          value = currentState === "listening" ? 0.16 : 0.08;
        }
        setMorph(key, value, lerpSpeed);
      }

      // 2. Natural Eye Blinking
      if (t >= nextBlinkTime) {
        blinkProgress = 1;
        nextBlinkTime = t + 2.6 + Math.random() * 3.2;
      }
      if (blinkProgress > 0) {
        blinkProgress = Math.max(0, blinkProgress - dt * 7.5);
        const blinkWeight = Math.sin(blinkProgress * Math.PI);
        setMorph("eyeBlinkLeft", blinkWeight, 0.7);
        setMorph("eyeBlinkRight", blinkWeight, 0.7);
      } else {
        setMorph("eyeBlinkLeft", 0, 0.35);
        setMorph("eyeBlinkRight", 0, 0.35);
      }

      // 3. State-Driven Facial Expressions
      const browTarget =
        currentState === "thinking"
          ? 0.28
          : currentState === "speaking"
            ? 0.12 + frame.amplitude * 0.22
            : currentState === "listening"
              ? 0.1
              : 0;
      setMorph("browInnerUp", browTarget, dt * 6);
      setMorph("eyeLookUpLeft", currentState === "thinking" ? 0.22 : 0, dt * 5);
      setMorph("eyeLookUpRight", currentState === "thinking" ? 0.22 : 0, dt * 5);

      // 4. Subtle Breathing & Natural Head Motion
      if (headBone) {
        const speakEnergy = frame.active ? 0.045 * (0.4 + frame.amplitude) : 0;
        const targetYaw =
          Math.sin(t * 0.55) * 0.045 +
          (currentState === "thinking" ? 0.07 : 0) +
          Math.sin(t * 2.2) * speakEnergy;
        const targetPitch =
          Math.sin(t * 0.8) * 0.02 +
          (currentState === "listening" ? 0.03 : 0) -
          (currentState === "thinking" ? 0.04 : 0) +
          Math.cos(t * 3.1) * speakEnergy * 0.8;
        const targetRoll =
          Math.sin(t * 0.4) * 0.02 + (currentState === "listening" ? 0.035 : 0);

        headBone.rotation.y = THREE.MathUtils.lerp(
          headBone.rotation.y,
          baseHeadRot.y + targetYaw,
          dt * 4
        );
        headBone.rotation.x = THREE.MathUtils.lerp(
          headBone.rotation.x,
          baseHeadRot.x + targetPitch,
          dt * 4
        );
        headBone.rotation.z = THREE.MathUtils.lerp(
          headBone.rotation.z,
          baseHeadRot.z + targetRoll,
          dt * 4
        );
      }
      if (neckBone) {
        neckBone.rotation.x = THREE.MathUtils.lerp(
          neckBone.rotation.x,
          baseNeckRot.x + Math.sin(t * 1.1) * 0.012,
          dt * 3
        );
      }

      renderer.render(scene, camera);
    };

    animate();

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      renderer.dispose();
    };
  }, [avatarUrl, player]);

  const ringColor =
    agentState === "listening"
      ? "ring-emerald-500/70 shadow-emerald-500/20"
      : agentState === "thinking"
        ? "ring-amber-500/70 shadow-amber-500/20"
        : agentState === "speaking"
          ? "ring-sky-500/80 shadow-sky-500/25"
          : agentState === "error"
            ? "ring-rose-500/70 shadow-rose-500/20"
            : "ring-slate-300 shadow-slate-400/30";

  return (
    <div
      className={`relative h-full w-full overflow-hidden rounded-3xl bg-radial from-white via-slate-200 to-zinc-300 ring-2 shadow-xl transition-all duration-500 ${ringColor}`}
    >
      {/* Animated ambient aura for active states */}
      {(agentState === "listening" || agentState === "speaking" || agentState === "thinking") && (
        <div
          className={`pointer-events-none absolute inset-4 rounded-2xl border-2 opacity-50 animate-pulse-ring ${
            agentState === "listening"
              ? "border-emerald-500"
              : agentState === "speaking"
                ? "border-sky-500"
                : "border-amber-500"
          }`}
        />
      )}

      <div ref={containerRef} className="h-full w-full" />

      {loading && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-100/80 backdrop-blur-xs">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-sky-600 border-t-transparent" />
          <p className="mt-3 text-sm font-medium text-slate-700">Loading realistic human avatar...</p>
        </div>
      )}

      {loadError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-100/90">
          <p className="max-w-md text-sm text-rose-700">{loadError}</p>
        </div>
      )}
    </div>
  );
}
