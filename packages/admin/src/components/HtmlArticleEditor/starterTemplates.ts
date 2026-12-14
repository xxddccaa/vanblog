export interface HtmlStarterTemplate {
  key: string;
  label: string;
  description: string;
  html: string;
}

export const HTML_STARTER_TEMPLATES: HtmlStarterTemplate[] = [
  {
    key: 'canvas-particles',
    label: 'Canvas 粒子动效实验室',
    description: '零外链响应式粒子连线画布，支持数量、速度滑块与主题自适应',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Canvas 粒子动效实验室</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f8fafc;
      --panel: #ffffff;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --accent: #2563eb;
    }
    html[data-theme="dark"] {
      --bg: #0b1120;
      --panel: #111827;
      --border: #1f2937;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --accent: #60a5fa;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      font-family: system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    .shell {
      max-width: 820px;
      margin: 0 auto;
      border-radius: 14px;
      border: 1px solid var(--border);
      background: var(--panel);
      overflow: hidden;
    }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--border);
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 14px;
      font-size: 13px;
      color: var(--muted);
    }
    .controls label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    button {
      padding: 6px 12px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--accent);
      color: #fff;
      font-size: 13px;
      cursor: pointer;
    }
    canvas {
      display: block;
      width: 100%;
      height: 360px;
      touch-action: none;
    }
  </style>
</head>
<body>
  <div class="shell">
    <div class="toolbar">
      <strong>Canvas 粒子星座网络</strong>
      <div class="controls">
        <label>粒子数 <input id="count" type="range" min="20" max="100" value="48" /></label>
        <label>速度 <input id="speed" type="range" min="1" max="5" value="2" /></label>
        <button id="toggle" type="button">暂停</button>
        <button id="burst" type="button">重置分布</button>
      </div>
    </div>
    <canvas id="stage" aria-label="粒子交互画布"></canvas>
  </div>
  <script>
    const canvas = document.getElementById('stage');
    const ctx = canvas.getContext('2d');
    const countInput = document.getElementById('count');
    const speedInput = document.getElementById('speed');
    const toggleBtn = document.getElementById('toggle');
    const burstBtn = document.getElementById('burst');
    let paused = false;
    let pointer = { x: -9999, y: -9999 };
    let dots = [];

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(320, Math.floor(rect.width * dpr));
      canvas.height = Math.max(240, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function seedParticles() {
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 360;
      const target = Number(countInput.value);
      dots = Array.from({ length: target }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 1.4,
        vy: (Math.random() - 0.5) * 1.4,
        r: 2 + Math.random() * 2,
      }));
    }

    function draw() {
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 360;
      const isDark = document.documentElement.dataset.theme === 'dark';
      const dotColor = isDark ? '96, 165, 250' : '37, 99, 235';
      ctx.clearRect(0, 0, w, h);

      const mult = Number(speedInput.value) * 0.55;
      if (!paused) {
        for (const p of dots) {
          p.x += p.vx * mult;
          p.y += p.vy * mult;
          if (p.x < 0 || p.x > w) p.vx *= -1;
          if (p.y < 0 || p.y > h) p.vy *= -1;
          const dx = pointer.x - p.x;
          const dy = pointer.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 0 && dist < 120) {
            p.x += (dx / dist) * 0.35;
            p.y += (dy / dist) * 0.35;
          }
        }
      }

      for (let i = 0; i < dots.length; i++) {
        const a = dots[i];
        ctx.fillStyle = 'rgba(' + dotColor + ', 0.85)';
        ctx.beginPath();
        ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
        ctx.fill();
        for (let j = i + 1; j < dots.length; j++) {
          const b = dots[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < 105) {
            ctx.strokeStyle = 'rgba(' + dotColor + ', ' + ((1 - d / 105) * 0.35).toFixed(3) + ')';
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
      window.requestAnimationFrame(draw);
    }

    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      pointer = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    });
    canvas.addEventListener('pointerleave', () => {
      pointer = { x: -9999, y: -9999 };
    });
    countInput.addEventListener('input', seedParticles);
    toggleBtn.addEventListener('click', () => {
      paused = !paused;
      toggleBtn.textContent = paused ? '继续' : '暂停';
    });
    burstBtn.addEventListener('click', seedParticles);
    window.addEventListener('resize', resize);

    resize();
    seedParticles();
    draw();
  </script>
</body>
</html>
`,
  },
  {
    key: 'svg-dashboard',
    label: 'SVG 数据可视化看板',
    description: '纯内联 SVG 趋势图与指标切换，零网络依赖并适配明暗配色',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SVG 数据可视化看板</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f8fafc;
      --card: #ffffff;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --accent: #0ea5e9;
      --accent-soft: rgba(14, 165, 233, 0.16);
    }
    html[data-theme="dark"] {
      --bg: #0f172a;
      --card: #1e293b;
      --border: #334155;
      --text: #f8fafc;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --accent-soft: rgba(56, 189, 248, 0.18);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      font-family: system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    .board {
      max-width: 780px;
      margin: 0 auto;
      padding: 20px;
      border-radius: 14px;
      border: 1px solid var(--border);
      background: var(--card);
    }
    .header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
    }
    .tabs {
      display: inline-flex;
      gap: 6px;
    }
    .tabs button {
      padding: 6px 12px;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
    }
    .tabs button.active {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
    }
    .kpis {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 16px;
    }
    .kpi {
      padding: 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
    }
    .kpi span { font-size: 12px; color: var(--muted); display: block; }
    .kpi strong { font-size: 20px; display: block; margin-top: 4px; }
    svg { width: 100%; height: 220px; display: block; overflow: visible; }
    .readout { margin-top: 8px; font-size: 13px; color: var(--muted); }
  </style>
</head>
<body>
  <div class="board">
    <div class="header">
      <strong>交互式指标趋势看板</strong>
      <div class="tabs">
        <button type="button" data-series="traffic" class="active">访问量</button>
        <button type="button" data-series="latency">响应耗时(ms)</button>
      </div>
    </div>
    <div class="kpis">
      <div class="kpi"><span>周期均值</span><strong id="kpi-avg">--</strong></div>
      <div class="kpi"><span>峰值数据</span><strong id="kpi-max">--</strong></div>
      <div class="kpi"><span>最新点位</span><strong id="kpi-last">--</strong></div>
    </div>
    <svg id="chart" viewBox="0 0 640 200" aria-label="SVG 折线图"></svg>
    <div id="readout" class="readout">点击或悬停节点查看详细数值</div>
  </div>
  <script>
    const DATASETS = {
      traffic: [
        { label: '周一', value: 420 },
        { label: '周二', value: 580 },
        { label: '周三', value: 510 },
        { label: '周四', value: 760 },
        { label: '周五', value: 890 },
        { label: '周六', value: 670 },
        { label: '周日', value: 940 },
      ],
      latency: [
        { label: '周一', value: 38 },
        { label: '周二', value: 34 },
        { label: '周三', value: 41 },
        { label: '周四', value: 29 },
        { label: '周五', value: 26 },
        { label: '周六', value: 24 },
        { label: '周日', value: 22 },
      ],
    };
    const svg = document.getElementById('chart');
    const readout = document.getElementById('readout');
    let activeKey = 'traffic';

    function renderChart(key) {
      activeKey = key;
      const data = DATASETS[key];
      const maxVal = Math.max(...data.map((d) => d.value));
      const minVal = Math.min(...data.map((d) => d.value));
      const padX = 36;
      const padY = 20;
      const w = 640 - padX * 2;
      const h = 160;
      const avg = Math.round(data.reduce((s, d) => s + d.value, 0) / data.length);
      document.getElementById('kpi-avg').textContent = String(avg);
      document.getElementById('kpi-max').textContent = String(maxVal);
      document.getElementById('kpi-last').textContent = String(data[data.length - 1].value);

      const pts = data.map((d, idx) => {
        const x = padX + (idx / Math.max(1, data.length - 1)) * w;
        const norm = (d.value - minVal * 0.7) / Math.max(1, maxVal - minVal * 0.7);
        const y = padY + (1 - norm) * h;
        return { x, y, ...d };
      });

      const linePath = pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');
      const areaPath = linePath + ' L' + pts[pts.length - 1].x.toFixed(1) + ' ' + (padY + h) + ' L' + pts[0].x.toFixed(1) + ' ' + (padY + h) + ' Z';
      svg.replaceChildren();

      const ns = svg.namespaceURI;
      const area = document.createElementNS(ns, 'path');
      area.setAttribute('d', areaPath);
      area.setAttribute('fill', 'var(--accent-soft)');
      svg.appendChild(area);

      const line = document.createElementNS(ns, 'path');
      line.setAttribute('d', linePath);
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', 'var(--accent)');
      line.setAttribute('stroke-width', '3');
      svg.appendChild(line);

      for (const p of pts) {
        const dot = document.createElementNS(ns, 'circle');
        dot.setAttribute('cx', p.x.toFixed(1));
        dot.setAttribute('cy', p.y.toFixed(1));
        dot.setAttribute('r', '5.5');
        dot.setAttribute('fill', 'var(--accent)');
        dot.style.cursor = 'pointer';
        dot.addEventListener('pointerenter', () => {
          readout.textContent = p.label + ' 数值：' + p.value;
        });
        svg.appendChild(dot);

        const label = document.createElementNS(ns, 'text');
        label.setAttribute('x', p.x.toFixed(1));
        label.setAttribute('y', String(padY + h + 18));
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('font-size', '12');
        label.setAttribute('fill', 'var(--muted)');
        label.textContent = p.label;
        svg.appendChild(label);
      }
    }

    document.querySelectorAll('.tabs button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tabs button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderChart(btn.dataset.series || 'traffic');
      });
    });

    renderChart(activeKey);
  </script>
</body>
</html>
`,
  },
  {
    key: 'interactive-calculator',
    label: '交互式计算与工具面板',
    description: '滑块参数调节与实时公式拆解面板，适合模型估算或工具小站',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>交互式估算工具面板</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f8fafc;
      --card: #ffffff;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --accent: #6366f1;
    }
    html[data-theme="dark"] {
      --bg: #0f172a;
      --card: #1e293b;
      --border: #334155;
      --text: #f8fafc;
      --muted: #94a3b8;
      --accent: #818cf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      font-family: system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    .panel {
      max-width: 720px;
      margin: 0 auto;
      padding: 22px;
      border-radius: 14px;
      border: 1px solid var(--border);
      background: var(--card);
    }
    .row {
      display: grid;
      grid-template-columns: 140px 1fr 80px;
      align-items: center;
      gap: 12px;
      margin: 14px 0;
      font-size: 14px;
    }
    .presets { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
    .presets button {
      padding: 5px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text);
      cursor: pointer;
    }
    .result {
      margin-top: 18px;
      padding: 16px;
      border-radius: 10px;
      border: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: baseline;
    }
    .result strong { font-size: 26px; color: var(--accent); }
    .hint { color: var(--muted); font-size: 12px; margin-top: 8px; }
  </style>
</head>
<body>
  <div class="panel">
    <h2 style="margin-top:0">容量与复利模型计算器</h2>
    <div class="presets">
      <button type="button" data-base="10" data-rate="15" data-steps="5">稳健增长</button>
      <button type="button" data-base="25" data-rate="30" data-steps="6">高速扩张</button>
      <button type="button" data-base="5" data-rate="50" data-steps="8">指数爆发</button>
    </div>
    <div class="row">
      <span>初始基数</span>
      <input id="base" type="range" min="1" max="100" value="10" />
      <span id="base-val">10</span>
    </div>
    <div class="row">
      <span>周期增长率 (%)</span>
      <input id="rate" type="range" min="0" max="80" value="20" />
      <span id="rate-val">20%</span>
    </div>
    <div class="row">
      <span>周期轮次</span>
      <input id="steps" type="range" min="1" max="12" value="6" />
      <span id="steps-val">6 轮</span>
    </div>
    <div class="result">
      <span>预计最终规模</span>
      <strong id="final-output">--</strong>
    </div>
    <div id="formula" class="hint"></div>
  </div>
  <script>
    const baseEl = document.getElementById('base');
    const rateEl = document.getElementById('rate');
    const stepsEl = document.getElementById('steps');

    function recompute() {
      const base = Number(baseEl.value);
      const rate = Number(rateEl.value);
      const steps = Number(stepsEl.value);
      document.getElementById('base-val').textContent = String(base);
      document.getElementById('rate-val').textContent = rate + '%';
      document.getElementById('steps-val').textContent = steps + ' 轮';
      const total = base * Math.pow(1 + rate / 100, steps);
      document.getElementById('final-output').textContent = total.toFixed(2);
      document.getElementById('formula').textContent =
        '计算公式：' + base + ' × (1 + ' + (rate / 100).toFixed(2) + ')^' + steps;
    }

    [baseEl, rateEl, stepsEl].forEach((input) => input.addEventListener('input', recompute));
    document.querySelectorAll('.presets button').forEach((btn) => {
      btn.addEventListener('click', () => {
        baseEl.value = btn.dataset.base || '10';
        rateEl.value = btn.dataset.rate || '20';
        stepsEl.value = btn.dataset.steps || '6';
        recompute();
      });
    });

    recompute();
  </script>
</body>
</html>
`,
  },
  {
    key: 'responsive-showcase',
    label: '响应式作品介绍 / H5 展示页',
    description: '带特性选项卡与交互反馈的响应式卡片介绍页',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>响应式交互作品展示</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f8fafc;
      --card: #ffffff;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #475569;
      --accent: #10b981;
    }
    html[data-theme="dark"] {
      --bg: #0f172a;
      --card: #1e293b;
      --border: #334155;
      --text: #f8fafc;
      --muted: #94a3b8;
      --accent: #34d399;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      font-family: system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    .wrap { max-width: 780px; margin: 0 auto; display: grid; gap: 16px; }
    .hero {
      padding: 24px;
      border-radius: 16px;
      border: 1px solid var(--border);
      background: var(--card);
    }
    .hero h1 { margin: 0 0 8px; font-size: 24px; }
    .hero p { margin: 0; color: var(--muted); line-height: 1.6; }
    .cards {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 12px;
    }
    .card {
      padding: 16px;
      border-radius: 12px;
      border: 1px solid var(--border);
      background: var(--card);
      cursor: pointer;
      text-align: left;
      color: inherit;
    }
    .card.active { border-color: var(--accent); }
    .detail {
      padding: 16px 20px;
      border-radius: 12px;
      border: 1px dashed var(--border);
      background: var(--card);
      font-size: 14px;
      line-height: 1.7;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <section class="hero">
      <h1>交互式作品展示页模板</h1>
      <p>完全运行在隔离沙箱中，不发起任何外部网络请求，可按移动端和桌面视口自动适配布局。</p>
    </section>
    <div class="cards" id="tabs">
      <button type="button" class="card active" data-index="0">
        <strong>01 · 模块解耦</strong>
        <div style="font-size:12px;color:var(--muted);margin-top:4px">点击查看架构说明</div>
      </button>
      <button type="button" class="card" data-index="1">
        <strong>02 · 沙箱安全</strong>
        <div style="font-size:12px;color:var(--muted);margin-top:4px">点击查看安全策略</div>
      </button>
      <button type="button" class="card" data-index="2">
        <strong>03 · 主题适配</strong>
        <div style="font-size:12px;color:var(--muted);margin-top:4px">点击查看暗色支持</div>
      </button>
    </div>
    <div id="detail" class="detail"></div>
  </div>
  <script>
    const DETAILS = [
      '单页 HTML 作品直接内联样式与脚本，文章正文、预览卡片和作品画廊可共用同一条公开元数据策略。',
      '预览 iframe 开启严格 CSP 与不透明源隔离，默认禁用外部脚本、网络请求和表单提交。',
      '通过监听 html[data-theme="dark"] 自动响应后台与前台的明暗模式切换。',
    ];
    const detailEl = document.getElementById('detail');
    const buttons = Array.from(document.querySelectorAll('#tabs button'));
    function selectTab(idx) {
      buttons.forEach((b, i) => b.classList.toggle('active', i === idx));
      detailEl.textContent = DETAILS[idx] || DETAILS[0];
    }
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => selectTab(Number(btn.dataset.index || 0)));
    });
    selectTab(0);
  </script>
</body>
</html>
`,
  },
];
