// ═══════════════════════════════════════════════════════
// REPORTE MENSUAL EN PDF (v4.1)
// Arma páginas A4 en HTML, las pagina solo y las convierte a PDF.
// ═══════════════════════════════════════════════════════
const RP_LIBS = {
  h2c: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  pdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
};
const rpLoading = {};
function rpLoadScript(src) {
  if (!rpLoading[src]) rpLoading[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res;
    s.onerror = () => { delete rpLoading[src]; rej(new Error('sin conexión')); };
    document.head.appendChild(s);
  });
  return rpLoading[src];
}

const RP_W = 794, RP_H = 1123;   // A4 a 96 dpi
let rpUltimo = null;              // { blob, nombre }

// Rangos de referencia habituales en gastronomía (% sobre ventas)
const RP_IND = {
  mercaderia: { label: 'Costo de mercadería', corto: 'Mercadería', ideal: '28 a 35%', zonas: [35, 40], max: 60, desc: 'Insumos y materia prima sobre lo vendido' },
  laboral:    { label: 'Costo laboral', corto: 'Sueldos', ideal: 'hasta 30%', zonas: [30, 35], max: 60, desc: 'Sueldos del personal sobre lo vendido' },
  prime:      { label: 'Prime cost', corto: 'Prime cost', ideal: 'hasta 60%', zonas: [60, 65], max: 100, desc: 'Mercadería + sueldos: el costo que más pesa' },
  fijos:      { label: 'Gastos fijos', corto: 'Fijos', ideal: 'hasta 15%', zonas: [15, 20], max: 40, desc: 'Alquiler, cuotas y servicios fijos' },
  margen:     { label: 'Margen neto', corto: 'Margen', ideal: '15% o más', zonas: [15, 8], max: 40, invert: true, desc: 'Lo que queda de cada $100 vendidos' },
};
const RP_GRISES = ['#141416', '#6B6B73', '#A9A9B0', '#D4D4D8', '#EDEDEF'];
const RP_COLOR = { ok: '#15803D', warn: '#D97706', bad: '#C8102E' };
const RP_MERC_RE = /insumo|mercader|materia|carne|pan\b|panader|verdu|bebida|l[aá]cteo|queso|fiambre|papa|aceite|almac[eé]n|proveed|comida|alimento/i;

function rpEstado(key, v) {
  const z = RP_IND[key];
  if (z.invert) return v >= z.zonas[0] ? 'ok' : v >= z.zonas[1] ? 'warn' : 'bad';
  return v <= z.zonas[0] ? 'ok' : v <= z.zonas[1] ? 'warn' : 'bad';
}
const RP_EST_TXT = { ok: 'Saludable', warn: 'Atención', bad: 'Alto' };
const RP_EST_TXT_M = { ok: 'Saludable', warn: 'Ajustado', bad: 'Bajo' };

// ── Datos ──────────────────────────────────────────────
function rpPrevSnap(mesAnio) {
  const ord = mesAnioOrder(mesAnio);
  const h = getHistorial().filter(x => mesAnioOrder(x.mesAnio) < ord).pop();
  if (!h) return null;
  const d = migrateData(clone(h.data || {}));
  const st = withData(d, monthStats);
  const merc = (d.gastosGenerales || []).filter(g => RP_MERC_RE.test(g.categoria || '')).reduce((t, g) => t + (Number(g.monto) || 0), 0);
  return { d, nombre: mesAnioLabel(h.mesAnio), stats: st, merc };
}

function rpDatos(d, mesAnio) {
  return withData(d, () => {
    const c = data.config;
    const s = monthStats();
    const ventas = [...data.ventas].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    const costos = s.compras + s.fijos + s.sueldos;

    const porDiaSemana = {};
    ventas.forEach(v => {
      const dn = v.dia || dayNameFromISO(v.fecha) || '—';
      const r = porDiaSemana[dn] || (porDiaSemana[dn] = { dias: 0, total: 0, burgers: 0 });
      r.dias++; r.total += Number(v.monto) || 0; r.burgers += Number(v.burgers || v.productosDelDia?.burgers) || 0;
    });
    const semana = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
      .filter(k => porDiaSemana[k]).map(k => ({ dia: k, ...porDiaSemana[k], prom: porDiaSemana[k].total / porDiaSemana[k].dias }));
    const worst = ventas.length ? ventas.reduce((x, v) => v.monto < x.monto ? v : x, ventas[0]) : null;

    const cats = {};
    data.gastosGenerales.forEach(g => { const k = g.categoria || 'Otros'; cats[k] = (cats[k] || 0) + (Number(g.monto) || 0); });
    const categorias = Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([nombre, monto]) => ({ nombre, monto, color: getCatColor(nombre), merc: RP_MERC_RE.test(nombre) }));
    const provs = {};
    data.gastosGenerales.forEach(g => {
      const nombre = provNombre(g);
      if (!nombre) return;
      const x = provs[g.provId || nombre] = provs[g.provId || nombre] || { nombre, monto: 0, n: 0 };
      x.monto += Number(g.monto) || 0; x.n++;
    });
    const proveedores = Object.values(provs).sort((a, b) => b.monto - a.monto);
    const merc = categorias.filter(x => x.merc).reduce((t, x) => t + x.monto, 0);
    const otros = s.compras - merc;

    const emps = {};
    (data.sueldosRegistros || []).forEach(r => {
      const k = r.empId || r.empNombre;
      const e = emps[k] || (emps[k] = { nombre: r.empNombre || data.sueldosDetalle.find(x => x.id === r.empId)?.nombre || '—', dias: 0, total: 0, funciones: new Set() });
      e.dias += Number(r.dias) || 1; e.total += Number(r.monto) || 0; if (r.funcion) e.funciones.add(r.funcion);
    });
    const sueldos = Object.values(emps).sort((a, b) => b.total - a.total).map(e => ({ ...e, funciones: [...e.funciones].join(', ') }));

    const plats = c.plataformas || [];
    const med = {};
    const row = k => med[k] || (med[k] = { entro: 0, salio: 0 });
    plats.forEach(row);
    ventas.forEach(v => (v.pagos || []).forEach(p => { if (p.plataforma && p.monto) row(p.plataforma).entro += Number(p.monto) || 0; }));
    const sal = g => { if (g.monto) row(g.medio || 'Sin especificar').salio += Number(g.monto) || 0; };
    data.gastosGenerales.forEach(sal); data.gastosFijosDetalle.filter(gfPagado).forEach(sal); (data.sueldosRegistros || []).forEach(sal);
    const medios = Object.entries(med).filter(([k, r]) => r.entro || r.salio).map(([nombre, r]) => ({ nombre, ...r }));

    const productos = PRODUCTOS_CONFIG.map(p => ({ label: p.label, n: Number(data.productos[p.key]) || 0 })).filter(p => p.n);
    let stock = [];
    try { if (typeof stockParaReponer === 'function') stock = stockParaReponer().map(x => ({ nombre: x.p.nombre, estado: x.c.estado, nota: x.c.nota })); } catch (e) { /* sin stock */ }

    const prev = rpPrevSnap(mesAnio);
    const hist = getHistorial().filter(h => mesAnioOrder(h.mesAnio) < mesAnioOrder(mesAnio)).slice(-5)
      .map(h => ({ label: mesAnioLabel(h.mesAnio).split(' ')[0].slice(0, 3), ...snapStats(h) }));

    const I = s.ingresos || 0;
    const p100 = v => I ? v / I * 100 : 0;
    const ind = {
      mercaderia: p100(merc), laboral: p100(s.sueldos), prime: p100(merc + s.sueldos),
      fijos: p100(s.fijosTotal || s.fijos), margen: p100(s.neta),
    };

    return {
      c, s, costos, ventas, semana, worst, categorias, proveedores, sueldos, medios, productos, stock, prev, hist, merc, otros, ind,
      pagos: calcPagosConsolidados(), fijos: data.gastosFijosDetalle, gastos: [...data.gastosGenerales].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))),
      adelantos: data.adelantos, egresos: data.egresosGanancia || [], fondo: data.fondoComun || [], saldoFC: calcSaldoFC(data.fondoComun),
      n: diasDelMes(c), mi: mesIdx(c.mes), anio: parseInt(c.anio, 10),
    };
  });
}

// ── Gráficos (a imagen) ────────────────────────────────
function rpChart(config, w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h; cv.style.cssText = `width:${w}px;height:${h}px`;
  $('rp-stage').appendChild(cv);
  const ch = new Chart(cv.getContext('2d'), { ...config, options: { ...config.options, animation: false, responsive: false, devicePixelRatio: 2.5 } });
  const url = cv.toDataURL('image/png');
  ch.destroy(); cv.remove();
  return `<img src="${url}" width="${w}" height="${h}" style="width:100%;max-width:${w}px;aspect-ratio:${w} / ${h};height:auto;display:block;margin:0 auto" alt="" />`;
}
const rpAxis = (money = true) => ({
  grid: { color: '#F0F0F2', drawTicks: false }, border: { display: false },
  ticks: { color: '#A1A1AA', font: { size: 9, family: 'Inter' }, padding: 6, ...(money ? { callback: v => fmtCompact(v) } : {}) },
});
// Etiquetas de valor arriba de cada barra
const rpLabelsPlugin = (fmtFn, color = '#3F3F46') => ({
  id: 'rpLabels',
  afterDatasetsDraw(chart) {
    const { ctx } = chart;
    chart.data.datasets.forEach((ds, di) => {
      if (ds.rpNoLabels) return;
      chart.getDatasetMeta(di).data.forEach((bar, i) => {
        const raw = ds.data[i];
        const v = Array.isArray(raw) ? raw[1] - raw[0] : raw;
        if (!v) return;
        ctx.save();
        ctx.font = '600 9.5px Inter, sans-serif'; ctx.fillStyle = ds.rpLabelColor || color; ctx.textAlign = 'center';
        const y = Math.min(bar.y, bar.base) - 6;
        ctx.fillText(fmtFn(v, i), bar.x, y);
        ctx.restore();
      });
    });
  },
});

// Medidor semicircular dibujado a mano
function rpGauge(key, v) {
  const z = RP_IND[key], W = 200, H = 112, k = 3;
  const cv = document.createElement('canvas');
  cv.width = W * k; cv.height = H * k;
  const ctx = cv.getContext('2d'); ctx.scale(k, k);
  const cx = W / 2, cy = 100, r = 78;
  const ang = x => Math.PI + Math.PI * Math.max(0, Math.min(1, x / z.max));
  // zonas
  const zonas = z.invert
    ? [[0, z.zonas[1], RP_COLOR.bad], [z.zonas[1], z.zonas[0], RP_COLOR.warn], [z.zonas[0], z.max, RP_COLOR.ok]]
    : [[0, z.zonas[0], RP_COLOR.ok], [z.zonas[0], z.zonas[1], RP_COLOR.warn], [z.zonas[1], z.max, RP_COLOR.bad]];
  ctx.lineCap = 'butt';
  zonas.forEach(([a, b, col]) => {
    ctx.beginPath(); ctx.strokeStyle = col; ctx.globalAlpha = .22; ctx.lineWidth = 16;
    ctx.arc(cx, cy, r, ang(a), ang(b)); ctx.stroke();
  });
  ctx.globalAlpha = 1;
  const est = rpEstado(key, v);
  ctx.beginPath(); ctx.strokeStyle = RP_COLOR[est]; ctx.lineWidth = 16; ctx.lineCap = 'round';
  ctx.arc(cx, cy, r, Math.PI + .0001, ang(v)); ctx.stroke();
  // aguja
  const a = ang(v);
  ctx.beginPath(); ctx.strokeStyle = '#18181B'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
  ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * (r - 22), cy + Math.sin(a) * (r - 22)); ctx.stroke();
  ctx.beginPath(); ctx.fillStyle = '#18181B'; ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill();
  return `<img src="${cv.toDataURL('image/png')}" style="width:${W}px;height:${H}px;display:block;margin:0 auto" alt="" />`;
}

function rpChartCascada(R) {
  const { s } = R, I = s.ingresos;
  let t = I;
  const paso = v => { const r = [t - v, t]; t -= v; return r; };
  const items = [
    ['Ventas', [0, I], '#141416'],
    ['Mercadería', paso(R.merc), '#C9C9CE'],
    ['Otros gastos', paso(R.otros), '#C9C9CE'],
    ['Gastos fijos', paso(s.fijos), '#C9C9CE'],
    ['Sueldos', paso(s.sueldos), '#C9C9CE'],
    ['Ganancia neta', s.neta >= 0 ? [0, s.neta] : [s.neta, 0], '#C8102E'],
  ].filter((x, i) => i === 0 || i === 5 || x[1][1] - x[1][0] > 0);
  return rpChart({
    type: 'bar',
    data: { labels: items.map(x => x[0]), datasets: [{ data: items.map(x => x[1]), backgroundColor: items.map(x => x[2]), borderRadius: 0, barPercentage: .5, categoryPercentage: .9 }] },
    options: { plugins: { legend: { display: false }, tooltip: { enabled: false } },
      layout: { padding: { top: 18 } },
      scales: { x: { ...rpAxis(false), grid: { display: false }, border: { display: true, color: '#141416' }, ticks: { ...rpAxis(false).ticks, color: '#52525B', font: { size: 9.5, weight: '500', family: 'Inter' } } }, y: { display: false, beginAtZero: true } } },
    plugins: [rpLabelsPlugin((v, i) => (i === 0 || i === items.length - 1 ? '' : '− ') + fmtCompact(Math.abs(v)))],
  }, 690, 250);
}

function rpChartVentas(R) {
  const vals = Array(R.n).fill(0);
  R.ventas.forEach((v, i) => { const dd = diaDeFecha(v.fecha) || i + 1; if (dd <= R.n) vals[dd - 1] += Number(v.monto) || 0; });
  const prom = R.s.promedio;
  return rpChart({
    type: 'bar',
    data: {
      labels: vals.map((_, i) => i + 1),
      datasets: [
        { type: 'line', label: 'Promedio', data: vals.map(() => prom), borderColor: '#C8102E', borderWidth: 1, borderDash: [3, 3], pointRadius: 0, order: 0 },
        { label: 'Ventas', data: vals, backgroundColor: vals.map(v => v >= prom ? '#141416' : '#C9C9CE'), borderRadius: 0, barPercentage: .62, categoryPercentage: .9, order: 1 },
      ],
    },
    options: { plugins: { legend: { display: false }, tooltip: { enabled: false } }, scales: { x: { ...rpAxis(false), grid: { display: false }, border: { display: true, color: '#141416' } }, y: { ...rpAxis(), beginAtZero: true, ticks: { ...rpAxis().ticks, maxTicksLimit: 5 } } } },
  }, 690, 200);
}

function rpChartDona(R) {
  const { s } = R;
  const seg = rpSegmentos(R);
  const center = {
    id: 'rpCenter',
    afterDraw(chart) {
      const { ctx, chartArea: a } = chart, x = (a.left + a.right) / 2, y = (a.top + a.bottom) / 2;
      ctx.save(); ctx.textAlign = 'center';
      ctx.font = '600 9px Inter, sans-serif'; ctx.fillStyle = '#71717A'; ctx.fillText('MARGEN', x, y - 10);
      ctx.font = '800 22px Inter, sans-serif'; ctx.fillStyle = s.neta >= 0 ? '#15803D' : '#C8102E'; ctx.fillText(pct(s.neta, s.ingresos), x, y + 14);
      ctx.restore();
    },
  };
  return rpChart({
    type: 'doughnut',
    data: { labels: seg.map(x => x[0]), datasets: [{ data: seg.map(x => x[1]), backgroundColor: seg.map(x => x[2]), borderColor: '#fff', borderWidth: 2 }] },
    options: { cutout: '66%', plugins: { legend: { display: false }, tooltip: { enabled: false } } },
    plugins: [center],
  }, 180, 180);
}
function rpSegmentos(R) {
  const { s } = R;
  return [['Mercadería', R.merc, '#C8102E'], ['Otros gastos', R.otros, '#E2707F'], ['Gastos fijos', s.fijos, '#EEA3AE'], ['Sueldos', s.sueldos, '#F5C9CF'], ['Ganancia', Math.max(0, s.neta), '#15803D']].filter(x => x[1] > 0);
}

function rpChartHist(R) {
  const rows = [...R.hist, { label: R.c.mes.slice(0, 3), ingresos: R.s.ingresos, neta: R.s.neta, actual: true }];
  return rpChart({
    type: 'bar',
    data: {
      labels: rows.map(r => r.label),
      datasets: [
        { label: 'Ingresos', data: rows.map(r => r.ingresos), backgroundColor: rows.map(r => r.actual ? '#141416' : '#C9C9CE'), borderRadius: 0, barPercentage: .7, categoryPercentage: .6 },
        { label: 'Ganancia neta', data: rows.map(r => r.neta), backgroundColor: rows.map(r => r.actual ? '#C8102E' : '#E8B4BC'), borderRadius: 0, barPercentage: .7, categoryPercentage: .6 },
      ],
    },
    options: { plugins: { legend: { display: false }, tooltip: { enabled: false } }, scales: { x: { ...rpAxis(false), grid: { display: false } }, y: { ...rpAxis(), beginAtZero: true } } },
  }, 330, 190);
}

// ── Piezas de HTML ─────────────────────────────────────
const rpE = s => esc(s == null ? '' : String(s));
const rpP = v => `${(Math.round(v * 10) / 10).toString().replace('.', ',')}%`;
function rpDelta(a, b, invert = false) {
  if (!b) return '';
  const p = (a - b) / Math.abs(b);
  if (!isFinite(p)) return '';
  const bueno = invert ? p <= 0 : p >= 0;
  const cls = Math.abs(p) < .005 ? 'flat' : bueno ? 'up' : 'down';
  return `<span class="rp-delta ${cls}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p * 100).toFixed(1).replace('.', ',')}%</span>`;
}
function rpBar(p, color) {
  return `<div class="rp-bar"><i style="width:${Math.max(0, Math.min(100, p * 100)).toFixed(1)}%;background:${color}"></i></div>`;
}
function rpSec(num, titulo, sub = '') {
  const nn = typeof num === 'number' ? String(num).padStart(2, '0') : String(num);
  return `<div class="rp-sec" data-n="${nn}" data-t="${String(titulo).replace(/"/g, '&quot;')}"><div class="n">${nn}</div><div class="tx"><h2>${titulo}</h2>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
}
function rpTable({ head, rows, foot = '', cols = '', titulo = '' }) {
  return { split: true, titulo, head, rows, foot, cols };
}
function rpMezcla(a, b, t) {
  const h = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
  const A = h(a), B = h(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
}

// Calendario de calor: cada día pintado según lo que vendió
function rpCalendario(R) {
  if (R.mi < 0 || !R.anio) return '';
  const porDia = {};
  R.ventas.forEach(v => { const dd = diaDeFecha(v.fecha); if (dd) porDia[dd] = (porDia[dd] || 0) + (Number(v.monto) || 0); });
  const vals = Object.values(porDia);
  if (!vals.length) return '';
  const max = Math.max(...vals), min = Math.min(...vals);
  const off = (new Date(R.anio, R.mi, 1).getDay() + 6) % 7;   // lunes = 0
  let cells = '';
  for (let i = 0; i < off; i++) cells += '<div class="rp-cal-d vacio"></div>';
  for (let d = 1; d <= R.n; d++) {
    const v = porDia[d];
    if (!v) { cells += `<div class="rp-cal-d off"><b>${d}</b><span>—</span></div>`; continue; }
    const t = max > min ? (v - min) / (max - min) : 1;
    const bg = rpMezcla('#EDEDEF', '#141416', .05 + t * .95);
    cells += `<div class="rp-cal-d" style="background:${bg};color:${t > .45 ? '#fff' : '#3F3F46'}"><b>${d}</b><span>${fmtCompact(v)}</span></div>`;
  }
  return `<div class="rp-cal">
      <div class="rp-cal-h">${['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(x => `<span>${x}</span>`).join('')}</div>
      <div class="rp-cal-g">${cells}</div>
      <div class="rp-cal-l"><span>Menos</span><i style="background:linear-gradient(90deg,#EDEDEF,#141416)"></i><span>Más</span><span class="off-k"><i></i>Cerrado / sin carga</span></div>
    </div>`;
}

// Conclusiones automáticas
function rpConclusiones(R) {
  const { s, ind, c } = R, bien = [], mirar = [];
  const ps = R.prev?.stats;
  if (ps && ps.ingresos) {
    const p = (s.ingresos - ps.ingresos) / ps.ingresos * 100;
    (p >= 0 ? bien : mirar).push(`Las ventas ${p >= 0 ? 'subieron' : 'bajaron'} <b>${rpP(Math.abs(p))}</b> contra ${rpE(R.prev.nombre.split(' ')[0])}.`);
  }
  if (ps && ps.neta) {
    const p = (s.neta - ps.neta) / Math.abs(ps.neta) * 100;
    (p >= 0 ? bien : mirar).push(`La ganancia neta ${p >= 0 ? 'creció' : 'cayó'} <b>${rpP(Math.abs(p))}</b> (${fmt(s.neta - ps.neta)}).`);
  }
  if (R.merc) {
    const e = rpEstado('mercaderia', ind.mercaderia);
    (e === 'ok' ? bien : mirar).push(e === 'ok'
      ? `El costo de mercadería (<b>${rpP(ind.mercaderia)}</b>) está dentro del rango sano.`
      : `El costo de mercadería está en <b>${rpP(ind.mercaderia)}</b>: conviene revisar precios de proveedores, porciones o mermas.`);
  }
  if (s.sueldos) {
    const e = rpEstado('laboral', ind.laboral);
    (e === 'ok' ? bien : mirar).push(e === 'ok'
      ? `El costo laboral (<b>${rpP(ind.laboral)}</b>) está controlado.`
      : `El costo laboral pesa <b>${rpP(ind.laboral)}</b> de las ventas: revisar turnos en los días flojos.`);
  }
  if (R.semana.length >= 2) {
    const ord = [...R.semana].sort((a, b) => b.prom - a.prom);
    bien.push(`El día más fuerte es el <b>${ord[0].dia.toLowerCase()}</b> (promedio ${fmt(ord[0].prom)}).`);
    if (ord[0].prom > ord[ord.length - 1].prom * 1.8) mirar.push(`El <b>${ord[ord.length - 1].dia.toLowerCase()}</b> vende ${Math.round(ord[0].prom / ord[ord.length - 1].prom * 10) / 10}× menos que el mejor día: oportunidad para promos.`);
  }
  const pend = s.fijosTotal - s.fijos;
  if (pend > 0) mirar.push(`Quedan <b>${fmt(pend)}</b> de gastos fijos sin pagar.`);
  R.medios.filter(m => m.entro - m.salio < 0).forEach(m => mirar.push(`En <b>${rpE(m.nombre)}</b> salió más plata de la que entró (${fmt(m.entro - m.salio)}).`));
  if (s.neta < 0) mirar.unshift(`El mes cerró en <b>pérdida</b> por ${fmt(-s.neta)}.`);
  const li = (arr, cls) => arr.map(x => `<li class="${cls}">${x}</li>`).join('');
  return `<div class="rp-concl">
      <div><h4 class="ok">Lo bueno</h4><ul>${li(bien.slice(0, 5), 'ok') || '<li>—</li>'}</ul></div>
      <div><h4 class="bad">Para mirar</h4><ul>${li(mirar.slice(0, 5), 'bad') || '<li class="ok">Nada para marcar este mes 👏</li>'}</ul></div>
    </div>`;
}

function rpBloques(R) {
  const { s, c, ind } = R;
  const B = [];
  const prev = R.prev, ps = prev?.stats;
  const hoy = new Date().toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' });
  const pend = s.fijosTotal - s.fijos;
  const mini = (l, v, sub = '') => `<div class="rp-mini"><div class="l">${l}</div><div class="v">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;

  // ═════ PORTADA (página completa) ═════
  B.push({ cover: true, html: `<div class="rp-cover">
      <div class="c-circle"></div><div class="c-ring"></div><div class="c-ring r2"></div>
      <div class="c-top"><img src="logo.png" alt="" /><div class="c-tag">Reporte de cierre mensual<br><span>Uso interno · Confidencial</span></div></div>
      <div class="c-mid">
        <div class="c-k"><i></i>Resultados del mes</div>
        <div class="c-t">${rpE(c.mes)}</div>
        <div class="c-y">${rpE(c.anio)}</div>
        <div class="c-s">Ventas, indicadores gastronómicos, costos, caja<br>y reparto entre socios.</div>
      </div>
      <div class="c-nums">
        <div><span>Ventas del mes</span><b>${fmt(s.ingresos)}</b></div>
        <div><span>Ganancia neta</span><b class="${s.neta >= 0 ? 'g' : 'r'}">${fmt(s.neta)}</b></div>
        <div><span>Margen neto</span><b>${pct(s.neta, s.ingresos)}</b></div>
      </div>
      <div class="c-foot"><span>Preparado para <b>${rpE(c.socio1Nombre)}</b> y <b>${rpE(c.socio2Nombre)}</b></span><span>Generado el ${hoy}</span></div>
    </div>` });
  B.push({ page: true });

  // ═════ RESUMEN EJECUTIVO ═════
  const salud = ['mercaderia', 'laboral', 'prime', 'fijos', 'margen'].filter(k => k !== 'mercaderia' || R.merc);
  const quedan = s.ingresos ? Math.round(s.neta / s.ingresos * 100) : 0;
  B.push({ html: `${rpSec(1, 'Resumen ejecutivo', `${rpE(c.mes)} ${rpE(c.anio)} en una página`)}
    <div class="rp-exec">
      <div class="rp-exec-main">
        <div class="l">Ganancia neta del mes</div>
        <div class="big">${fmt(s.neta)}</div>
        <div class="sub">${ps ? `${rpDelta(s.neta, ps.neta).replace('rp-delta', 'rp-delta inv')} vs ${rpE(prev.nombre.split(' ')[0])} · ` : ''}margen ${pct(s.neta, s.ingresos)}</div>
        <div class="cien"><div class="cien-bar"><i style="width:${Math.max(0, Math.min(100, quedan))}%"></i></div>
          <span>De cada <b>$100</b> vendidos quedaron <b>$${quedan}</b> de ganancia</span></div>
      </div>
      <div class="rp-exec-sal">
        <div class="t">Salud del negocio</div>
        ${salud.map(k => { const e = rpEstado(k, ind[k]); return `<div class="row"><i style="background:${RP_COLOR[e]}"></i><span>${RP_IND[k].label}</span><b>${rpP(ind[k])}</b><em class="${e}">${(RP_IND[k].invert ? RP_EST_TXT_M : RP_EST_TXT)[e]}</em></div>`; }).join('')}
      </div>
    </div>` });

  const kp = (lbl, val, sub, delta, cls = '') => `<div class="rp-kpi ${cls}"><div class="l">${lbl}</div><div class="v">${val}</div><div class="s">${sub}</div>${delta ? `<div class="d">${delta} <span>vs mes anterior</span></div>` : ''}</div>`;
  B.push({ html: `<div class="rp-kpis">
      ${kp('Ventas', fmt(s.ingresos), `${s.dias} días · ${fmt(s.promedio)} por día`, ps && rpDelta(s.ingresos, ps.ingresos))}
      ${kp('Burgers vendidas', fmtInt(s.burgers), s.dias ? `${fmtInt(Math.round(s.burgers / s.dias))} por día` : '—', ps && rpDelta(s.burgers, ps.burgers))}
      ${kp('Ingreso por burger', s.burgers ? fmt(s.ingresos / s.burgers) : '—', R.merc && s.burgers ? `Mercadería ${fmt(R.merc / s.burgers)} c/u` : 'Venta total / burgers', ps && ps.burgers ? rpDelta(s.ingresos / (s.burgers || 1), ps.ingresos / ps.burgers) : '')}
      ${kp('Gastos totales', fmt(R.costos), `${pct(R.costos, s.ingresos)} de lo vendido`, ps && rpDelta(R.costos, ps.compras + ps.fijos + ps.sueldos, true))}
    </div>` });

  B.push({ html: `<h3 class="rp-h3">Conclusiones del mes</h3>${rpConclusiones(R)}` });

  // ═════ SOCIOS ═════
  const socio = (nom, p, parte, adel, color) => `<div class="rp-socio" style="--c:${color}">
      <div class="top"><div class="av" style="background:${color}">${rpE(String(nom).slice(0, 1).toUpperCase())}</div><div><div class="nm">${rpE(nom)}</div><div class="pc">${p}% de la ganancia</div></div></div>
      <table class="rp-kv sm"><tr><td>Le corresponde</td><td>${fmt(parte)}</td></tr><tr><td>Adelantos / retiros</td><td>− ${fmt(adel)}</td></tr></table>
      <div class="cob"><span>${parte - adel >= 0 ? 'A cobrar' : 'Debe devolver'}</span><b style="color:${color}">${fmt(Math.abs(parte - adel))}</b></div>
    </div>`;
  B.push({ html: `${rpSec(2, 'Reparto entre socios', `Base a distribuir ${fmt(s.dist)} · después de separar el fondo común`)}
    <div class="rp-cols">${socio(c.socio1Nombre, c.socio1Pct, s.s1, s.adj1, '#141416')}${socio(c.socio2Nombre, c.socio2Pct, s.s2, s.adj2, '#141416')}</div>
    <div class="rp-fc"><b>Fondo común:</b> este mes se separan ${fmt(s.fc)} · saldo acumulado ${fmt(R.saldoFC)}</div>` });
  if (R.adelantos.length) B.push(rpTable({
    titulo: 'Adelantos y retiros',
    cols: '<col style="width:24%"><col><col style="width:22%">',
    head: '<th>Socio</th><th>Detalle</th><th class="r">Monto</th>',
    rows: R.adelantos.map(a => `<tr><td>${rpE(socioNombre(a.persona))}</td><td>${rpE(a.nota) || '—'}</td><td class="r">${fmt(a.monto)}</td></tr>`),
    foot: `<td colspan="2">Total</td><td class="r">${fmt(s.adj1 + s.adj2)}</td>`,
  }));
  if (R.egresos.length) B.push(rpTable({
    titulo: 'Egresos de ganancias',
    cols: '<col style="width:24%"><col><col style="width:22%">',
    head: '<th>Fecha</th><th>Detalle</th><th class="r">Monto</th>',
    rows: R.egresos.map(e => `<tr><td>${formatDate(e.fecha)}</td><td>${rpE(e.detalle) || '—'}</td><td class="r">${fmt(e.monto)}</td></tr>`),
    foot: `<td colspan="2">Total</td><td class="r">${fmt(s.egr)}</td>`,
  }));

  // ═════ INDICADORES ═════
  const bullet = k => {
    const z = RP_IND[k], v = ind[k], e = rpEstado(k, v);
    const P = x => Math.max(0, Math.min(100, x / z.max * 100));
    const ok = z.invert ? [z.zonas[0], z.max] : [0, z.zonas[0]];
    const wr = z.invert ? [z.zonas[1], z.zonas[0]] : [z.zonas[0], z.zonas[1]];
    const marcas = [0, z.zonas[0], z.max];
    return `<div class="rp-bul">
        <div class="lb"><b>${z.label}</b><span>${z.desc}</span></div>
        <div class="vl">${rpP(v)}</div>
        <div class="tr"><div class="trk">
            <i class="zn ok" style="left:${P(ok[0])}%;width:${P(ok[1]) - P(ok[0])}%"></i>
            <i class="zn wr" style="left:${P(wr[0])}%;width:${P(wr[1]) - P(wr[0])}%"></i>
            <i class="br" style="width:${P(v)}%"></i><i class="mk" style="left:${P(v)}%"></i></div>
          <div class="sc">${marcas.map(m => `<span style="left:${P(m)}%">${m}%</span>`).join('')}</div></div>
        <div class="st ${e}"><span><i></i>${(z.invert ? RP_EST_TXT_M : RP_EST_TXT)[e]}</span><small>Ref. ${z.ideal}</small></div>
      </div>`;
  };
  B.push({ html: `${rpSec(3, 'Indicadores gastronómicos', 'Cómo está el negocio contra los rangos habituales del rubro')}
    <div class="rp-buls">
      <div class="rp-bul hd"><div>Indicador</div><div class="vl">% ventas</div><div><span class="lg"><i class="ok"></i>Rango sano <i class="wr"></i>Atención</span></div><div class="st">Estado</div></div>
      ${['mercaderia', 'laboral', 'prime', 'fijos', 'margen'].filter(k => k !== 'mercaderia' || R.merc).map(bullet).join('')}
    </div>
    <div class="rp-note">${R.merc ? `Mercadería = categorías de gastos ${R.categorias.filter(x => x.merc).map(x => rpE(x.nombre)).join(', ')}.` : 'Para ver el costo de mercadería, cargá las compras en una categoría como “Insumos” o “Mercadería”.'} Sueldos del personal, sin contar lo que retiran los socios. Referencias generales para hamburgueserías y comida rápida.</div>` });

  // ═════ CASCADA + RESULTADO ═════
  B.push({ html: `${rpSec(4, 'De la venta a la ganancia', 'Cómo se fue descontando cada peso vendido')}
    <div class="rp-card rp-chart">${rpChartCascada(R)}</div>` });
  const seg = rpSegmentos(R);
  B.push({ html: `<div class="rp-cols rp-cols-37">
      <div class="rp-card"><div class="rp-ch-t">Estructura sobre ventas</div>
        <div class="rp-est">${seg.map(([l, v]) => { const g = l === 'Ganancia'; return `<div class="row ${g ? 'g' : ''}"><span>${g ? 'Ganancia neta' : l}</span><b>${pct(v, s.ingresos)}</b>${rpBar(s.ingresos ? v / s.ingresos : 0, g ? '#C8102E' : '#141416')}</div>`; }).join('')}</div></div>
      <div class="rp-card"><table class="rp-kv">
        <tr><td>Ventas</td><td class="pos">${fmt(s.ingresos)}</td></tr>
        ${R.merc ? `<tr><td>Mercadería</td><td>− ${fmt(R.merc)}</td></tr><tr><td>Otros gastos generales</td><td>− ${fmt(R.otros)}</td></tr>` : `<tr><td>Gastos generales</td><td>− ${fmt(s.compras)}</td></tr>`}
        <tr><td>Gastos fijos${pend > 0 ? ` <small>(faltan pagar ${fmt(pend)})</small>` : ''}</td><td>− ${fmt(s.fijos)}</td></tr>
        <tr><td>Sueldos</td><td>− ${fmt(s.sueldos)}</td></tr>
        <tr class="tot"><td>Ganancia neta</td><td class="${s.neta >= 0 ? 'pos' : 'neg'}">${fmt(s.neta)}</td></tr>
        <tr><td>Fondo común (${c.pctFondoComun}%)</td><td>− ${fmt(s.fc)}</td></tr>
        ${s.egr ? `<tr><td>Egresos de ganancias</td><td>− ${fmt(s.egr)}</td></tr>` : ''}
        <tr class="tot big"><td>A distribuir entre socios</td><td>${fmt(s.dist)}</td></tr>
      </table>
      <div class="rp-eqline">${R.costos ? (s.ingresos >= R.costos
        ? `<span class="rp-pill ok">Punto de equilibrio superado</span> las ventas cubrieron el <b>${Math.round(s.ingresos / R.costos * 100)}%</b> de los costos.`
        : `<span class="rp-pill bad">No se cubrieron los costos</span> faltaron <b>${fmt(R.costos - s.ingresos)}</b>.`) : ''}</div></div>
    </div>` });

  // ═════ VENTAS ═════
  B.push({ html: `${rpSec(5, 'Ventas', `${R.ventas.length} días con ventas · ${fmtInt(s.burgers)} burgers`)}
    <div class="rp-minis">
      ${mini('Promedio por día', fmt(s.promedio))}
      ${mini('Mejor día', s.best ? fmt(s.best.monto) : '—', s.best ? `${rpE(s.best.dia)} ${formatDateShort(s.best.fecha)}` : '')}
      ${mini('Día más flojo', R.worst ? fmt(R.worst.monto) : '—', R.worst ? `${rpE(R.worst.dia)} ${formatDateShort(R.worst.fecha)}` : '')}
      ${mini('Burgers por día', s.dias ? fmtInt(Math.round(s.burgers / s.dias)) : '—')}
    </div>
    ${rpCalendario(R) ? `<div class="rp-cols rp-cols-cal"><div class="rp-card"><div class="rp-ch-t">Calendario de ventas</div>${rpCalendario(R)}</div>
      <div class="rp-card"><div class="rp-ch-t">Promedio por día de la semana</div>${(() => {
        const maxS = Math.max(1, ...R.semana.map(x => x.prom));
        return `<div class="rp-hbars">${R.semana.map(x => `<div class="row"><span class="k">${x.dia.slice(0, 3)}</span>${rpBar(x.prom / maxS, x.prom === maxS ? '#141416' : '#BDBDC3')}<b>${fmtCompact(x.prom)}</b></div>`).join('')}</div>`;
      })()}</div></div>` : ''}` });

  if (R.ventas.length) B.push({ html: `<div class="rp-card rp-chart"><div class="rp-ch-t">Ventas día por día <span><i style="background:#141416"></i>sobre el promedio <i style="background:#C9C9CE"></i>debajo <i class="dash"></i>promedio ${fmt(s.promedio)}</span></div>${rpChartVentas(R)}</div>` });

  const totPag = R.pagos.reduce((t, p) => t + p.monto, 0);
  B.push({ html: `<div class="rp-cols">
      <div class="rp-card"><div class="rp-ch-t">Cómo cobraron</div>
        <div class="rp-stack big">${R.pagos.map((p, i) => `<i style="width:${(p.monto / (totPag || 1) * 100).toFixed(2)}%;background:${RP_GRISES[i] || '#EDEDEF'}"></i>`).join('')}</div>
        <table class="rp-t mt">${R.pagos.map((p, i) => `<tr><td><i class="rp-dot" style="background:${RP_GRISES[i] || '#EDEDEF'}"></i>${rpE(p.nombre)}</td><td class="r">${fmt(p.monto)}</td><td class="r muted" style="width:46px">${pct(p.monto, totPag)}</td></tr>`).join('') || '<tr><td class="muted">Sin cobros</td></tr>'}</table>
      </div>
      <div class="rp-card"><div class="rp-ch-t">Productos vendidos</div>
        ${R.productos.length ? `<div class="rp-prods">${R.productos.map(p => `<div><b>${fmtInt(p.n)}</b><span>${rpE(p.label)}</span></div>`).join('')}</div>` : '<div class="muted">Sin productos cargados</div>'}
      </div>
    </div>` });

  // ═════ GASTOS ═════
  const maxCat = Math.max(1, ...R.categorias.map(x => x.monto));
  B.push({ html: `${rpSec(6, 'Gastos', `Total ${fmt(R.costos)} · ${pct(R.costos, s.ingresos)} de lo vendido`)}
    <div class="rp-minis">
      ${mini('Gastos generales', fmt(s.compras), pct(s.compras, s.ingresos) + ' de lo vendido')}
      ${mini('Gastos fijos', fmt(s.fijos), pend > 0 ? `faltan pagar ${fmt(pend)}` : pct(s.fijos, s.ingresos) + ' de lo vendido')}
      ${mini('Sueldos', fmt(s.sueldos), pct(s.sueldos, s.ingresos) + ' de lo vendido')}
    </div>
    ${R.categorias.length ? `<div class="rp-card"><div class="rp-ch-t">Gastos generales por categoría</div>
    <div class="rp-hbars wide">${R.categorias.map(x => `<div class="row"><span class="k">${rpE(x.nombre)}</span>${rpBar(x.monto / maxCat, x.monto === maxCat ? '#141416' : '#9A9AA2')}<b>${fmt(x.monto)}</b><em>${pct(x.monto, s.ingresos)} vtas</em></div>`).join('')}</div></div>` : ''}` });

  if (R.proveedores.length) {
    const totP = R.proveedores.reduce((t, x) => t + x.monto, 0), maxP = Math.max(1, R.proveedores[0].monto);
    B.push(rpTable({
      titulo: 'Pagos por proveedor',
      cols: '<col style="width:34%"><col style="width:10%"><col><col style="width:12%"><col style="width:17%">',
      head: '<th>Proveedor</th><th class="r">Pagos</th><th></th><th class="r">Ventas</th><th class="r">Total</th>',
      rows: R.proveedores.map(x => `<tr><td>${rpE(x.nombre)}</td><td class="r">${fmtInt(x.n)}</td><td>${rpBar(x.monto / maxP, '#9A9AA2')}</td><td class="r muted">${pct(x.monto, s.ingresos)}</td><td class="r">${fmt(x.monto)}</td></tr>`),
      foot: `<td>Total</td><td class="r">${fmtInt(R.proveedores.reduce((t, x) => t + x.n, 0))}</td><td></td><td class="r">${pct(totP, s.ingresos)}</td><td class="r">${fmt(totP)}</td>`,
    }));
  }
  if (R.fijos.length) B.push(rpTable({
    titulo: 'Gastos fijos',
    cols: '<col><col style="width:34%"><col style="width:20%">',
    head: '<th>Concepto</th><th>Estado</th><th class="r">Total</th>',
    rows: R.fijos.map(g => `<tr><td>${rpE(g.nombre)}</td><td>${gfPagado(g) ? `<span class="rp-pill ok">Pagado</span> <span class="muted sm">${rpE(g.medio || '')}${g.fechaPago ? ' · ' + formatDateShort(g.fechaPago) : ''}</span>` : '<span class="rp-pill warn">Pendiente</span>'}</td><td class="r">${fmt(g.monto)}</td></tr>`),
    foot: `<td>Total</td><td>${pend > 0 ? `<span class="muted sm">Pagado ${fmt(s.fijos)} · falta ${fmt(pend)}</span>` : ''}</td><td class="r">${fmt(s.fijosTotal)}</td>`,
  }));
  if (R.sueldos.length) {
    const maxE = Math.max(1, ...R.sueldos.map(e => e.total));
    B.push(rpTable({
      titulo: 'Sueldos por empleado',
      cols: '<col style="width:22%"><col style="width:22%"><col style="width:9%"><col><col style="width:17%">',
      head: '<th>Empleado</th><th>Puestos</th><th class="r">Días</th><th></th><th class="r">Total</th>',
      rows: R.sueldos.map(e => `<tr><td>${rpE(e.nombre)}</td><td class="muted sm">${rpE(e.funciones) || '—'}</td><td class="r">${fmtInt(e.dias)}</td><td>${rpBar(e.total / maxE, '#9A9AA2')}</td><td class="r">${fmt(e.total)}</td></tr>`),
      foot: `<td colspan="2">Total</td><td class="r">${fmtInt(R.sueldos.reduce((t, e) => t + e.dias, 0))}</td><td></td><td class="r">${fmt(s.sueldos)}</td>`,
    }));
  }

  // ═════ CAJA ═════
  const totM = R.medios.reduce((t, m) => ({ e: t.e + m.entro, s: t.s + m.salio }), { e: 0, s: 0 });
  B.push({ html: `${rpSec(7, 'Plata por medio de pago', 'Lo que entró por ventas menos lo que se pagó con cada medio')}
    <div class="rp-medios">${R.medios.map(m => {
      const q = m.entro - m.salio;
      return `<div class="rp-medio"><div class="nm">${rpE(m.nombre)}</div><div class="q ${q < 0 ? 'neg' : ''}">${fmt(q)}</div>
        <div class="io"><span class="pos">+ ${fmtCompact(m.entro)}</span><span>− ${fmtCompact(m.salio)}</span></div>
        ${rpBar(m.entro ? Math.min(1, m.salio / m.entro) : 1, q < 0 ? '#C8102E' : '#141416')}<div class="ds">${m.entro ? `se gastó el ${pct(m.salio, m.entro)} de lo cobrado` : 'sin cobros por este medio'}</div></div>`;
    }).join('')}</div>
    <div class="rp-fc"><b>Total:</b> entró ${fmt(totM.e)} · salió ${fmt(totM.s)} · queda <b>${fmt(totM.e - totM.s)}</b></div>` });

  if (R.fondo.length) B.push(rpTable({
    titulo: `Fondo común · saldo ${fmt(R.saldoFC)}`,
    cols: '<col style="width:16%"><col style="width:16%"><col><col style="width:20%">',
    head: '<th>Fecha</th><th>Tipo</th><th>Detalle</th><th class="r">Monto</th>',
    rows: R.fondo.map(m => `<tr><td>${formatDateShort(m.fecha)}</td><td><span class="rp-pill ${m.tipo === 'Ingreso' ? 'ok' : 'warn'}">${rpE(m.tipo)}</span></td><td>${rpE(m.detalle) || '—'}</td><td class="r">${m.tipo === 'Ingreso' ? '' : '− '}${fmt(m.monto)}</td></tr>`),
  }));

  // ═════ COMPARACIÓN ═════
  if (ps) {
    const fila = (l, a, b, inv = false, f = fmt) => `<tr><td>${l}</td><td class="r muted">${f(b)}</td><td class="r b">${f(a)}</td><td class="r">${rpDelta(a, b, inv) || '—'}</td></tr>`;
    B.push({ html: `${rpSec(8, `Comparación con ${rpE(prev.nombre)}`, 'Mes completo contra mes completo')}
      <div class="rp-cols rp-cols-cmp">
        <div><table class="rp-t"><colgroup><col><col style="width:24%"><col style="width:24%"><col style="width:17%"></colgroup><thead><tr><th></th><th class="r">${rpE(prev.nombre.split(' ')[0])}</th><th class="r">${rpE(c.mes)}</th><th class="r">Cambio</th></tr></thead><tbody>
          ${fila('Ventas', s.ingresos, ps.ingresos)}
          ${fila('Gastos generales', s.compras, ps.compras, true)}
          ${fila('Gastos fijos', s.fijos, ps.fijos, true)}
          ${fila('Sueldos', s.sueldos, ps.sueldos, true)}
          ${fila('Ganancia neta', s.neta, ps.neta)}
          ${fila('Burgers', s.burgers, ps.burgers, false, fmtInt)}
          ${fila('Días trabajados', s.dias, ps.dias, false, fmtInt)}
          ${fila('Promedio por día', s.promedio, ps.promedio)}
        </tbody></table></div>
        ${R.hist.length ? `<div class="rp-card rp-chart"><div class="rp-ch-t">Últimos meses <span><i style="background:#141416"></i>ventas <i style="background:#C8102E"></i>ganancia neta</span></div>${rpChartHist(R)}</div>` : ''}
      </div>` });
  }

  if (R.stock.length) B.push({ html: `<div class="rp-card"><div class="rp-ch-t">Stock para reponer</div><div class="rp-stock">${R.stock.map(x => `<div><span class="rp-pill ${x.estado === 'reponer' ? 'bad' : 'warn'}">${x.estado === 'reponer' ? 'Reponer' : 'Flojo'}</span> ${rpE(x.nombre)}${x.nota ? ` <span class="muted sm">(${rpE(x.nota)})</span>` : ''}</div>`).join('')}</div></div>` });

  // ═════ ANEXO: DETALLES ═════
  if (R.ventas.length) {
    const pl = [...new Set([...(c.plataformas || []), ...R.ventas.flatMap(v => (v.pagos || []).filter(p => p.monto).map(p => p.plataforma))])].filter(Boolean).slice(0, 5);
    const porPl = (v, p) => (v.pagos || []).filter(x => x.plataforma === p).reduce((t, x) => t + (Number(x.monto) || 0), 0);
    const tot = p => R.ventas.reduce((t, v) => t + porPl(v, p), 0);
    B.push({ page: true });
    B.push({ html: rpSec('A', 'Anexo · Detalle completo', 'Cada venta y cada gasto del mes') });
    B.push(rpTable({
      titulo: 'Ventas',
      cols: `<col style="width:9%"><col style="width:12%"><col style="width:8%">${pl.map(() => '<col>').join('')}<col style="width:15%">`,
      head: `<th>Fecha</th><th>Día</th><th class="r">Burgers</th>${pl.map(p => `<th class="r">${rpE(p)}</th>`).join('')}<th class="r">Total</th>`,
      rows: R.ventas.map(v => `<tr><td>${formatDateShort(v.fecha)}</td><td>${rpE(v.dia)}</td><td class="r">${fmtInt(v.burgers || v.productosDelDia?.burgers || 0)}</td>${pl.map(p => { const m = porPl(v, p); return `<td class="r muted">${m ? fmt(m) : '—'}</td>`; }).join('')}<td class="r b">${fmt(v.monto)}</td></tr>`),
      foot: `<td colspan="2">Total</td><td class="r">${fmtInt(s.burgers)}</td>${pl.map(p => `<td class="r">${fmt(tot(p))}</td>`).join('')}<td class="r">${fmt(s.ingresos)}</td>`,
    }));
  }
  if (R.gastos.length) B.push(rpTable({
    titulo: 'Gastos generales',
    cols: '<col style="width:11%"><col><col style="width:19%"><col style="width:18%"><col style="width:16%">',
    head: '<th>Fecha</th><th>Descripción</th><th>Categoría</th><th>Pagado con</th><th class="r">Monto</th>',
    rows: R.gastos.map(g => `<tr><td>${formatDateShort(g.fecha)}</td><td>${rpE(g.nombre)}${provNombre(g) && provNombre(g) !== g.nombre ? ` <span class="muted sm">· ${rpE(provNombre(g))}</span>` : ''}</td><td>${rpE(g.categoria)}</td><td class="muted">${rpE(g.medio) || '—'}</td><td class="r">${fmt(g.monto)}</td></tr>`),
    foot: `<td colspan="4">Total</td><td class="r">${fmt(s.compras)}</td>`,
  }));

  B.push({ html: `<div class="rp-firma">Reporte generado desde el panel de control de Perez's Burger con los datos cargados al ${hoy}.<br>Las referencias de los indicadores son rangos generales del rubro gastronómico.</div>` });
  return B;
}

// ── Paginado ───────────────────────────────────────────
function rpNuevaPagina(stage, R, n) {
  const pg = document.createElement('div');
  pg.className = 'rp-page' + (n === 1 ? ' cover' : '');
  pg.innerHTML = `${n === 1 ? '' : `<div class="rp-head"><div class="sec"></div><div class="mes"><img src="logo-rojo.png" alt="" /><span>${rpE(R.c.mes)} ${rpE(R.c.anio)}</span></div></div>`}
    <div class="rp-body"></div>
    ${n === 1 ? '' : `<div class="rp-foot"><span>Perez's Burger · Reporte de cierre mensual · Confidencial</span><span class="pg"></span></div>`}`;
  stage.appendChild(pg);
  return pg.querySelector('.rp-body');
}
const rpLleno = body => body.scrollHeight > body.clientHeight + 1;

function rpPaginar(stage, R, bloques) {
  let n = 1, body = rpNuevaPagina(stage, R, n);
  const nueva = () => { n++; body = rpNuevaPagina(stage, R, n); };
  const bloque = html => { const el = document.createElement('div'); el.className = 'rp-blk'; el.innerHTML = html; body.appendChild(el); return el; };
  for (const b of bloques) {
    if (b.page) { if (body.children.length) nueva(); continue; }
    if (!b.split) {
      const el = bloque(b.html);
      if (rpLleno(body) && body.children.length > 1) { el.remove(); nueva(); body.appendChild(el); }
      continue;
    }
    // Tabla: se llena fila por fila y sigue en la página siguiente si no entra
    const cola = [...b.rows];
    let primera = true;
    while (true) {
      const vacia = body.children.length === 0;
      const el = bloque(`<h3 class="rp-h3">${b.titulo}${primera ? '' : ' <span class="cont">(continuación)</span>'}</h3>
        <table class="rp-t">${b.cols ? `<colgroup>${b.cols}</colgroup>` : ''}<thead><tr>${b.head}</tr></thead><tbody></tbody></table>`);
      const tb = el.querySelector('tbody'), tabla = el.querySelector('table');
      if (rpLleno(body) && !vacia) { el.remove(); nueva(); continue; }
      let puestas = 0;
      while (cola.length) {
        tb.insertAdjacentHTML('beforeend', cola[0]);
        if (rpLleno(body) && !(vacia && puestas === 0)) { tb.lastElementChild.remove(); break; }
        cola.shift(); puestas++;
      }
      // Que no quede una tabla con 1 o 2 filas sueltas al pie de la página
      if (cola.length && puestas < 3 && !vacia) { cola.unshift(...[...tb.children].map(r => r.outerHTML)); el.remove(); nueva(); continue; }
      if (!cola.length && b.foot) {
        tabla.insertAdjacentHTML('beforeend', `<tfoot><tr>${b.foot}</tr></tfoot>`);
        while (rpLleno(body) && tb.children.length > 1) { cola.unshift(tb.lastElementChild.outerHTML); tb.lastElementChild.remove(); }
        if (cola.length) tabla.querySelector('tfoot').remove();
      }
      if (!cola.length) break;
      nueva(); primera = false;
    }
  }
  const pages = [...stage.querySelectorAll('.rp-page')];
  let cur = null;
  const tot = String(pages.length).padStart(2, '0');
  pages.forEach((p, i) => {
    const secs = [...p.querySelectorAll('.rp-sec')];
    const first = p.querySelector('.rp-body > .rp-blk');
    const abre = first && first.querySelector('.rp-sec');
    const hs = abre || cur || secs[0];
    if (secs.length) cur = secs[secs.length - 1];
    const sec = p.querySelector('.rp-head .sec');
    if (sec) sec.innerHTML = hs ? `<b>${hs.dataset.n}</b>${hs.dataset.t}` : 'Anexo';
    const pg = p.querySelector('.pg');
    if (pg) pg.innerHTML = `<b>${String(i + 1).padStart(2, '0')}</b> / ${tot}`;
  });
  return pages;
}

// ── Generar ────────────────────────────────────────────
async function generarReporte(mesAnio) {
  let d, ma;
  if (mesAnio) {
    const h = getHistorial().find(x => x.mesAnio === mesAnio);
    if (!h) return;
    d = migrateData(clone(h.data || {})); ma = mesAnio;
  } else {
    d = data; ma = `${data.config.mes}_${data.config.anio}`;
  }
  $('rp-overlay').classList.add('open');
  $('rp-status').textContent = 'Armando el reporte…';
  $('rp-actions').style.display = 'none';
  const stage = $('rp-stage');
  stage.innerHTML = '';
  try {
    await Promise.all([rpLoadScript(RP_LIBS.h2c), rpLoadScript(RP_LIBS.pdf)]);
    if (document.fonts?.ready) await document.fonts.ready;
    const R = rpDatos(d, ma);
    const pages = withData(d, () => rpPaginar(stage, R, rpBloques(R)));
    await Promise.all([...stage.querySelectorAll('img')].map(img => img.complete ? 0 : new Promise(r => { img.onload = img.onerror = r; })));
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
    const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight();
    for (let i = 0; i < pages.length; i++) {
      $('rp-status').textContent = `Generando página ${i + 1} de ${pages.length}…`;
      pages.forEach((p, k) => { p.style.display = k === i ? '' : 'none'; });
      await new Promise(r => requestAnimationFrame(r));
      const cv = await html2canvas(pages[i], { scale: 2.2, backgroundColor: '#ffffff', useCORS: true, logging: false, width: RP_W, height: RP_H, windowWidth: RP_W, scrollX: 0, scrollY: 0, x: 0, y: 0 });
      if (i) pdf.addPage();
      pdf.addImage(cv.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, W, H, undefined, 'FAST');
    }
    pdf.setProperties({ title: `Reporte ${R.c.mes} ${R.c.anio} · Perez's Burger`, author: "Perez's Burger" });
    const nombre = `Reporte_PerezBurger_${R.c.mes}_${R.c.anio}.pdf`;
    rpUltimo = { blob: pdf.output('blob'), nombre };
    stage.innerHTML = '';
    $('rp-status').innerHTML = `<b>Reporte de ${rpE(R.c.mes)} ${rpE(R.c.anio)} listo</b><br><span>${pages.length} páginas · ${(rpUltimo.blob.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB</span>`;
    const f = new File([rpUltimo.blob], nombre, { type: 'application/pdf' });
    $('rp-share').style.display = navigator.canShare && navigator.canShare({ files: [f] }) ? '' : 'none';
    $('rp-actions').style.display = '';
  } catch (e) {
    console.error(e);
    stage.innerHTML = '';
    $('rp-overlay').classList.remove('open');
    showToast(`No se pudo generar el reporte${e && e.message === 'sin conexión' ? ': revisá la conexión a internet' : ''}`);
  }
}
function rpDescargar() { if (rpUltimo) downloadBlob(rpUltimo.blob, rpUltimo.nombre); }
async function rpCompartir() {
  if (!rpUltimo) return;
  const f = new File([rpUltimo.blob], rpUltimo.nombre, { type: 'application/pdf' });
  try { await navigator.share({ files: [f], title: rpUltimo.nombre }); }
  catch (e) { if (e && e.name !== 'AbortError') rpDescargar(); }
}
function rpCerrar() { $('rp-overlay').classList.remove('open'); }
function reporteHistorialActual() { if (histCurrent) generarReporte(histCurrent); }
