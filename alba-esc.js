/* Café Galletti · Alba - Escuela Galletti (GAL-ESC-001).
   - Biblioteca siempre abierta, ordenada por categoría (Onboarding), cargo y función. Se repasa sin límite.
   - Reproductor tipo red social: feed vertical a pantalla completa; se desliza para pasar de una lección a otra y cada una arranca sola.
   - Los videos no se descargan: llegan en fragmentos HLS desde el servidor de video, con un ticket de 4 horas que emite la base.
   - Práctica de 1 a 3 preguntas en una hoja sobre el video, calificada en el servidor y firmada con el PIN personal; se puede repetir. Al aprobarla, la lección queda firmada.
   - Evaluaciones: una prueba por área (al firmar todas las lecciones del área de su ruta) y un examen final del cargo (al rendir todas las pruebas). Preguntas al azar de un banco del servidor, filtradas por cargo; un solo intento, que la central o la gerencia pueden volver a habilitar.
   - Resultados: tabla por persona y descarga para Excel (resumen e intentos), para evaluar personal nuevo y actual.
   - Progreso por tienda y persona, cargo de la ruta y verificación práctica del supervisor. */
(function () {
  'use strict';
  var A = window.Alba || { es: function () { return true; }, rol: function () { return 'central'; }, tienda: function () { return null; }, nombreOperador: function () { return 'demo'; }, modo: 'demo' };
  function App() { return window.AlbaApp; }
  function db() { return App() && App().db; }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(m, e) { if (window.AlbaToast) window.AlbaToast(m, e); }
  function rerender() { if (window.AlbaRender) window.AlbaRender(); }
  function head(t, extra) { return '<div class="page-head"><h1>' + t + '</h1><span class="spacer"></span>' + (extra || '') + '</div>'; }
  function rpc(fn, args) {
    return A.sb.rpc(fn, args).then(function (r) { if (r.error) throw r.error; return r.data; });
  }
  function errMsg(e) { return (e && (e.message || e.code)) || 'error'; }
  function fechaCorta(iso) { var d = iso ? new Date(iso) : new Date(); return d.toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit' }) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

  var CARGOS = [['ASL', 'Asistente de línea'], ['BAR', 'Barista'], ['ANF', 'Anfitrión'], ['RT', 'Responsable de turno'], ['ENC', 'Encargado de tienda']];
  var CARGO_N = {}; CARGOS.forEach(function (c) { CARGO_N[c[0]] = c[1]; });
  var FUNCIONES = ['Bienvenida', 'Modelo de trabajo', 'Mi cargo', 'Servicio', 'Línea', 'Alba', 'Errores frecuentes'];
  var CATEGORIAS = [['onboarding', 'Onboarding']];

  var E = {
    sub: 'biblioteca', cat: 'onboarding', cargo: null, q: '', cargado: false, cargando: false, error: null,
    lecciones: [], reg: [], personal: {}, tiendas: {}, base: '', sus: false,
    ov: null, obs: null, vid: null, items: [], destino: 0, nsec: 0, sonido: false, lista: [], idx: -1, hls: null, vista: {}, resp: {}, res: null, firmando: false, guionT: null, pendienteAbrir: null,
    rf: { tienda: '', desde: '' },
    verif: null,
    exs: [], ex: null
  };

  /* ---------- datos ---------- */
  function suscribir() {
    if (E.sus || !db()) return; E.sus = true;
    db().collection('personal').onSnapshot(function (s) { E.personal = {}; s.docs.forEach(function (x) { E.personal[x.id] = x.data(); }); if (window.AlbaRenderRemoto) AlbaRenderRemoto(); else rerender(); }, function () {});
    db().collection('tiendas').onSnapshot(function (s) { E.tiendas = {}; s.docs.forEach(function (x) { E.tiendas[x.id] = x.data(); }); }, function () {});
  }
  // lee todos los registros por páginas (la base entrega como máximo 1000 filas por consulta)
  function todosRegistros() {
    var PAG = 1000, out = [];
    function pagina(desde) {
      return A.sb.from('esc_registros').select('id,creado,tipo,leccion,version,tienda,personal_id,nombre,pct,aciertos,total,aprobado,por_email').order('id', { ascending: false }).range(desde, desde + PAG - 1).then(function (r) {
        if (r.error) throw r.error;
        var d = r.data || []; out = out.concat(d);
        return d.length === PAG && desde < 200000 ? pagina(desde + PAG) : { data: out };
      });
    }
    return pagina(0);
  }
  function cargar(forzar) {
    if (A.modo !== 'red' || !A.sb) return Promise.resolve();
    if (E.cargando) return E.cargando;
    if (E.cargado && !forzar) return Promise.resolve();
    E.cargando = Promise.resolve(A.listo).then(function () { return Promise.all([
      A.sb.from('esc_lecciones').select('*').order('orden', { ascending: true }),
      todosRegistros(),
      A.sb.rpc('esc_base'),
      A.sb.from('esc_examenes').select('codigo,titulo,tipo,funciones,n,umbral,orden,version,activo,descripcion').eq('activo', true).order('orden', { ascending: true })
    ]); }).then(function (r) {
      if (r[0].error) throw r[0].error;
      E.exs = (r[3] && !r[3].error && r[3].data) || [];
      E.lecciones = r[0].data || [];
      E.reg = (r[1].data || []);
      E.base = (r[2] && r[2].data) || '';
      E.cargado = true; E.error = null;
    }).catch(function (e) { E.error = errMsg(e); }).then(function () { E.cargando = false; rerender(); revisarEnlace(); });
    return E.cargando;
  }

  /* ---------- quién mira ---------- */
  function persona() { return A.operador && A.operador.id ? A.operador : null; }
  function necesitaPersona() { return A.modo === 'red' && A.es('tienda') && !persona(); }
  function nombreQuienMira() { var p = persona(); return p ? p.nombre : (A.perfil ? (A.perfil.nombre || A.perfil.email) : 'Demo'); }
  function tiendaNombre(id) { var t = E.tiendas[id] || (App() && App().S && App().S.tiendas ? App().S.tiendas[id] : null); return t ? (t.nombre || t.codigo || id) : (id || ''); }
  function tiendaQuienMira() { var p = persona(); var t = p && E.personal[p.id] ? E.personal[p.id].tienda : A.tienda(); return t ? tiendaNombre(t) : (A.rol() || ''); }
  function cargoDe(pid) { return pid && E.personal[pid] ? E.personal[pid].cargo || null : null; }
  function cargoActivo() { if (E.cargo !== null) return E.cargo || null; var p = persona(); return p ? cargoDe(p.id) : null; }

  /* ---------- rutas y estado de cada lección ---------- */
  function deCategoria() { return E.lecciones.filter(function (l) { return (l.categoria || 'onboarding') === E.cat && l.estado !== 'retirado'; }); }
  function enRuta(l, cargo) { var c = l.cargos || []; return c.indexOf('TODOS') >= 0 || !cargo || c.indexOf(cargo) >= 0; }
  function ruta(cargo) { return deCategoria().filter(function (l) { return enRuta(l, cargo); }); }
  function mio(r) { var p = persona(); return p ? r.personal_id === p.id : (!r.personal_id && A.perfil && r.por_email === A.perfil.email); }
  function estado(l, filtro) {
    filtro = filtro || mio;
    var firmada = false, vista = false, firmadaAntes = false, verificada = false, intento = null;
    E.reg.forEach(function (r) {
      if (r.leccion !== l.codigo || !filtro(r)) return;
      if (r.tipo === 'firma') { if (r.version === l.version) firmada = true; else firmadaAntes = true; }
      if (r.tipo === 'vista' && r.version === l.version) vista = true;
      if (r.tipo === 'quiz' && r.version === l.version && !intento) intento = r;
      if (r.tipo === 'verificacion' && r.aprobado && r.version === l.version) verificada = true;
    });
    return { firmada: firmada, vista: vista, cambio: firmadaAntes && !firmada, verificada: verificada, intento: intento };
  }
  function pillEstado(l, st) {
    if (l.estado === 'en_produccion' && !l.video_ruta) { if (st.firmada) return '<span class="pill ok">Firmada</span>'; if (st.intento) return '<span class="pill warn">Practicar de nuevo · ' + st.intento.aciertos + '/' + st.intento.total + '</span>'; return '<span class="pill">Guion · video en producción</span>'; }
    if (st.verificada) return '<span class="pill navy">Certificada</span>';
    if (st.firmada) return '<span class="pill ok">Firmada v' + esc(l.version) + '</span>';
    if (st.intento && !st.intento.aprobado) return '<span class="pill warn">Practicar de nuevo · ' + st.intento.aciertos + '/' + st.intento.total + '</span>';
    if (st.cambio) return '<span class="pill warn">Cambió: repasar</span>';
    if (st.vista) return '<span class="pill gold">Vista</span>';
    return '<span class="pill">Pendiente</span>';
  }
  function reciente(l) { return l.actualizado && (Date.now() - new Date(l.actualizado).getTime()) < 14 * 864e5; }

  /* ---------- vistas ---------- */
  function subtabs() {
    var items = [['biblioteca', 'Biblioteca'], ['evaluaciones', 'Evaluaciones'], ['progreso', 'Progreso'], ['resultados', 'Resultados'], ['catalogo', 'Catálogo']].filter(function (i) {
      if (i[0] === 'catalogo') return A.es('central', 'gerencia');
      if (i[0] === 'resultados') return puedeResultados();
      if (i[0] === 'evaluaciones') return E.exs.length > 0;
      return true;
    });
    return '<div class="alba-tabs" role="tablist">' + items.map(function (i) {
      return '<button class="btn sm' + (E.sub === i[0] ? ' primary' : '') + '" role="tab" aria-selected="' + (E.sub === i[0]) + '" data-es="sub" data-v="' + i[0] + '">' + i[1] + '</button>';
    }).join('') + '</div>';
  }
  function viewPersona() {
    var t = A.tienda(), lista = Object.keys(E.personal).filter(function (id) { return E.personal[id].tienda === t && E.personal[id].activo !== false; });
    var h = head('Escuela Galletti');
    h += '<section class="card" style="max-width:520px"><p class="muted">Elige tu nombre y escribe tu PIN. Así la Escuela guarda tu avance y tus firmas a tu nombre.</p>';
    if (!lista.length) return h + '<div class="alert-box warn" style="margin-top:10px">La central aún no cargó el personal de esta tienda.</div></section>';
    h += '<div class="grid2"><div class="fld"><label class="f" for="es-persona">Persona</label><select class="inp" id="es-persona">' + lista.map(function (id) { return '<option value="' + esc(id) + '">' + esc(E.personal[id].nombre) + '</option>'; }).join('') + '</select></div>' +
      '<div class="fld"><label class="f" for="es-pin">PIN</label><input class="inp" id="es-pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></div></div>' +
      '<button class="btn primary" style="margin-top:12px" data-es="persona">Entrar a la Escuela</button></section>';
    return h;
  }
  function viewBiblioteca() {
    var cargo = cargoActivo(), r = ruta(cargo), firm = r.filter(function (l) { return estado(l).firmada; }).length;
    var h = '<section class="card es-ruta" style="margin-bottom:14px">';
    h += '<div class="es-cats">' + CATEGORIAS.map(function (c) { return '<button class="btn sm' + (E.cat === c[0] ? ' gold' : ' ghost') + '" data-es="cat" data-v="' + c[0] + '">' + c[1] + '</button>'; }).join('') + '</div>';
    h += '<div class="es-chips" role="group" aria-label="Cargo"><button class="es-chip' + (!cargo ? ' on' : '') + '" data-es="cargo" data-v="">Todos los cargos</button>' +
      CARGOS.map(function (c) { return '<button class="es-chip' + (cargo === c[0] ? ' on' : '') + '" data-es="cargo" data-v="' + c[0] + '">' + c[1] + '</button>'; }).join('') + '</div>';
    var pct = r.length ? Math.round(100 * firm / r.length) : 0;
    h += '<div class="es-prog-ruta"><div><b>' + (cargo ? 'Ruta de onboarding: ' + esc(CARGO_N[cargo]) : 'Onboarding: ruta común y de cada cargo') + '</b><span class="muted small"> · ' + firm + ' de ' + r.length + ' firmadas</span></div>' +
      '<div class="alba-bar" style="flex:1"><i style="width:' + pct + '%"></i></div></div>';
    h += '<div class="fld" style="margin-top:10px"><label class="f" for="es-q">Buscar por tema, producto o tarea</label><input class="inp" id="es-q" data-es="q" value="' + esc(E.q) + '" placeholder="ej. PIN, ciclo, caja, barista" autocomplete="off"></div>';
    h += '</section>';
    var q = E.q.trim().toLowerCase();
    var lista = r.filter(function (l) { return !q || (l.titulo + ' ' + (l.objetivo || '') + ' ' + (l.narracion || '') + ' ' + l.codigo).toLowerCase().indexOf(q) >= 0; });
    if (!lista.length) return h + '<div class="card empty"><p class="muted">' + (E.lecciones.length ? 'No hay lecciones con ese criterio.' : 'La central todavía no carga las lecciones de la Escuela.') + '</p></div>';
    var nuevos = lista.filter(function (l) { var st = estado(l); return st.cambio || (l.estado === 'vigente' && reciente(l) && !st.vista && !st.firmada); }).slice(0, 6);
    if (nuevos.length && nuevos.length < lista.length && !q) h += grupo('Nuevo o cambió', nuevos, 'nuevo');
    FUNCIONES.concat(lista.map(function (l) { return l.funcion; }).filter(function (f, i, a) { return FUNCIONES.indexOf(f) < 0 && a.indexOf(f) === i; })).forEach(function (f) {
      var g = lista.filter(function (l) { return l.funcion === f; });
      if (g.length) h += grupo(f, g, f);
    });
    return h;
  }
  function grupo(titulo, ls, clave) {
    return '<section class="es-grupo"><h2 class="es-gtit">' + esc(titulo) + ' <span class="muted small">' + ls.length + '</span></h2><div class="es-grid">' + ls.map(function (l) {
      var st = estado(l);
      return '<button class="es-card" data-es="abrir" data-c="' + esc(l.codigo) + '" data-g="' + esc(clave) + '">' +
        '<span class="es-thumb"><span class="es-thumb-cod">' + esc(l.video || l.codigo) + '</span><span class="es-thumb-t">' + esc(l.titulo) + '</span><span class="es-thumb-play" aria-hidden="true">▶</span></span>' +
        '<span class="es-card-pie"><span class="muted small">' + (l.duracion_s ? l.duracion_s + ' s' : '') + (l.cargos && l.cargos.indexOf('TODOS') < 0 ? ' · ' + l.cargos.map(function (c) { return CARGO_N[c] || c; }).join(', ') : '') + '</span>' + pillEstado(l, st) + '</span></button>';
    }).join('') + '</div></section>';
  }

  function viewProgreso() {
    var tiendasIds = {};
    Object.keys(E.personal).forEach(function (id) { var p = E.personal[id]; if (p.activo !== false && p.tienda) (tiendasIds[p.tienda] = tiendasIds[p.tienda] || []).push(id); });
    var ids = Object.keys(tiendasIds).sort();
    if (A.es('tienda')) ids = ids.filter(function (t) { return t === A.tienda(); });
    if (!ids.length) return '<div class="card empty"><p class="muted">No hay personal cargado para mostrar avance.</p></div>';
    var puedeCargo = A.es('central', 'gerencia', 'supervisor', 'licenciatario');
    var puedeVerif = A.es('central', 'gerencia', 'supervisor', 'auditor', 'licenciatario');
    var h = '';
    ids.forEach(function (t) {
      var filas = tiendasIds[t].sort(function (a, b) { return String(E.personal[a].nombre).localeCompare(E.personal[b].nombre); }).map(function (pid) {
        var p = E.personal[pid], cargo = p.cargo || null, r = ruta(cargo);
        var filtro = function (x) { return x.personal_id === pid; };
        var firm = r.filter(function (l) { return estado(l, filtro).firmada; }).length;
        var cert = r.filter(function (l) { return estado(l, filtro).verificada; }).length;
        var ult = E.reg.filter(filtro)[0];
        var pct = r.length ? Math.round(100 * firm / r.length) : 0;
        var as = areasDe(cargo), apr = as.filter(function (x) { var q = resExamen(x, filtro); return q && q.aprobado; }).length, fin = examenFinal(), rf = fin ? resExamen(fin, filtro) : null;
        var evs = !E.exs.length ? '-' : apr + ' / ' + as.length + (rf ? (rf.aprobado ? ' · <span class="pill ok">Final ' + rf.pct + '%</span>' : ' · <span class="pill warn">Final ' + rf.pct + '%</span>') : '');
        var selCargo = puedeCargo ? '<select class="inp es-sel" data-es="fijar-cargo" data-p="' + esc(pid) + '"><option value="">Sin cargo</option>' + CARGOS.map(function (c) { return '<option value="' + c[0] + '"' + (cargo === c[0] ? ' selected' : '') + '>' + c[1] + '</option>'; }).join('') + '</select>' : esc(CARGO_N[cargo] || 'Sin cargo');
        return '<tr><td><b>' + esc(p.nombre) + '</b></td><td>' + selCargo + '</td><td class="n">' + firm + ' / ' + r.length + '</td><td><div class="alba-bar"><i style="width:' + pct + '%"></i></div></td><td class="n">' + cert + '</td><td>' + evs + '</td><td>' + (ult ? fechaCorta(ult.creado) : '-') + '</td>' +
          (puedeVerif ? '<td><button class="btn sm" data-es="verif" data-p="' + esc(pid) + '">Verificar práctica</button></td>' : '') + '</tr>';
      }).join('');
      h += '<section class="card" style="margin-bottom:14px"><h2>' + esc(tiendaNombre(t)) + '</h2><div class="tblwrap"><table class="t"><thead><tr><th>Persona</th><th>Cargo de su ruta</th><th class="n">Firmadas</th><th>Avance</th><th class="n">Certificadas</th><th>Pruebas aprobadas</th><th>Última actividad</th>' + (puedeVerif ? '<th></th>' : '') + '</tr></thead><tbody>' + filas + '</tbody></table></div></section>';
    });
    if (E.verif) h = formVerif() + h;
    return h;
  }
  function formVerif() {
    var pid = E.verif.p, p = E.personal[pid] || {}, cargo = p.cargo || null;
    var filtro = function (x) { return x.personal_id === pid; };
    var ls = ruta(cargo).filter(function (l) { return estado(l, filtro).firmada; });
    var PUNTOS = ['Hace la tarea en el orden del estándar', 'Usa la cantidad, el tiempo o la temperatura de la ficha', 'Cumple el paso crítico (OJO)', 'Registra en Alba lo que corresponde', 'Avisa a quien corresponde', 'Mantiene orden y limpieza al terminar', 'Explica con sus palabras por qué se hace así', 'Trato al cliente según el estándar (si aplica)'];
    return '<section class="card" style="margin-bottom:14px;border-left:4px solid var(--accent)"><h2>Verificación práctica · ' + esc(p.nombre || '') + '</h2>' +
      (ls.length ? '<div class="fld"><label class="f" for="es-vl">Lección observada (solo las ya firmadas)</label><select class="inp" id="es-vl">' + ls.map(function (l) { return '<option value="' + esc(l.codigo) + '">' + esc(l.codigo + ' · ' + l.titulo) + '</option>'; }).join('') + '</select></div>' +
        '<div class="es-puntos">' + PUNTOS.map(function (t, i) { return '<label class="es-punto"><input type="checkbox" id="es-vp' + i + '"> ' + esc(t) + '</label>'; }).join('') + '</div>' +
        '<div class="fld"><label class="f" for="es-vo">Observación</label><input class="inp" id="es-vo" autocomplete="off"></div>' +
        '<div class="toolbar" style="margin-top:10px"><button class="btn primary" data-es="verif-ok">Cumple: certificar</button><button class="btn danger" data-es="verif-no">No cumple: reasignar</button><button class="btn ghost" data-es="verif-x">Cancelar</button></div>'
        : '<p class="muted">Esta persona todavía no tiene lecciones firmadas en su ruta. Primero ve y firma la lección; después se verifica en la tienda.</p><button class="btn ghost" data-es="verif-x">Cerrar</button>') + '</section>';
  }

  function viewCatalogo() {
    var h = '<section class="card" style="margin-bottom:14px"><h2>Servidor de video</h2><p class="muted small">Dirección del Worker de Cloudflare que entrega los videos (ver escuela-video/LEEME.md). Sin esta dirección, las lecciones muestran el guion animado.</p>' +
      '<div class="toolbar"><input class="inp" id="es-base" style="min-width:320px" value="' + esc(E.base) + '" placeholder="https://galletti-escuela-video.<cuenta>.workers.dev"><button class="btn primary" data-es="base">Guardar</button></div></section>';
    h += '<section class="card" style="margin-bottom:14px"><h2>Cargar o actualizar lecciones</h2><p class="muted small">Paquete JSON de la Escuela (categoría, versión y lecciones con preguntas). Si una lección cambia de versión, su video vuelve a "en producción" y la firma anterior deja de contar.</p>' +
      '<label class="btn"><input type="file" accept=".json,application/json" id="es-paquete" hidden>Elegir paquete JSON</label></section>';
    var filas = E.lecciones.map(function (l) {
      return '<tr><td class="sv-cod">' + esc(l.codigo) + '<br>' + esc(l.video) + '</td><td>' + esc(l.titulo) + (l.pendientes ? '<br><span class="muted small">Pendiente: ' + esc(l.pendientes) + '</span>' : '') + '</td><td>' + esc(l.version) + '</td>' +
        '<td><select class="inp es-sel" id="es-est-' + esc(l.codigo) + '">' + [['en_produccion', 'En producción'], ['vigente', 'Vigente'], ['retirado', 'Retirado']].map(function (o) { return '<option value="' + o[0] + '"' + (l.estado === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></td>' +
        '<td><input class="inp" id="es-ruta-' + esc(l.codigo) + '" value="' + esc(l.video_ruta || '') + '" placeholder="onb/' + esc(l.video) + '/v' + esc(l.version) + '/index.m3u8"></td>' +
        '<td><button class="btn sm" data-es="publicar" data-c="' + esc(l.codigo) + '">Guardar</button></td></tr>';
    }).join('');
    h += '<section class="card"><h2>Lecciones (' + E.lecciones.length + ')</h2><div class="tblwrap"><table class="t"><thead><tr><th>Código</th><th>Lección</th><th>Versión</th><th>Estado</th><th>Ruta del video</th><th></th></tr></thead><tbody>' + filas + '</tbody></table></div></section>';
    return h;
  }

  function vista() {
    suscribir(); cargar();
    if (A.modo !== 'red') return head('Escuela Galletti') + '<div class="card empty"><p class="muted">La Escuela necesita conexión con la base de la red.</p></div>';
    if (necesitaPersona()) return viewPersona();
    var p = persona();
    var extra = '<span class="muted small">Aprende: <b>' + esc(nombreQuienMira()) + '</b></span>' + (A.es('tienda') ? ' <button class="btn sm ghost" data-es="cambiar">Cambiar persona</button>' : '');
    var h = head('Escuela Galletti', extra) + '<section class="card" style="margin-bottom:14px">' + subtabs() + '</section>';
    if (E.error) h += '<div class="alert-box bad" style="margin-bottom:12px">No se pudo leer la Escuela: ' + esc(E.error) + '</div>';
    if (!E.cargado) return h + '<div class="card empty"><p class="muted">Cargando lecciones...</p></div>';
    if (E.sub === 'progreso') return h + viewProgreso();
    if (E.sub === 'evaluaciones' && E.exs.length) return h + viewEvaluaciones();
    if (E.sub === 'resultados' && puedeResultados()) return h + viewResultados();
    if (E.sub === 'catalogo' && A.es('central', 'gerencia')) return h + viewCatalogo();
    return h + viewBiblioteca();
  }

  /* ---------- reproductor tipo red social: feed vertical con desplazamiento (fuera del ciclo de render de la app) ---------- */
  /* El feed sigue la ruta completa de la persona, ordenada por sección (función). Lleva una pantalla de aviso al inicio y una al empezar cada sección. */
  function ordenFeed(cargo) {
    var r = ruta(cargo), fs = FUNCIONES.concat(r.map(function (l) { return l.funcion; }).filter(function (f, i, a) { return FUNCIONES.indexOf(f) < 0 && a.indexOf(f) === i; }));
    var items = [{ t: 'intro' }];
    fs.forEach(function (f) {
      var g = r.filter(function (l) { return l.funcion === f; }); if (!g.length) return;
      items.push({ t: 'sec', f: f, n: g.length, k: items.filter(function (x) { return x.t === 'sec'; }).length + 1 });
      g.forEach(function (l) { items.push({ t: 'lec', l: l }); });
    });
    return items;
  }
  function abrir(codigo) {
    var l = E.lecciones.filter(function (x) { return x.codigo === codigo; })[0]; if (!l) return;
    var items = ordenFeed(cargoActivo());
    if (!items.some(function (x) { return x.l === l; })) items = [{ t: 'intro' }, { t: 'lec', l: l }];
    E.items = items; E.lista = items.filter(function (x) { return x.t === 'lec'; }).map(function (x) { return x.l; });
    E.idx = -1; E.destino = items.map(function (x) { return x.l; }).indexOf(l);
    E.nsec = items.filter(function (x) { return x.t === 'sec'; }).length;
    montarFeed();
    activar(0);
  }
  function actual() { var it = E.items[E.idx]; return it && it.t === 'lec' ? it.l : null; }
  function slide(i) { return E.ov ? E.ov.querySelector('.es-slide[data-i="' + i + '"]') : null; }
  function slideAviso(it, i) {
    if (it.t === 'intro' && introVista()) {
      return '<section class="es-slide es-aviso" data-i="' + i + '"><div class="es-aviso-in">' +
        '<span class="es-aviso-k">Escuela Galletti</span><h2>Seguimos</h2>' +
        '<button class="btn primary es-comenzar" data-es="comenzar">Continuar</button>' +
        '<span class="es-aviso-pie">Recuerda: después de cada video hay preguntas de práctica</span></div></section>';
    }
    if (it.t === 'intro') {
      return '<section class="es-slide es-aviso" data-i="' + i + '"><div class="es-aviso-in">' +
        '<span class="es-aviso-k">Escuela Galletti</span>' +
        '<h2>Antes de empezar</h2>' +
        '<p>Después de cada video responderás unas preguntas cortas sobre lo que viste. Son de práctica: puedes repetirlas hasta aprobar. Al terminar cada área rendirás una prueba, y al final el examen de tu cargo, con un solo intento.</p>' +
        '<p>Mira con atención: lo que aprendas aquí es la base de tu buen desempeño en Café Galletti.</p>' +
        '<button class="btn primary es-comenzar" data-es="comenzar">Comenzar</button>' +
        '<span class="es-aviso-pie">Desliza hacia arriba para pasar de una lección a la siguiente</span></div></section>';
    }
    return '<section class="es-slide es-aviso es-aviso-sec" data-i="' + i + '"><div class="es-aviso-in">' +
      '<span class="es-aviso-k">Sección ' + it.k + ' de ' + E.nsec + '</span>' +
      '<h2>' + esc(it.f) + '</h2>' +
      '<p>' + it.n + (it.n === 1 ? ' lección' : ' lecciones') + '. Al final de cada una hay preguntas: presta atención.</p>' +
      '<span class="es-aviso-pie">Desliza hacia arriba para continuar</span></div></section>';
  }
  function montarFeed() {
    if (E.ov) { E.ov.remove(); E.ov = null; }
    var ov = document.createElement('div'); ov.id = 'es-ov'; ov.className = 'es-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Escuela Galletti');
    ov.innerHTML = '<div class="es-ov-top"><button class="es-ico" data-es="cerrar" aria-label="Cerrar">✕</button><span class="es-cont" id="es-cont"></span></div>' +
      '<div class="es-feed" id="es-feed">' + E.items.map(function (it, i) {
        if (it.t !== 'lec') return slideAviso(it, i);
        var l = it.l;
        return '<section class="es-slide" data-i="' + i + '"><div class="es-player"><div class="es-portada"><span class="es-thumb-cod">' + esc(l.video || l.codigo) + '</span><span class="es-portada-t">' + esc(l.titulo) + '</span></div></div>' +
          '<div class="es-cap"><div class="sv-cod">' + esc(l.codigo) + ' · v' + esc(l.version) + '</div><h2 class="es-tit">' + esc(l.titulo) + '</h2><span class="es-pill-slot">' + pillEstado(l, estado(l)) + '</span></div>' +
          '<div class="es-side">' +
          ((l.preguntas || []).length ? '<button class="es-accion" data-es="hoja" data-v="quiz" aria-label="Responder el quiz"><span class="es-accion-i">✓</span><span>Quiz</span></button>' : '') +
          '<button class="es-accion" data-es="hoja" data-v="info" aria-label="Ver detalles de la lección"><span class="es-accion-i">i</span><span>Detalles</span></button></div>' +
          '<div class="es-hoja" hidden></div></section>';
      }).join('') + '</div>';
    document.body.appendChild(ov); E.ov = ov; document.body.classList.add('es-abierto');
    ov.addEventListener('contextmenu', function (e) { if (e.target.closest('.es-player')) e.preventDefault(); });
    var feed = $('es-feed'), tm = null;
    /* Al soltar el scroll, se activa la pantalla que quedó a la vista: el video arranca solo y el anterior se detiene. */
    function revisar() { var i = Math.round(feed.scrollTop / Math.max(1, feed.clientHeight)); if (E.items[i]) activar(i); }
    feed.addEventListener('scroll', function () { clearTimeout(tm); tm = setTimeout(revisar, 120); }, { passive: true });
    if ('IntersectionObserver' in window) {
      E.obs = new IntersectionObserver(function (ents) {
        ents.forEach(function (en) { if (en.isIntersecting && en.intersectionRatio >= 0.6) activar(+en.target.dataset.i); });
      }, { root: feed, threshold: [0.6] });
      ov.querySelectorAll('.es-slide').forEach(function (s) { E.obs.observe(s); });
    }
  }
  /* El toque en "Comenzar" desbloquea el sonido del reproductor para todo el recorrido. */
  function claveIntro() { var p = persona(); return 'esc_intro_' + (p ? p.id : (A.perfil ? A.perfil.email : 'demo')); }
  function introVista() { try { return !!localStorage.getItem(claveIntro()); } catch (e) { return false; } }
  function comenzar() {
    try { localStorage.setItem(claveIntro(), '1'); } catch (e) { /* sin almacenamiento local */ }
    var v = video(); E.sonido = true; v.muted = false;
    try { var p = v.play(); if (p && p.catch) p.catch(function () { /* sin fuente todavía: basta con el toque */ }); } catch (e) { /* nada */ }
    var d = E.destino > 0 ? E.destino : 1, s = slide(d);
    if (s) s.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function cerrar() {
    detener();
    if (E.obs) { E.obs.disconnect(); E.obs = null; }
    if (E.ov) { E.ov.remove(); E.ov = null; }
    E.idx = -1;
    document.body.classList.remove('es-abierto');
    try { history.replaceState(null, '', '#escuela'); } catch (e) { /* nada */ }
    rerender();
  }
  function mover(d) { var n = E.idx + d, s = slide(n); if (s) s.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  function detener() {
    if (E.hls) { try { E.hls.destroy(); } catch (e) { /* nada */ } E.hls = null; }
    var v = E.vid; if (v) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { /* nada */ } }
    clearInterval(E.guionT); E.guionT = null;
    if (E.ov) E.ov.querySelectorAll('.es-hoja').forEach(function (h) { h.hidden = true; h.innerHTML = ''; });
    if (E.ov) E.ov.querySelectorAll('.es-activo').forEach(function (n) { n.remove(); });
  }
  function conVideo(l) { return !!(l.video_ruta && E.base && l.estado === 'vigente'); }
  /* Un solo elemento de video para todo el feed: el teléfono recuerda que la persona ya tocó y deja seguir con sonido. */
  function video() {
    if (E.vid) return E.vid;
    var v = document.createElement('video');
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); v.setAttribute('disablepictureinpicture', ''); v.setAttribute('disableremoteplayback', '');
    v.setAttribute('controlslist', 'nodownload noplaybackrate noremoteplayback nofullscreen'); v.preload = 'metadata';
    v.addEventListener('click', function () { if (v.muted) { v.muted = false; E.sonido = true; marcarSonido(); return; } if (v.paused) v.play(); else v.pause(); });
    v.addEventListener('play', function () { var p = E.ov && E.ov.querySelector('.es-activo .es-play'); if (p) p.hidden = true; });
    v.addEventListener('pause', function () { var p = E.ov && E.ov.querySelector('.es-activo .es-play'); if (p && !v.ended) p.hidden = false; });
    v.addEventListener('timeupdate', function () {
      var l = actual(); if (!l || !v.duration) return; var pct = Math.round(100 * v.currentTime / v.duration);
      var b = E.ov && E.ov.querySelector('.es-activo .es-barra i'); if (b) b.style.width = pct + '%';
      if (pct >= 90) registrarVista(l, pct, 'video');
    });
    v.addEventListener('ended', function () { var l = actual(); if (!l) return; registrarVista(l, 100, 'video'); if ((l.preguntas || []).length) abrirHoja('quiz'); });
    E.vid = v; return v;
  }
  function marcarSonido() { var b = E.ov && E.ov.querySelector('.es-activo .es-sonido'); if (b) b.hidden = !(E.vid && E.vid.muted); }
  function activar(i) {
    if (i === E.idx || !E.items[i]) return;
    detener();
    E.idx = i; E.resp = {}; E.res = null;
    var l = actual(), s = slide(i), c = $('es-cont');
    if (!l || !s) { if (c) c.textContent = ''; return; }
    if (c) c.textContent = (E.lista.indexOf(l) + 1) + ' de ' + E.lista.length;
    try { history.replaceState(null, '', '#escuela?l=' + encodeURIComponent(l.codigo)); } catch (e) { /* nada */ }
    var capa = document.createElement('div'); capa.className = 'es-activo';
    var player = s.querySelector('.es-player');
    if (conVideo(l)) {
      capa.innerHTML = '<button class="es-play" data-es="play" aria-label="Reproducir">▶</button><button class="es-sonido" data-es="sonido" hidden>🔇 Toca para activar el sonido</button><div class="es-barra"><i></i></div>';
      capa.insertBefore(video(), capa.firstChild);
      player.appendChild(capa);
      iniciarVideo(l);
    } else {
      capa.innerHTML = '<div class="es-guion"></div><div class="es-aviso-guion">Video en producción · guion aprobado</div><div class="es-barra"><i></i></div>';
      player.appendChild(capa);
      iniciarGuion(l, capa);
    }
  }
  function abrirHoja(tipo) {
    var l = actual(), s = slide(E.idx); if (!l || !s) return;
    var h = s.querySelector('.es-hoja');
    if (!h.hidden && h.dataset.tipo === tipo) { h.hidden = true; return; }
    h.dataset.tipo = tipo; h.hidden = false;
    var cab = '<div class="es-hoja-top"><b>' + (tipo === 'quiz' ? 'Comprueba lo que aprendiste' : esc(l.titulo)) + '</b><button class="es-ico" data-es="hoja-x" aria-label="Cerrar">✕</button></div>';
    if (tipo === 'quiz') h.innerHTML = cab + '<div id="es-quiz">' + quizHTML(l, estado(l)) + '</div>';
    else h.innerHTML = cab +
      (l.objetivo ? '<p><b>Al terminar podrás:</b> ' + esc(l.objetivo) + '</p>' : '') +
      (l.regla ? '<p class="es-regla">' + esc(l.regla) + '</p>' : '') +
      '<details class="es-narr"><summary>Leer el texto de la lección</summary><p>' + esc(l.narracion || '') + '</p></details>' +
      '<p class="muted small">Fuente: ' + esc(l.fuente || '-') + '</p>';
  }
  function quizHTML(l, st) {
    var pregs = l.preguntas || [];
    if (!pregs.length) return '<p class="muted">Esta lección no tiene preguntas.</p>';
    if (st.firmada && !E.res) return '<div class="alert-box ok">Ya aprobaste y firmaste la versión ' + esc(l.version) + ' de esta lección. Repásala las veces que quieras.</div>';
    var ro = soloLectura();
    if (!ro && !E.res && !st.vista && !E.vista[claveVista(l)]) return '<div class="alert-box info">Primero mira la lección hasta el final. Al terminar se habilitan las preguntas de práctica.</div>';
    var h = '<section class="es-quiz">' + (ro ? '<div class="alert-box info">Cuenta de solo lectura: puede ver las preguntas, pero no responderlas.</div>' : '');
    pregs.forEach(function (q, i) {
      var r = E.res && E.res.detalle ? E.res.detalle[i] : null;
      h += '<fieldset class="es-q' + (r === true ? ' ok' : r === false ? ' bad' : '') + '"><legend>' + (i + 1) + '. ' + esc(q.p) + '</legend>' + (q.o || []).map(function (o, j) {
        var elegida = E.resp[i] === j;
        return '<label class="es-op' + (E.res && elegida ? ' es-elegida' : '') + '"><input type="radio" name="es-q' + i + '" data-es="resp" data-i="' + i + '" data-j="' + j + '"' + (elegida ? ' checked' : '') + (E.res || ro ? ' disabled' : '') + '> ' + esc(o) + (E.res && elegida ? ' <span class="es-tu">Tu respuesta' + (r === true ? ' · correcta' : r === false ? ' · incorrecta' : '') + '</span>' : '') + '</label>';
      }).join('') + (r === false && q.x ? '<p class="muted small">' + esc(q.x) + '</p>' : '') + '</fieldset>';
    });
    if (ro) return h + '</section>';
    if (E.res && E.res.aprobado) return h + '<div class="alert-box ok">Correcto: ' + E.res.aciertos + ' de ' + E.res.total + '. Tu resultado quedó guardado y firmado a tu nombre.</div></section>';
    if (E.res) return h + '<div class="alert-box warn">Tienes ' + E.res.aciertos + ' de ' + E.res.total + '. Repasa la lección y vuelve a intentarlo: la lección se firma cuando aciertas todas.</div><button class="btn" data-es="reintentar">Intentar de nuevo</button></section>';
    h = '<p class="es-un-intento">Preguntas de práctica: puedes repetirlas. Lo que cuenta para tu evaluación es la prueba de cada área.</p>' + h;
    var pideP = A.es('tienda');
    h += (pideP ? '<div class="fld" style="max-width:220px"><label class="f" for="es-qpin">Tu PIN para firmar</label><input class="inp" id="es-qpin" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></div>' : '') +
      '<button class="btn primary" style="margin-top:8px" data-es="firmar"' + (E.firmando ? ' disabled' : '') + '>' + (pideP ? 'Enviar y firmar con mi PIN' : 'Enviar respuestas') + '</button></section>';
    return h;
  }
  function soloLectura() { return A.modo === 'red' && A.es('oficina'); }
  function claveVista(l) { return l.codigo + '|' + l.version + '|' + (persona() ? persona().id : ''); }
  function registrarVista(l, pct, origen) {
    var clave = claveVista(l);
    if (E.vista[clave]) return; E.vista[clave] = true;
    var q = $('es-quiz'); if (q && actual() === l) q.innerHTML = quizHTML(l, estado(l));
    if (soloLectura()) return;
    rpc('esc_registrar_vista', { p_leccion: l.codigo, p_version: l.version, p_personal: persona() ? persona().id : null, p_pct: pct, p_origen: origen })
      .then(function () { cargar(true); }, function (e) { console.warn('vista', e); });
  }
  function iniciarGuion(l, capa) {
    var box = capa.querySelector('.es-guion'), barra = capa.querySelector('.es-barra i'), pant = (l.pantallas || []).filter(function (p) { return p && (p.texto_en_pantalla || p.texto); });
    if (!pant.length) { box.innerHTML = '<div class="es-g-esc"><p class="es-g-main">' + esc(l.titulo) + '</p></div>'; return; }
    var total = Math.max(l.duracion_s || 40, 10), i = 0;
    function lineas(p) { var t = p.texto_en_pantalla || p.texto; return Array.isArray(t) ? t : [t]; }
    function mostrar() {
      var p = pant[i];
      box.innerHTML = '<div class="es-g-esc es-g-' + esc(p.tipo || 'paso') + '">' + (p.tipo === 'ojo' ? '<span class="es-ojo">OJO</span>' : '') + lineas(p).map(function (t, j) { return '<p class="' + (j ? 'es-g-sub' : 'es-g-main') + '">' + esc(t) + '</p>'; }).join('') + '</div>';
      var t0 = p.t_inicio_s || 0; if (barra) barra.style.width = Math.min(100, Math.round(100 * t0 / total)) + '%';
    }
    mostrar();
    E.guionT = setInterval(function () {
      i++;
      if (i >= pant.length) { clearInterval(E.guionT); E.guionT = null; if (barra) barra.style.width = '100%'; registrarVista(l, 100, 'guion'); if ((l.preguntas || []).length && actual() === l) abrirHoja('quiz'); return; }
      mostrar();
    }, Math.max(2500, Math.round(1000 * total / pant.length)));
  }
  function cargarHls() {
    if (window.Hls) return Promise.resolve(window.Hls);
    return new Promise(function (ok, ko) { var s = document.createElement('script'); s.src = 'vendor/hls.light.min.js'; s.onload = function () { ok(window.Hls); }; s.onerror = ko; document.head.appendChild(s); });
  }
  function iniciarVideo(l) {
    var v = video(), idx = E.idx;
    rpc('esc_ticket', { p_leccion: l.codigo }).then(function (t) {
      if (idx !== E.idx) return;
      if (!t || !t.ok) throw { message: 'El video no está disponible' };
      var url = String(t.base || E.base).replace(/\/+$/, '') + '/v/' + t.ruta + '?k=' + encodeURIComponent(t.ticket);
      if (v.canPlayType('application/vnd.apple.mpegurl')) { v.src = url; return true; }
      return cargarHls().then(function (Hls) {
        if (!Hls || !Hls.isSupported()) throw { message: 'Este navegador no puede reproducir el video' };
        if (idx !== E.idx) return;
        E.hls = new Hls({ maxBufferLength: 20 }); E.hls.loadSource(url); E.hls.attachMedia(v);
        var h = E.hls;
        return new Promise(function (ok) { h.on(Hls.Events.MANIFEST_PARSED, function () { ok(true); }); h.on(Hls.Events.ERROR, function (ev, d) { if (d && d.fatal) ok(false); }); });
      });
    }).then(function (ok) {
      if (!ok || idx !== E.idx) return;
      v.muted = false;
      var p = v.play();
      if (p && p.catch) p.catch(function () {
        /* El teléfono no deja empezar con sonido sin un toque: arranca en silencio y ofrece activarlo. */
        v.muted = true; marcarSonido();
        var p2 = v.play(); if (p2 && p2.catch) p2.catch(function () { /* espera el toque */ });
      });
    }, function (e) { toast(errMsg(e), true); });
  }

  /* ---------- resultados: cada intento del quiz queda guardado en la base; aquí se tabulan y se descargan para Excel ---------- */
  function puedeResultados() { return A.es('central', 'gerencia', 'oficina', 'auditor', 'supervisor', 'licenciatario'); }
  function leccionDe(c) { return E.lecciones.filter(function (x) { return x.codigo === c; })[0] || null; }
  function quienDe(r) { return r.personal_id || ('cuenta:' + (r.por_email || r.nombre || '')); }
  function intentosFiltrados() {
    var f = E.rf, desde = f.desde ? new Date(f.desde + 'T00:00:00').getTime() : 0;
    return E.reg.filter(function (r) {
      if (r.tipo !== 'quiz') return false;
      if (f.tienda && r.tienda !== f.tienda) return false;
      if (desde && new Date(r.creado).getTime() < desde) return false;
      return true;
    });
  }
  function resumenPersonas() {
    var por = {};
    intentosFiltrados().slice().reverse().forEach(function (r) {
      var k = quienDe(r), p = por[k];
      if (!p) p = por[k] = { nombre: r.nombre || (E.personal[r.personal_id] || {}).nombre || r.por_email || '-', tienda: r.tienda, cargo: cargoDe(r.personal_id), pid: r.personal_id, intentos: 0, lecc: {}, ult: r.creado };
      p.intentos++; p.ult = r.creado;
      var cl = r.leccion + '|' + r.version, lc = p.lecc[cl] || (p.lecc[cl] = { primero: null, aprobada: false, intentos: 0 });
      lc.intentos++;
      var pct = r.total ? Math.round(100 * r.aciertos / r.total) : 0;
      if (lc.primero === null) lc.primero = pct;
      if (r.aprobado) lc.aprobada = true;
    });
    return Object.keys(por).map(function (k) {
      var p = por[k], ls = Object.keys(p.lecc).map(function (c) { return p.lecc[c]; });
      p.evaluadas = ls.length;
      p.aprobadas = ls.filter(function (x) { return x.aprobada; }).length;
      p.primerIntento = ls.length ? Math.round(ls.reduce(function (s, x) { return s + x.primero; }, 0) / ls.length) : 0;
      p.alPrimero = ls.filter(function (x) { return x.primero === 100; }).length;
      p.ruta = ruta(p.cargo).length;
      return p;
    }).sort(function (a, b) { return String(a.tienda || '').localeCompare(String(b.tienda || '')) || String(a.nombre).localeCompare(String(b.nombre)); });
  }
  function viewResultados() {
    var tids = {}; E.reg.forEach(function (r) { if (r.tienda) tids[r.tienda] = true; });
    var h = '<section class="card" style="margin-bottom:14px"><h2>Resultados de la Escuela</h2>' +
      '<p class="muted small">Las pruebas por área y el examen final son la evaluación formal: un intento por persona, con nota. Las prácticas de cada video también quedan guardadas. Descargue los archivos para tabularlos en Excel.</p>' +
      '<div class="toolbar" style="flex-wrap:wrap;gap:10px;align-items:flex-end">' +
      '<div class="fld"><label class="f" for="es-rt">Tienda</label><select class="inp" id="es-rt" data-es="rf"><option value="">Todas</option>' + Object.keys(tids).sort().map(function (t) { return '<option value="' + esc(t) + '"' + (E.rf.tienda === t ? ' selected' : '') + '>' + esc(tiendaNombre(t)) + '</option>'; }).join('') + '</select></div>' +
      '<div class="fld"><label class="f" for="es-rd">Desde</label><input class="inp" type="date" id="es-rd" data-es="rf" value="' + esc(E.rf.desde) + '"></div>' +
      '<button class="btn primary" data-es="csv-examenes">Descargar evaluaciones</button><button class="btn" data-es="csv-resumen">Descargar resumen de prácticas</button><button class="btn" data-es="csv-intentos">Descargar todas las prácticas</button></div></section>';
    h += viewResultadosExamenes();
    var res = resumenPersonas();
    if (!res.length) return h + '<div class="card empty"><p class="muted">Todavía no hay prácticas respondidas con ese filtro.</p></div>';
    h += '<section class="card"><div class="tblwrap"><table class="t"><thead><tr><th>Persona</th><th>Tienda</th><th>Cargo</th><th class="n">Lecciones firmadas</th><th class="n">Practicadas</th><th class="n">Nota práctica</th><th>Última</th></tr></thead><tbody>' +
      res.map(function (p) {
        return '<tr><td><b>' + esc(p.nombre) + '</b></td><td>' + esc(tiendaNombre(p.tienda) || '-') + '</td><td>' + esc(CARGO_N[p.cargo] || 'Sin cargo') + '</td><td class="n">' + p.aprobadas + ' / ' + p.ruta + '</td><td class="n">' + p.evaluadas + '</td><td class="n">' + p.primerIntento + '%</td><td>' + fechaCorta(p.ult) + '</td></tr>';
      }).join('') + '</tbody></table></div></section>';
    return h;
  }
  function csv(nombre, filas) {
    var txt = filas.map(function (f) { return f.map(function (c) { c = c == null ? '' : String(c); return /[;"\n\r]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(';'); }).join('\r\n');
    var blob = new Blob(['﻿' + txt], { type: 'text/csv;charset=utf-8' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function hoy() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function fechaISO(s) { var d = new Date(s); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function descargarIntentos() {
    var filas = [['Fecha', 'Tienda', 'Persona', 'Código persona', 'Cargo', 'Lección', 'Título', 'Versión', 'Aciertos', 'Preguntas', 'Nota %', 'Aprobado']];
    var cuenta = {};
    intentosFiltrados().slice().reverse().forEach(function (r) {
      var k = quienDe(r) + '|' + r.leccion + '|' + r.version; cuenta[k] = (cuenta[k] || 0) + 1;
      var l = leccionDe(r.leccion);
      filas.push([fechaISO(r.creado), tiendaNombre(r.tienda), r.nombre || '', r.personal_id || r.por_email || '', CARGO_N[cargoDe(r.personal_id)] || '', r.leccion, l ? l.titulo : '', r.version, r.aciertos, r.total, r.total ? Math.round(100 * r.aciertos / r.total) : '', r.aprobado ? 'Sí' : 'No']);
    });
    if (filas.length < 2) return toast('No hay intentos con ese filtro', true);
    csv('escuela_intentos_' + hoy() + '.csv', filas);
  }
  function descargarResumen() {
    var res = resumenPersonas();
    if (!res.length) return toast('No hay resultados con ese filtro', true);
    csv('escuela_resumen_' + hoy() + '.csv', [['Persona', 'Código persona', 'Tienda', 'Cargo', 'Lecciones aprobadas', 'Lecciones de su ruta', 'Lecciones evaluadas', 'Nota promedio %', 'Última actividad']]
      .concat(res.map(function (p) { return [p.nombre, p.pid || '', tiendaNombre(p.tienda), CARGO_N[p.cargo] || '', p.aprobadas, p.ruta, p.evaluadas, p.primerIntento, fechaISO(p.ult)]; })));
  }

  /* ---------- evaluaciones: prueba por área y examen final del cargo (banco y calificación en el servidor) ---------- */
  function exDe(c) { return E.exs.filter(function (x) { return x.codigo === c; })[0] || null; }
  function examenFinal() { return E.exs.filter(function (x) { return x.tipo === 'final'; })[0] || null; }
  function leccionesDeArea(ex, cargo) { var fs = ex.funciones || []; return ruta(cargo).filter(function (l) { return fs.indexOf(l.funcion) >= 0; }); }
  function areasDe(cargo) { return E.exs.filter(function (x) { return x.tipo === 'area' && leccionesDeArea(x, cargo).length > 0; }); }
  function resExamen(ex, filtro) {
    filtro = filtro || mio; var r = null;
    E.reg.forEach(function (x) { if (!r && x.tipo === 'examen' && x.leccion === ex.codigo && x.version === ex.version && filtro(x)) r = x; });
    return r;
  }
  function estadoExamen(ex, cargo, filtro) {
    if (ex.tipo === 'final') {
      var as = areasDe(cargo), hechas = as.filter(function (a) { return resExamen(a, filtro); }).length;
      return { res: resExamen(ex, filtro), listo: as.length > 0 && hechas === as.length, hechas: hechas, total: as.length };
    }
    var ls = leccionesDeArea(ex, cargo), f = ls.filter(function (l) { return estado(l, filtro).firmada; }).length;
    return { res: resExamen(ex, filtro), listo: ls.length > 0 && f === ls.length, hechas: f, total: ls.length };
  }
  function pillExamen(st, ex) {
    if (st.res) return st.res.aprobado ? '<span class="pill ok">Aprobada · ' + st.res.pct + '%</span>' : '<span class="pill warn">No aprobada · ' + st.res.pct + '%</span>';
    if (st.listo) return '<span class="pill gold">Disponible</span>';
    return '<span class="pill">Bloqueada · ' + st.hechas + ' de ' + st.total + (ex.tipo === 'final' ? ' pruebas rendidas' : ' lecciones firmadas') + '</span>';
  }
  function viewEvaluaciones() {
    if (E.ex) return viewExamen();
    var cargo = cargoActivo(), as = areasDe(cargo), fin = examenFinal();
    var h = '<section class="card" style="margin-bottom:14px"><h2>Evaluaciones' + (cargo ? ' · ' + esc(CARGO_N[cargo] || cargo) : '') + '</h2>' +
      '<p class="muted small">Cuando firmas todas las lecciones de un área de tu ruta, se habilita su prueba. Cuando rindes todas las pruebas, se habilita el examen final de tu cargo, que certifica tu formación. Las preguntas salen al azar, cada una tiene un solo intento y se aprueba con ' + (fin ? fin.umbral : 80) + '%.</p>' +
      (!cargo ? '<div class="alert-box warn" style="margin-top:8px">' + (persona() ? 'Tu ficha todavía no tiene cargo. Pide a tu encargado o a la central que lo asigne, para que tus pruebas sean las de tu puesto.' : 'Sin un cargo elegido se muestran todas las áreas. Elija un cargo en la Biblioteca para ver una ruta.') + '</div>' : '') + '</section>';
    h += '<div class="es-exs">' + as.map(function (x) { return tarjetaExamen(x, cargo); }).join('') + (fin ? tarjetaExamen(fin, cargo) : '') + '</div>';
    return h;
  }
  function tarjetaExamen(x, cargo) {
    var st = estadoExamen(x, cargo), ro = soloLectura();
    var btn = st.res || !st.listo ? '' : ro ? '<p class="muted small">Cuenta de solo lectura: no rinde evaluaciones.</p>' : '<button class="btn primary sm" data-es="ex-abrir" data-c="' + esc(x.codigo) + '">' + (x.tipo === 'final' ? 'Rendir el examen final' : 'Rendir la prueba') + '</button>';
    return '<section class="card es-ex' + (x.tipo === 'final' ? ' es-ex-final' : '') + '"><div class="es-ex-cab"><b>' + esc(x.titulo) + '</b>' + pillExamen(st, x) + '</div>' +
      '<p class="muted small">' + esc(x.descripcion || '') + ' · ' + x.n + ' preguntas</p>' + btn + '</section>';
  }
  function viewExamen() {
    var x = E.ex, d = x.data;
    var h = '<section class="card es-examen"><div class="es-ex-cab"><h2>' + esc(d.titulo) + '</h2><button class="btn sm ghost" data-es="ex-salir">' + (x.res ? 'Volver' : 'Salir sin enviar') + '</button></div>';
    if (!x.res) h += '<p class="es-un-intento">Tienes un solo intento y se aprueba con ' + d.umbral + '%. Si sales sin enviar, al volver encontrarás las mismas preguntas. Lee con calma antes de responder.</p>';
    (d.preguntas || []).forEach(function (q, i) {
      var r = x.res && x.res.detalle ? x.res.detalle[i] : null;
      h += '<fieldset class="es-q' + (r === true ? ' ok' : r === false ? ' bad' : '') + '"><legend>' + (i + 1) + '. ' + esc(q.p) + '</legend>' + (q.o || []).map(function (o, j) {
        var el = x.resp[i] === j;
        return '<label class="es-op' + (x.res && el ? ' es-elegida' : '') + '"><input type="radio" name="ex-q' + i + '" data-es="ex-resp" data-i="' + i + '" data-j="' + j + '"' + (el ? ' checked' : '') + (x.res ? ' disabled' : '') + '> ' + esc(o) + (x.res && el ? ' <span class="es-tu">Tu respuesta' + (r === true ? ' · correcta' : ' · incorrecta') + '</span>' : '') + '</label>';
      }).join('') + (r === false && x.res.explicacion && x.res.explicacion[i] ? '<p class="muted small">' + esc(x.res.explicacion[i]) + '</p>' : '') + '</fieldset>';
    });
    if (x.res) {
      h += '<div class="alert-box ' + (x.res.aprobado ? 'ok' : 'warn') + '">' + x.res.aciertos + ' de ' + x.res.total + ' (' + x.res.pct + '%). ' +
        (x.res.aprobado ? 'Aprobaste. El resultado quedó firmado a tu nombre.' : 'No alcanzaste el ' + x.res.umbral + '%. El resultado quedó registrado. Repasa las lecciones del área; tu encargado coordinará con la central un nuevo intento.') + '</div>';
    } else {
      var pideP = A.es('tienda');
      h += (pideP ? '<div class="fld" style="max-width:220px"><label class="f" for="ex-pin">Tu PIN para firmar</label><input class="inp" id="ex-pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></div>' : '') +
        '<button class="btn primary" style="margin-top:8px" data-es="ex-enviar"' + (x.enviando ? ' disabled' : '') + '>' + (pideP ? 'Enviar y firmar con mi PIN' : 'Enviar respuestas') + '</button>';
    }
    return h + '</section>';
  }
  function examenIniciar(c) {
    if (soloLectura()) return toast('Cuenta de solo lectura: no rinde evaluaciones', true);
    rpc('esc_examen_iniciar', { p_examen: c, p_personal: persona() ? persona().id : null }).then(function (d) {
      E.ex = { codigo: c, data: d, resp: {}, res: null, enviando: false }; rerender(); window.scrollTo(0, 0);
    }, function (e) { toast(errMsg(e), true); });
  }
  function examenEnviar() {
    var x = E.ex; if (!x || x.res || x.enviando) return;
    var n = (x.data.preguntas || []).length, arr = [];
    for (var i = 0; i < n; i++) { if (x.resp[i] == null) return toast('Falta responder la pregunta ' + (i + 1), true); arr.push(x.resp[i]); }
    var pin = $('ex-pin') ? $('ex-pin').value.trim() : null;
    if (A.es('tienda') && !/^\d{6}$/.test(pin || '')) return toast('Escribe tu PIN de 6 dígitos', true);
    x.enviando = true;
    rpc('esc_examen_responder', { p_intento: x.data.intento, p_personal: persona() ? persona().id : null, p_pin: pin, p_respuestas: arr }).then(function (r) {
      x.res = r; x.enviando = false; toast(r.aprobado ? 'Evaluación aprobada' : 'Evaluación registrada'); window.scrollTo(0, 0); return cargar(true);
    }, function (e) { x.enviando = false; toast(errMsg(e), true); });
  }
  function examenHabilitar(c, pid) {
    var m = $('ex-motivo'), motivo = m ? m.value.trim() : '';
    if (!motivo) { toast('Escriba el motivo antes de habilitar un nuevo intento', true); if (m) m.focus(); return; }
    rpc('esc_examen_habilitar', { p_examen: c, p_personal: pid, p_motivo: motivo }).then(function () { toast('Nuevo intento habilitado'); return cargar(true); }, function (e) { toast(errMsg(e), true); });
  }
  function examenesFiltrados() {
    var f = E.rf, desde = f.desde ? new Date(f.desde + 'T00:00:00').getTime() : 0;
    return E.reg.filter(function (r) {
      if (r.tipo !== 'examen') return false;
      if (f.tienda && r.tienda !== f.tienda) return false;
      if (desde && new Date(r.creado).getTime() < desde) return false;
      return true;
    });
  }
  function anulado(r) { return String(r.version || '').indexOf('-anulado-') >= 0; }
  function viewResultadosExamenes() {
    if (!E.exs.length) return '';
    var rs = examenesFiltrados(), puede = A.es('central', 'gerencia');
    var h = '<section class="card" style="margin-bottom:14px"><h2>Evaluaciones</h2>';
    if (!rs.length) return h + '<p class="muted">Todavía no hay pruebas rendidas con ese filtro.</p></section>';
    if (puede) h += '<div class="fld" style="max-width:420px"><label class="f" for="ex-motivo">Motivo para habilitar un nuevo intento</label><input class="inp" id="ex-motivo" placeholder="ej. refuerzo hecho con su encargado"></div>';
    h += '<div class="tblwrap"><table class="t"><thead><tr><th>Fecha</th><th>Persona</th><th>Tienda</th><th>Cargo</th><th>Evaluación</th><th class="n">Nota</th><th>Resultado</th>' + (puede ? '<th></th>' : '') + '</tr></thead><tbody>' +
      rs.map(function (r) {
        var x = exDe(r.leccion), an = anulado(r);
        return '<tr' + (an ? ' class="muted"' : '') + '><td>' + fechaCorta(r.creado) + '</td><td><b>' + esc(r.nombre || r.por_email || '-') + '</b></td><td>' + esc(tiendaNombre(r.tienda) || '-') + '</td><td>' + esc(CARGO_N[cargoDe(r.personal_id)] || 'Sin cargo') + '</td><td>' + esc(x ? x.titulo : r.leccion) + '</td><td class="n">' + (r.pct != null ? r.pct + '%' : '-') + '</td><td>' +
          (an ? '<span class="pill">Anulada</span>' : r.aprobado ? '<span class="pill ok">Aprobada</span>' : '<span class="pill warn">No aprobada</span>') + '</td>' +
          (puede ? '<td>' + (!an && r.personal_id ? '<button class="btn sm" data-es="ex-habilitar" data-c="' + esc(r.leccion) + '" data-p="' + esc(r.personal_id) + '">Habilitar nuevo intento</button>' : '') + '</td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div></section>';
    return h;
  }
  function descargarExamenes() {
    var filas = [['Fecha', 'Tienda', 'Persona', 'Código persona', 'Cargo', 'Evaluación', 'Tipo', 'Aciertos', 'Preguntas', 'Nota %', 'Aprobado', 'Estado']];
    examenesFiltrados().slice().reverse().forEach(function (r) {
      var x = exDe(r.leccion);
      filas.push([fechaISO(r.creado), tiendaNombre(r.tienda), r.nombre || '', r.personal_id || r.por_email || '', CARGO_N[cargoDe(r.personal_id)] || '', x ? x.titulo : r.leccion, x ? (x.tipo === 'final' ? 'Examen final' : 'Prueba de área') : '', r.aciertos, r.total, r.pct, r.aprobado ? 'Sí' : 'No', anulado(r) ? 'Anulada' : 'Vigente']);
    });
    if (filas.length < 2) return toast('No hay evaluaciones con ese filtro', true);
    csv('escuela_evaluaciones_' + hoy() + '.csv', filas);
  }

  /* ---------- acciones ---------- */
  function firmar() {
    var l = actual(); if (!l) return;
    if (soloLectura()) return toast('Cuenta de solo lectura: no se registran respuestas', true);
    var n = (l.preguntas || []).length, arr = [];
    for (var i = 0; i < n; i++) { if (E.resp[i] == null) return toast('Responde todas las preguntas', true); arr.push(E.resp[i]); }
    var pin = $('es-qpin') ? $('es-qpin').value.trim() : null;
    if (A.es('tienda') && !/^\d{6}$/.test(pin || '')) return toast('Escribe tu PIN de 6 dígitos', true);
    E.firmando = true;
    rpc('esc_responder', { p_leccion: l.codigo, p_version: l.version, p_personal: persona() ? persona().id : null, p_pin: pin, p_respuestas: arr }).then(function (r) {
      E.res = r; E.firmando = false;
      if (r.aprobado) toast('Lección firmada');
      return cargar(true);
    }, function (e) { E.firmando = false; toast(errMsg(e), true); return cargar(true); }).then(function () {
      var q = $('es-quiz'); if (q && actual() === l) q.innerHTML = quizHTML(l, estado(l));
      var s = slide(E.idx), pl = s && s.querySelector('.es-pill-slot'); if (pl && actual() === l) pl.innerHTML = pillEstado(l, estado(l));
    });
  }
  function revisarEnlace() {
    var m = /[#&?]l=([^&]+)/.exec(location.hash || ''); if (!m) return;
    var c = decodeURIComponent(m[1]);
    if (!E.cargado || E.ov || !A.rol()) return;
    if (necesitaPersona()) { E.pendienteAbrir = c; return; }
    if (E.lecciones.some(function (x) { return x.codigo === c; })) abrir(c);
  }

  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-es]'); if (!el) return;
    var op = el.dataset.es;
    if (op === 'sub') { E.sub = el.dataset.v; E.verif = null; rerender(); }
    else if (op === 'cat') { E.cat = el.dataset.v; rerender(); }
    else if (op === 'cargo') { E.cargo = el.dataset.v || ''; rerender(); }
    else if (op === 'abrir') abrir(el.dataset.c);
    else if (op === 'comenzar') comenzar();
    else if (op === 'cerrar') cerrar();
    else if (op === 'sig') mover(1);
    else if (op === 'ant') mover(-1);
    else if (op === 'play') { if (E.vid) { E.vid.muted = false; E.sonido = true; E.vid.play(); marcarSonido(); } }
    else if (op === 'sonido') { if (E.vid) { E.vid.muted = false; E.sonido = true; if (E.vid.paused) E.vid.play(); marcarSonido(); } }
    else if (op === 'hoja') abrirHoja(el.dataset.v);
    else if (op === 'hoja-x') { var hj = el.closest('.es-hoja'); if (hj) hj.hidden = true; }
    else if (op === 'csv-intentos') descargarIntentos();
    else if (op === 'csv-resumen') descargarResumen();
    else if (op === 'firmar') firmar();
    else if (op === 'reintentar') { E.res = null; E.resp = {}; var lq = actual(), qq = $('es-quiz'); if (qq && lq) qq.innerHTML = quizHTML(lq, estado(lq)); }
    else if (op === 'ex-abrir') examenIniciar(el.dataset.c);
    else if (op === 'ex-enviar') examenEnviar();
    else if (op === 'ex-salir') { E.ex = null; rerender(); window.scrollTo(0, 0); }
    else if (op === 'ex-habilitar') examenHabilitar(el.dataset.c, el.dataset.p);
    else if (op === 'csv-examenes') descargarExamenes();
    else if (op === 'cambiar') { A.soltarOperador(); rerender(); }
    else if (op === 'persona') {
      var pid = $('es-persona').value, pin = $('es-pin').value.trim();
      if (!/^\d{6}$/.test(pin)) return toast('El PIN tiene 6 dígitos', true);
      rpc('alba_pin_verificar', { p_personal: pid, p_pin: pin }).then(function (ok) {
        if (!ok) return toast('PIN incorrecto', true);
        Alba.fijarOperador({ id: pid, nombre: E.personal[pid].nombre, email: A.perfil.email });
        rerender();
        if (window.AlbaLegal) AlbaLegal.operador(Alba.operador);
        if (E.pendienteAbrir) { var c = E.pendienteAbrir; E.pendienteAbrir = null; abrir(c); }
      }, function (e) { toast(errMsg(e), true); });
    }
    else if (op === 'verif') { E.verif = { p: el.dataset.p }; rerender(); window.scrollTo(0, 0); }
    else if (op === 'verif-x') { E.verif = null; rerender(); }
    else if (op === 'verif-ok' || op === 'verif-no') {
      var cod = $('es-vl').value, l = E.lecciones.filter(function (x) { return x.codigo === cod; })[0];
      var puntos = []; for (var i = 0; i < 8; i++) { var c = $('es-vp' + i); puntos.push(!!(c && c.checked)); }
      if (op === 'verif-ok' && puntos.some(function (x) { return !x; })) return toast('Para certificar, marque los 8 puntos observados. Si alguno no se cumple, use "No cumple: reasignar".', true);
      rpc('esc_verificar', { p_leccion: cod, p_version: l.version, p_personal: E.verif.p, p_cumple: op === 'verif-ok', p_puntos: { puntos: puntos, obs: $('es-vo').value || '' }, p_visita: null })
        .then(function () { toast(op === 'verif-ok' ? 'Práctica certificada' : 'Registrado: la lección vuelve a su ruta'); E.verif = null; return cargar(true); }, function (e) { toast(errMsg(e), true); });
    }
    else if (op === 'base') rpc('esc_fijar_base', { p_base: $('es-base').value.trim() }).then(function () { toast('Servidor de video guardado'); return cargar(true); }, function (e) { toast(errMsg(e), true); });
    else if (op === 'publicar') {
      var c2 = el.dataset.c;
      rpc('esc_publicar', { p_codigo: c2, p_ruta: $('es-ruta-' + c2).value.trim(), p_estado: $('es-est-' + c2).value }).then(function () { toast('Lección actualizada'); return cargar(true); }, function (e) { toast(errMsg(e), true); });
    }
  });
  document.addEventListener('change', function (ev) {
    var el = ev.target;
    if (el.dataset && el.dataset.es === 'resp') { E.resp[+el.dataset.i] = +el.dataset.j; }
    else if (el.dataset && el.dataset.es === 'ex-resp' && E.ex) { E.ex.resp[+el.dataset.i] = +el.dataset.j; }
    else if (el.dataset && el.dataset.es === 'rf') { E.rf.tienda = ($('es-rt') || {}).value || ''; E.rf.desde = ($('es-rd') || {}).value || ''; rerender(); }
    else if (el.dataset && el.dataset.es === 'fijar-cargo') {
      var pf = el.dataset.p, cg = el.value;
      rpc('esc_fijar_cargo', { p_personal: pf, p_cargo: cg }).then(function () { if (E.personal[pf]) { if (cg) E.personal[pf].cargo = cg; else delete E.personal[pf].cargo; } toast(cg ? 'Cargo actualizado' : 'Cargo quitado'); }, function (e) { toast(errMsg(e), true); rerender(); });
    }
    else if (el.id === 'es-paquete' && el.files && el.files[0]) {
      var fr = new FileReader();
      fr.onload = function () {
        var j; try { j = JSON.parse(fr.result); } catch (e) { return toast('El archivo no es un JSON válido', true); }
        if (!j || !Array.isArray(j.lecciones)) return toast('El paquete no trae lecciones', true);
        rpc('esc_cargar', { p_paquete: j }).then(function (n) { toast(n + ' lecciones cargadas'); return cargar(true); }, function (e) { toast(errMsg(e), true); });
      };
      fr.readAsText(el.files[0]); el.value = '';
    }
  });
  document.addEventListener('input', function (ev) {
    var el = ev.target;
    if (el.dataset && el.dataset.es === 'q') {
      E.q = el.value; var pos = el.selectionStart; rerender();
      var n = $('es-q'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* nada */ } }
    }
  });
  document.addEventListener('keydown', function (ev) {
    if (!E.ov) return;
    if (ev.key === 'Escape') cerrar();
    else if (ev.key === 'ArrowDown' && !/INPUT|TEXTAREA|SELECT/.test((ev.target.tagName || ''))) { ev.preventDefault(); mover(1); }
    else if (ev.key === 'ArrowUp' && !/INPUT|TEXTAREA|SELECT/.test((ev.target.tagName || ''))) { ev.preventDefault(); mover(-1); }
  });
  window.addEventListener('hashchange', function () { if (/^#escuela/.test(location.hash)) revisarEnlace(); else if (E.ov) cerrar(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden && E.vid) E.vid.pause(); });

  /* ---------- integración con el enrutador ---------- */
  var ICONO = { escuela: '<path d="M2 9l10-5 10 5-10 5-10-5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/><path d="M22 9v6"/>' };
  window.AlbaEsc = {
    rutas: function () { return [['escuela', 'Escuela', 'escuela']]; },
    iconos: ICONO,
    tiene: function (r) { return r === 'escuela'; },
    vista: function () { return vista(); },
    despues: function () { suscribir(); if (E.cargado) revisarEnlace(); },
    _E: E
  };
})();
