// Jointed ragdoll. Every segment body has identity rotation in the model's rest pose, so a body's
// rotation IS that body part's rotation away from rest. The renderer relies on this.
import RAPIER from '@dimforge/rapier3d-compat';
// rest joints, metres, Y up, facing +Z, character's left = +X (same numbers as art/character.py)
export const RJ = {
  hips: [0, 0.8, 0], waist: [0, 0.95, 0], neck: [0, 1.28, -0.01], shL: [0.165, 1.195, -0.01], elL: [0.318, 1.005, -0.02], wrL: [0.455, 0.83, 0.005], knL: [0.525, 0.734, 0.014],
  hpL: [0.092, 0.78, 0], kneL: [0.1, 0.435, 0.012], anL: [0.104, 0.09, -0.012],
};
for (const k of ['sh', 'el', 'wr', 'kn', 'hp', 'kne', 'an']) { const v = RJ[k + 'L']; RJ[k + 'R'] = [-v[0], v[1], v[2]]; }
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vec = a => ({ x: a[0], y: a[1], z: a[2] });
const elbowAxis = s => { const d = sub(RJ['wr' + s], RJ['el' + s]), a = [d[1], -d[0], 0], l = Math.hypot(...a); return a.map(x => x / l); }; // d x forward
const seg = (name, parent, o, a, b, r, dens, hinge) => ({ name, parent, o, a, b, r, dens, hinge });
export const SEGS = [
  seg('pelvis', null, RJ.hips, [0, 0.82, 0], [0, 0.86, 0], 0.13, 1.6),
  seg('chest', 'pelvis', RJ.waist, [0, 1.03, 0], [0, 1.15, 0], 0.13, 1.3),
  seg('head', 'chest', RJ.neck, [0, 1.54, 0], [0, 1.58, 0], 0.19, 0.35),
  ...['L', 'R'].flatMap(s => [
    seg('arm' + s, 'chest', RJ['sh' + s], RJ['sh' + s], RJ['el' + s], 0.06, 1),
    seg('fore' + s, 'arm' + s, RJ['el' + s], RJ['el' + s], RJ['kn' + s], 0.05, 1, { axis: elbowAxis(s), lim: [0, 2.3] }),
    seg('thigh' + s, 'pelvis', RJ['hp' + s], RJ['hp' + s], RJ['kne' + s], 0.075, 1.1),
    seg('shin' + s, 'thigh' + s, RJ['kne' + s], RJ['kne' + s], RJ['an' + s], 0.06, 1, { axis: [1, 0, 0], lim: [0, 2.3] }),
  ]),
];
function fromY(d) { // quaternion turning +Y onto d
  const l = Math.hypot(...d) || 1, y = d[1] / l;
  if (y < -0.9999) return { x: 1, y: 0, z: 0, w: 0 };
  const q = { x: d[2] / l, y: 0, z: -d[0] / l, w: 1 + y }, n = Math.hypot(q.x, q.z, q.w);
  return { x: q.x / n, y: 0, z: q.z / n, w: q.w / n };
}
/** v: launch velocity, w: tumble (rad/s, world), feet: extra forward speed at the feet (slips) */
export function createRagdoll(world, x, y, z, yaw, v, w, feet, groups) {
  const s = Math.sin(yaw), c = Math.cos(yaw), bodies = {};
  for (const g of SEGS) {
    const [ox, oy, oz] = g.o, h = oy - 0.85, rx = ox * c + oz * s, rz = -ox * s + oz * c;
    const f = feet * Math.max(0, 1 - oy / 0.9);
    const b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x + ox * c + oz * s, y + oy, z - ox * s + oz * c).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setLinvel(v.x * (1 + f) + w.y * rz - w.z * h, v.y + w.z * rx - w.x * rz, v.z * (1 + f) + w.x * h - w.y * rx).setAngvel(w).setLinearDamping(0.15).setAngularDamping(g.name === 'head' ? 4 : 1.8));
    const d = sub(g.b, g.a), m = [(g.a[0] + g.b[0]) / 2 - ox, (g.a[1] + g.b[1]) / 2 - oy, (g.a[2] + g.b[2]) / 2 - oz];
    world.createCollider(RAPIER.ColliderDesc.capsule(Math.hypot(...d) / 2, g.r).setTranslation(...m).setRotation(fromY(d)).setDensity(g.dens)
      .setFriction(0.7).setRestitution(g.name === 'head' ? 0.5 : 0.3).setCollisionGroups(groups), b);
    bodies[g.name] = b;
    if (g.parent) {
      const a1 = vec(sub(g.o, SEGS.find(q => q.name === g.parent).o)), a2 = { x: 0, y: 0, z: 0 };
      const j = world.createImpulseJoint(g.hinge ? RAPIER.JointData.revolute(a1, a2, vec(g.hinge.axis)) : RAPIER.JointData.spherical(a1, a2), bodies[g.parent], b, true);
      if (g.hinge) j.setLimits(...g.hinge.lim);
    }
  }
  return bodies;
}
export const removeRagdoll = (world, bodies) => { for (const k in bodies) world.removeRigidBody(bodies[k]); };
