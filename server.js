const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');

const MAX = Number(process.env.MAX_JOGADORES) || 2; // pode subir até 10
const A = { x: 0, z: -95, r: 13 };
const GOLPES = {
  soco: { dur: 0.3, alcance: 1.6, dano: 6, empurra: 3 }, chute: { dur: 0.55, alcance: 2, dano: 12, empurra: 8 },
  espada: { dur: 0.45, alcance: 2.6, dano: 14, empurra: 6 }, giro: { dur: 0.6, alcance: 2.8, dano: 18, empurra: 12, custo: 20 },
  jutsu: { dur: 0.5, dano: 20, empurra: 10, custo: 35, tiro: true }, kunai: { dur: 0.35, dano: 7, empurra: 3, tiro: true }
};
const salas = new Map();
const web = http.createServer((req, res) => res.end('Servidor Sombra Pixel no ar'));
const io = new Server(web, { cors: { origin: '*' }, maxHttpBufferSize: 2000 });
const num = (v, min, max) => Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : 0;
const lista = s => [...s.jogadores.values()];
function lobby(s) {
  io.to(s.codigo).emit('lobby', { codigo: s.codigo, host: s.host, emJogo: s.emJogo, max: MAX,
    jogadores: lista(s).map(({ id, nome, skin, pronto, conectado }) => ({ id, nome, skin, pronto, conectado })) });
}
function fim(s) {
  if (!s.emJogo) return;
  const vivos = lista(s).filter(j => j.vida > 0);
  if (vivos.length > 1) return;
  s.emJogo = false; s.tiros = [];
  io.to(s.codigo).emit('fim', { vencedor: vivos[0] ? vivos[0].id : null });
  lista(s).forEach(j => j.pronto = false);
  lobby(s);
}
function remover(s, j) {
  clearTimeout(j.timer);
  if (!s.jogadores.delete(j.token)) return;
  if (!s.jogadores.size) return salas.delete(s.codigo);
  if (s.host === j.id) s.host = lista(s)[0].id;
  fim(s); lobby(s);
}
function ferir(s, de, para, g, dano) {
  if (para.vida <= 0 || para.dash) return;
  const dx = para.x - de.x, dz = para.z - de.z, d = Math.hypot(dx, dz) || 1, f = para.def ? 0.3 : 1;
  para.vida = Math.max(0, para.vida - dano * (para.def ? 0.2 : 1));
  de.ki = Math.min(100, de.ki + 5);
  io.to(s.codigo).emit('dano', { id: para.id, vida: para.vida, ix: dx / d * g.empurra * f, iz: dz / d * g.empurra * f });
  fim(s);
}

io.on('connection', socket => {
  let s = null, j = null;
  function sentar(sala, jogador) {
    s = sala; j = jogador; clearTimeout(j.timer); j.conectado = true; j.socket = socket.id; socket.join(s.codigo);
  }
  function novo(sala, d, ack) {
    const jog = { id: crypto.randomUUID().slice(0, 8), token: crypto.randomUUID(), nome: String(d.nome || 'Ninja').slice(0, 12),
      skin: num(d.skin, 0, 4) | 0, pronto: false, x: 0, y: 0, z: A.z, ry: 0, vel: 0, vida: 100, ki: 40 };
    sala.jogadores.set(jog.token, jog); sentar(sala, jog);
    if (!sala.host) sala.host = jog.id;
    ack({ ok: true, id: jog.id, token: jog.token, codigo: sala.codigo }); lobby(sala);
  }
  function sair() { if (s && j) { socket.leave(s.codigo); remover(s, j); s = j = null; } }
  const on = (ev, fn) => socket.on(ev, (d, ack) => fn(d && typeof d === 'object' ? d : {}, typeof ack === 'function' ? ack : () => {}));

  on('criar', (d, ack) => {
    sair();
    if (salas.size >= 500) return ack({ erro: 'Servidor cheio.' });
    let codigo;
    do codigo = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); while (salas.has(codigo));
    const sala = { codigo, host: null, emJogo: false, jogadores: new Map(), tiros: [] };
    salas.set(codigo, sala); novo(sala, d, ack);
  });
  on('entrar', (d, ack) => {
    sair();
    const sala = salas.get(String(d.codigo || '').toUpperCase());
    if (!sala) return ack({ erro: 'Essa sala não existe.' });
    if (sala.emJogo) return ack({ erro: 'A partida já começou.' });
    if (sala.jogadores.size >= MAX) return ack({ erro: 'Sala cheia.' });
    novo(sala, d, ack);
  });
  on('voltar', (d, ack) => {
    const sala = salas.get(d.codigo), jog = sala && sala.jogadores.get(d.token);
    if (!jog) return ack({ erro: 'A sala foi encerrada.' });
    sentar(sala, jog); ack({ ok: true, emJogo: sala.emJogo, vida: jog.vida }); lobby(sala);
  });
  on('sair', sair);
  on('pronto', () => { if (s && !s.emJogo) { j.pronto = !j.pronto; lobby(s); } });
  on('iniciar', (d, ack) => {
    if (!s || s.host !== j.id || s.emJogo) return ack({ erro: 'Só o criador inicia.' });
    const todos = lista(s);
    if (todos.length < 2 || todos.some(p => !p.pronto || !p.conectado)) return ack({ erro: 'Precisa de 2 ou mais, todos prontos.' });
    const spawns = {};
    todos.forEach((p, i) => {
      const a = i / todos.length * Math.PI * 2;
      Object.assign(p, { x: A.x + Math.sin(a) * 6, y: 0, z: A.z + Math.cos(a) * 6, ry: a + Math.PI, vida: 100, ki: 40, livreEm: 0, combo: 0, visto: Date.now(), def: false, dash: false, carga: false });
      spawns[p.id] = { x: p.x, z: p.z, ry: p.ry };
    });
    s.emJogo = true; s.tiros = []; lobby(s);
    io.to(s.codigo).emit('inicio', spawns);
  });
  on('estado', d => {
    if (!s || !s.emJogo || j.vida <= 0) return;
    const agora = Date.now(), dt = Math.min(1, (agora - j.visto) / 1000);
    let x = num(d.x, -20, 20), z = num(d.z, -120, -70);
    if (Math.hypot(x - j.x, z - j.z) > 25 * dt + 1.5) { x = j.x; z = j.z; } // teleporte recusado
    const r = Math.hypot(x - A.x, z - A.z);
    if (r > A.r) { x = A.x + (x - A.x) * A.r / r; z = A.z + (z - A.z) * A.r / r; }
    Object.assign(j, { x, z, y: num(d.y, 0, 8), ry: num(d.ry, -10, 10), vel: num(d.vel, 0, 25), def: d.def === true, dash: d.dash === true, carga: d.carga === true, visto: agora });
  });
  on('ataque', d => {
    const g = Object.hasOwn(GOLPES, d.tipo) && GOLPES[d.tipo], agora = Date.now();
    if (!g || !s || !s.emJogo || j.vida <= 0 || agora < j.livreEm || j.ki < (g.custo || 0)) return;
    j.livreEm = agora + g.dur * 850; j.ki -= g.custo || 0; j.combo++;
    j.ry = num(d.ry, -10, 10);
    socket.to(s.codigo).emit('golpe', { id: j.id, tipo: d.tipo });
    const sala = s, eu = j, triplo = d.tipo === 'soco' && eu.combo % 3 === 0 ? 2 : 1;
    setTimeout(() => {
      if (!sala.emJogo || eu.vida <= 0) return;
      if (g.tiro) return sala.tiros.push({ de: eu, g, x: eu.x, y: eu.y, z: eu.z, dx: Math.sin(eu.ry) * 14, dz: Math.cos(eu.ry) * 14, vida: 1.6 });
      for (const p of lista(sala)) {
        if (p === eu) continue;
        const dist = Math.hypot(p.x - eu.x, p.z - eu.z), frente = Math.cos(Math.atan2(p.x - eu.x, p.z - eu.z) - eu.ry) > 0.4;
        if (dist < g.alcance + 0.3 && (frente || d.tipo === 'giro') && Math.abs(p.y - eu.y) < 1.4) ferir(sala, eu, p, g, g.dano * triplo);
      }
    }, g.dur * 500);
  });
  socket.on('disconnect', () => {
    if (!s || j.socket !== socket.id) return;
    const sala = s, eu = j;
    eu.conectado = false; lobby(sala);
    eu.timer = setTimeout(() => remover(sala, eu), 20000);
  });
});

setInterval(() => {
  for (const s of salas.values()) {
    if (!s.emJogo) continue;
    s.tiros = s.tiros.filter(t => {
      t.x += t.dx * 0.05; t.z += t.dz * 0.05; t.vida -= 0.05;
      const alvo = lista(s).find(p => p !== t.de && p.vida > 0 && !p.dash && Math.hypot(p.x - t.x, p.z - t.z) < 0.8 && Math.abs(p.y - t.y) < 1.2);
      if (alvo) ferir(s, t.de, alvo, t.g, t.g.dano);
      return !alvo && t.vida > 0;
    });
    lista(s).forEach(p => { if (p.carga) p.ki = Math.min(100, p.ki + 1.5); });
    io.to(s.codigo).volatile.emit('mundo', lista(s).map(({ id, x, y, z, ry, vel, def, dash, vida }) => ({ id, x, y, z, ry, vel, def, dash, vida })));
  }
}, 50);
web.listen(process.env.PORT || 3000, () => console.log('Servidor pronto'));
