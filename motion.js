// 動作ファイル（VRMA / BVH / FBX / GLB）を読み、ミントの骨へ写す。スカート・髪・袖の揺れもここで計算する
import * as THREE from "three"; import {GLTFLoader} from "gltf";   // BVH と FBX を読む部品は、使うときに読み込む
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), qt = () => new THREE.Quaternion();

// ---- 骨の名前を、人型の部位名（LeftUpperArm など）に読み替える
const FING = {thumb: "Thumb", index: "Index", middle: "Middle", mid: "Middle", ring: "Ring", pinky: "Little", little: "Little"};
export function humanMap(bones) {
  const m = {}, spine = [], leg = {Left: [], Right: []}, fing = {}, set = (k, b) => { m[k] ??= b; };
  for (const b of bones) {
    let s = b.name.split(/[:|]/).pop().replace(/^mixamorig\d*_?/i, "").replace(/^J_(Bip|Sec|Adj)_/i, "").replace(/^(Bip\d*|ValveBiped|Character\d*|def|org)[ _.\-]/i, ""), side = "";
    if ((/^(l|left)[ _.\-]|[ _.\-](l|left)$/i.test(s) || /^[lL](?=[A-Z][a-z])/.test(s)) || /^left/i.test(s)) side = "Left";
    else if ((/^(r|right)[ _.\-]|[ _.\-](r|right)$/i.test(s) || /^[rR](?=[A-Z][a-z])/.test(s)) || /^right/i.test(s)) side = "Right";
    const n = (/^(left|right)/i.test(s) ? s.replace(/^(left|right)/i, "") : s.replace(/^[lrcLRC](?=[ _.\-]|[A-Z][a-z])/, "")).replace(/[ _.\-](l|r|c|left|right)$/i, "").toLowerCase().replace(/[ _.\-]/g, "");
    if (/end$|nub$|site$|twist|roll|ik|jnttip/.test(n) || /^ENDSITE$/i.test(b.name)) continue;
    const f = n.match(/^(?:hand|finger)?(thumb|index|middle|mid|ring|pinky|little)(?:finger)?(.*)$/);
    if (f && side) { (fing[side + FING[f[1]]] ??= []).push([b, f[2]]); continue; }
    if (!side) { if (/^(hips?|pelvis)$/.test(n)) set("Hips", b); else if (/^(spine|chest|upperchest|torso|abdomen|lowerback)\d*$/.test(n)) spine.push(b); else if (/^neck\d*$/.test(n)) set("Neck", b); else if (n === "head") set("Head", b); continue; }
    if (/^(shoulder|clavicle|collar)$/.test(n)) set(side + "Shoulder", b); else if (/^(arm|upperarm|uparm)$/.test(n)) set(side + "UpperArm", b); else if (/^(forearm|lowerarm|elbow)$/.test(n)) set(side + "LowerArm", b); else if (/^(hand|wrist)$/.test(n)) set(side + "Hand", b);
    else if (/^(upleg|upperleg|thigh)$/.test(n)) set(side + "UpperLeg", b); else if (/^(lowerleg|calf|shin|knee)$/.test(n)) set(side + "LowerLeg", b); else if (n === "leg") leg[side].push(b); else if (/^(foot|ankle)$/.test(n)) set(side + "Foot", b); else if (/^(toebase|toes?|ball)\d*$/.test(n)) set(side + "Toes", b);
  }
  for (const s of ["Left", "Right"]) for (const b of leg[s]) set(s + (m[s + "UpperLeg"] ? "LowerLeg" : "UpperLeg"), b);
  if (spine.length) { m.Spine = spine[0]; if (spine.length > 1) m.Chest = spine[spine.length - 1]; }
  for (const [k, L] of Object.entries(fing)) { let q = L.filter(([, t]) => !/meta/.test(t)).map(x => x[0]); if (q.length > 3) q = q.slice(q.length - 3); ["Proximal", "Intermediate", "Distal"].forEach((p, i) => { if (q[i]) m[k + p] = q[i]; }); }
  return m;
}
const vrmName = k => k[0].toUpperCase() + k.slice(1);

// ---- ファイルを読む → {root, clip, map}
export async function readMotion(buf, name) {
  const ext = name.toLowerCase().split(".").pop(); let root, clips, map = null, face = [], done = false;
  if (ext === "bvh") { const {BVHLoader} = await import("bvh"), r = new BVHLoader().parse(new TextDecoder().decode(buf)); root = new THREE.Group(); root.add(r.skeleton.bones[0]); clips = [r.clip]; }
  else if (ext === "fbx") { const {FBXLoader} = await import("fbx"); root = new FBXLoader().parse(buf, ""); clips = root.animations; }
  else if (["vrma", "glb", "gltf", "vrm"].includes(ext)) {
    const g = await new GLTFLoader().parseAsync(buf, ""); root = g.scene; clips = g.animations; const x = g.parser.json.extensions?.VRMC_vrm_animation; done = !!g.parser.json.asset.extras?.mintFinished;   // 書き出すときに首と足を仕上げてあるファイル
    if (x) {
      const node = i => g.parser.getDependency("node", i); map = {}; for (const [k, d] of Object.entries(x.humanoid.humanBones)) { const n = vrmName(k).replace("ThumbMetacarpal", "ThumbMETA"); map[n] = await node(d.node); }
      for (const s of ["Left", "Right"]) if (map[s + "ThumbMETA"]) { map[s + "ThumbIntermediate"] = map[s + "ThumbProximal"]; map[s + "ThumbProximal"] = map[s + "ThumbMETA"]; delete map[s + "ThumbMETA"]; }
      if (map.UpperChest) { map.Chest = map.UpperChest; delete map.UpperChest; }
      for (const [k, d] of Object.entries({...x.expressions?.preset, ...x.expressions?.custom})) face.push([k, await node(d.node)]);
    }
  } else throw Error("読めるのは .vrma .bvh .fbx .glb です");
  if (!clips?.length) throw Error("このファイルには動きが入っていません"); const clip = clips.reduce((a, b) => b.tracks.length > a.tracks.length ? b : a);
  if (!map) { const L = []; root.traverse(o => { if (o.isBone || /fbx|glb|gltf/.test(ext) && o.name && !o.isMesh) L.push(o); }); map = humanMap(L); }
  const need = ["Hips", "LeftUpperArm", "LeftLowerArm", "RightUpperArm", "RightLowerArm", "LeftUpperLeg", "LeftLowerLeg", "RightUpperLeg", "RightLowerLeg", "LeftFoot", "RightFoot"].filter(k => !map[k]);
  if (need.length) throw Error("人型の骨が見つかりません（" + need.slice(0, 4).join("、") + "）"); return {root, clip, map, face, name, done};
}

// ---- 向きの写し方。our: ミントの骨（初期の向きはすべて回転なし）
const NEXT = {Hips: "Spine", Spine: "Chest", Chest: "Neck", Neck: "Head", Shoulder: "UpperArm", UpperArm: "LowerArm", LowerArm: "Hand", Hand: "MiddleProximal", UpperLeg: "LowerLeg", LowerLeg: "Foot", Foot: "Toes"};
function nextOf(k) { const s = /^(Left|Right)/.exec(k)?.[0] || "", b = k.slice(s.length); if (NEXT[b]) return s + NEXT[b]; const f = b.replace("Proximal", "Intermediate"); if (f !== b) return k.replace("Proximal", "Intermediate"); return k.replace("Intermediate", "Distal"); }
// ---- 首と足の仕上げ。frames: [{rot: 骨の向き（ワールド）, hips: 腰の位置}] を直接書き換える
const DEG = Math.PI / 180, clamp = THREE.MathUtils.clamp, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const soft = (x, a, b) => { const m = Math.abs(x); return m <= a ? x : Math.sign(x) * (a + (b - a) * (1 - Math.exp(-(m - a) / (b - a)))); };   // a までは元のまま、その先は b へゆるやかに近づける
const median = a => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1] || 0; }, pct = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(p * (b.length - 1))]; };
const blur = (a, s) => { const r = Math.ceil(s * 3), w = []; for (let i = -r; i <= r; i++) w.push(Math.exp(-i * i / (2 * s * s))); return a.map((_, i) => { let v = 0, t = 0; for (let j = -r; j <= r; j++) { const x = a[clamp(i + j, 0, a.length - 1)]; v += x * w[j + r]; t += w[j + r]; } return v / t; }); };
/** 首: 胸に対する頭の向きから、撮影のときの傾きのずれ（ずっと続く傾き）を除き、曲がりすぎを抑えて、首と頭に4対6で分ける */
export function poiseHead(F) {
  if (!F[0]?.rot.Head || !F[0].rot.Chest) return; const E = F.map(f => new THREE.Euler().setFromQuaternion(f.rot.Chest.clone().invert().multiply(f.rot.Head), "YXZ")), m = k => median(E.map(e => e[k])), over = (x, a) => x - clamp(x, -a, a), y = over(m("y"), 10 * DEG), x = over(m("x"), 8 * DEG), z = over(m("z"), 3 * DEG);
  F.forEach((f, i) => { const e = E[i], q = qt().setFromEuler(new THREE.Euler(soft(e.x - x, 14 * DEG, 26 * DEG), soft(e.y - y, 25 * DEG, 50 * DEG), soft(e.z - z, 9 * DEG, 18 * DEG), "YXZ")); f.rot.Neck = f.rot.Chest.clone().multiply(qt().slerp(q, .4)); f.rot.Head = f.rot.Chest.clone().multiply(q); });
}
/** 手首: 30度までは元のまま、その先はゆるやかに48度へ近づける。強く反らすと、手が袖の外へ出る */
export function easeWrists(F) { for (const f of F) for (const s of ["Left", "Right"]) { const e = f.rot[s + "LowerArm"], h = f.rot[s + "Hand"]; if (!e || !h) continue; const w = e.clone().invert().multiply(h); if (w.w < 0) w.set(-w.x, -w.y, -w.z, -w.w); const g = 2 * Math.acos(Math.min(1, w.w)); if (g <= 30 * DEG) continue; const n = e.clone().multiply(qt().slerp(w, soft(g, 30 * DEG, 48 * DEG) / g)), d = n.clone().multiply(h.clone().invert()); for (const k in f.rot) if (k.startsWith(s) && /Thumb|Index|Middle|Ring|Little/.test(k)) f.rot[k].premultiply(d); f.rot[s + "Hand"] = n; } }
// 靴底の点（足首から見た位置。左右同じ）。toe はつま先の骨について動く点
const SOLE = [[0, -.09, -.05], [-.042, -.09, .055], [.025, -.09, .055], [0, -.09, .08]].map(p => v3(...p)), TIP = [[-.03, -.022, .012], [.02, -.022, .012], [-.013, -.022, .046]].map(p => v3(...p));
/** 足: 靴底を床に着け、着いている間は足を滑らせない。脚の角度はひざを曲げ直して合わせる */
export function groundFeet(F, rest, fps) {
  const n = F.length; if (n < 3) return; const SS = ["Left", "Right"], off = (a, b) => v3().subVectors(rest[b], rest[a]), H = {}, sec = s => Math.max(.6, s * fps);
  for (const s of SS) H[s] = {o: off("Hips", s + "UpperLeg"), a: off(s + "UpperLeg", s + "LowerLeg"), b: off(s + "LowerLeg", s + "Foot"), t: rest[s + "Toes"] ? off(s + "Foot", s + "Toes") : v3(0, -.068, .084)};
  const hip = (f, s) => H[s].o.clone().applyQuaternion(f.rot.Hips).add(f.hips), knee = (f, s) => H[s].a.clone().applyQuaternion(f.rot[s + "UpperLeg"]).add(hip(f, s)), ankle = (f, s) => H[s].b.clone().applyQuaternion(f.rot[s + "LowerLeg"]).add(knee(f, s));
  const speed = P => { const v = P.map((_, i) => { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); return P[a].distanceTo(P[b]) * fps / (b - a); }); return blur(v, sec(.03)); };
  const D = {};
  for (const s of SS) {
    const d = D[s] = {A: F.map(f => ankle(f, s)), goal: []}, h = d.A.map(p => p.y), lo = pct(h, .1), v = speed(d.A);
    // 止まっている足の傾きを平均し、その向きを平らとみなす
    const up = v3(); let c = 0; F.forEach((f, i) => { if (h[i] < lo + .025 && v[i] < .35) { up.add(v3(0, 1, 0).applyQuaternion(f.rot[s + "Foot"].clone().invert())); c++; } }); const cal = c > .04 * n && up.angleTo(v3(0, 1, 0)) < 75 * DEG ? qt().setFromUnitVectors(v3(0, 1, 0), up.normalize()) : qt();
    d.R = F.map(f => f.rot[s + "Foot"].clone().multiply(cal)); d.e = d.R.map(q => new THREE.Euler().setFromQuaternion(q, "YXZ"));
    d.place = i => {   // 足とつま先の向きから、靴底のいちばん低い点（足首からの高さ）と、床に触れる点を出す
      const L = SOLE.map(p => p.clone().applyQuaternion(d.R[i])), t = H[s].t.clone().applyQuaternion(d.R[i]); for (const p of TIP) L.push(p.clone().applyQuaternion(d.T[i]).add(t)); return {low: Math.min(...L.map(p => p.y)), ball: t.y < -.075 || d.pitch[i] > .1 ? t : L[0].clone().add(L[3]).multiplyScalar(.5)}; };
    d.pitch = d.e.map(e => e.x); d.T = d.R; const s0 = d.A.map((p, i) => p.y + d.place(i).low); d.floor = pct(s0, .08); d.s0 = s0; d.v = v;
  }
  const fl = Math.min(D.Left.floor, D.Right.floor); for (const s of SS) if (D[s].floor > fl + .13) D[s].floor = fl;   // 一度も着かない足
  // 低いほうの足がしばらく止まっていれば、高さがずれていても、その足で立っているとみなす
  const calm = (v, i) => { const r = Math.ceil(.12 * fps); let m = 0; for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) m = Math.max(m, v[j]); return 1 - smooth(.2, .4, m); };
  for (const s of SS) {
    const d = D[s], q = D[s === "Left" ? "Right" : "Left"], P = d.A.map((p, i) => d.place(i).ball.add(p)), v = speed(P), sp = d.v.map((x, i) => Math.min(x, v[i])), h = d.s0.map(x => x - d.floor);
    d.w = blur(h.map((x, i) => Math.max(calm(d.v, i) * (1 - smooth(-.02, .02, d.s0[i] - q.s0[i])), 1 - smooth(.004, .02, x), (1 - smooth(.025, .075, x)) * (1 - smooth(.35, .9, sp[i])))), sec(.045)), d.fw = d.w.map((w, i) => w * smooth(.35, .65, v3(0, 1, 0).applyQuaternion(d.R[i]).y));   // fw: 足首をどれだけ平らに直すか。靴底が下を向いていないとき（ひざ立ちなど）は直さない
    d.R = d.R.map((q, i) => { const e = d.e[i]; return q.clone().slerp(qt().setFromEuler(new THREE.Euler(Math.sign(e.x) * Math.max(0, Math.abs(e.x) - .21), e.y, 0, "YXZ")), d.fw[i]); }); d.pitch = d.R.map(q => new THREE.Euler().setFromQuaternion(q, "YXZ").x);
    // つま先: 着いている間は床に着けたまま、離れたら元のデータの曲がりへなめらかに移す。足首の向きに対する曲がりで決めるので、急に向きが変わらない
    const raw = F.map((f, i) => f.rot[s + "Toes"] ? -new THREE.Euler().setFromQuaternion(f.rot[s + "Foot"].clone().invert().multiply(f.rot[s + "Toes"]), "YXZ").x : 0), r0 = pct(raw, .1);
    d.T = d.R.map((q, i) => { const b = clamp(raw[i] - r0, 0, .75) * (1 - d.w[i]) + clamp(d.pitch[i], 0, .75) * d.w[i]; return q.clone().multiply(qt().setFromAxisAngle(v3(1, 0, 0), -b)); });
    d.pl = d.R.map((_, i) => d.place(i)); d.s = d.A.map((p, i) => p.y + d.pl[i].low); const f2 = d.floor === fl && d.floor !== pct(d.s0, .08) ? fl : pct(d.s, .08); d.want = d.s.map((x, i) => Math.max(0, x - f2) * (1 - d.w[i]));
    // 着いて止まっている間は、足の位置を1か所に決める
    const G = d.A.map((p, i) => d.pl[i].ball.clone().add(p)), gv = speed(G), on = gv.map((x, i) => x < .45 && d.w[i] > .5), sp2 = []; let a = -1;
    for (let i = 0; i <= n; i++) { if (i < n && on[i]) { if (a < 0) a = i; else if (Math.hypot(G[i].x - G[a].x, G[i].z - G[a].z) > .06) { sp2.push([a, i - 1, true]); a = i; } } else if (a >= 0) { sp2.push([a, i - 1, false]); a = -1; } }
    const K = []; sp2.forEach(([p, q, cut], j) => { const g = Math.round(.1 * fps); if (cut) q -= g; if (j && sp2[j - 1][2]) p += g; if (q - p < .07 * fps) return; let x = 0, z = 0; for (let i = p; i <= q; i++) { x += G[i].x; z += G[i].z; } K.push([p, q, x / (q - p + 1), z / (q - p + 1)]); });
    d.c = G.map(() => [0, 0]); for (const [p, q, x, z] of K) for (let i = p; i <= q; i++) d.c[i] = [x - G[i].x, z - G[i].z];
    for (let j = 0; j + 1 < K.length; j++) { const p = K[j][1], q = K[j + 1][0], A = d.c[p], B = d.c[q]; for (let i = p + 1; i < q; i++) { const u = smooth(p, q, i); d.c[i] = [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u]; } }
    if (K.length) { const r = .25 * fps; for (let i = 0; i < K[0][0]; i++) { const u = 1 - smooth(0, r, K[0][0] - i); d.c[i] = d.c[K[0][0]].map(x => x * u); } const e = K[K.length - 1][1]; for (let i = e + 1; i < n; i++) { const u = 1 - smooth(0, r, i - e); d.c[i] = d.c[e].map(x => x * u); } }
  }
  // 両足とも少しだけ浮いているコマは、低いほうの足を床に着ける。大きく浮いているコマは跳んでいるとみなして残す
  F.forEach((_, i) => { const m = Math.min(D.Left.want[i], D.Right.want[i]), x = m * (1 - smooth(.02, .05, m)); for (const s of SS) { const d = D[s], p = d.A[i]; d.want[i] -= x; d.goal[i] = v3(p.x + d.c[i][0], p.y + d.want[i] - d.s[i], p.z + d.c[i][1]); } });
  // 腰の高さ: 着いている足の浮き・沈みの分だけ動かし、脚が届かないコマではさらに下げる
  const W = F.map((_, i) => D.Left.w[i] + D.Right.w[i] + 1e-4), num = blur(F.map((_, i) => SS.reduce((t, s) => t + (D[s].w[i] + 5e-5) * (D[s].want[i] - D[s].s[i]), 0)), sec(.12)), den = blur(W, sec(.12)); F.forEach((f, i) => { f.hips.y += num[i] / den[i]; });
  const drop = F.map((f, i) => { let m = 0; for (const s of SS) { const h = hip(f, s), g = D[s].goal[i], L = (H[s].a.length() + H[s].b.length()) * .997, r = Math.hypot(h.x - g.x, h.z - g.z); if (r < L) m = Math.max(m, h.y - g.y - Math.sqrt(L * L - r * r)); } return Math.min(m, .25); }), r = Math.round(.1 * fps), wide = drop.map((_, i) => Math.max(...drop.slice(Math.max(0, i - r), i + r + 1))), low = blur(wide, sec(.05)); F.forEach((f, i) => { f.hips.y -= low[i]; });
  F.forEach((f, i) => { for (const s of SS) {
    const d = D[s], h = hip(f, s), k = knee(f, s), g = d.goal[i], a = H[s].a.length(), b = H[s].b.length(), u = v3().subVectors(g, h), L = clamp(u.length(), Math.abs(a - b) + .02, (a + b) * .9995); u.normalize();
    const fwd = v3(0, 0, 1).applyQuaternion(f.rot[s + "UpperLeg"]), p = k.clone().sub(h).addScaledVector(fwd, .04); p.addScaledVector(u, -p.dot(u)).normalize(); const x = (a * a - b * b + L * L) / (2 * L), K = h.clone().addScaledVector(u, x).addScaledVector(p, Math.sqrt(Math.max(0, a * a - x * x))), G = h.clone().addScaledVector(u, L);
    const turn = (n, v, to) => f.rot[n] = qt().setFromUnitVectors(v.clone().applyQuaternion(f.rot[n]).normalize(), to.normalize()).multiply(f.rot[n]); turn(s + "UpperLeg", H[s].a, K.clone().sub(h)); turn(s + "LowerLeg", H[s].b, G.clone().sub(K)); f.rot[s + "Foot"] = d.R[i]; f.rot[s + "Toes"] = d.T[i].clone();
  } });
}
// 服を着た体の太さ。高さ、横の半径、前後の半径、前後の中心。1.04 より下は腰に、上は胸に付いて動く
const GIRTH = [[.50, .225, .185, -.03], [.65, .196, .162, -.018], [.80, .173, .138, -.007], [.95, .165, .122, .005], [1.04, .128, .106, .012], [1.17, .125, .100, .012], [1.28, .125, .095, -.02]];
/** 手: 体格の違いで手が服や脚の中へ入るコマは、手首を外へ動かし、ひじを曲げ直して合わせる */
export const GAP = {v: .020, low: .090};   // 手と服のあいだ。裾に近い低い所は、布が揺れて広がる分だけ多くとる
export function clearHands(F, rest, fps) {
  const n = F.length; for (const s of ["Left", "Right"]) {
    if (!F[0].rot[s + "UpperArm"] || !F[0].rot[s + "LowerArm"]) continue; const ch = ["Hips", "Spine", "Chest", "UpperChest", s + "Shoulder", s + "UpperArm", s + "LowerArm", s + "Hand"].filter(k => rest[k]), U = s + "UpperArm", E = s + "LowerArm", W = s + "Hand", a = v3().subVectors(rest[E], rest[U]), b = v3().subVectors(rest[W], rest[E]), la = a.length(), lb = b.length();
    const tips = ["IndexProximal", "LittleProximal", "IndexDistal", "MiddleDistal", "LittleDistal", "ThumbDistal"].map(k => rest[s + k]).filter(Boolean).map(p => p.clone().sub(rest[W]));
    const fk = f => { const p = {}, o = f.hips.clone(); let R = f.rot.Hips; p.Hips = o.clone(); for (let i = 1; i < ch.length; i++) { o.add(v3().subVectors(rest[ch[i]], rest[ch[i - 1]]).applyQuaternion(R)); R = f.rot[ch[i]] || R; p[ch[i]] = o.clone(); p[ch[i] + "R"] = R; } return p; };
    const thigh = (f, t) => { const h = v3().subVectors(rest[t + "UpperLeg"], rest.Hips).applyQuaternion(f.rot.Hips).add(f.hips); return [h, h.clone().add(v3().subVectors(rest[t + "LowerLeg"], rest[t + "UpperLeg"]).applyQuaternion(f.rot[t + "UpperLeg"] || f.rot.Hips))]; };
    for (let pass = 0; pass < 2; pass++) {
      const need = F.map(f => {
        const p = fk(f), out = v3(), H = [["Hips", f.rot.Hips, p.Hips, 0, 1.06], ["Chest", p.ChestR || f.rot.Hips, p.Chest || p.Hips, 1.04, 1.30]], legs = [thigh(f, "Left"), thigh(f, "Right")], R = p[W + "R"], pts = [p[E].clone().lerp(p[W], .6), p[W], ...tips.map(t => t.clone().applyQuaternion(R).add(p[W]))];
        for (let k = 0; k < 2; k++) for (const q0 of pts) {
          const q = q0.clone().add(out);
          for (const [bn, r, o, lo, hi] of H) { const m = q.clone().sub(o).applyQuaternion(r.clone().invert()).add(rest[bn]); if (m.y < Math.max(.5, lo) || m.y > hi) continue; let i = 0; while (i < GIRTH.length - 2 && GIRTH[i + 1][0] < m.y) i++; const w = clamp((m.y - GIRTH[i][0]) / (GIRTH[i + 1][0] - GIRTH[i][0]), 0, 1), g = k => GIRTH[i][k] + (GIRTH[i + 1][k] - GIRTH[i][k]) * w, gap = GAP.v + (GAP.low - GAP.v) * clamp((1.0 - m.y) / .2, 0, 1), x = m.x / (g(1) + gap), z = (m.z - g(3)) / (g(2) + gap), d = Math.hypot(x, z); if (d >= 1) continue;
            // 手の甲や腕が体の横にあるときは横へ、前にあるときは前へ出す
            const e = d < .25 ? v3(s === "Left" ? .5 : -.5, 0, 1).normalize() : v3(x, 0, z).normalize(); out.add(v3(e.x * (g(1) + gap) - m.x, 0, e.z * (g(2) + gap) - (m.z - g(3))).applyQuaternion(r)); }
          for (const [h, t] of legs) { const q2 = q0.clone().add(out), e = t.clone().sub(h), u = clamp(q2.clone().sub(h).dot(e) / e.lengthSq(), .15, 1), d = q2.sub(h.clone().addScaledVector(e, u)), l = d.length(), m = .125 - .03 * u; if (l < m && l > 1e-5) out.addScaledVector(d, (m - l) / l); }
        }
        return out.clampLength(0, .22);
      });
      if (need.every(o => o.lengthSq() < 1e-8)) break;
      // 前後のコマへなだらかにつなぐ
      const L = need.map(o => o.length()), r = Math.max(1, Math.round(.10 * fps)), top = L.map((_, i) => { let m = 0; for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) m = Math.max(m, L[j]); return m; }), amp = blur(top, Math.max(.6, .05 * fps)), D = ["x", "y", "z"].map(k => blur(need.map(o => o[k]), Math.max(.6, .08 * fps)));
      F.forEach((f, i) => {
        if (amp[i] < 1e-4) return; const c = v3(D[0][i], D[1][i], D[2][i]); if (c.lengthSq() < 1e-10) return; c.setLength(Math.max(amp[i], 0)); const p = fk(f), o = p[U], g = p[W].clone().add(c), u = g.clone().sub(o), l = clamp(u.length(), Math.abs(la - lb) + .03, (la + lb) * .999); u.normalize();
        const k = p[E].clone().sub(o); k.addScaledVector(u, -k.dot(u)); if (k.length() < .01) k.add(v3(s === "Left" ? .3 : -.3, -.2, -1).applyQuaternion(f.rot.Chest || f.rot.Hips).multiplyScalar(.05)); k.addScaledVector(u, -k.dot(u)).normalize(); const x = (la * la - lb * lb + l * l) / (2 * l), e = o.clone().addScaledVector(u, x).addScaledVector(k, Math.sqrt(Math.max(0, la * la - x * x))), t = o.clone().addScaledVector(u, l);
        const turn = (m, v, to) => f.rot[m] = qt().setFromUnitVectors(v.clone().applyQuaternion(f.rot[m]).normalize(), to.normalize()).multiply(f.rot[m]); turn(U, a, e.clone().sub(o)); turn(E, b, t.sub(e));
      });
    }
  }
}
/** くり返す動き用: 前後に同じ動きをつなげて計算し、真ん中を取り出す */
export function finish(F, rest, fps, loop) {
  poiseHead(F); easeWrists(F); if (!loop) { clearHands(F, rest, fps); easeWrists(F); groundFeet(F, rest, fps); return F; } const cp = f => ({rot: Object.fromEntries(Object.entries(f.rot).map(([k, q]) => [k, q.clone()])), hips: f.hips.clone()}), m = F.length - 1, A = [...F.slice(0, m).map(cp), ...F.slice(0, m).map(cp), ...F.map(cp)]; clearHands(A, rest, fps); easeWrists(A); groundFeet(A, rest, fps); return A.slice(m, 2 * m + 1);
}
const basis = (y, x) => { const Y = y.clone().normalize(), Z = v3().crossVectors(x, Y).normalize(), X = v3().crossVectors(Y, Z); return qt().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z)); };
export class Retarget {
  constructor(src, rest, raw) {
    this.src = src; this.rest = rest; const {root, map, clip} = src, keep = []; root.updateMatrixWorld(true);
    const pos = () => { const p = {}; for (const k in map) p[k] = map[k].getWorldPosition(v3()); return p; }, rot = () => { const p = {}; for (const k in map) p[k] = map[k].getWorldQuaternion(qt()); return p; };
    let P = pos(), Q = rot(); this.mixer = new THREE.AnimationMixer(root); this.mixer.clipAction(clip).play(); this.duration = clip.duration; this.C = {};
    const up = p => p.LeftUpperLeg.clone().add(p.RightUpperLeg).multiplyScalar(.5), len = P.LeftUpperLeg.distanceTo(P.LeftLowerLeg) + P.LeftLowerLeg.distanceTo(P.LeftFoot), top = P.Head || P.Neck || P.LeftUpperArm;
    const human = top.y - up(P).y > .5 * len && up(P).y - P.LeftFoot.y > .8 * len && Math.abs(P.LeftUpperLeg.x - P.RightUpperLeg.x) > .02 * len; this.fromRest = human;
    const N = 48, at = t => { this.mixer.setTime(t); root.updateMatrixWorld(true); }; let low = 1e9, bend = -1, best = 0;
    for (let i = 0; i <= N; i++) { at(clip.duration * i / N * .999); const p = pos(); low = Math.min(low, p.LeftFoot.y, p.RightFoot.y); let b = 0; for (const s of ["Left", "Right"]) for (const [a, c, d] of [["UpperArm", "LowerArm", "Hand"], ["UpperLeg", "LowerLeg", "Foot"]]) if (p[s + d]) b += Math.min(.6, p[s + c].clone().sub(p[s + a]).angleTo(p[s + d].clone().sub(p[s + c]))); if (b > bend) { bend = b; best = i; } }
    if (human) {   // 初期姿勢が立ち姿なら、骨ごとの向きのずれだけを合わせる
      const F = basis(v3(0, 1, 0), v3().subVectors(P.LeftUpperLeg, P.RightUpperLeg).setY(0));   // どちらを向いて立っているか
      for (const k in map) { if (!rest[k]) continue; const n = nextOf(k), a = qt(), arm = /Arm|Hand|Leg|Thumb|Index|Middle|Ring|Little/.test(k); if (arm && P[n] && rest[n] && n !== k) { const o = rest[n].clone().sub(rest[k]).normalize(), s = P[n].clone().sub(P[k]).applyQuaternion(F.clone().invert()).normalize(); if (s.lengthSq() > .5) a.setFromUnitVectors(o, s); } else if (/Distal|Hand/.test(k) && this.lastA) a.copy(this.lastA); if (arm) this.lastA = a.clone(); this.C[k] = Q[k].clone().invert().multiply(F).multiply(a); }
    } else {       // 立ち姿でなければ、ひじとひざがよく曲がっているコマの関節の位置から向きを求める
      at(clip.duration * best / N * .999); P = pos(); Q = rot(); const R = solve(P, rest); for (const k in map) if (R[k]) this.C[k] = Q[k].clone().invert().multiply(R[k]);
    }
    const L = rest.LeftUpperLeg.distanceTo(rest.LeftLowerLeg) + rest.LeftLowerLeg.distanceTo(rest.LeftFoot); this.scale = L / len; this.lift = rest.LeftFoot.y - low * this.scale; at(0); this.start = map.Hips.getWorldPosition(v3());
    if (!raw) { const n = Math.max(2, Math.ceil(this.duration * Math.min(60, 9000 / this.duration))) + 1; this.fps = (n - 1) / this.duration; const F = []; for (let i = 0; i < n; i++) F.push(this.raw(i / this.fps));
      // 収録ファイルの先頭にある T ポーズのコマは、次の姿勢で置き換える
      let cut = 0; for (let i = 1; i < Math.min(n, Math.ceil(this.fps * .1) + 2); i++) if (Object.keys(F[i].rot).filter(k => /Arm|Leg|Hips/.test(k) && F[i].rot[k].angleTo(F[i - 1].rot[k]) > .2).length > 1) cut = i; for (let i = 0; i < cut; i++) F[i] = {...F[cut], rot: Object.fromEntries(Object.entries(F[cut].rot).map(([k, q]) => [k, q.clone()])), hips: F[cut].hips.clone()};
      this.F = src.done ? F : finish(F, rest, this.fps); }
  }
  /** 時刻 t の、骨の向き（ワールド）と腰の位置 */
  sample(t, still) {
    if (!this.F?.length) return this.raw(t, still); const u = clamp(t * this.fps, 0, this.F.length - 1.0001), i = Math.floor(u), w = u - i, A = this.F[i], B = this.F[i + 1], o = {rot: {}, face: {}, hips: A.hips.clone().lerp(B.hips, w)}; for (const k in A.rot) o.rot[k] = A.rot[k].clone().slerp(B.rot[k], w); if (still) o.hips.x = o.hips.z = 0;
    if (this.src.face.length) { this.mixer.setTime(Math.min(t, this.duration * .9999)); for (const [k, n] of this.src.face) o.face[k] = n.position.x; } return o;
  }
  raw(t, still) {
    this.mixer.setTime(Math.min(t, this.duration * .9999)); this.src.root.updateMatrixWorld(true); const o = {rot: {}, face: {}};
    for (const k in this.C) o.rot[k] = this.src.map[k].getWorldQuaternion(qt()).multiply(this.C[k]);
    const h = this.src.map.Hips.getWorldPosition(v3()); o.hips = v3(still ? 0 : (h.x - this.start.x) * this.scale, h.y * this.scale + this.lift, still ? 0 : (h.z - this.start.z) * this.scale); for (const [k, n] of this.src.face) o.face[k] = n.position.x; return o;
  }
}
/** 関節の位置だけから、骨の向きを求める */
function solve(P, rest) {
  const R = {}, d = (p, a, b) => v3().subVectors(p[b], p[a]), two = (k, a, b, x0, x1, X0) => { if (P[a] && P[b] && rest[a] && rest[b]) R[k] = basis(d(P, a, b), x1).multiply(basis(d(rest, a, b), x0).invert()); };
  const lx = d(P, "RightUpperLeg", "LeftUpperLeg"), LX = d(rest, "RightUpperLeg", "LeftUpperLeg"), sx = d(P, "RightUpperArm", "LeftUpperArm"), SX = d(rest, "RightUpperArm", "LeftUpperArm"), c = P.Chest ? "Chest" : "Spine";
  two("Hips", "Hips", c, LX, lx); two("Spine", "Hips", c, LX, lx.clone().normalize().add(sx.clone().normalize())); two("Chest", c, "Neck", SX, sx); two("Neck", "Neck", "Head", SX, sx); R.Head = R.Chest?.clone() || qt();
  for (const s of ["Left", "Right"]) {
    if (R.Chest && P[s + "Shoulder"]) two(s + "Shoulder", s + "Shoulder", s + "UpperArm", v3(0, 1, 0), v3(0, 1, 0).applyQuaternion(R.Chest));
    const a = d(P, s + "UpperArm", s + "LowerArm"), b = P[s + "Hand"] ? d(P, s + "LowerArm", s + "Hand") : a, ax = v3().crossVectors(a, b), g = s === "Left" ? 1 : -1; if (ax.length() < .05 * a.length() * b.length()) ax.set(0, -g, 0).applyQuaternion(R.Chest || qt()); const E = v3(0, -g, 0);   // ひじは前へ曲がる
    two(s + "UpperArm", s + "UpperArm", s + "LowerArm", E, ax); two(s + "LowerArm", s + "LowerArm", s + "Hand", E, ax);
    const M = s + "MiddleProximal", I = s + "IndexProximal", K = s + "LittleProximal"; if (P[M] && P[I] && P[K] && rest[M]) { two(s + "Hand", s + "Hand", M, d(rest, K, I), d(P, K, I)); const h = R[s + "Hand"];
      for (const f of ["Thumb", "Index", "Middle", "Ring", "Little"]) { let last = null; for (const j of ["Proximal", "Intermediate", "Distal"]) { const k = s + f + j, n = nextOf(k); if (P[k] && P[n] && n !== k && rest[n]) { const r0 = d(rest, k, n).normalize().applyQuaternion(h), r1 = d(P, k, n).normalize(); last = qt().setFromUnitVectors(r0, r1).multiply(h); } if (P[k] && last) R[k] = last.clone(); } } }
    else if (R[s + "LowerArm"]) R[s + "Hand"] = R[s + "LowerArm"].clone();
    const p = d(P, s + "UpperLeg", s + "LowerLeg"), q = d(P, s + "LowerLeg", s + "Foot"), kx = v3().crossVectors(q, p).negate(); if (kx.length() < .05 * p.length() * q.length()) kx.copy(lx); else if (kx.dot(lx) < 0) kx.negate(); kx.normalize().add(lx.clone().normalize().multiplyScalar(.5));
    two(s + "UpperLeg", s + "UpperLeg", s + "LowerLeg", v3(1, 0, 0), kx); two(s + "LowerLeg", s + "LowerLeg", s + "Foot", v3(1, 0, 0), kx); if (P[s + "Toes"]) { two(s + "Foot", s + "Foot", s + "Toes", v3(1, 0, 0), kx); if (R[s + "Foot"]) R[s + "Toes"] = R[s + "Foot"].clone(); }
  }
  return R;
}

// ---- ツインテールの揺れ。服は cloth.js が動かす
// 当たりと角度の制限で直した分は、速さに足さない。ぶつかる向きの速さを消すだけにする（足すと、制限の間を跳ね返り続けて暴れる）
const FOLLOW = .5, STIFF = 70, DAMP = 6.5, GRAV = 7, VMAX = 3.5, PUSH = 1.6, LIM = [.55, .75, .85];   // 頭の動きを直接移す割合、戻る力、減衰、重力、速さの上限(m/s)、押し出す速さの上限(m/s)、頭から見た曲がりの上限
export class Springs {
  constructor(B, rest) {
    this.B = B; this.rest = rest; this.time = 0; this.L = ["Left", "Right"].map(s => {
      const N = [1, 2, 3].map(i => s + "Tail" + i), P = [...N.map(n => rest[n].clone().sub(rest.Head)), null]; P[3] = P[2].clone().add(v3(0, -.10, 0));
      return {root: P[0], o: v3(), J: N.map((n, i) => { const d = P[i + 1].clone().sub(P[i]); return {b: B[n], len: d.length(), dir: d.normalize(), home: P[i + 1], lim: LIM[i], r: [.030, .040, .034][i], p: v3(), v: v3(), q: qt(), more: 0}; })}; });
    this.J = this.L.flatMap(l => l.J); const w = n => B[n].getWorldPosition(v3()), up = (s, a, b) => [w(s + a), w(s + b)];
    this.shape = () => [[w("LeftUpperArm"), w("RightUpperArm")], [w("Chest"), w("Neck")], up("Left", "UpperArm", "LowerArm"), up("Right", "UpperArm", "LowerArm"), up("Left", "LowerArm", "Hand"), up("Right", "LowerArm", "Hand")]; this.R = [.062, .098, .058, .058, .060, .060];
    for (const j of this.J) { const t = j.home.clone().add(rest.Head); j.R = this.C0(rest).map((c, k) => Math.min(this.R[k] + j.r, this.gap(t, c).l * .97)); } this.reset();
  }
  C0(r) { return [[r.LeftUpperArm, r.RightUpperArm], [r.Chest, r.Neck], [r.LeftUpperArm, r.LeftLowerArm], [r.RightUpperArm, r.RightLowerArm], [r.LeftLowerArm, r.LeftHand], [r.RightLowerArm, r.RightHand]]; }
  gap(p, [a, b]) { const e = b.clone().sub(a), t = clamp(p.clone().sub(a).dot(e) / e.lengthSq(), 0, 1), d = p.clone().sub(a.clone().addScaledVector(e, t)); return {d, l: d.length()}; }
  head() { return {p: this.B.Head.getWorldPosition(v3()), q: this.B.Head.getWorldQuaternion(qt()), C: this.shape()}; }
  /** 今の姿勢の自然な形から始める。画面に出す前に少し進めて、垂れた形に落ち着かせておく */
  reset() { this.B.Hips.updateWorldMatrix(true, true); const h = this.head(); this.old = h; for (const j of this.J) { j.p.copy(j.home).applyQuaternion(h.q).add(h.p); j.v.set(0, 0, 0); j.more = 0; } for (let i = 0; i < 45; i++) this.sub(1 / 60, h.p, h.q, h.C, 0); for (const j of this.J) j.v.set(0, 0, 0); this.pose(h.q); }
  step(dt, wind) {
    if (dt < 1e-4) return; const h = this.head(), o = this.old; if (h.p.distanceTo(o.p) > .30 || h.q.angleTo(o.q) > .9 || this.J.some(j => !Number.isFinite(j.p.x))) { this.reset(); return; }
    const n = clamp(Math.ceil(dt * 120), 1, 8), H = Math.min(dt, .1) / n; let P = o.p, Q = o.q;
    for (let i = 1; i <= n; i++) { const t = i / n, p = o.p.clone().lerp(h.p, t), q = o.q.clone().slerp(h.q, t), C = h.C.map(([a, b], k) => [o.C[k][0].clone().lerp(a, t), o.C[k][1].clone().lerp(b, t)]);
      const w = qt().slerp(q.clone().multiply(Q.clone().invert()), FOLLOW); for (const j of this.J) { j.p.sub(P).applyQuaternion(w).add(P).addScaledVector(v3().subVectors(p, P), FOLLOW); j.v.applyQuaternion(w); } P = p; Q = q; this.sub(H, p, q, C, wind); }
    this.old = h; this.pose(h.q);
  }
  sub(H, P, Q, C, wind) {
    this.time += H; const down = v3(0, -1, 0), g = down.clone().sub(down.clone().applyQuaternion(Q)).multiplyScalar(GRAV), e = Math.exp(-DAMP * H);
    for (const l of this.L) {
      let o = l.root.clone().applyQuaternion(Q).add(P), pq = Q, pv = l.o.lengthSq() ? o.clone().sub(l.o).multiplyScalar((1 - FOLLOW) / H) : v3(); l.o.copy(o); if (pv.length() > VMAX) pv.setLength(VMAX);
      for (const j of l.J) {
        // 戻る向き: 頭に付いた元の形（全体の形）と、1つ上の束から見た元の形（つながり）の中間
        const goal = j.dir.clone().applyQuaternion(Q).multiplyScalar(.45).add(j.dir.clone().applyQuaternion(pq).multiplyScalar(.55)).normalize(), f = o.clone().addScaledVector(goal, j.len).sub(j.p).multiplyScalar(STIFF).add(g);
        if (wind) { const a = wind * (.6 + .4 * Math.sin(this.time * 1.7) + .35 * Math.sin(this.time * 4.3 + j.home.x * 6)); f.x += a * 2.2; f.z -= a * 1.2; }
        j.v.multiplyScalar(e).addScaledVector(f, H); if (j.v.length() > VMAX) j.v.setLength(VMAX); const n = j.p.clone().addScaledVector(j.v, H); let hit = false;
        C.forEach((c, i) => { const {d, l: m} = this.gap(n, c); if (m >= j.R[i] || m < 1e-6) return; d.multiplyScalar(1 / m); n.addScaledVector(d, Math.min(j.R[i] - m, PUSH * H)); const s = j.v.dot(d); if (s < 0) j.v.addScaledVector(d, -s); hit = true; });
        if (hit) j.v.multiplyScalar(Math.exp(-9 * H));   // 触れている間は、こすれて遅くなる
        j.more += ((hit ? .45 : 0) - j.more) * (1 - Math.exp(-(hit ? 14 : 3) * H)); const lim = j.lim + j.more;   // 肩や腕に触れている間だけ、曲がりの上限をゆるめる
        const d = n.sub(o).normalize(), a = d.angleTo(goal); if (a > lim) { const x = v3().crossVectors(goal, d); if (x.lengthSq() < 1e-10) x.set(1, 0, 0); x.normalize(); d.copy(goal).applyAxisAngle(x, lim); const out = v3().crossVectors(x, d), s = j.v.dot(out); if (s > 0) j.v.addScaledVector(out, -s); }
        j.p.copy(o).addScaledVector(d, j.len); j.v.addScaledVector(d, -j.v.clone().sub(pv).dot(d));   // 長さは変えない。束の向きの速さは、付け根の動きに合わせる
        const r = j.dir.clone().applyQuaternion(pq); j.q = qt().setFromUnitVectors(r, d).multiply(pq); o = j.p.clone(); pq = j.q; pv = j.v;
      }
    }
  }
  /** 点の位置から骨の角度を決める */
  pose(Q) { for (const l of this.L) { let p = Q; for (const j of l.J) { j.b.quaternion.copy(p.clone().invert().multiply(j.q)); p = j.q; } l.J[0].b.updateWorldMatrix(false, true); } }
}
