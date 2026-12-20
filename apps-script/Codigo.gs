/**
 * Padelurdas · puente entre la app del móvil y tu hoja de Google.
 * Lee y escribe en «Partidos», «Ajustes» y «Faltas». No toca tus fórmulas.
 * Versión rápida: lecturas con caché y escrituras que no vuelven a leer toda la hoja.
 */
const CLAVE = '';                  // opcional: pon una palabra y la misma en config.js (KEY)
const PRIMERA = 6, ULTIMA = 305;   // filas de «Partidos»
const CACHE_S = 300;               // segundos que se guarda la lectura (se borra al escribir)

function doGet(e) {
  return responder_(() => { comprobar_(e.parameter.key); return datos_(e.parameter.fresh === '1'); });
}
function doPost(e) {
  return responder_(() => {
    const raw = e && e.postData && e.postData.contents;
    if (!raw || raw.length > 8192) throw new Error('Solicitud vacía o demasiado grande');
    const b = JSON.parse(raw);
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('Solicitud no válida');
    comprobar_(b.key);
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      let r;
      if (b.action === 'add')         r = anadir_(b);
      else if (b.action === 'delete') r = borrar_(b);
      else if (b.action === 'fadd')   r = falta_nueva_(b);
      else if (b.action === 'fdel')   r = falta_borrar_(b);
      else if (b.action === 'fpay')   r = falta_pago_(b);
      else throw new Error('Acción desconocida');
      CacheService.getScriptCache().remove('datos');
      return r;
    } finally { lock.releaseLock(); }
  });
}
function responder_(fn) {
  let out;
  try { out = fn(); } catch (err) { out = { error: String(err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function comprobar_(k) { if (CLAVE && k !== CLAVE) throw new Error('Clave incorrecta'); }
// La app conserva el acceso sin inicio de sesión. Una CLAVE vacía NO autentica usuarios:
// estas comprobaciones protegen la integridad de los datos, no restringen quién llega al endpoint.
function exigirId_(id) {
  if (typeof id !== 'string' || !/^[a-z0-9_-]{12,80}$/i.test(id)) throw new Error('Identificador no válido');
  return id;
}
function fechaIso_(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), day = Number(m[3]);
  const d = new Date(y, mo - 1, day);
  return d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === day ? d : null;
}
function jugadoras_() {
  const sh = SpreadsheetApp.getActive().getSheetByName('Ajustes');
  if (!sh) throw new Error('No existe la hoja Ajustes');
  const players = sh.getRange('A3:A6').getValues().flat().map(v => String(v || '').trim()).filter(Boolean);
  if (players.length !== 4 || new Set(players).size !== 4) throw new Error('Ajustes debe contener exactamente cuatro jugadoras distintas');
  return players;
}
function exigirJugadora_(name, players) {
  if (typeof name !== 'string' || !players.includes(name)) throw new Error('Jugadora no autorizada en la configuración');
}
function idGuardado_(id) {
  const raw = PropertiesService.getScriptProperties().getProperty('op_' + id);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}
function guardarId_(id, row) {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('op_' + id, JSON.stringify({ row: row, at: Date.now() }));
  const all = props.getProperties();
  const ids = Object.keys(all).filter(k => k.indexOf('op_') === 0).map(k => {
    let at = 0; try { at = Number(JSON.parse(all[k]).at) || 0; } catch (e) {}
    return { key: k, at: at };
  }).sort((a, b) => a.at - b.at);
  ids.slice(0, Math.max(0, ids.length - 800)).forEach(x => props.deleteProperty(x.key));
}
function marcadorOk_(x, y) {
  x = Number(x); y = Number(y);
  return Number.isInteger(x) && Number.isInteger(y) && Math.max(x, y) === 6 && Math.min(x, y) >= 0 && Math.min(x, y) <= 5;
}

/* ---------- lectura (con caché) ---------- */
function datos_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) { const c = cache.get('datos'); if (c) return JSON.parse(c); }
  const out = construir_();
  try { cache.put('datos', JSON.stringify(out), CACHE_S); } catch (e) {}
  return out;
}

function construir_() {
  const ss = SpreadsheetApp.getActive(), tz = ss.getSpreadsheetTimeZone();
  const dias = {};
  const f = d => { const k = d.getTime(); return dias[k] || (dias[k] = Utilities.formatDate(d, tz, 'yyyy-MM-dd')); };

  const players = ss.getSheetByName('Ajustes').getRange('A3:A6').getValues().flat().filter(String);

  const vals = ss.getSheetByName('Partidos').getRange(PRIMERA, 1, ULTIMA - PRIMERA + 1, 7).getValues();
  const matches = []; let fecha = '';
  vals.forEach((r, i) => {
    if (r[0] instanceof Date) fecha = f(r[0]);
    if (!([r[1], r[2], r[3]].some(v => v !== '') || r[5] !== '' || r[6] !== '')) return;
    const ok = marcadorOk_(r[5], r[6]);
    matches.push({ row: PRIMERA + i, date: fecha, a: [r[1], r[2]], b: [r[3], r[4]],
      sa: r[5] === '' ? null : r[5], sb: r[6] === '' ? null : r[6], valid: ok, control: ok ? '' : 'Marcador no válido' });
  });

  const fv = faltas_(ss).getDataRange().getValues();
  const faultLog = [];
  for (let i = 1; i < fv.length; i++) {
    const r = fv[i]; if (r[1] === '') continue;
    faultLog.push({ id: String(r[3]), name: r[1],
      date: r[0] instanceof Date ? f(r[0]) : '',
      paid: r[2] instanceof Date ? f(r[2]) : (r[2] ? '1' : '') });
  }
  return { players, matches, faultLog, pts: { win: 2, tb: 1 }, sheetUrl: ss.getUrl() };
}

/* ---------- hoja «Faltas»: Fecha · Jugadora · Pagada el · Id ---------- */
function faltas_(ss) {
  ss = ss || SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Faltas');
  if (!sh) {
    sh = ss.insertSheet('Faltas');
    sh.getRange(1, 1, 1, 4).setValues([['Fecha', 'Jugadora', 'Pagada el', 'Id']]).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('dd/mm/yyyy'); sh.getRange('C:C').setNumberFormat('dd/mm/yyyy');
    sh.setFrozenRows(1);
    const cl = ss.getSheetByName('Clasificación');
    const colB = cl.getRange('B1:C60').getValues();
    const h = colB.findIndex(r => String(r[0]).trim().toUpperCase() === 'DOBLES FALTAS');
    const filas = [];
    if (h >= 0) for (let i = h + 1; i < colB.length && colB[i][0] !== ''; i++)
      for (let k = 0; k < (Number(colB[i][1]) || 0); k++) filas.push(['', colB[i][0], '', Utilities.getUuid()]);
    if (filas.length) sh.getRange(2, 1, filas.length, 4).setValues(filas);
    contadores_(ss);
    return sh;
  }
  // hojas creadas con versiones anteriores: añadir columnas e identificadores que falten
  if (sh.getRange(1, 3).getValue() === '') sh.getRange(1, 3).setValue('Pagada el').setFontWeight('bold');
  if (sh.getRange(1, 4).getValue() === '') sh.getRange(1, 4).setValue('Id').setFontWeight('bold');
  const n = sh.getLastRow() - 1;
  if (n > 0) {
    const rg = sh.getRange(2, 2, n, 3), v = rg.getValues();   // B:D
    let cambios = false;
    v.forEach(r => { if (r[0] !== '' && r[2] === '') { r[2] = Utilities.getUuid(); cambios = true; } });
    if (cambios) { sh.getRange(2, 4, n, 1).setValues(v.map(r => [r[2]])); contadores_(ss); }
  }
  return sh;
}
// «Clasificación» pasa a contar las dobles faltas sola, con una fórmula
function contadores_(ss) {
  try {
    const cl = ss.getSheetByName('Clasificación'), colB = cl.getRange('B1:C60').getValues();
    const h = colB.findIndex(r => String(r[0]).trim().toUpperCase() === 'DOBLES FALTAS');
    if (h >= 0) for (let i = h + 1; i < colB.length && colB[i][0] !== ''; i++)
      cl.getRange(i + 1, 3).setFormula('=COUNTIF(Faltas!$B:$B,B' + (i + 1) + ')');
  } catch (e) {}
}
function filaFalta_(sh, fid) {
  const n = sh.getLastRow() - 1; if (n < 1) return null;
  const ids = sh.getRange(2, 4, n, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(fid)) return i + 2;
  return null;
}
function buscarFalta_(sh, fid) {
  const row = filaFalta_(sh, fid);
  if (!row) throw new Error('No existe esa doble falta (¿otra persona la ha borrado?)');
  return row;
}

function falta_nueva_(b) {
  exigirId_(b.fid);
  exigirJugadora_(b.name, jugadoras_());
  const d = fechaIso_(b.date);
  if (!d) throw new Error('Fecha no válida');
  const sh = faltas_();
  if (filaFalta_(sh, b.fid)) return { ok: true, duplicate: true };
  sh.appendRow([d, b.name, '', b.fid]);
  return { ok: true };
}
function falta_borrar_(b) {
  exigirId_(b.fid);
  const sh = faltas_(), row = filaFalta_(sh, b.fid);
  // Si el primer intento se guardó pero se perdió la respuesta, el reintento es inocuo.
  if (!row) return { ok: true, duplicate: true };
  sh.deleteRow(row);
  return { ok: true };
}
function falta_pago_(b) {
  exigirId_(b.fid);
  const sh = faltas_(), row = buscarFalta_(sh, b.fid), c = sh.getRange(row, 3);
  const d = b.paid ? fechaIso_(b.paid) : null;
  if (b.paid && !d) throw new Error('Fecha de pago no válida');
  if (d) c.setValue(d); else c.clearContent();
  return { ok: true };
}

/* ---------- partidos ---------- */
function anadir_(b) {
  exigirId_(b.id);
  if (!Array.isArray(b.a) || !Array.isArray(b.b) || b.a.length !== 2 || b.b.length !== 2) throw new Error('Las parejas no son válidas');
  const four = b.a.concat(b.b), players = jugadoras_(), sa = Number(b.sa), sb = Number(b.sb);
  if (new Set(four).size !== 4) throw new Error('Debe haber cuatro jugadoras distintas');
  four.forEach(name => exigirJugadora_(name, players));
  if (!marcadorOk_(sa, sb)) throw new Error('Marcador no válido');
  const d = fechaIso_(b.date); if (!d) throw new Error('Fecha no válida');

  const pa = SpreadsheetApp.getActive().getSheetByName('Partidos');
  const previous = idGuardado_(b.id);
  if (previous && Number.isInteger(Number(previous.row))) {
    const oldRow = Number(previous.row);
    if (oldRow >= PRIMERA && oldRow <= ULTIMA) {
      const old = pa.getRange(oldRow, 2, 1, 6).getValues()[0];
      const oldSig = old.join('|');
      const expected = [b.a[0], b.a[1], b.b[0], b.b[1], sa, sb].join('|');
      if (oldSig === expected) return { row: oldRow, duplicate: true };
    }
  }

  const col = pa.getRange(PRIMERA, 2, ULTIMA - PRIMERA + 1, 6).getValues();   // B:G
  let ultima = PRIMERA - 1;
  col.forEach((r, i) => { if ([r[0], r[1], r[2], r[4], r[5]].some(v => v !== '')) ultima = PRIMERA + i; });
  const row = ultima + 1;
  if (row > ULTIMA) throw new Error('La hoja está llena (300 sets)');

  const fx = pa.getRange(row, 5, 1, 4).getFormulas()[0];       // E..H
  pa.getRange(row, 1, 1, 4).setValues([[d, b.a[0], b.a[1], b.b[0]]]);
  if (!fx[0]) pa.getRange(row, 5).setValue(b.b[1]);            // si E ya tiene fórmula se respeta
  pa.getRange(row, 6, 1, 2).setValues([[sa, sb]]);
  if (!fx[3]) pa.getRange(ULTIMA, 8, 1, 6).copyTo(pa.getRange(row, 8, 1, 6));   // fila sin fórmulas: copiar

  guardarId_(b.id, row);
  return { row: row };
}

function borrar_(b) {
  const pa = SpreadsheetApp.getActive().getSheetByName('Partidos'), row = Number(b.row);
  if (!Number.isInteger(row) || row < PRIMERA || row > ULTIMA) throw new Error('Fila no válida');
  if (typeof b.sig !== 'string' || !b.sig || b.sig.length > 300) throw new Error('Falta la firma de seguridad del partido');
  const r = pa.getRange(row, 1, 2, 7).getValues(), x = r[0], actual = [x[1], x[2], x[3], x[4], x[5], x[6]].join('|');
  if (actual !== b.sig) {
    const alreadyCleared = [x[1], x[2], x[3], x[5], x[6]].every(v => v === '');
    if (alreadyCleared) return { ok: true, duplicate: true };
    throw new Error('Ese partido ha cambiado en el Excel. Actualiza y vuelve a intentarlo.');
  }
  if (x[0] !== '' && r[1][0] === '' && r[1][1] !== '') pa.getRange(row + 1, 1).setValue(x[0]);   // la fecha pasa a la siguiente fila
  const fe = pa.getRange(row, 5).getFormula();
  pa.getRange(row, 1, 1, 4).clearContent();
  pa.getRange(row, 6, 1, 2).clearContent();
  if (!fe) pa.getRange(row, 5).clearContent();
  return { ok: true };
}

/* ---------- opcional: tenerlo siempre listo (ejecútalo una vez a mano) ---------- */
function activarRapido() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'calentar_').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('calentar_').timeBased().everyMinutes(5).create();
  calentar_();
}
function calentar_() { datos_(true); }

/* ===== CLASIFICACIÓN NUEVA (reglas actuales) =====
   Crea (o rehace) una pestaña «Clasificación nueva» con fórmulas que cuentan
   los sets por juegos: ganar = 2 puntos, perder 6-5 = 1 punto, perder = 0.
   NO toca tu pestaña «Clasificación» antigua. Ejecuta una vez: crearClasificacionNueva */
function crearClasificacionNueva() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  faltas_(ss);                                   // asegura la hoja «Faltas»
  const aj = ss.getSheetByName('Ajustes');
  const nombres = aj.getRange('A3:A6').getValues().map(r => String(r[0]).trim());
  let sh = ss.getSheetByName('Clasificación nueva');
  if (sh) sh.clear(); else sh = ss.insertSheet('Clasificación nueva');
  const R = n => `Partidos!${n}$${PRIMERA}:${n}$${ULTIMA}`;
  const B = R('$B'), C = R('$C'), D = R('$D'), E = R('$E'), F = R('$F'), G = R('$G');
  sh.getRange('A1').setValue('CLASIFICACIÓN · reglas por juegos').setFontSize(16).setFontWeight('bold');
  sh.getRange('A2').setValue('Ganar el set = 2 pts · perder 6-5 = 1 pt · perder por más = 0 pts. Se calcula sola desde «Partidos».').setFontColor('#666666');
  // tabla de cálculo (sin ordenar) en H4:R8
  const cab = ['Jugadora', 'Puntos', 'Ganados', 'Perdidos', 'Sets', 'Juegos a favor', 'Juegos en contra', 'Dif. juegos', 'Dobles faltas', 'Pagadas', 'Pendientes'];
  sh.getRange('H4:R4').setValues([cab]).setFontWeight('bold');
  const filas = nombres.map((n, i) => {
    const r = 5 + i, p = `$H${r}`;
    const in1 = `((${B}=${p})+(${C}=${p}))`, in2 = `((${D}=${p})+(${E}=${p}))`;
    return [n,
      `=SUMPRODUCT(${in1}*((${F}>${G})*2+(${F}=5)*(${G}=6)))+SUMPRODUCT(${in2}*((${G}>${F})*2+(${G}=5)*(${F}=6)))`,
      `=SUMPRODUCT(${in1}*(${F}>${G}))+SUMPRODUCT(${in2}*(${G}>${F}))`,
      `=L${r}-J${r}`,
      `=SUMPRODUCT(${in1}*((${F}+${G})>0))+SUMPRODUCT(${in2}*((${F}+${G})>0))`,
      `=SUMPRODUCT(${in1}*${F})+SUMPRODUCT(${in2}*${G})`,
      `=SUMPRODUCT(${in1}*${G})+SUMPRODUCT(${in2}*${F})`,
      `=M${r}-N${r}`,
      `=COUNTIF(Faltas!$B:$B,${p})`,
      `=COUNTIFS(Faltas!$B:$B,${p},Faltas!$C:$C,"<>")`,
      `=P${r}-Q${r}`];
  });
  sh.getRange(5, 8, filas.length, 11).setFormulas(filas.map(f => ['="' + f[0] + '"'].concat(f.slice(1))));
  sh.getRange('H3').setValue('Datos de cálculo (no tocar)').setFontColor('#999999');
  sh.getRange('H3:R8').setFontColor('#999999');
  // tabla ordenada visible A4:I8 : puesto, jugadora, puntos, ganados, perdidos, sets, juegos, dif, dobles faltas
  sh.getRange('A4:G4').setValues([['Puesto', 'Jugadora', 'Puntos', 'Ganados', 'Perdidos', 'Sets', 'Dif. juegos']]).setFontWeight('bold').setBackground('#d9f74a');
  sh.getRange('B5').setFormula('=SORT({H5:H8,I5:I8,J5:J8,K5:K8,L5:L8,O5:O8},2,FALSE,3,FALSE,6,FALSE)');
  for (let i = 0; i < nombres.length; i++) sh.getRange(5 + i, 1).setValue(i + 1);
  sh.getRange('A11').setValue('DOBLES FALTAS (cervezas)').setFontWeight('bold');
  sh.getRange('A12:D12').setValues([['Jugadora', 'Dobles faltas', 'Pagadas', 'Pendientes']]).setFontWeight('bold').setBackground('#ffe0a3');
  sh.getRange('A13').setFormula('=SORT({H5:H8,P5:P8,Q5:Q8,R5:R8},2,FALSE)');
  sh.setColumnWidths(1, 7, 105); sh.setColumnWidth(2, 140);
  sh.getRange('H4:R4').setWrap(true);
  ss.setActiveSheet(sh);
  SpreadsheetApp.getUi && SpreadsheetApp.getActive().toast('Clasificación nueva lista', 'Padelurdas', 5);
}
