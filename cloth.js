// 服の物理。布を点の網として計算し（位置ベースの方法、1コマを細かく分ける）、体に当ててから、服の頂点をその網に載せて動かす
// 網の形と体の太さは tools/cloth_sim.py が作る web/cloth.json から読む
import * as THREE from "three";
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), qt = () => new THREE.Quaternion(), clamp = THREE.MathUtils.clamp, SUB = 1 / 240;

/** 点の網。u は輪になっている向き、v は上（固定する側）から下 */
class Sheet {
  constructor(d) {
    const n = d.nu * d.nv; Object.assign(this, {nu: d.nu, nv: d.nv, n, rest: Float32Array.from(d.pos), x: Float32Array.from(d.pos), o: new Float32Array(n * 3), vel: new Float32Array(n * 3), g0: Float32Array.from(d.pos), g1: Float32Array.from(d.pos), out: new Float32Array(n * 3), N: new Float32Array(n * 3), T: new Float32Array(n * 3), k: new Float32Array(n), pin: new Float32Array(n)});
    const {nu, nv} = this, C = [], id = (i, j) => j * nu + (i + nu) % nu, len = (a, b) => Math.hypot(...[0, 1, 2].map(k => this.rest[a * 3 + k] - this.rest[b * 3 + k])), add = (a, b, lo, hi, s) => C.push([a, b, len(a, b), lo, hi, s]);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { if (j) add(id(i, j - 1), id(i, j), .97, 1.0, 1); add(id(i, j), id(i + 1, j), .55, 1.03, 1); if (j) { add(id(i, j - 1), id(i + 1, j), .75, 1.05, .6); add(id(i + 1, j - 1), id(i, j), .75, 1.05, .6); } if (j > 1) add(id(i, j - 2), id(i, j), .90, 1.01, .5); add(id(i, j), id(i + 2, j), .74, 1.05, .35); }
    this.C = C; this.frames(this.rest, this.N, this.T); this.N0 = this.N.slice(); this.T0 = this.T.slice();
  }
  /** 面の向きと、輪に沿った向き */
  frames(x, N, T) {
    const {nu, nv} = this; for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = (j * nu + (i + 1) % nu) * 3, b = (j * nu + (i + nu - 1) % nu) * 3, c = (Math.min(nv - 1, j + 1) * nu + i) * 3, d = (Math.max(0, j - 1) * nu + i) * 3, p = (j * nu + i) * 3;
      let ux = x[a] - x[b], uy = x[a + 1] - x[b + 1], uz = x[a + 2] - x[b + 2]; const vx = x[c] - x[d], vy = x[c + 1] - x[d + 1], vz = x[c + 2] - x[d + 2]; let nx = (vy * uz - vz * uy), ny = (vz * ux - vx * uz), nz = (vx * uy - vy * ux); const s = this.sign || 1, l = s / (Math.hypot(nx, ny, nz) || 1), m = 1 / (Math.hypot(ux, uy, uz) || 1);
      N[p] = nx * l; N[p + 1] = ny * l; N[p + 2] = nz * l; T[p] = ux * m; T[p + 1] = uy * m; T[p + 2] = uz * m;
    }
  }
  /** 1歩進める。gx,gy,gz: 重力など（下へ行くほど強い）、wv: 布の面に当たる風、hit(): 体に当てる処理 */
  step(h, t, damp, gx, gy, gz, wv, hit) {
    const {n, nu, nv, x, o, vel, g0, g1, k, pin, N} = this, e = Math.exp(-damp * h), cap = 9 * h;
    for (let i = 0, a = 0; i < n; i++, a += 3) {
      const X = g0[a] + (g1[a] - g0[a]) * t, Y = g0[a + 1] + (g1[a + 1] - g0[a + 1]) * t, Z = g0[a + 2] + (g1[a + 2] - g0[a + 2]) * t; o[a] = x[a]; o[a + 1] = x[a + 1]; o[a + 2] = x[a + 2]; if (pin[i]) { x[a] = X; x[a + 1] = Y; x[a + 2] = Z; continue; }
      const f = Math.floor(i / nu) / (nv - 1), q = k[i], w = wv ? wv(a) * f : 0; vel[a] = vel[a] * e + h * (q * (X - x[a]) + gx * f + w * N[a]); vel[a + 1] = vel[a + 1] * e + h * (q * (Y - x[a + 1]) + gy * f + w * N[a + 1]); vel[a + 2] = vel[a + 2] * e + h * (q * (Z - x[a + 2]) + gz * f + w * N[a + 2]); x[a] += h * vel[a]; x[a + 1] += h * vel[a + 1]; x[a + 2] += h * vel[a + 2];
    }
    this.solve(); this.solve(); if (this.far) this.leash(t); hit();
    for (let i = 0; i < n * 3; i++) { let d = x[i] - o[i]; d = d > cap ? cap : d < -cap ? -cap : d; vel[i] = d / h; }
  }
  solve() {
    const {x, ci, cl, pin} = this; for (let c = 0, m = 0; c < ci.length; c += 2, m += 4) {
      const p = ci[c], q = ci[c + 1], dx = x[q] - x[p], dy = x[q + 1] - x[p + 1], dz = x[q + 2] - x[p + 2], d2 = dx * dx + dy * dy + dz * dz, lo = cl[m], hi = cl[m + 1]; if (d2 <= hi * hi && d2 >= lo * lo) continue;
      const d = Math.sqrt(d2) || 1e-6, w = (d > hi ? d - hi : d - lo) / d, a = w * cl[m + 2], b = w * cl[m + 3]; x[p] += dx * a; x[p + 1] += dy * a; x[p + 2] += dz * a; x[q] -= dx * b; x[q + 1] -= dy * b; x[q + 2] -= dz * b;
    }
  }
  /** 元の形から離れてよい距離で止める */
  leash(t) { const {x, g0, g1, far, n} = this; for (let i = 0, a = 0; i < n; i++, a += 3) { const X = g0[a] + (g1[a] - g0[a]) * t, Y = g0[a + 1] + (g1[a + 1] - g0[a + 1]) * t, Z = g0[a + 2] + (g1[a + 2] - g0[a + 2]) * t, dx = x[a] - X, dy = x[a + 1] - Y, dz = x[a + 2] - Z, d = Math.hypot(dx, dy, dz), f = far[i]; if (d > f) { const s = f / d; x[a] = X + dx * s; x[a + 1] = Y + dy * s; x[a + 2] = Z + dz * s; } } }
  /** 固定する点と、つなぐ線の表を作る */
  pack() { const C = this.C, ci = this.ci = new Int32Array(C.length * 2), cl = this.cl = new Float32Array(C.length * 4); C.forEach(([a, b, L, lo, hi, s], i) => { const A = this.pin[a] ? 0 : 1, B = this.pin[b] ? 0 : 1, m = A + B ? s / (A + B) : 0; ci[i * 2] = a * 3; ci[i * 2 + 1] = b * 3; cl[i * 4] = L * lo; cl[i * 4 + 1] = L * hi; cl[i * 4 + 2] = m * A; cl[i * 4 + 3] = m * B; }); this.r = new Float32Array(this.x.length); }
  /** 描くときの形。網の細かい折れをならす */
  smooth() { const {nu, nv, x, r} = this; r.set(x); for (let j = 1; j < nv; j++) for (let i = 0; i < nu; i++) { const a = (j * nu + i) * 3, l = (j * nu + (i + nu - 1) % nu) * 3, q = (j * nu + (i + 1) % nu) * 3, u = a - nu * 3, d = j < nv - 1 ? a + nu * 3 : -1; for (let k = 0; k < 3; k++) r[a + k] = d < 0 ? x[a + k] * .6 + (x[l + k] + x[q + k]) * .2 : x[a + k] * .4 + (x[l + k] + x[q + k] + x[u + k] + x[d + k]) * .15; } return r; }
}

/** a〜b を結ぶ線と太さ（a 側 ra、b 側 rb）。前のコマの位置から今の位置へ、少しずつ動かす */
class Cap {
  constructor(name, ra, rb, inside) { Object.assign(this, {name, ra, rb, inside, a0: v3(), b0: v3(), a1: v3(), b1: v3(), a: v3(), b: v3()}); }
  next(a, b) { this.a0.copy(this.a1); this.b0.copy(this.b1); this.a1.copy(a); this.b1.copy(b); }
  at(t) { this.a.lerpVectors(this.a0, this.a1, t); this.b.lerpVectors(this.b0, this.b1, t); const e = this.e ??= v3(); e.subVectors(this.b, this.a); this.l2 = e.lengthSq() || 1e-9; this.mx = (this.a.x + this.b.x) / 2; this.my = (this.a.y + this.b.y) / 2; this.mz = (this.a.z + this.b.z) / 2; this.br = Math.sqrt(this.l2) / 2 + Math.max(this.ra, this.rb) + .035; }
  /** 明らかに遠い点は計算しない */
  off(x, y, z, m) { const a = x - this.mx, b = y - this.my, c = z - this.mz, r = this.br + m; return a * a + b * b + c * c > r * r; }
}
const near = (c, x, y, z, r) => { const e = c.e, a = c.a, t = clamp(((x - a.x) * e.x + (y - a.y) * e.y + (z - a.z) * e.z) / c.l2, 0, 1); r[0] = x - a.x - e.x * t; r[1] = y - a.y - e.y * t; r[2] = z - a.z - e.z * t; r[3] = Math.hypot(r[0], r[1], r[2]); r[4] = c.ra + (c.rb - c.ra) * t; return r; };

export class Cloth {
  constructor(B, rest, order, geo, D) {
    this.B = B; this.rest = rest; this.D = D; this.fine = 1; this.cost = 0; const at = p => v3(...p), S = this.S = new Sheet(D.skirt); S.frames(S.rest, S.N, S.T); { const p = (5 * S.nu) * 3, z = S.rest[p] * S.N[p] + S.rest[p + 2] * S.N[p + 2]; if (z < 0) { S.sign = -1; S.frames(S.rest, S.N, S.T); } S.N0 = S.N.slice(); S.T0 = S.T.slice(); }
    for (let j = 0; j < S.nv; j++) for (let i = 0; i < S.nu; i++) { const t = j / (S.nv - 1), n = j * S.nu + i; S.k[n] = 26 + 240 * (1 - t) ** 5; S.pin[n] = j < 1 ? 1 : 0; } S.pack();
    // 体。inside: 布の内側にあるもの（布がすり抜けたら外へ戻す）
    this.caps = []; const cap = (n, ra, rb, f, inside) => { const c = new Cap(n, ra, rb, inside); c.f = f; this.caps.push(c); return c; }, W = n => B[n].getWorldPosition(v3()), loc = (n, p) => v3(...p).sub(rest[n]).applyQuaternion(B[n].getWorldQuaternion(qt())).add(W(n)), M = D.skirt.inset + .009;
    this.legs = []; this.arms = {}; for (const s of ["Left", "Right"]) { const b = D.body[s], L = s + "UpperLeg", K = s + "LowerLeg", F = s + "Foot";
      this.legs.push(cap(L, b.thigh[0] + .004, b.thigh[1] + .008, () => [W(L), W(K)], true), cap(K, b.shin[0], b.shin[1] + .006, () => [W(K), W(F)], true), cap(F, b.foot[2], b.foot[3], () => [loc(F, b.foot[0]), loc(F, b.foot[1])], true));
      const tip = (f, r0, r1) => { const p = rest[s + f + "Distal"].toArray(); return cap(s + "Hand", r0, r1, () => [W(s + "Hand"), loc(s + "Hand", p)], true); };   // 手は、手首から指へ向かう4本の棒で表す
      this.arms[s] = [cap(s + "UpperArm", .044, .038, () => [W(s + "UpperArm"), W(s + "LowerArm")], true), cap(s + "LowerArm", .036, .026, () => [W(s + "LowerArm"), W(s + "Hand")], true), tip("Middle", .026, .015), tip("Index", .020, .014), tip("Little", .020, .013), tip("Thumb", .018, .015)]; }
    const px = D.pelvis[0] - .085; this.legs.push(cap("Hips", .085, .085, () => [loc("Hips", [px, .905, D.pelvis[2]]), loc("Hips", [-px, .905, D.pelvis[2]])], true));
    this.read(); this.read(); for (const c of this.caps) c.at(1); const r = [0, 0, 0, 0, 0];
    // 初めの形でもう近い所は、その距離までしか押し出さない（押し出しすぎると、ふくらむ）
    const lim = (sh, list, m) => list.map(c => { const L = new Float32Array(sh.n); for (let i = 0; i < sh.n; i++) { near(c, sh.rest[i * 3], sh.rest[i * 3 + 1], sh.rest[i * 3 + 2], r); L[i] = Math.min(m, r[3] * .985 - r[4]); } return L; });
    S.lim = lim(S, this.legs, M);
    // ---- 袖
    this.slv = D.sleeve.map(d => { const s = new Sheet(d); { const p = (5 * s.nu) * 3; let cy = 0, cz = 0; for (let i = 0; i < s.nu; i++) { cy += s.rest[p + i * 3 + 1] / s.nu; cz += s.rest[p + i * 3 + 2] / s.nu; } if ((s.rest[p + 1] - cy) * s.N[p + 1] + (s.rest[p + 2] - cz) * s.N[p + 2] < 0) { s.sign = -1; s.frames(s.rest, s.N, s.T); s.N0 = s.N.slice(); s.T0 = s.T.slice(); } }
      s.d = d; s.side = d.side; s.arm = this.arms[d.side]; s.lim = lim(s, s.arm, .010); for (let j = 0; j < s.nv; j++) for (let i = 0; i < s.nu; i++) { const t = j / (s.nv - 1), n = j * s.nu + i; s.k[n] = 45 + 500 * (1 - t) ** 2; s.pin[n] = j < 2 ? 1 : 0; (s.far ??= new Float32Array(s.n))[n] = .004 + .062 * t ** 1.6; } s.pack(); s.nr = new Int32Array(s.n).fill(-1); return s; });
    this.order = order; this.bones = order.map(n => B[n]); this.grav = v3();
    // ---- 服の頂点を網に載せる
    const N = geo.attributes.position.count, P = geo.attributes.position, Q = geo.attributes.normal; this.cpos = new THREE.BufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage); this.cnor = new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage); this.bind = [];
    const F = {p: new Float32Array(3), m: new Float32Array(9)}, put = (sh, d, w, rigid) => { const n = d.id.length, b = {sh, id: Int32Array.from(d.id), u: new Float32Array(n), v: new Float32Array(n), w, o: new Float32Array(n * 3), q: new Float32Array(n * 3)}; for (let i = 0; i < n; i++) { b.u[i] = rigid ? d.u : d.u[i]; b.v[i] = rigid ? d.v : d.v[i]; this.frame(sh, sh.rest, sh.N0, sh.T0, b.u[i], b.v[i], F); const g = d.id[i], a = [P.getX(g) - F.p[0], P.getY(g) - F.p[1], P.getZ(g) - F.p[2]], e = [Q.getX(g), Q.getY(g), Q.getZ(g)]; for (let k = 0; k < 3; k++) { b.o[i * 3 + k] = (k || !d.lift ? 0 : d.lift[i]) + a[0] * F.m[k * 3] + a[1] * F.m[k * 3 + 1] + a[2] * F.m[k * 3 + 2]; b.q[i * 3 + k] = e[0] * F.m[k * 3] + e[1] * F.m[k * 3 + 1] + e[2] * F.m[k * 3 + 2]; } } this.bind.push(b); };
    put(S, D.skirt, Float32Array.from(D.skirt.w)); for (const p of D.pouch) put(S, p, Float32Array.from(p.id, g => clamp((1.045 - P.getY(g)) / .03, 0, 1)), true); this.slv.forEach(s => put(s, s.d, Float32Array.from(s.d.w)));
    // 仕上げの押し出しで、頂点ごとに空けておくすき間。初めの形で近い所は、その距離まで
    const gap = (b, L, m) => b.gap = L.map(c => { const A = new Float32Array(b.id.length); for (let i = 0; i < A.length; i++) { const g = b.id[i]; near(c, P.getX(g), P.getY(g), P.getZ(g), r); A[i] = Math.min(m + (b.o[i * 3] > .010 ? .004 : 0), r[3] * .985 - r[4]); } return A; }); this.bind.forEach((b, i) => { if (i === 0) gap(b, this.legs, .002); else if (b.sh !== S) gap(b, b.sh.arm, .005); }); this.F = F; this.reset();
  }
  /** 網の上の点 (u, v) の位置と向き。m は 面の向き・輪に沿う向き・その両方に垂直な向き */
  frame(s, x, N, T, u, v, F) {
    const {nu, nv} = s, i = Math.floor(u), j = Math.min(nv - 2, Math.floor(v)), a = u - i, b = v - j, i0 = (i % nu + nu) % nu, i1 = (i0 + 1) % nu, A = (j * nu + i0) * 3, B = (j * nu + i1) * 3, C = A + nu * 3, D = B + nu * 3, wa = (1 - a) * (1 - b), wb = a * (1 - b), wc = (1 - a) * b, wd = a * b, m = F.m, p = F.p;
    for (let k = 0; k < 3; k++) { p[k] = x[A + k] * wa + x[B + k] * wb + x[C + k] * wc + x[D + k] * wd; m[k] = N[A + k] * wa + N[B + k] * wb + N[C + k] * wc + N[D + k] * wd; m[3 + k] = T[A + k] * wa + T[B + k] * wb + T[C + k] * wc + T[D + k] * wd; }
    let l = 1 / (Math.hypot(m[0], m[1], m[2]) || 1); m[0] *= l; m[1] *= l; m[2] *= l; const d = m[0] * m[3] + m[1] * m[4] + m[2] * m[5]; m[3] -= d * m[0]; m[4] -= d * m[1]; m[5] -= d * m[2]; l = 1 / (Math.hypot(m[3], m[4], m[5]) || 1); m[3] *= l; m[4] *= l; m[5] *= l; m[6] = m[1] * m[5] - m[2] * m[4]; m[7] = m[2] * m[3] - m[0] * m[5]; m[8] = m[0] * m[4] - m[1] * m[3];
  }
  read() { for (const c of this.caps) c.next(...c.f()); }
  /** 布が戻ろうとする形。スカートは腰に、袖は腕の骨に付いて行く */
  goals() {
    const {B, rest, S} = this, q = B.SkirtRoot.getWorldQuaternion(qt()), o = B.SkirtRoot.getWorldPosition(v3()), t = v3(), r0 = rest.SkirtRoot; S.g0.set(S.g1); for (let i = 0; i < S.n; i++) { t.fromArray(S.rest, i * 3).sub(r0).applyQuaternion(q).add(o).toArray(S.g1, i * 3); t.fromArray(S.N0, i * 3).applyQuaternion(q).toArray(S.out, i * 3); }
    S.gv = v3(0, 1, 0).applyQuaternion(q).add(v3(0, -1, 0)).multiplyScalar(9.8);   // 腰が傾いたぶんだけ、重力の向きが変わる
    const need = this.need ??= [...new Set(this.slv.flatMap(s => s.d.j))], M = {}; for (const k of need) { const b = this.bones[k]; M[k] = [b.getWorldQuaternion(qt()), b.getWorldPosition(v3()), rest[this.order[k]]]; }
    for (const s of this.slv) { s.g0.set(s.g1); const {j, jw} = s.d, a = v3(), nq = B[s.side + "LowerArm"].getWorldQuaternion(qt()); for (let i = 0; i < s.n; i++) { a.set(0, 0, 0); for (let k = 0; k < 4; k++) { const w = jw[i * 4 + k]; if (!w) continue; const m = M[j[i * 4 + k]]; a.addScaledVector(t.fromArray(s.rest, i * 3).sub(m[2]).applyQuaternion(m[0]).add(m[1]), w); } a.toArray(s.g1, i * 3); t.fromArray(s.N0, i * 3).applyQuaternion(nq).toArray(s.out, i * 3); } s.gv = v3(0, 1, 0).applyQuaternion(nq).add(v3(0, -1, 0)).multiplyScalar(6.5); }
    this.cq = this.cq1 || B.Chest.getWorldQuaternion(qt()); this.cp = this.cp1 || B.Chest.getWorldPosition(v3()); this.cq1 = B.Chest.getWorldQuaternion(qt()); this.cp1 = B.Chest.getWorldPosition(v3());
  }
  /** 点 (x,y,z) を太さの外へ出す。o は布の外向き */
  push(c, m, x, i, out) {
    const p = i * 3; if (c.off(x[p], x[p + 1], x[p + 2], 0)) return; const r = near(c, x[p], x[p + 1], x[p + 2], this.R ??= [0, 0, 0, 0, 0]), R = r[4] + m; if (r[3] >= R) return; let l = r[3] || 1e-6, dx = r[0] / l, dy = r[1] / l, dz = r[2] / l; const d = (dx * out[p] + dy * out[p + 1] + dz * out[p + 2]) * (c.inside ? 1 : -1);
    if (d < -.15) { const s = (c.inside ? 1 : -1) * (-2 * d); dx += out[p] * s; dy += out[p + 1] * s; dz += out[p + 2] * s; const b = r[0] * dx + r[1] * dy + r[2] * dz, q = -b + Math.sqrt(Math.max(0, b * b - l * l + R * R)); x[p] += dx * q; x[p + 1] += dy * q; x[p + 2] += dz * q; return; }
    const w = R - l; x[p] += dx * w; x[p + 1] += dy * w; x[p + 2] += dz * w;
  }
  /** 網の目の中央も当てる。点と点の間から脚が出るのを防ぐ */
  mid(s, c, L) {
    const {nu, nv, x} = s, q = this.q ??= new Float32Array(3), o = this.oq ??= new Float32Array(3); for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu; i++) {
      const a = j * nu + i; if (c.off(x[a * 3], x[a * 3 + 1], x[a * 3 + 2], .05)) continue; const b = j * nu + (i + 1) % nu, e = a + nu, f = b + nu; for (let k = 0; k < 3; k++) { q[k] = (x[a * 3 + k] + x[b * 3 + k] + x[e * 3 + k] + x[f * 3 + k]) / 4; o[k] = (s.out[a * 3 + k] + s.out[f * 3 + k]) / 2; }
      const x0 = q[0], y0 = q[1], z0 = q[2]; this.push(c, (L[a] + L[b] + L[e] + L[f]) / 4, q, 0, o); const dx = q[0] - x0, dy = q[1] - y0, dz = q[2] - z0; if (dx || dy || dz) for (const n of [a, b, e, f]) if (s.pin[n] < 1) { x[n * 3] += dx; x[n * 3 + 1] += dy; x[n * 3 + 2] += dz; } }
  }
  torso(x, p, m) {   // 胴は、高さごとに太さの違うだ円の柱
    const T = this.D.torso, t = this.tv ??= v3(), r = this.rest.Chest; t.set(x[p], x[p + 1], x[p + 2]).sub(this.cp1).applyQuaternion(this.ci).add(r); if (t.y < T[0][0] - .03 || t.y > 1.30) return; const f = clamp((t.y - T[0][0]) / (T[1][0] - T[0][0]), 0, T.length - 1.001), i = Math.floor(f), w = f - i, g = k => T[i][k] + (T[i + 1][k] - T[i][k]) * w, a = g(1) + m, b = g(2) + m, c = g(3), e = Math.hypot(t.x / a, (t.z - c) / b); if (e >= 1 || e < 1e-3) return;
    t.x /= e; t.z = c + (t.z - c) / e; t.sub(r).applyQuaternion(this.cq1).add(this.cp1); x[p] = t.x; x[p + 1] = t.y; x[p + 2] = t.z;
  }
  sub(h, t, wind) {
    const {S} = this; for (const c of this.caps) c.at(t); const w = wind * (.6 + .4 * Math.sin(this.clock * 1.7)), gust = a => wind * Math.sin(this.clock * 4.3 + S.rest[a] * 9 + S.rest[a + 1] * 5), G = S.gv;
    S.step(h, t, 3.2, G.x + 2.4 * w, G.y - 2, G.z - 1.3 * w, wind ? gust : null, () => {
     
      for (let k = 0; k < this.legs.length; k++) { const c = this.legs[k], L = S.lim[k]; for (let i = S.nu; i < S.n; i++) this.push(c, L[i], S.x, i, S.out); this.mid(S, c, L); } for (let i = 0; i < S.n; i++) if (S.x[i * 3 + 1] < .008) S.x[i * 3 + 1] = .008; });
    for (const s of this.slv) { const g = s.gv; s.step(h, t, 5, g.x + 1.6 * w, g.y, g.z - .9 * w, null, () => {
      for (let i = s.nu * 2; i < s.n; i++) { const p = i * 3, x = s.x; this.torso(x, p, .014); const k = s.nr[i]; if (k >= 0) { const q = k * 3, d = (x[p] - S.x[q]) * S.N[q] + (x[p + 1] - S.x[q + 1]) * S.N[q + 1] + (x[p + 2] - S.x[q + 2]) * S.N[q + 2], e = s.th[i] - d; if (e > 0 && e < .16) { x[p] += S.N[q] * e; x[p + 1] += S.N[q + 1] * e; x[p + 2] += S.N[q + 2] * e; } } }
      s.arm.forEach((c, k) => { for (let i = s.nu * 2; i < s.n; i++) this.push(c, s.lim[k][i], s.x, i, s.out); this.mid(s, c, s.lim[k]); }); }); }
  }
  /** 袖の点に近いスカートの点を探す（1コマに1回） */
  touch() { const {S} = this; S.frames(S.x, S.N, S.T); this.odd = !this.odd; for (const s of this.slv) { s.th ??= new Float32Array(s.n).fill(.030); if (s.side === (this.odd ? "Left" : "Right")) continue; for (let i = s.nu * 2; i < s.n; i++) { const x = s.x[i * 3], y = s.x[i * 3 + 1], z = s.x[i * 3 + 2]; let b = .035, k = -1; for (let j = 0; j < S.n; j++) { const dx = S.x[j * 3] - x, dy = S.x[j * 3 + 1] - y, dz = S.x[j * 3 + 2] - z, d = dx * dx + dy * dy + dz * dz; if (d < b) { b = d; k = j; } } s.nr[i] = k; } } }
  advance(dt, wind = 0) { this.ci = this.cq1.clone().invert(); this.clock = (this.clock || 0) + dt; this.touch(); const n = clamp(Math.round(dt / SUB * this.fine), dt > .012 ? 2 : 1, 12); for (let i = 0; i < n; i++) this.sub(dt / n, (i + 1) / n, wind); }
  /** 今の姿勢に合わせ直す。脚をまっすぐな姿勢から今の姿勢まで動かしながら布を当てる（脚が布の外に出たまま始まるのを防ぐ） */
  reset() {
    const {B, rest, S} = this; this.cq1 = null; this.cp1 = null; this.goals(); this.goals(); S.g0.set(S.g1); S.x.set(S.g1); S.vel.fill(0); for (const s of this.slv) { s.g0.set(s.g1); s.x.set(s.g1); s.vel.fill(0); }
    this.read(); this.read(); const q = B.Hips.getWorldQuaternion(qt()), o = B.Hips.getWorldPosition(v3()), up = p => p.clone().sub(rest.Hips).applyQuaternion(q).add(o), E = this.legs.map(c => { const s = c.name.replace(/(Upper|Lower)?(Leg|Foot)$/, ""), f = n => up(rest[n]), b = this.D.body[s]; return c.name === "Hips" ? null : /Upper/.test(c.name) ? [f(s + "UpperLeg"), f(s + "LowerLeg")] : /Lower/.test(c.name) ? [f(s + "LowerLeg"), f(s + "Foot")] : [up(v3(...b.foot[0])), up(v3(...b.foot[1]))]; }), Z = this.legs.map(c => [c.a1.clone(), c.b1.clone()]), m = 30;
    for (let k = 0; k <= m; k++) { this.legs.forEach((c, i) => { if (!E[i]) return; const w = k / m; c.next(E[i][0].clone().lerp(Z[i][0], w), E[i][1].clone().lerp(Z[i][1], w)); if (!k) c.next(c.a1, c.b1); }); this.advance(1 / 60); } this.old = o; this.oldq = q; this.write(1);
  }
  /** 1コマ分の計算が終わるごとに呼ぶ。遅い端末では、刻みを粗くして動きを止めない */
  pace(ms) { this.cost += (ms - this.cost) * .08; if (this.cost > 13) this.fine = Math.max(.5, this.fine - .01); else if (this.cost < 8) this.fine = Math.min(1, this.fine + .002); }
  step(dt, wind, draw = true) {
    if (dt < 1e-4) return;   // 時間が進まない描画では計算しない
    const o = this.B.Hips.getWorldPosition(v3()), q = this.B.Hips.getWorldQuaternion(qt()); if (o.distanceTo(this.old) > .30 || q.angleTo(this.oldq) > .6) { this.reset(); return; } this.old = o; this.oldq = q; this.read(); if (this.legs.some(c => c.b0.distanceTo(c.b1) > .25)) { this.reset(); return; }   // 時刻を動かしたときなど、脚が急に飛んだら合わせ直す
    this.goals(); this.advance(dt, wind); if (draw) this.write(1);
  }
  write(on) {
    const P = this.cpos.array, Q = this.cnor.array, F = this.F, m = F.m; for (const s of [this.S, ...this.slv]) s.frames(s.smooth(), s.N, s.T);
    for (const b of this.bind) { const s = b.sh; for (let i = 0; i < b.id.length; i++) { this.frame(s, s.r, s.N, s.T, b.u[i], b.v[i], F); const g = b.id[i], a = i * 3, x = b.o[a], y = b.o[a + 1], z = b.o[a + 2], n = b.q[a], t = b.q[a + 1], c = b.q[a + 2]; for (let k = 0; k < 3; k++) { P[g * 4 + k] = F.p[k] + x * m[k] + y * m[3 + k] + z * m[6 + k]; Q[g * 3 + k] = n * m[k] + t * m[3 + k] + c * m[6 + k]; } P[g * 4 + 3] = on * b.w[i]; } }
    this.guard(); this.press(); this.cpos.needsUpdate = this.cnor.needsUpdate = true;
  }
  /** 仕上げ。描く頂点が、まだ脚や腕の中に入っていたら外へ出す */
  guard() {
    const P = this.cpos.array; for (const b of this.bind) { if (!b.gap) continue; const s = b.sh, L = s === this.S ? this.legs : s.arm; L.forEach((c, k) => { c.at(1); const G = b.gap[k]; for (let i = 0; i < b.id.length; i++) {
      const g = b.id[i] * 4; if (b.w[i] < .3 || c.off(P[g], P[g + 1], P[g + 2], 0)) continue; const r = near(c, P[g], P[g + 1], P[g + 2], this.R); if (r[3] >= r[4] + G[i]) continue;
      const d = (r[4] + G[i] - r[3]) / (r[3] || 1e-6); P[g] += r[0] * d; P[g + 1] += r[1] * d; P[g + 2] += r[2] * d; } }); }
  }
  /** 仕上げ。網より外に重なっている布の頂点を、手と前腕に押されて網の側へつぶれる形にする */
  press() {
    const P = this.cpos.array, b = this.bind[0], r = this.R, F = this.F, S = this.S; for (const s of ["Left", "Right"]) for (const c of this.arms[s].slice(1)) { c.at(1); for (let i = 0; i < b.id.length; i++) {
      const a = b.o[i * 3]; if (a < .010 || b.w[i] < .2) continue; const g = b.id[i] * 4; if (c.off(P[g], P[g + 1], P[g + 2], a + .01)) continue; near(c, P[g], P[g + 1], P[g + 2], r); const R = r[4] + .008; if (r[3] > R + a) continue; this.frame(S, S.r, S.N, S.T, b.u[i], b.v[i], F); const m = F.m, d = r[0] * m[0] + r[1] * m[1] + r[2] * m[2];
      // 網から外へ向かう線が、手の太さに入る手前で止める
      const q = r[3] * r[3] - R * R; if (q >= 0 && d < 0) continue; const e = d * d - q; if (e <= 0) continue; const t = d + Math.sqrt(e); if (t > 0) { const k = Math.min(t, a - .009); if (k > 0) { P[g] -= m[0] * k; P[g + 1] -= m[1] * k; P[g + 2] -= m[2] * k; } } } }
  }
  off() { const P = this.cpos.array; for (const b of this.bind) for (const g of b.id) P[g * 4 + 3] = 0; this.cpos.needsUpdate = true; }
}
