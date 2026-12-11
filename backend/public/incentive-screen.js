const secret = location.hash.slice(1);
const $ = id => document.getElementById(id);
const colors = ['#69f2dc', '#f5dfad', '#ff8658', '#65b9ff', '#ffa9ce'];
const folders = ['qinglong', 'baihu', 'zhuque', 'xuanwu', 'jiuweihu'];
const stages = ['01-egg', '02-hatching', '03-juvenile', '04-growing', '05-mature', '06-awakened'];
const defaults = [0, 10, 30, 60, 100, 150];
const reduced = matchMedia('(prefers-reduced-motion:reduce)');
const grid = $('grid');
const cards = new Map();
const celebrations = [];
let snapshot, currentEvent, ending, audio;

const portrait = person => '/spirit-beasts/' + folders[person.beast] + '/' + stages[person.stage] + '.webp';
const format = value => Number(value).toLocaleString('zh-CN');

function playSound() {
  if (audio?.state !== 'running') return;
  const tone = audio.createOscillator(), volume = audio.createGain(), now = audio.currentTime;
  tone.frequency.setValueAtTime(440, now);
  tone.frequency.exponentialRampToValueAtTime(660, now + .2);
  volume.gain.setValueAtTime(.07, now);
  volume.gain.exponentialRampToValueAtTime(.0001, now + .32);
  tone.connect(volume);
  volume.connect(audio.destination);
  tone.start();
  tone.stop(now + .34);
}

function stopCelebration() {
  clearTimeout(ending);
  currentEvent = null;
  $('overlay').hidden = true;
  $('overlay').classList.remove('show');
  document.querySelector('.flash')?.remove();
}

function resetEffects() {
  celebrations.length = 0;
  particles.length = 0;
  stopCelebration();
}

function showCelebration() {
  if (currentEvent || !celebrations.length) return;
  const event = currentEvent = celebrations.shift();
  const overlay = $('overlay');
  const color = colors[event.beast];
  overlay.style.setProperty('--burst', color);
  $('hero-img').src = portrait(event);
  $('hero-title').textContent = event.stage === 5 ? '灵兽觉醒' : event.stage === 1 ? '破壳新生' : '形态成长';
  $('hero-text').textContent = event.name + ' · ' + snapshot.beasts[event.beast] + ' · ' + snapshot.stages[event.stage];
  overlay.hidden = false;
  void overlay.offsetWidth;
  overlay.classList.add('show');
  if (!reduced.matches) {
    const flash = document.createElement('div');
    flash.className = 'flash';
    flash.style.setProperty('--burst', color);
    flash.addEventListener('animationend', () => flash.remove(), { once: true });
    document.body.append(flash);
    burst(innerWidth / 2, innerHeight * .44, color, event.stage === 5 ? 250 : 135, 1.6);
  }
  playSound();
  ending = setTimeout(() => {
    stopCelebration();
    showCelebration();
  }, 2700);
}

function updateCard(card, person) {
  const name = card.querySelector('.name')
  name.textContent = person.name
  name.title = person.name
  const points = card.querySelector('.points span')
  points.textContent = format(person.score)
  points.parentElement.style.fontSize = points.textContent.length > 6 ? 'clamp(13px,1.45vw,22px)' : ''
  if (snapshot.mode === 'points') return

  const thresholds = snapshot.thresholds || defaults
  const next = thresholds[person.stage + 1]
  card.style.setProperty('--c', colors[person.beast])
  const art = card.querySelector('img'), url = portrait(person)
  if (art.getAttribute('src') !== url) art.src = url
  card.querySelector('.species').textContent = snapshot.beasts[person.beast]
  card.querySelector('.stage').textContent = snapshot.stages[person.stage]
  card.querySelectorAll('.progress b').forEach((fill, stage) => {
    const width = stage === 5 ? (person.stage === 5 ? 100 : 0)
      : 100 * (person.earned - thresholds[stage]) / (thresholds[stage + 1] - thresholds[stage]);
    fill.style.width = Math.max(0, Math.min(100, width)) + '%';
  });
  const [step, gap] = card.querySelectorAll('.next span');
  step.textContent = '第 ' + (person.stage + 1) + ' / 6 阶段';
  gap.textContent = next ? '距下一形态 ' + format(next - person.earned) + ' 分' : '觉醒完成';
}

function renderCards() {
  const pointsOnly = snapshot?.mode === 'points';
  const people = snapshot?.people || [];
  const visible = new Set(people.map(person => person.id));
  for (const [id, card] of cards) {
    if (visible.has(id)) continue;
    card.remove();
    cards.delete(id);
  }
  people.forEach((person, index) => {
    let card = cards.get(person.id);
    if (!card) {
      card = $(pointsOnly ? 'points-card' : 'member-card').content.firstElementChild.cloneNode(true);
      if (!pointsOnly) {
        const image = card.querySelector('img');
        image.loading = 'lazy';
        image.decoding = 'async';
      }
      cards.set(person.id, card);
    }
    if (grid.children[index] !== card) grid.insertBefore(card, grid.children[index] || null);
    updateCard(card, person);
  });
}

function popScore(person, delta) {
  const card = cards.get(person.id);
  if (!card || reduced.matches) return;
  const rect = card.getBoundingClientRect();
  if (rect.bottom <= 0 || rect.top >= innerHeight) return;
  card.querySelector('.gain')?.remove();
  const gain = document.createElement('span');
  gain.className = 'gain';
  gain.setAttribute('aria-hidden', 'true');
  gain.textContent = '+' + format(delta);
  card.classList.remove('hit');
  void card.offsetWidth;
  card.classList.add('hit');
  card.append(gain);
  gain.addEventListener('animationend', () => {
    gain.remove();
    card.classList.remove('hit');
  });
  burst(rect.left + rect.width / 2, rect.top + rect.height * .45, colors[person.beast], 28);
}

function render(data) {
  $('title').textContent = data.name;
  $('status').textContent = data.people.length + ' 位成员';
  $('empty').hidden = data.people.length > 0;
  const changedMode = !snapshot || snapshot.mode !== data.mode;
  if (!changedMode && snapshot.revision === data.revision) return;
  const previous = new Map(changedMode ? [] : snapshot.people.map(person => [person.id, person]));
  snapshot = data;
  document.body.dataset.theme = data.screenTheme?.renderer ?? 'classic';
  document.body.style.setProperty('--screen-background', data.screenTheme?.background || null);
  document.body.style.setProperty('--screen-accent', data.screenTheme?.accent || null);
  if (changedMode) {
    resetEffects();
    window.scrollTo(0, 0);
    grid.replaceChildren();
    cards.clear();
    const pointsOnly = data.mode === 'points';
    document.body.classList.toggle('points-mode', pointsOnly);
    $('display-mode').textContent = pointsOnly ? '纯积分展示' : '';
    $('sound').hidden = pointsOnly;
    syncAnimation();
  }
  renderCards();
  if (data.mode === 'points') return;

  // Discard queued effects invalidated by a newer stage or roster update.
  const latest = new Map(data.people.map(person => [person.id, person]));
  const stillCurrent = event => {
    const person = latest.get(event.id);
    return person && person.name === event.name && person.stage === event.stage && person.beast === event.beast;
  };
  for (let i = celebrations.length - 1; i >= 0; i--) {
    if (!stillCurrent(celebrations[i])) celebrations.splice(i, 1);
  }
  if (currentEvent && !stillCurrent(currentEvent)) stopCelebration();
  for (const person of data.people) {
    const before = previous.get(person.id);
    if (!before) continue;
    if (person.earned > before.earned) popScore(person, person.earned - before.earned);
    if (person.stage > before.stage && celebrations.length < 30) celebrations.push(person);
  }
  showCelebration();
}

async function read() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) {
    $('status').textContent = '请使用小程序复制的大屏地址';
    return;
  }
  try {
    const response = await fetch('/api/v2/incentive/screen/state', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret }), signal: AbortSignal.timeout(10000)
    });
    if (response.status === 404) {
      snapshot = undefined;
      renderCards();
      resetEffects();
      $('title').textContent = '积分活动大屏';
      $('display-mode').textContent = '';
      $('sound').hidden = true;
      $('empty').hidden = true;
      $('status').textContent = '地址已失效，请从小程序复制新地址';
      return;
    }
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error('connection');
    render(result.data);
  } catch {
    $('status').textContent = '连接中断，正在重连…';
  }
  setTimeout(read, 3000);
}

$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    $('status').textContent = '当前浏览器无法进入全屏';
  }
};
document.addEventListener('fullscreenchange', () => {
  $('fullscreen').textContent = document.fullscreenElement ? '退出全屏' : '全屏';
});
$('sound').onclick = async () => {
  const button = $('sound');
  try {
    audio ??= new AudioContext();
    const enable = button.getAttribute('aria-pressed') !== 'true';
    if (enable) await audio.resume();
    else await audio.suspend();
    button.setAttribute('aria-pressed', String(enable));
    button.textContent = enable ? '关闭音效' : '开启音效';
    if (enable) playSound();
  } catch {
    button.textContent = '音效不可用';
  }
};

const sky = $('sky').getContext('2d');
const fx = $('fx').getContext('2d');
const particles = [];
let stars = [], lastFrame = 0, frameRequest;

function resizeCanvases() {
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  for (const context of [sky, fx]) {
    context.canvas.width = innerWidth * dpr;
    context.canvas.height = innerHeight * dpr;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  stars = Array.from({ length: 135 }, () => ({
    x: Math.random() * innerWidth, y: Math.random() * innerHeight,
    radius: .35 + Math.random() * 1.4, speed: 8 + Math.random() * 20, phase: Math.random() * 6.28
  }));
  if (reduced.matches || snapshot?.mode === 'points') paintSky(0, 0);
}

function paintSky(time, dt) {
  sky.clearRect(0, 0, innerWidth, innerHeight);
  sky.fillStyle = '#f8d9a2';
  for (const star of stars) {
    star.x = (star.x + star.speed * dt * .45) % innerWidth;
    star.y = (star.y - star.speed * dt + innerHeight) % innerHeight;
    sky.globalAlpha = .22 + .42 * (.5 + .5 * Math.sin(time * .0014 + star.phase));
    sky.beginPath();
    sky.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
    sky.fill();
  }
}

function burst(x, y, color, count, power = 1) {
  for (let i = 0; i < count && particles.length < 450; i++) {
    const angle = Math.random() * Math.PI * 2, speed = (60 + Math.random() * 390) * power;
    particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      color: i % 5 ? color : '#fff5db', radius: .6 + Math.random() * 2, remaining: .45 + Math.random() * .8 });
  }
}

function frame(time) {
  const dt = Math.min(.035, (time - lastFrame) / 1000);
  lastFrame = time;
  paintSky(time, dt);
  fx.clearRect(0, 0, innerWidth, innerHeight);
  const damping = Math.pow(.3, dt);
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.remaining -= dt;
    if (p.remaining <= 0) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= damping; p.vy *= damping;
    fx.globalAlpha = Math.min(1, p.remaining);
    fx.strokeStyle = p.color;
    fx.lineWidth = p.radius;
    fx.beginPath();
    fx.moveTo(p.x, p.y);
    fx.lineTo(p.x - p.vx * .035, p.y - p.vy * .035);
    fx.stroke();
  }
  frameRequest = requestAnimationFrame(frame);
}
function syncAnimation() {
  cancelAnimationFrame(frameRequest);
  if (snapshot?.mode === 'points') {
    paintSky(0, 0);
    return;
  }
  if (reduced.matches) {
    fx.clearRect(0, 0, innerWidth, innerHeight);
    particles.length = 0;
    document.querySelector('.flash')?.remove();
    paintSky(0, 0);
  } else {
    lastFrame = performance.now();
    frameRequest = requestAnimationFrame(frame);
  }
}
window.addEventListener('resize', resizeCanvases);
reduced.addEventListener('change', syncAnimation);
resizeCanvases();
syncAnimation();
read();
