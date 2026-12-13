// dawang-01 — original controller for battle.training Armor, Season 3 (s3.0.1)
// Draft: missile + MBT + scout + drone (12 pts). Doctrine: the drone spots from
// high cover, the missile kills from standoff on the drone's eyes, the MBT holds
// ground and finishes brawls halted (zero dispersion), the scout skirmishes and
// grabs flanks. Movement is BFS over tiles the rules say a hull can enter
// (terrainSpeed > 0), so buildings (class 8), water, rock and ruins are all closed.

const FP = 65536;
const FULL = 4096;
const TAU = Math.PI * 2;

let R = null;        // rules
let MAP = null;      // map
let SIDE = 0;
let SPAWN = [0, 0];  // own spawn, Q16.16
let CENTRE = [0, 0]; // map centre, Q16.16
let CENTRE_OPENS = 500;
let MAX_T = 4800;

// ---- small math ------------------------------------------------------------
function dTiles(ax, ay, bx, by) { return Math.hypot((bx - ax) / FP, (by - ay) / FP); }
function angTo(ax, ay, bx, by) {
  return ((Math.round(Math.atan2(by - ay, bx - ax) / TAU * FULL) % FULL) + FULL) % FULL;
}
function angDiff(a, b) { let d = ((b - a) % FULL + FULL) % FULL; return d > FULL / 2 ? d - FULL : d; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function tileX(x) { return x >> 16; }
function tileY(y) { return y >> 16; }
function tileCentre(t) { return (t << 16) + FP / 2; }

// A tile is open to a hull exactly when the rules give its class a speed > 0.
function tileOpen(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= MAP.width || ty >= MAP.height) return false;
  return (R.terrainSpeed[MAP.terrain[ty * MAP.width + tx]] ?? 0) > 0;
}
function pointOpen(x, y) { return tileOpen(tileX(x), tileY(y)); }

// ---- BFS pathfinding (4-connected: never slips diagonally between two
// blocking tiles that touch only at a corner) --------------------------------
const prev = new Int32Array(128 * 128);
const queue = new Int32Array(128 * 128);
let bfsThisTick = false;

function bfsPath(sx, sy, gx, gy) {
  const W = MAP.width, H = MAP.height, N = W * H;
  const start = sy * W + sx, goal = gy * W + gx;
  if (start === goal) return [];
  if (!tileOpen(gx, gy)) return null;
  prev.fill(-1, 0, N);
  prev[start] = start;
  let qh = 0, qt = 0;
  queue[qt++] = start;
  // Bound the search: on a 128x128 map a full flood is the slowest tick the
  // ladder's QuickJS budget will ever see, so stop early and walk to the
  // closest tile reached instead of flooding the whole map.
  const CAP = 6000;
  let best = start, bestD = Math.abs(gx - sx) + Math.abs(gy - sy);
  while (qh < qt) {
    const i = queue[qh++];
    if (i === goal) break;
    if (qt >= CAP) break;
    const x = i % W, y = (i - x) / W;
    if (x + 1 < W) { const j = i + 1; if (prev[j] < 0 && tileOpen(x + 1, y)) { prev[j] = i; queue[qt++] = j; const d = Math.abs(gx - (x + 1)) + Math.abs(gy - y); if (d < bestD) { bestD = d; best = j; } } }
    if (x > 0) { const j = i - 1; if (prev[j] < 0 && tileOpen(x - 1, y)) { prev[j] = i; queue[qt++] = j; const d = Math.abs(gx - (x - 1)) + Math.abs(gy - y); if (d < bestD) { bestD = d; best = j; } } }
    if (y + 1 < H) { const j = i + W; if (prev[j] < 0 && tileOpen(x, y + 1)) { prev[j] = i; queue[qt++] = j; const d = Math.abs(gx - x) + Math.abs(gy - (y + 1)); if (d < bestD) { bestD = d; best = j; } } }
    if (y > 0) { const j = i - W; if (prev[j] < 0 && tileOpen(x, y - 1)) { prev[j] = i; queue[qt++] = j; const d = Math.abs(gx - x) + Math.abs(gy - (y - 1)); if (d < bestD) { bestD = d; best = j; } } }
  }
  const end = prev[goal] < 0 ? best : goal;
  if (prev[end] < 0) return null;
  const path = [];
  for (let i = end; i !== start; i = prev[i]) path.push(i);
  path.reverse();
  return path;
}

// ---- per-unit navigation state ---------------------------------------------
const navs = new Map(); // unit id -> { goal:[tx,ty], path:[tileIdx], age, stuck }
function navNext(u, gx, gy) {
  let n = navs.get(u.id);
  if (!n) { n = { goal: null, path: [], age: 0, stuck: 0 }; navs.set(u.id, n); }
  const gtx = tileX(gx), gty = tileY(gy);
  n.stuck = u.blocked ? n.stuck + 1 : 0;
  n.age++;
  const goalMoved = !n.goal || Math.max(Math.abs(n.goal[0] - gtx), Math.abs(n.goal[1] - gty)) >= 3;
  if ((goalMoved || n.age > 200 || (n.stuck > 8 && n.age > 10)) && !bfsThisTick) {
    bfsThisTick = true;
    n.goal = [gtx, gty];
    n.age = 0;
    let p = bfsPath(tileX(u.x), tileY(u.y), gtx, gty);
    if (!p) { // goal tile itself is closed: path to the nearest open tile
      const [ntx, nty] = nearestOpenTile(gtx, gty);
      p = bfsPath(tileX(u.x), tileY(u.y), ntx, nty);
    }
    n.path = p || [];
  }
  // drop waypoints we already stand on
  const hx = tileX(u.x), hy = tileY(u.y);
  while (n.path.length) {
    const t = n.path[0], wx = t % MAP.width, wy = (t - wx) / MAP.width;
    if (wx === hx && wy === hy) { n.path.shift(); continue; }
    const d = dTiles(u.x, u.y, tileCentre(wx), tileCentre(wy));
    if (d < 0.7) { n.path.shift(); continue; }
    return [tileCentre(wx), tileCentre(wy)];
  }
  return [gx, gy];
}

// ---- driving ---------------------------------------------------------------
// Steer toward (tx,ty); probe ahead and fan out when the wanted heading is blocked.
function drive(u, spec, tx, ty, opts) {
  const order = {};
  let want = angTo(u.x, u.y, tx, ty);
  const probe = (a) => {
    for (const ahead of [1.1, 2.2]) {
      const px = u.x + Math.cos(a / FULL * TAU) * ahead * FP;
      const py = u.y + Math.sin(a / FULL * TAU) * ahead * FP;
      if (!pointOpen(px, py)) return false;
    }
    return true;
  };
  if (!probe(want)) {
    for (const off of [341, -341, 683, -683, 1024, -1024, 1365, -1365]) {
      const a = (want + off + FULL) % FULL;
      if (probe(a)) { want = a; break; }
    }
  }
  const d = angDiff(u.heading, want);
  order.steer = clamp(Math.round(d * FP / Math.max(1, spec.turnRate)), -FP, FP);
  const ad = Math.abs(d);
  const slow = opts && opts.slow;
  order.throttle = ad > 512 ? Math.round(FP * 0.2) : ad > 256 ? Math.round(FP * 0.5) : slow ? Math.round(FP * 0.6) : FP;
  if (u.blocked) { // back out, turning to the side this hull favours
    order.throttle = -FP;
    order.steer = (u.id % 2 === 0) ? FP : -FP;
  }
  return order;
}

// ---- contact memory --------------------------------------------------------
const memory = new Map(); // enemy id -> {x,y,heading,speed,kind,hpFrac,tick}
function remember(o) {
  for (const c of o.contacts) {
    memory.set(c.id, { x: c.x, y: c.y, heading: c.heading, speed: c.speed, kind: c.kind, hpFrac: c.hpFrac, tick: o.tick });
  }
  for (const [id, m] of memory) if (o.tick - m.tick > 400) memory.delete(id);
}

// ---- targeting -------------------------------------------------------------
// Threat weight per kind: kill the damage dealers first, drones last (they
// cannot capture and die to a stiff breeze anyway).
const THREAT = { missile: 1.4, artillery: 1.35, mbt: 1.25, apc: 1.1, engineer: 1.0, scout: 1.0, drone: 0.7 };
function pickTarget(u, contacts) {
  let best = null, bestScore = Infinity;
  for (const c of contacts) {
    const d = dTiles(u.x, u.y, c.x, c.y);
    const score = d * (0.4 + c.hpFrac / FP) / (THREAT[c.kind] ?? 1);
    if (score < bestScore) { bestScore = score; best = c; }
  }
  return best;
}
// Where the target will be when the shell gets there.
function leadPoint(u, c, shellSpeed) {
  if (!shellSpeed || shellSpeed <= 0) return [c.x, c.y];
  const d = Math.hypot(c.x - u.x, c.y - u.y); // FP units
  const flight = d / shellSpeed;               // ticks
  const sp = c.speed || 0;                     // FP tiles per tick
  const a = c.heading / FULL * TAU;
  return [
    Math.round(c.x + Math.cos(a) * sp * flight),
    Math.round(c.y + Math.sin(a) * sp * flight),
  ];
}
// Friendly-fire check (Season 3): no friendly ground hull near the firing
// lane, and nobody friendly inside the splash at the aim point.
function laneClear(u, aim, splashR, friendlies) {
  const ax = aim[0] - u.x, ay = aim[1] - u.y;
  const len2 = ax * ax + ay * ay;
  for (const f of friendlies) {
    if (f.id === u.id || !f.alive || R.units[f.kind].air) continue;
    const fx = f.x - u.x, fy = f.y - u.y;
    const t = len2 > 0 ? clamp((fx * ax + fy * ay) / len2, 0, 1) : 0;
    const px = u.x + ax * t, py = u.y + ay * t;
    const dLane = Math.hypot(f.x - px, f.y - py) / FP;
    const fr = (R.units[f.kind].radius || 0) / FP;
    if (dLane < fr + 0.25) return false; // a shell only hits within the hull's own radius
    if (splashR > 0) {
      const dAim = Math.hypot(f.x - aim[0], f.y - aim[1]) / FP;
      if (dAim < splashR / FP + fr + 0.5) return false;
    }
  }
  return true;
}

// ---- objectives ------------------------------------------------------------
function objectiveValue(ob, ux, uy, tick) {
  if (ob.owner === SIDE && ob.state === "held") return -1;
  let w = ob.weight;
  const isCentre = Math.abs(ob.x - CENTRE[0]) < 15 * FP && Math.abs(ob.y - CENTRE[1]) < 15 * FP;
  // The centre opens at tick 500, but the squad must be STAGED on it when
  // it opens — discounting it hard sends the column to a far flank in the
  // wrong direction and the spawn column deadlocks for 20 s while the
  // enemy walks in. A mild discount keeps the push pointed at the centre.
  if (isCentre && tick < CENTRE_OPENS) w *= 0.6;
  const d = dTiles(ux, uy, ob.x, ob.y);
  return w / (1 + d / 8);
}
function bestObjective(ux, uy, tick, objectives) {
  let best = null, bestV = -1;
  for (const ob of objectives || []) {
    const v = objectiveValue(ob, ux, uy, tick);
    if (v > bestV) { bestV = v; best = ob; }
  }
  return best;
}
function heaviestObjective(objectives) {
  let best = null;
  for (const ob of objectives || []) if (!best || ob.weight > best.weight) best = ob;
  return best;
}
// Which objective (if any) contains this unit right now.
function objectiveAt(u, objectives) {
  for (const ob of objectives || []) {
    if (dTiles(u.x, u.y, ob.x, ob.y) <= (ob.radius || 0) / FP) return ob;
  }
  return null;
}
function enemiesNear(x, y, tiles) {
  let n = 0;
  for (const m of memory.values()) if (dTiles(x, y, m.x, m.y) <= tiles) n++;
  return n;
}
// Stations around an objective: take a ring position (inside the radius, so
// the point is held) at a per-unit angle, instead of every hull converging
// on the exact centre and forming a phone booth nobody can shoot out of.
function stationFor(ob, u) {
  const r = Math.max(2, (ob.radius || 0) / FP - 1.5);
  const a = (u.id * 2.39996) % TAU; // golden angle: units spread around the ring
  return [ob.x + Math.round(Math.cos(a) * r * FP), ob.y + Math.round(Math.sin(a) * r * FP)];
}
// Nearest passable tile to (tx,ty), spiral search out to 4 tiles.
function nearestOpenTile(tx, ty) {
  for (let r = 0; r <= 4; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (tileOpen(tx + dx, ty + dy)) return [tx + dx, ty + dy];
    }
  }
  return [tx, ty];
}

globalThis.controller = {
  draft(h) {
    const d = h.draft;
    if (!d) return undefined;
    const pick = ["missile", "mbt", "scout", "drone"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },

  hello(h) {
    R = h.rules; MAP = h.map; SIDE = h.side;
    const sp = MAP.spawns[SIDE];
    SPAWN = [tileCentre(sp[0]), tileCentre(sp[1])];
    CENTRE = [tileCentre(Math.floor(MAP.width / 2)), tileCentre(Math.floor(MAP.height / 2))];
    CENTRE_OPENS = (R.objectives && R.objectives.centreOpensAt) || 500;
    MAX_T = R.maxTicks || 4800;
    memory.clear();
    navs.clear();
  },

  tick(o) {
    bfsThisTick = false;
    try { return this._tick(o); } catch (e) { return { units: [] }; }
  },

  _tick(o) {
    remember(o);
    const orders = [];
    const friendlies = o.units;
    const heavy = heaviestObjective(o.objectives);
    const mySpawn = SPAWN;

    for (const u of o.units) {
      if (!u.alive) continue;
      const spec = R.units[u.kind];
      if (!spec) continue;
      const order = { id: u.id };
      const gun = spec.gun || {};
      const target = pickTarget(u, o.contacts);
      const tDist = target ? dTiles(u.x, u.y, target.x, target.y) : Infinity;

      // --- dodge incoming artillery: get out of the blast, now --------------
      let flee = null;
      for (const inc of o.incoming || []) {
        const d = dTiles(u.x, u.y, inc.x, inc.y);
        if (d < 4.5 && inc.ticks < 40) { flee = inc; break; }
      }

      // --- resupply: finite ammo, go home when dry --------------------------
      const dry = (u.ammo === 0);
      const lowAmmo = (u.ammo !== undefined && u.ammo !== -1 && u.ammo <= 1 && !target);
      let goal = null;
      let halt = false;

      if (flee) {
        const a = angTo(flee.x, flee.y, u.x, u.y);
        goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 7 * FP),
                u.y + Math.round(Math.sin(a / FULL * TAU) * 7 * FP)];
      } else if (dry || lowAmmo) {
        goal = mySpawn;
        if (dTiles(u.x, u.y, mySpawn[0], mySpawn[1]) < 2.5) halt = true; // park, cold gun, resupply
      } else if (u.kind === "drone") {
        // Spotter: live far back (sensor 36 outranges every gun that can
        // hit us) between our spawn and the fight; never loiter over the
        // objective where their scouts hunt. Flee anything that closes.
        // CRITICAL: while our missile is building a lock, HOLD STILL. The
        // lock needs 50 consecutive ticks of sight; an orbiting drone keeps
        // breaking LOS behind ridges and the lock never completes (live
        // loss: missile sat at lock 0 for 4000 ticks while the drone
        // circled). Move only to acquire, hold to keep the lock.
        const anchor = heavy
          ? [Math.round(SPAWN[0] + (heavy.x - SPAWN[0]) * 0.45), Math.round(SPAWN[1] + (heavy.y - SPAWN[1]) * 0.45)]
          : CENTRE;
        const near = nearestMemory(u.x, u.y);
        const nearLive = target;
        const threat = nearLive && dTiles(u.x, u.y, nearLive.x, nearLive.y) < 24 ? nearLive
          : near && dTiles(u.x, u.y, near.x, near.y) < 24 ? near : null;
        const ourMissile = o.units.find(v => v.alive && v.kind === "missile");
        const locking = ourMissile && (ourMissile.lockTicks || 0) > 0;
        if (threat) { // back off from whatever can shoot us down
          const a = angTo(threat.x, threat.y, u.x, u.y);
          goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 10 * FP),
                  u.y + Math.round(Math.sin(a / FULL * TAU) * 10 * FP)];
        } else if (locking) {
          goal = null;
          halt = true; // hold this LOS until the missile fires
        } else {
          const orbit = (o.tick / 20 + u.id) % 8;
          const oa = orbit / 8 * TAU;
          goal = [anchor[0] + Math.round(Math.cos(oa) * 8 * FP),
                  anchor[1] + Math.round(Math.sin(oa) * 8 * FP)];
        }
      } else if (u.kind === "missile") {
        // Standoff killer: live at 30-38 tiles, beyond MBT gun range (30),
        // and let the drone's eyes build the lock; fire only when locked.
        // Never brawl inside a point: below min range we cannot fire at
        // all, so if enemies close in on us there, get out toward spawn.
        // EXCEPT: if we are the last ground unit alive, hiding scores 0
        // forever — go sit on the best point and deny it instead.
        const lastGround = !o.units.some(v => v.alive && (v.kind === "mbt" || v.kind === "scout"));
        const onObjM = objectiveAt(u, o.objectives);
        if (lastGround) {
          const obL = bestObjective(u.x, u.y, o.tick, o.objectives);
          goal = obL ? stationFor(obL, u) : CENTRE;
        } else if (onObjM && target && tDist < 14) {
          const a = angTo(u.x, u.y, mySpawn[0], mySpawn[1]);
          goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 10 * FP),
                  u.y + Math.round(Math.sin(a / FULL * TAU) * 10 * FP)];
        } else {
          // Never let a heavy gun get within its own range of us: chasing a
          // soft target into MBT range is how the missile dies for one scout
          // kill. Keep 31+ tiles off every MBT/APC/missile (their max range
          // is 30); the lock still reaches 40.
          const heavy = nearestHeavy(u.x, u.y, o.contacts);
          if (heavy && dTiles(u.x, u.y, heavy.x, heavy.y) < 31) {
            const a = angTo(heavy.x, heavy.y, u.x, u.y);
            goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 8 * FP),
                    u.y + Math.round(Math.sin(a / FULL * TAU) * 8 * FP)];
          } else if (target) {
            if (tDist < 24) {
              const a = angTo(target.x, target.y, u.x, u.y);
              goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 6 * FP),
                      u.y + Math.round(Math.sin(a / FULL * TAU) * 6 * FP)];
            } else if (tDist > 38) {
              goal = [target.x, target.y];
            } else {
              // In the band: drift slowly sideways, never sit still for a
              // return missile (guided rounds need no steady platform).
              const a = angTo(target.x, target.y, u.x, u.y) + FULL / 4;
              goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 4 * FP),
                      u.y + Math.round(Math.sin(a / FULL * TAU) * 4 * FP)];
            }
          } else {
            const mem = nearestMemory(u.x, u.y);
            if (mem) goal = [mem.x, mem.y];
            else if (heavy) goal = pullTowardSpawn([heavy.x, heavy.y], 25); // support the push from 25 out
            else goal = CENTRE;
          }
        }
      } else if (u.kind === "mbt") {
        // The point decides games, not plinking. If the best point is
        // unheld and we are not standing on any point, NOTHING else
        // matters: no halt to shoot, no backing off — drive into the
        // radius (that alone stops their scoring) and fight once inside.
        // Halting 13 tiles out to trade shots is how you lose 0-24322.
        const onObj = objectiveAt(u, o.objectives);
        const maxR = (gun.maxRange || 0) / FP;
        const ob = bestObjective(u.x, u.y, o.tick, o.objectives);
        const mustPush = ob && !onObj;
        if (mustPush) {
          goal = stationFor(ob, u);
        } else if (target && tDist <= 14) {
          goal = null; // close fight: halt (zero dispersion) and kill
          halt = true;
        } else if (onObj && target && tDist <= maxR * 0.85) {
          goal = null; // defending a point we stand on: halt and shoot
          halt = true;
        } else if (target && tDist < 9) {
          // Too close: back off to gun range instead of sitting on them.
          const a = angTo(target.x, target.y, u.x, u.y);
          goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 5 * FP),
                  u.y + Math.round(Math.sin(a / FULL * TAU) * 5 * FP)];
        } else {
          goal = ob ? stationFor(ob, u) : CENTRE;
        }
      } else if (u.kind === "scout") {
        // Skirmisher: hunt soft targets at full gun range; never close with
        // an MBT, APC or missile carrier — one main-gun hit nearly kills us.
        // But like the MBT: an unheld point we are not standing on comes
        // first. Kiting 13 tiles out while the enemy banks points is a loss.
        const obS = bestObjective(u.x, u.y, o.tick, o.objectives);
        let pickS = obS;
        if (obS && enemiesNear(obS.x, obS.y, 10) >= 2) {
          const mbt = o.units.find(v => v.alive && v.kind === "mbt");
          const mbtFar = !mbt || dTiles(mbt.x, mbt.y, obS.x, obS.y) > 15;
          if (mbtFar) {
            let alt = null, altV = -1;
            for (const o2 of o.objectives || []) {
              if (o2 === obS) continue;
              const v = objectiveValue(o2, u.x, u.y, o.tick);
              if (v > altV) { altV = v; alt = o2; }
            }
            pickS = alt || null;
          }
        }
        const heavyGun = target && (target.kind === "mbt" || target.kind === "apc" || target.kind === "missile");
        // Stage, don't suicide: before the centre opens, a lone scout that
        // runs onto it meets their whole squad and dies in seconds (live
        // loss: scout dead at tick 187, then the MBT died alone 1v2). Escort
        // the MBT from behind it instead — arrive together or not at all.
        const isCentreS = pickS && Math.abs(pickS.x - CENTRE[0]) < 15 * FP && Math.abs(pickS.y - CENTRE[1]) < 15 * FP;
        const mbtS = o.units.find(v => v.alive && v.kind === "mbt");
        if (pickS && isCentreS && o.tick < CENTRE_OPENS && mbtS) {
          const a = angTo(pickS.x, pickS.y, mbtS.x, mbtS.y);
          goal = [mbtS.x + Math.round(Math.cos(a / FULL * TAU) * 6 * FP),
                  mbtS.y + Math.round(Math.sin(a / FULL * TAU) * 6 * FP)];
        } else if (pickS && !objectiveAt(u, o.objectives)) {
          goal = stationFor(pickS, u); // push the point first, kite later
        } else if (u.hp < u.maxHp * 0.4 && target && tDist < 15) {
          // Hurt: break off toward our own lines, don't feed them a kill.
          const a = angTo(target.x, target.y, u.x, u.y);
          goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 8 * FP),
                  u.y + Math.round(Math.sin(a / FULL * TAU) * 8 * FP)];
        } else if (target && heavyGun && tDist < 15) {
          const a = angTo(target.x, target.y, u.x, u.y);
          goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 6 * FP),
                  u.y + Math.round(Math.sin(a / FULL * TAU) * 6 * FP)];
        } else if (target && tDist < 15) {
          if (tDist < 9) {
            const a = angTo(target.x, target.y, u.x, u.y);
            goal = [u.x + Math.round(Math.cos(a / FULL * TAU) * 5 * FP),
                    u.y + Math.round(Math.sin(a / FULL * TAU) * 5 * FP)];
          } else {
            goal = [target.x, target.y]; // close to firing range, then circle
          }
        } else {
          goal = pickS ? stationFor(pickS, u) : CENTRE;
        }
      } else {
        const ob = bestObjective(u.x, u.y, o.tick, o.objectives);
        goal = ob ? stationFor(ob, u) : CENTRE;
      }

      // --- movement ----------------------------------------------------------
      if (o.canMove && !halt && goal) {
        if (spec.air) {
          const d = angDiff(u.heading, angTo(u.x, u.y, goal[0], goal[1]));
          order.steer = clamp(Math.round(d * FP / Math.max(1, spec.turnRate)), -FP, FP);
          order.throttle = Math.abs(d) > 512 ? Math.round(FP * 0.3) : FP;
        } else {
          const wp = navNext(u, clamp(goal[0], FP, (MAP.width - 1) * FP), clamp(goal[1], FP, (MAP.height - 1) * FP));
          Object.assign(order, drive(u, spec, wp[0], wp[1], { slow: u.kind === "mbt" && target && tDist < 16 }));
        }
      } else if (halt || !o.canMove) {
        // During startup the engine refuses move orders outright, so send none.
        if (o.canMove) { order.throttle = 0; order.steer = 0; }
      }

      // --- weapons -----------------------------------------------------------
      if (target && gun.mode === "direct" && !gun.lockTicks) {
        const aim = leadPoint(u, target, gun.shellSpeed);
        const dAim = dTiles(u.x, u.y, aim[0], aim[1]);
        const maxR = (gun.maxRange || 0) / FP, minR = (gun.minRange || 0) / FP;
        // MBT fire discipline: 18 rounds only, and long shots across
        // ridges and city blocks mostly die on terrain — hold fire past
        // 20 tiles and close the distance instead.
        const effMaxR = u.kind === "mbt" ? Math.min(maxR, 20) : maxR;
        if (u.reload === 0 && u.ammo !== 0 && dAim <= effMaxR && dAim >= minR) {
          const wantA = angTo(u.x, u.y, aim[0], aim[1]);
          const aimed = Math.abs(angDiff(u.turret, wantA)) <= (gun.aimTolerance || 0);
          // Scout guns ride the hull: aim with the hull, not the turret.
          const hullAimed = spec.fixedGun
            ? Math.abs(angDiff(u.heading, wantA)) <= (gun.aimTolerance || 0)
            : aimed;
          if (u.kind === "scout") {
            // point the hull at the shot while still moving
            const d = angDiff(u.heading, wantA);
            if (o.canMove && !halt) {
              order.steer = clamp(Math.round(d * FP / Math.max(1, spec.turnRate)), -FP, FP);
            }
          } else {
            order.aimAt = aim;
          }
          if (hullAimed && laneClear(u, aim, gun.splash || 0, friendlies)) {
            order.fire = true;
          }
        } else if (u.kind !== "scout") {
          // Keep the turret tracking the target even while reloading.
          order.aimAt = aim;
        }
      } else if (target && gun.mode === "direct" && gun.lockTicks) {
        // Missile: send the target every tick; fire only once locked.
        const maxR = (gun.maxRange || 0) / FP, minR = (gun.minRange || 0) / FP;
        if (tDist <= maxR && tDist >= minR && u.ammo !== 0) {
          order.target = target.id;
          order.aimAt = [target.x, target.y];
          if ((u.lockTicks || 0) >= gun.lockTicks && u.reload === 0) order.fire = true;
        }
      } else if (target && gun.mode === "indirect") {
        const dAim = dTiles(u.x, u.y, target.x, target.y);
        const maxR = (gun.maxRange || 0) / FP, minR = (gun.minRange || 0) / FP;
        if (u.reload === 0 && u.ammo !== 0 && dAim <= maxR && dAim >= minR) {
          order.fire = leadPoint(u, target, 0);
        }
      } else if (target && spec.secondary && u.reload2 === 0) {
        // Engineer / artillery MG: short-range self defence.
        const dAim = dTiles(u.x, u.y, target.x, target.y);
        if (dAim <= (spec.secondary.maxRange || 0) / FP) order.fire = true;
      }

      orders.push(order);
    }
    return { units: orders };
  },
};

function nearestMemory(x, y) {
  let best = null, bd = Infinity;
  for (const m of memory.values()) {
    const d = dTiles(x, y, m.x, m.y);
    if (d < bd) { bd = d; best = m; }
  }
  return best;
}
// Nearest live heavy gun (MBT/APC/missile), else nearest remembered one.
function nearestHeavy(x, y, contacts) {
  let best = null, bd = Infinity;
  for (const c of contacts || []) {
    if (c.kind !== "mbt" && c.kind !== "apc" && c.kind !== "missile") continue;
    const d = dTiles(x, y, c.x, c.y);
    if (d < bd) { bd = d; best = c; }
  }
  if (best) return best;
  for (const m of memory.values()) {
    if (m.kind !== "mbt" && m.kind !== "apc" && m.kind !== "missile") continue;
    const d = dTiles(x, y, m.x, m.y);
    if (d < bd) { bd = d; best = m; }
  }
  return best;
}
function pullTowardSpawn(p, tiles) {
  const d = dTiles(p[0], p[1], SPAWN[0], SPAWN[1]);
  if (d <= tiles) return [SPAWN[0], SPAWN[1]];
  const f = tiles / d;
  return [
    Math.round(p[0] + (SPAWN[0] - p[0]) * f),
    Math.round(p[1] + (SPAWN[1] - p[1]) * f),
  ];
}
