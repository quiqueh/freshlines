// Head-stabilised first-person view: the eyes' height follows the head through a complementary filter
// (bumps come through as a small, quickly settling shake, not a jolt) and the horizon tilts only a share of the
// body's lean, the way eyes keep the world level. Pure JS, no imports: runs in Node tests.
//
// createStabilizer({ omega, zeta, rollShare }) -> { update(target, lean, dt) -> { x, y, z, roll }, reset(target) }
//   target: head position {x, y, z}; lean: body roll (rad, + = leaning right); dt: seconds

export function createStabilizer({ follow = 7, velSmooth = 4, rollShare = 0.2, rollOmega = 6 } = {}) {
  // complementary filter: predict from the head's smoothed velocity (steady motion: no lag), then
  // pull towards the head at `follow` per second (brief spikes from bumps are softened)
  const p = { x: 0, y: 0, z: 0 }, last = { x: 0, y: 0, z: 0 }, vs = { x: 0, y: 0, z: 0 };
  let roll = 0, rollV = 0, ready = false;

  function reset(target) {
    p.x = last.x = target.x; p.y = last.y = target.y; p.z = last.z = target.z;
    vs.x = vs.y = vs.z = 0; roll = 0; rollV = 0; ready = true;
  }

  function update(target, lean, dt) {
    if (!ready) reset(target);
    dt = Math.min(Math.max(dt, 0), 0.1);
    if (dt <= 0) return { x: p.x, y: p.y, z: p.z, roll };
    const kv = 1 - Math.exp(-velSmooth * dt), kp = 1 - Math.exp(-follow * dt);
    // only the height is stabilised: bumps and landings are vertical; across and along the line the
    // eyes stay exactly with the head (filtering those would lag the view out of the head in carves)
    vs.y += ((target.y - last.y) / dt - vs.y) * kv;
    last.y = target.y;
    p.y += vs.y * dt;
    p.y += (target.y - p.y) * kp;
    p.x = last.x = target.x; p.z = last.z = target.z;
    // far behind the head (a teleport to the start): catch up at once
    if (Math.hypot(target.x - p.x, target.y - p.y, target.z - p.z) > 3) reset(target);
    const rt = rollShare * lean;
    rollV += (rollOmega * rollOmega * (rt - roll) - 2 * rollOmega * rollV) * dt;
    roll += rollV * dt;
    return { x: p.x, y: p.y, z: p.z, roll };
  }

  return { update, reset };
}

// Moves p (in place) out of every capsule { a, b, r } it is inside of: to the capsule's surface, straight
// away from its axis. Twice over, as pushing out of one can push into a neighbour.
export function keepClear(p, capsules) {
  for (let pass = 0; pass < 2; pass++) {
    for (const { a, b, r } of capsules) {
      const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
      const len2 = abx * abx + aby * aby + abz * abz;
      const t = len2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / len2)) : 0;
      const cx = a.x + abx * t, cy = a.y + aby * t, cz = a.z + abz * t;
      let dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
      const d = Math.hypot(dx, dy, dz);
      if (d >= r) continue;
      if (d < 1e-6) { dx = 0; dy = 1; dz = 0; } else { dx /= d; dy /= d; dz /= d; } // on the axis: up
      p.x = cx + dx * r; p.y = cy + dy * r; p.z = cz + dz * r;
    }
  }
  return p;
}
