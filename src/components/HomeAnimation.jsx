import { useEffect, useRef } from 'react';

const KINDS = ['living', 'kitchen', 'bedroom', 'dining', 'office', 'living'];
const WALLS = ['#0a1424', '#0c182b', '#0e1a31', '#091322', '#0b1729'];
const CYAN = '34,211,238';
const VIOLET = '167,139,250';

/**
 * Security-camera view of a house cut open floor by floor. Silhouettes wander
 * between rooms; a laser sight hunts them. When it locks on, the target plays dead,
 * a camera flash snaps the proof, and they get back up. Rain and lightning outside.
 */
export default function HomeAnimation({ onLightning }) {
  const ref = useRef(null);
  const lightningCb = useRef(onLightning);
  lightningCb.current = onLightning;

  useEffect(() => {
    const canvas = ref.current;
    const g = canvas.getContext('2d');
    const rand = (a, b) => a + Math.random() * (b - a);
    let w = 0;
    let h = 0;
    let floors = [];
    let figures = [];
    let shards = [];
    let tags = [];
    let lightning = 0;
    let nextStrike = 200;
    let scan;
    let raf;
    const reticle = { x: 0, y: 0, target: null, lock: 0, cooldown: 90 };

    function build() {
      const top = h * 0.07;
      const bottom = h * 0.985;
      const count = h < 560 ? 2 : 3;
      const fh = (bottom - top) / count;
      const slab = Math.max(6, fh * 0.05);
      floors = Array.from({ length: count }, (_, f) => {
        const y0 = top + f * fh;
        const n = Math.max(2, Math.round(w / 380));
        const weights = Array.from({ length: n }, () => rand(0.8, 1.3));
        const total = weights.reduce((a, b) => a + b, 0);
        let x = 0;
        const rooms = weights.map((wt, r) => {
          const rw = (wt / total) * w;
          const room = {
            x,
            w: rw,
            kind: KINDS[(f * 3 + r) % KINDS.length],
            wall: WALLS[(f + r) % WALLS.length],
            dark: 0,
            flicker: 0,
            window: Math.random() < 0.65 ? { x: x + rw * rand(0.12, 0.5), lights: Array.from({ length: 7 }, () => [Math.random(), Math.random()]) } : null,
          };
          x += rw;
          return room;
        });
        return { y0, fh, slab, floorY: y0 + fh - slab, rooms };
      });
      figures = [];
      floors.forEach((fl, f) => {
        for (let k = 0; k < Math.max(2, Math.round(w / 600)); k++) {
          figures.push({ floor: f, x: rand(40, w - 40), dir: Math.random() < 0.5 ? 1 : -1, speed: rand(0.35, 0.8) * (fl.fh / 220), phase: rand(0, 6), scale: rand(0.9, 1.08), state: 'walk', timer: 0 });
        }
      });
      // Scanline pattern
      const p = document.createElement('canvas');
      p.width = 2;
      p.height = 3;
      const pg = p.getContext('2d');
      pg.fillStyle = 'rgba(0,0,0,0.22)';
      pg.fillRect(0, 0, 2, 1);
      scan = g.createPattern(p, 'repeat');
      reticle.x = w / 2;
      reticle.y = h / 2;
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      build();
    }

    const roomAt = (fl, x) => fl.rooms.find((r) => x >= r.x && x < r.x + r.w) || fl.rooms[0];

    function furniture(room, fl, t) {
      const { x, w: rw } = room;
      const y = fl.floorY;
      const u = fl.fh / 10;
      g.fillStyle = '#050a15';
      g.strokeStyle = `rgba(${CYAN},0.12)`;
      g.lineWidth = 1;
      const box = (bx, by, bw, bh) => {
        g.fillRect(bx, by, bw, bh);
        g.beginPath();
        g.moveTo(bx, by + 0.5);
        g.lineTo(bx + bw, by + 0.5);
        g.stroke();
      };
      if (room.kind === 'living') {
        const cx = x + rw * 0.55;
        box(cx, y - u * 1.6, u * 4.2, u * 1.6); // couch
        box(cx - u * 0.4, y - u * 2.6, u * 0.5, u * 2.6);
        box(cx + u * 4.1, y - u * 2.6, u * 0.5, u * 2.6);
        box(cx - u * 0.1, y - u * 2.9, u * 4.4, u * 1.4);
        // TV with flickering glow
        const tvx = x + rw * 0.12;
        const tvy = y - u * 5.2;
        const glow = 0.35 + Math.sin(t * 0.3) * 0.08 + (Math.random() < 0.05 ? 0.2 : 0);
        const lg = g.createRadialGradient(tvx + u * 1.5, tvy + u, 0, tvx + u * 1.5, tvy + u, u * 6);
        lg.addColorStop(0, `rgba(80,160,255,${glow * 0.35})`);
        lg.addColorStop(1, 'rgba(80,160,255,0)');
        g.fillStyle = lg;
        g.fillRect(tvx - u * 5, tvy - u * 4, u * 13, u * 10);
        g.fillStyle = `rgba(90,170,255,${glow})`;
        g.fillRect(tvx, tvy, u * 3, u * 1.8);
        g.fillStyle = '#050a15';
        box(tvx - u * 0.3, y - u * 2.2, u * 3.6, u * 2.2);
      } else if (room.kind === 'kitchen') {
        box(x + rw * 0.1, y - u * 2.6, rw * 0.5, u * 2.6); // counter
        box(x + rw * 0.1, y - u * 6.2, rw * 0.5, u * 1.4); // cabinets
        box(x + rw * 0.68, y - u * 5.4, u * 2.2, u * 5.4); // fridge
        g.fillStyle = `rgba(${CYAN},0.5)`;
        g.fillRect(x + rw * 0.68 + u * 1.8, y - u * 4.2, 2, u * 1.2);
      } else if (room.kind === 'bedroom') {
        box(x + rw * 0.25, y - u * 1.4, u * 5, u * 1.4); // bed
        box(x + rw * 0.25, y - u * 2.8, u * 0.5, u * 2.8);
        box(x + rw * 0.25 + u * 0.6, y - u * 1.9, u * 1.2, u * 0.5);
        box(x + rw * 0.1, y - u * 1.6, u * 1.2, u * 1.6); // nightstand
        g.fillStyle = `rgba(${VIOLET},0.55)`;
        g.beginPath();
        g.arc(x + rw * 0.1 + u * 0.6, y - u * 2.1, u * 0.35, 0, Math.PI * 2);
        g.fill();
      } else if (room.kind === 'dining') {
        const cx = x + rw * 0.5;
        box(cx - u * 2.5, y - u * 2.3, u * 5, u * 0.35); // table
        box(cx - u * 2.2, y - u * 2.3, u * 0.25, u * 2.3);
        box(cx + u * 1.95, y - u * 2.3, u * 0.25, u * 2.3);
        box(cx - u * 3.4, y - u * 3, u * 0.3, u * 3); // chairs
        box(cx + u * 3.1, y - u * 3, u * 0.3, u * 3);
      } else {
        box(x + rw * 0.15, y - u * 2.4, u * 3.6, u * 0.3); // desk
        box(x + rw * 0.15 + u * 3.3, y - u * 2.4, u * 0.3, u * 2.4);
        g.fillStyle = `rgba(${CYAN},0.35)`;
        g.fillRect(x + rw * 0.15 + u * 0.8, y - u * 3.6, u * 1.6, u * 1.1); // monitor glow
        g.fillStyle = '#050a15';
        box(x + rw * 0.7, y - u * 6, u * 2, u * 6); // bookshelf
      }
    }

    function drawFloor(fl, t) {
      for (const room of fl.rooms) {
        const lit = room.dark > 0 ? (room.dark > 100 && Math.random() < 0.4 ? 1 : 0) : room.flicker > 0 && Math.random() < 0.5 ? 0.3 : 1;
        // Back wall
        const wg = g.createLinearGradient(0, fl.y0, 0, fl.floorY);
        wg.addColorStop(0, '#04070f');
        wg.addColorStop(1, room.wall);
        g.fillStyle = wg;
        g.fillRect(room.x, fl.y0, room.w, fl.fh);
        g.globalAlpha = lit ? 1 : 0.45;
        // Window with the stormy city outside
        if (room.window) {
          const ww = fl.fh * 0.34;
          const wx = room.window.x;
          const wy = fl.y0 + fl.fh * 0.17;
          const sky = g.createLinearGradient(0, wy, 0, wy + ww);
          sky.addColorStop(0, lightning > 6 ? '#c9d8ff' : '#060d1d');
          sky.addColorStop(1, lightning > 6 ? '#7f94c9' : '#0d1a33');
          g.fillStyle = sky;
          g.fillRect(wx, wy, ww, ww);
          for (const [lx, ly] of room.window.lights) {
            g.fillStyle = `rgba(${CYAN},${0.25 + 0.2 * Math.sin(t * 0.05 + lx * 9)})`;
            g.fillRect(wx + lx * ww, wy + ww * 0.55 + ly * ww * 0.4, 2, 2);
          }
          g.strokeStyle = 'rgba(180,210,255,0.18)';
          g.lineWidth = 1;
          g.beginPath();
          for (let k = 0; k < 6; k++) {
            const rx = wx + ((k * 37 + t * 3) % ww);
            const ry = wy + ((k * 53 + t * 9) % ww);
            g.moveTo(rx, ry);
            g.lineTo(rx - 2, Math.min(wy + ww, ry + 9));
          }
          g.stroke();
          g.strokeStyle = '#03060c';
          g.lineWidth = 4;
          g.strokeRect(wx, wy, ww, ww);
          g.beginPath();
          g.moveTo(wx + ww / 2, wy);
          g.lineTo(wx + ww / 2, wy + ww);
          g.moveTo(wx, wy + ww / 2);
          g.lineTo(wx + ww, wy + ww / 2);
          g.stroke();
        }
        furniture(room, fl, t);
        g.globalAlpha = 1;
        // Ceiling lamp and its cone of light
        const lx = room.x + room.w / 2;
        const ly = fl.y0 + fl.slab;
        g.fillStyle = '#0a1220';
        g.fillRect(lx - 12, ly, 24, 5);
        if (lit) {
          const cone = g.createLinearGradient(0, ly, 0, fl.floorY);
          cone.addColorStop(0, `rgba(170,225,255,${0.2 * lit})`);
          cone.addColorStop(1, 'rgba(170,225,255,0.02)');
          g.fillStyle = cone;
          g.beginPath();
          g.moveTo(lx - 10, ly + 5);
          g.lineTo(lx + 10, ly + 5);
          g.lineTo(lx + room.w * 0.42, fl.floorY);
          g.lineTo(lx - room.w * 0.42, fl.floorY);
          g.closePath();
          g.fill();
          g.fillStyle = `rgba(200,240,255,${0.9 * lit})`;
          g.fillRect(lx - 8, ly + 5, 16, 2);
        } else {
          g.fillStyle = 'rgba(0,0,0,0.45)';
          g.fillRect(room.x, fl.y0, room.w, fl.fh);
        }
        if (room.dark > 0) room.dark--;
        if (room.flicker > 0) room.flicker--;
        else if (Math.random() < 0.0008) room.flicker = 25;
      }
      // Interior walls with doorways
      const doorTop = fl.floorY - fl.fh * 0.62;
      for (const room of fl.rooms.slice(1)) {
        g.fillStyle = '#03060c';
        g.fillRect(room.x - 5, fl.y0, 10, doorTop - fl.y0);
        g.fillStyle = `rgba(${CYAN},0.15)`;
        g.fillRect(room.x - 6, doorTop, 12, 2);
      }
      // Slabs
      g.fillStyle = '#02040a';
      g.fillRect(0, fl.y0, w, fl.slab);
      g.fillRect(0, fl.floorY, w, fl.slab);
      g.fillStyle = `rgba(${CYAN},0.08)`;
      g.fillRect(0, fl.floorY, w, 1);
    }

    function drawFigure(fig, t) {
      const fl = floors[fig.floor];
      const H = fl.fh * 0.46 * fig.scale;
      g.save();
      g.translate(fig.x, fl.floorY);
      let down = 0;
      if (fig.state === 'down') down = Math.min(1, fig.timer / 22);
      if (fig.state === 'getup') down = Math.max(0, 1 - fig.timer / 30);
      g.rotate(down * (Math.PI / 2) * -fig.dir);
      g.scale(fig.dir, 1);
      g.fillStyle = '#010309';
      g.strokeStyle = '#010309';
      g.shadowColor = `rgba(${CYAN},0.55)`;
      g.shadowBlur = 8;
      g.lineCap = 'round';
      const walking = fig.state === 'walk';
      const swing = walking ? Math.sin(t * 0.14 * fig.speed * 3 + fig.phase) * 0.5 : 0;
      g.lineWidth = H * 0.09;
      g.beginPath();
      g.moveTo(0, -H * 0.42);
      g.lineTo(Math.sin(swing) * H * 0.22, 0);
      g.moveTo(0, -H * 0.42);
      g.lineTo(Math.sin(-swing) * H * 0.22, 0);
      g.stroke();
      g.beginPath(); // torso
      g.moveTo(-H * 0.11, -H * 0.4);
      g.lineTo(H * 0.12, -H * 0.4);
      g.lineTo(H * 0.1, -H * 0.8);
      g.lineTo(-H * 0.1, -H * 0.8);
      g.closePath();
      g.fill();
      g.lineWidth = H * 0.06;
      g.beginPath(); // arm
      g.moveTo(0, -H * 0.76);
      g.lineTo(Math.sin(-swing) * H * 0.18, -H * 0.48);
      g.stroke();
      g.beginPath(); // head
      g.arc(H * 0.01, -H * 0.9, H * 0.095, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    function frame(t) {
      g.fillStyle = '#02050c';
      g.fillRect(0, 0, w, h);

      if (--nextStrike <= 0) {
        lightning = 14;
        nextStrike = rand(300, 700);
        setTimeout(() => lightningCb.current?.(), 500);
      }
      if (lightning > 0) lightning--;

      for (const fl of floors) drawFloor(fl, t);

      // Figures
      for (const fig of figures) {
        fig.timer++;
        if (fig.state === 'walk') {
          fig.x += fig.dir * fig.speed;
          if (fig.x < 30 || fig.x > w - 30) fig.dir *= -1;
          if (Math.random() < 0.003) {
            fig.state = 'idle';
            fig.timer = 0;
          }
        } else if (fig.state === 'idle' && fig.timer > 120) {
          fig.state = 'walk';
          if (Math.random() < 0.5) fig.dir *= -1;
        } else if (fig.state === 'down') {
          if (fig.timer === 45) fig.flash = 10; // proof photo
          if (fig.timer > 260) {
            fig.state = 'getup';
            fig.timer = 0;
          }
        } else if (fig.state === 'getup' && fig.timer > 30) {
          fig.state = 'walk';
        }
        drawFigure(fig, t);
        if (fig.flash) {
          const fl = floors[fig.floor];
          const fg = g.createRadialGradient(fig.x, fl.floorY - 20, 0, fig.x, fl.floorY - 20, fl.fh * 0.8);
          fg.addColorStop(0, `rgba(255,255,255,${fig.flash / 10})`);
          fg.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = fg;
          g.fillRect(fig.x - fl.fh, fl.y0, fl.fh * 2, fl.fh);
          fig.flash--;
        }
      }

      // Reticle AI
      const huntable = (f) => f.state === 'walk' || f.state === 'idle';
      if (!reticle.target || !huntable(reticle.target)) {
        if (--reticle.cooldown <= 0) {
          const live = figures.filter((f) => huntable(f) && f.x > 60 && f.x < w - 60);
          reticle.target = live[Math.floor(Math.random() * live.length)] || null;
          reticle.lock = 0;
          reticle.cooldown = 30;
        }
        reticle.x += (w / 2 + Math.sin(t * 0.009) * w * 0.3 - reticle.x) * 0.02;
        reticle.y += (h * 0.5 + Math.cos(t * 0.012) * h * 0.25 - reticle.y) * 0.02;
      } else {
        const f = reticle.target;
        const fl = floors[f.floor];
        const tx = f.x;
        const ty = fl.floorY - fl.fh * 0.46 * f.scale * 0.85;
        reticle.x += (tx - reticle.x) * 0.07;
        reticle.y += (ty - reticle.y) * 0.07;
        if (Math.hypot(tx - reticle.x, ty - reticle.y) < 6) reticle.lock++;
        if (reticle.lock > 65) {
          f.state = 'down';
          f.timer = 0;
          roomAt(fl, f.x).dark = 130;
          for (let i = 0; i < 34; i++) {
            shards.push({ x: tx, y: ty, vx: rand(-4, 4), vy: rand(-4, 2), life: rand(30, 70), s: rand(2, 5), c: Math.random() < 0.6 ? CYAN : VIOLET });
          }
          tags.push({ x: tx, y: ty - 30, life: 100 });
          reticle.target = null;
          reticle.cooldown = 120;
          reticle.flash = 10;
        }
      }

      // Glitch shards
      shards = shards.filter((s) => s.life-- > 0);
      for (const s of shards) {
        s.x += s.vx;
        s.y += s.vy;
        s.vx *= 0.96;
        s.vy *= 0.96;
        g.fillStyle = `rgba(${s.c},${Math.min(1, s.life / 40)})`;
        g.fillRect(s.x, s.y, s.s, s.s * 0.5);
      }

      // Laser sight from the corner
      const locking = reticle.target ? Math.min(1, reticle.lock / 65) : 0;
      g.strokeStyle = `rgba(${CYAN},${0.12 + locking * 0.4})`;
      g.lineWidth = 1 + locking;
      g.beginPath();
      g.moveTo(w + 10, -10);
      g.lineTo(reticle.x, reticle.y);
      g.stroke();
      const rr = 46 - locking * 20;
      g.save();
      g.translate(reticle.x, reticle.y);
      g.strokeStyle = locking > 0 ? `rgba(${CYAN},${0.6 + locking * 0.4})` : 'rgba(200,230,255,0.5)';
      g.shadowColor = `rgb(${CYAN})`;
      g.shadowBlur = 6 + locking * 14;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, rr, 0, Math.PI * 2);
      g.stroke();
      g.rotate(t * 0.012);
      for (let i = 0; i < 4; i++) {
        g.rotate(Math.PI / 2);
        g.beginPath();
        g.moveTo(rr * 0.45, 0);
        g.lineTo(rr + 12, 0);
        g.stroke();
      }
      g.restore();
      g.fillStyle = `rgb(${CYAN})`;
      g.beginPath();
      g.arc(reticle.x, reticle.y, 2.5, 0, Math.PI * 2);
      g.fill();
      if (locking > 0.3 && Math.floor(t / 6) % 2) {
        g.font = '13px "Share Tech Mono", monospace';
        g.fillText('TARGET LOCKED', reticle.x + rr + 10, reticle.y - rr);
      }
      if (reticle.flash) {
        g.fillStyle = `rgba(${CYAN},${reticle.flash / 50})`;
        g.fillRect(0, 0, w, h);
        reticle.flash--;
      }

      // ELIMINATED tags
      tags = tags.filter((tg) => tg.life-- > 0);
      for (const tg of tags) {
        g.save();
        g.globalAlpha = Math.min(1, tg.life / 30);
        g.font = `${Math.round(Math.max(16, h / 38))}px "Rubik Glitch", "Bebas Neue", Impact, sans-serif`;
        g.textAlign = 'center';
        g.fillStyle = `rgb(${CYAN})`;
        g.shadowColor = `rgb(${CYAN})`;
        g.shadowBlur = 14;
        g.fillText('ELIMINATED', tg.x + (tg.life % 4 < 2 ? 2 : -2), tg.y - (100 - tg.life) * 0.25);
        g.restore();
      }

      // Surveillance HUD
      g.fillStyle = scan;
      g.fillRect(0, 0, w, h);
      const m = 18;
      const L = 28;
      g.strokeStyle = 'rgba(200,235,255,0.55)';
      g.lineWidth = 2;
      g.beginPath();
      [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]].forEach(([x, y, dx, dy]) => {
        g.moveTo(x, y + dy * L);
        g.lineTo(x, y);
        g.lineTo(x + dx * L, y);
      });
      g.stroke();
      g.font = '14px "Share Tech Mono", monospace';
      g.fillStyle = 'rgba(200,235,255,0.75)';
      g.textAlign = 'left';
      g.fillText('CAM 04 · INTERIOR · ALL FLOORS', m + 10, m + 22);
      g.textAlign = 'right';
      g.fillText(new Date().toLocaleTimeString(), w - m - 10, m + 22);
      if (Math.floor(t / 30) % 2) {
        g.fillStyle = `rgb(${CYAN})`;
        g.beginPath();
        g.arc(w - m - 18, h - m - 16, 5, 0, Math.PI * 2);
        g.fill();
        g.fillText('REC', w - m - 30, h - m - 11);
      }
      g.textAlign = 'left';

      const vig = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(0,2,8,0.85)');
      g.fillStyle = vig;
      g.fillRect(0, 0, w, h);
    }

    let t = 0;
    const loop = () => {
      t++;
      frame(t);
      raf = requestAnimationFrame(loop);
    };
    resize();
    loop();
    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return <canvas ref={ref} className="home-canvas" aria-hidden="true" />;
}
