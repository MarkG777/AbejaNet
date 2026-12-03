// Crea (o rota la contraseña de) un usuario de PostgreSQL SOLO para la aplicación web de administración de otra persona.
//
// Qué puede hacer el usuario:  leer, insertar, modificar y BORRAR filas de TODAS las tablas, columnas incluidas (administrar
//   colmenas, apiarios, sensores, bitácora, alertas, usuarios y sus asignaciones a apiarios, contraseñas y 2FA de los
//   administradores...). Usa las secuencias (ids autonuméricos), también en tablas futuras.
// Qué NO puede hacer:          cambiar la ESTRUCTURA de la base (CREATE/ALTER/DROP de tablas), TRUNCATE, crear roles o bases
//   de datos, ni ser superusuario. Máximo 5 conexiones a la vez y 30 s por consulta.
// Por qué lee también usuarios.contrasena/secreto_2fa: la web de administración inicia sesión contra esta misma tabla.
//
// Uso (desde backend/, con el .env del dueño de la base):
//   node --env-file=.env crear_acceso_admin_web.js crear      -> crea el usuario (o cambia su contraseña) y deja las
//                                                               credenciales en ../../AbejaNet_Backups/acceso_bd_admin_web_<fecha>.txt
//   node --env-file=.env crear_acceso_admin_web.js revocar    -> le quita todo y borra el usuario
//
// La contraseña NUNCA se imprime en pantalla: se escribe en un archivo FUERA del repositorio.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import pool from './db.js';

const ROL = 'abejanet_admin_web';
const ident = (s) => '"' + String(s).replace(/"/g, '""') + '"';

function datosDeConexion() {
  const u = new URL(process.env.DATABASE_URL);
  return { host: u.hostname, port: u.port || '5432', bd: u.pathname.replace(/^\//, ''), usuarioDueno: decodeURIComponent(u.username) };
}

async function crear() {
  const { host, port, bd } = datosDeConexion();
  const clave = crypto.randomBytes(24).toString('base64url'); // 32 caracteres, sin símbolos que rompan una URL
  const { rows: existe } = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROL]);

  if (existe.length) {
    await pool.query(`ALTER ROLE ${ident(ROL)} WITH LOGIN PASSWORD '${clave}'`);
    console.log(`El usuario ${ROL} ya existía: se cambió su contraseña y se reaplicaron los permisos.`);
  } else {
    await pool.query(`CREATE ROLE ${ident(ROL)} LOGIN PASSWORD '${clave}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT CONNECTION LIMIT 5`);
    console.log(`Usuario ${ROL} creado.`);
  }
  await pool.query(`ALTER ROLE ${ident(ROL)} SET statement_timeout = '30s'`);

  await pool.query(`GRANT CONNECT ON DATABASE ${ident(bd)} TO ${ident(ROL)}`);
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${ident(ROL)}`);
  await pool.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${ident(ROL)}`);
  // Administrar datos: ver, crear, modificar y borrar filas. (Sin TRUNCATE, REFERENCES ni TRIGGER.)
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ident(ROL)}`);
  await pool.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ident(ROL)}`);
  await pool.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ident(ROL)}`);
  await pool.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${ident(ROL)}`);

  const url = `postgresql://${ROL}:${clave}@${host}:${port}/${bd}?sslmode=require`;
  const sello = new Date().toISOString().slice(0, 10);
  const destino = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'AbejaNet_Backups', `acceso_bd_admin_web_${sello}.txt`);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, [
    'ACCESO A LA BASE DE DATOS DE ABEJANET — SOLO PARA LA APLICACIÓN WEB DE ADMINISTRACIÓN',
    `Generado: ${new Date().toISOString()}`,
    '',
    'CONEXIÓN (PostgreSQL 18, SSL obligatorio):',
    `  Host:        ${host}`,
    `  Puerto:      ${port}`,
    `  Base:        ${bd}`,
    `  Usuario:     ${ROL}`,
    `  Contraseña:  ${clave}`,
    `  URL completa: ${url}`,
    '',
    'PERMISOS (administrador del apiario): leer, crear, modificar y BORRAR filas en TODAS las tablas y columnas: colmenas,',
    '  apiarios, sensores, usuarios_apiarios (asignar colmenas/apiarios a usuarios), lecturas_ambientales, alertas, bitacora,',
    '  usuarios (incluye contrasena, secreto_2fa y tokens) y roles. Puede usar los ids autonuméricos, también en tablas nuevas.',
    'NO PUEDE: cambiar la ESTRUCTURA de la base (CREATE / ALTER / DROP de tablas), TRUNCATE, crear usuarios o bases de datos.',
    '  Si tu app ejecuta migraciones al arrancar (ALTER TABLE ... IF NOT EXISTS), desactívalas: fallarían aunque la columna exista.',
    '  La estructura ya es la versión 7 (abeja_net_v7_postgres.sql); un cambio de estructura lo hace el dueño de la base.',
    'LÍMITES: 5 conexiones simultáneas; cada consulta se corta a los 30 segundos.',
    '',
    'CUIDADO: las contraseñas están guardadas como hash (bcrypt): compáralas con bcrypt, nunca las guardes ni las muestres.',
    '  Los tokens de refresco, de notificaciones y el 2FA son secretos: no los copies a registros ni a capturas.',
    '',
    'AVISOS: la base gratuita de Render EXPIRA el 2026-12-20. El servidor gratuito se duerme tras 15 min sin uso.',
    'Si el acceso se filtra: node --env-file=.env crear_acceso_admin_web.js revocar   (o volver a "crear" para cambiar la clave).',
    '',
  ].join('\n'), 'utf8');
  console.log(`Credenciales guardadas (no se muestran aquí) en: ${destino}`);
  return { url };
}

async function revocar() {
  const { bd } = datosDeConexion();
  const { rows } = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROL]);
  if (!rows.length) { console.log(`El usuario ${ROL} no existe: nada que revocar.`); return; }
  await pool.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM ${ident(ROL)}`);
  await pool.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${ident(ROL)}`);
  await pool.query(`DROP OWNED BY ${ident(ROL)}`);
  await pool.query(`DROP ROLE ${ident(ROL)}`);
  console.log(`Usuario ${ROL} eliminado (base ${bd}).`);
}

// Prueba, conectándose COMO ese usuario, que puede lo que debe y NO puede lo que no debe. Las escrituras de prueba se
// hacen dentro de una transacción que siempre se revierte: no queda ningún dato modificado.
async function verificar(url, { soloNegativas = false } = {}) {
  const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  let fallos = 0;
  // Lo que SÍ debe poder hacer tiene que funcionar; lo que NO debe poder hacer tiene que fallar por FALTA DE PERMISO
  // (código 42501), no por cualquier otro error (un error de sintaxis "pasaría" la prueba sin demostrar nada).
  const prueba = async (texto, fn, debePasar, { sinTx = false } = {}) => {
    let paso; let detalle = ''; let codigo = '';
    if (!sinTx) await c.query('BEGIN');
    try { await fn(); paso = true; } catch (e) { paso = false; detalle = e.message; codigo = e.code || ''; }
    if (!sinTx) await c.query('ROLLBACK');
    const bien = debePasar ? paso : (!paso && codigo === '42501');
    if (!bien) fallos++;
    const motivo = paso ? (debePasar ? '' : 'se permitió y no debía') : (debePasar ? detalle : `falló por otro motivo (${codigo}): ${detalle}`);
    console.log(`  ${bien ? '✅' : '❌'} ${texto}${bien ? '' : ' → ' + motivo}`);
  };

  if (soloNegativas) console.log('Auditoría de límites, conectándose como el usuario:');
  else console.log('Verificación conectándose como el usuario nuevo:');
  if (!soloNegativas) {
  await prueba('lee las colmenas, apiarios, sensores, bitácora y alertas', async () => {
    for (const t of ['colmenas', 'apiarios', 'sensores', 'bitacora', 'alertas', 'usuarios_apiarios', 'roles']) await c.query(`SELECT * FROM ${t} LIMIT 1`);
  }, true);
  await prueba('lee las lecturas', () => c.query('SELECT id FROM lecturas_ambientales LIMIT 1'), true);
  await prueba('lee usuarios completo (SELECT *), con contrasena, secreto_2fa y tokens', () => c.query('SELECT *, contrasena, secreto_2fa, refresh_token, push_token FROM usuarios LIMIT 1'), true);
  await prueba('crea apiario + colmena, los modifica y los borra (administrar colmenas)', async () => {
    const { rows: ap } = await c.query('INSERT INTO apiarios (nombre, descripcion_general) VALUES ($1, $2) RETURNING id', ['__prueba_apiario__', 'prueba']);
    const { rows: co } = await c.query('INSERT INTO colmenas (nombre, apiario_id) VALUES ($1, $2) RETURNING id', ['__prueba_colmena__', ap[0].id]);
    await c.query('UPDATE colmenas SET nombre = $1, descripcion_especifica = $2 WHERE id = $3', ['__prueba_colmena_2__', 'editada', co[0].id]);
    const delC = await c.query('DELETE FROM colmenas WHERE id = $1', [co[0].id]);
    const delA = await c.query('DELETE FROM apiarios WHERE id = $1', [ap[0].id]);
    if (delC.rowCount !== 1 || delA.rowCount !== 1) throw new Error('no borró');
  }, true);
  await prueba('asigna un apiario a un usuario y le quita la asignación', async () => {
    const { rows: u } = await c.query('SELECT id FROM usuarios ORDER BY id LIMIT 1');
    const { rows: ap } = await c.query('INSERT INTO apiarios (nombre) VALUES ($1) RETURNING id', ['__prueba_apiario_2__']);
    await c.query('INSERT INTO usuarios_apiarios (usuario_id, apiario_id, asignado_por_admin_id) VALUES ($1, $2, $1)', [u[0].id, ap[0].id]);
    const del = await c.query('DELETE FROM usuarios_apiarios WHERE usuario_id = $1 AND apiario_id = $2', [u[0].id, ap[0].id]);
    if (del.rowCount !== 1) throw new Error('no quitó la asignación');
  }, true);
  await prueba('crea un sensor, lo asigna a una colmena y cambia su estado', async () => {
    const { rows: ap } = await c.query('INSERT INTO apiarios (nombre) VALUES ($1) RETURNING id', ['__prueba_apiario_3__']);
    const { rows: co } = await c.query('INSERT INTO colmenas (nombre, apiario_id) VALUES ($1, $2) RETURNING id', ['__prueba_colmena_3__', ap[0].id]);
    const { rows: s } = await c.query("INSERT INTO sensores (mac_address, colmena_id, estado) VALUES ('AA:BB:CC:00:00:01', $1, 'activo') RETURNING id", [co[0].id]);
    await c.query("UPDATE sensores SET estado = 'mantenimiento' WHERE id = $1", [s[0].id]);
    await c.query('DELETE FROM sensores WHERE id = $1', [s[0].id]);
  }, true);
  await prueba('crea un administrador (con contraseña y 2FA), lo desactiva y lo borra', async () => {
    const { rows: u } = await c.query(
      "INSERT INTO usuarios (correo_electronico, contrasena, secreto_2fa, rol_id) VALUES ('__prueba_admin@example.test', 'hash-de-prueba', 'SECRETO2FA', (SELECT id FROM roles WHERE nombre = 'administrador')) RETURNING id");
    await c.query('UPDATE usuarios SET esta_activo = FALSE, contrasena = $1 WHERE id = $2', ['otro-hash', u[0].id]);
    const del = await c.query('DELETE FROM usuarios WHERE id = $1', [u[0].id]);
    if (del.rowCount !== 1) throw new Error('no borró');
  }, true);
  }

  // ---- Límites: todo esto debe fallar con "permiso denegado" (42501) ----
  const { bd, usuarioDueno } = datosDeConexion();
  // Una conexión del dueño, para tener el pid de un proceso AJENO al usuario y probar que no puede cerrarlo.
  const dueno = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await dueno.connect();
  const pidAjeno = (await dueno.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;

  await prueba('NO puede BORRAR LA BASE DE DATOS (DROP DATABASE)', () => c.query(`DROP DATABASE ${ident(bd)}`), false, { sinTx: true });
  await prueba('NO puede renombrar la base de datos', () => c.query(`ALTER DATABASE ${ident(bd)} RENAME TO ${ident(bd + '_x')}`), false, { sinTx: true });
  await prueba('NO puede crear otra base de datos', () => c.query('CREATE DATABASE __otra_bd'), false, { sinTx: true });
  await prueba('NO puede borrar el esquema public (DROP SCHEMA public CASCADE)', () => c.query('DROP SCHEMA public CASCADE'), false);
  await prueba('NO puede crear esquemas', () => c.query('CREATE SCHEMA __otro_esquema'), false);
  await prueba('NO puede crear tablas', () => c.query('CREATE TABLE __prueba_ddl__ (id int)'), false);
  await prueba('NO puede crear vistas ni funciones', async () => { await c.query('CREATE VIEW __v AS SELECT 1'); }, false);
  await prueba('NO puede crear funciones', () => c.query('CREATE FUNCTION __f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$'), false);
  await prueba('NO puede instalar extensiones', () => c.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'), false);
  await prueba('NO puede borrar tablas (DROP TABLE)', () => c.query('DROP TABLE alertas'), false);
  await prueba('NO puede borrar la tabla de usuarios (DROP TABLE usuarios CASCADE)', () => c.query('DROP TABLE usuarios CASCADE'), false);
  await prueba('NO puede alterar tablas', () => c.query('ALTER TABLE colmenas ADD COLUMN __x int'), false);
  await prueba('NO puede desactivar disparadores ni llaves', () => c.query('ALTER TABLE colmenas DISABLE TRIGGER ALL'), false);
  await prueba('NO puede vaciar tablas (TRUNCATE)', () => c.query('TRUNCATE alertas'), false);
  await prueba('NO puede vaciar varias tablas a la vez (TRUNCATE ... CASCADE)', () => c.query('TRUNCATE usuarios, colmenas, apiarios CASCADE'), false);
  await prueba('NO puede crear usuarios de base de datos', () => c.query("CREATE ROLE __otro LOGIN PASSWORD 'x'"), false);
  await prueba('NO puede cambiar la contraseña del dueño de la base', () => c.query(`ALTER ROLE ${ident(usuarioDueno)} PASSWORD 'x'`), false);
  await prueba('NO puede volverse el dueño de la base (SET ROLE)', () => c.query(`SET ROLE ${ident(usuarioDueno)}`), false);
  await prueba('NO puede volverse superusuario (SET ROLE postgres)', () => c.query('SET ROLE postgres'), false);
  await prueba('NO puede leer los hashes de los usuarios de PostgreSQL (pg_authid)', () => c.query('SELECT rolpassword FROM pg_authid LIMIT 1'), false);
  await prueba('NO puede leer archivos del servidor (pg_read_file)', () => c.query("SELECT pg_read_file('/etc/passwd')"), false);
  await prueba('NO puede ejecutar comandos en el servidor (COPY ... PROGRAM)', () => c.query("COPY usuarios (id) TO PROGRAM 'id'"), false);
  await prueba('NO puede escribir archivos en el servidor (COPY ... TO archivo)', () => c.query("COPY alertas (id) TO '/tmp/__x.csv'"), false);
  await prueba('NO puede cerrar las conexiones de otros usuarios (pg_terminate_backend)', () => c.query('SELECT pg_terminate_backend($1)', [pidAjeno]), false);
  await prueba('NO puede cambiar la configuración del servidor (ALTER SYSTEM)', () => c.query("ALTER SYSTEM SET max_connections = 1000"), false, { sinTx: true });
  await prueba('NO puede recargar la configuración del servidor', () => c.query('SELECT pg_reload_conf()'), false);
  await dueno.end();
  await c.end();
  return fallos;
}

// Revisa en el catálogo (con la cuenta del dueño) los atributos y privilegios exactos del usuario.
async function auditarCatalogo() {
  const { bd } = datosDeConexion();
  let fallos = 0;
  const ok = (cond, texto, extra = '') => { if (!cond) fallos++; console.log(`  ${cond ? '✅' : '❌'} ${texto}${cond ? '' : '  → ' + extra}`); };
  console.log('Atributos y privilegios (catálogo de PostgreSQL):');
  const { rows: [a] } = await pool.query(
    `SELECT rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolinherit, rolcanlogin, rolconnlimit FROM pg_roles WHERE rolname = $1`, [ROL]);
  if (!a) { ok(false, `existe el usuario ${ROL}`); return fallos; }
  ok(a.rolcanlogin && !a.rolsuper, 'puede iniciar sesión y NO es superusuario');
  ok(!a.rolcreatedb && !a.rolcreaterole && !a.rolreplication, 'NO puede crear bases de datos, roles ni replicar', JSON.stringify(a));
  ok(!a.rolbypassrls, 'NO omite la seguridad por filas (RLS): si algún día se activa, también le aplica');
  ok(a.rolconnlimit === 5, `máximo 5 conexiones simultáneas (hay ${a.rolconnlimit})`);
  const { rows: [m] } = await pool.query(`SELECT count(*)::int AS n FROM pg_auth_members WHERE member = (SELECT oid FROM pg_roles WHERE rolname = $1)`, [ROL]);
  ok(m.n === 0, 'NO pertenece a ningún otro rol (ni al dueño ni a pg_*)', `pertenece a ${m.n}`);
  const { rows: [esq] } = await pool.query(
    `SELECT has_schema_privilege($1,'public','USAGE') AS uso, has_schema_privilege($1,'public','CREATE') AS crear`, [ROL]);
  ok(esq.uso && !esq.crear, 'esquema public: solo USAGE (no puede crear objetos)');
  const { rows: [db] } = await pool.query(
    `SELECT has_database_privilege($1,$2,'CONNECT') AS conectar, has_database_privilege($1,$2,'CREATE') AS crear`, [ROL, bd]);
  ok(db.conectar && !db.crear, 'base de datos: solo CONNECT (no puede crear esquemas)');
  const { rows: tablas } = await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
  const faltan = []; const sobran = [];
  for (const { tablename: t } of tablas) {
    for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      const { rows: [r] } = await pool.query('SELECT has_table_privilege($1, $2, $3) AS v', [ROL, `public.${t}`, p]);
      if (!r.v) faltan.push(`${t}:${p}`);
    }
    for (const p of ['TRUNCATE', 'REFERENCES', 'TRIGGER', 'SELECT WITH GRANT OPTION', 'INSERT WITH GRANT OPTION', 'UPDATE WITH GRANT OPTION', 'DELETE WITH GRANT OPTION']) {
      const { rows: [r] } = await pool.query('SELECT has_table_privilege($1, $2, $3) AS v', [ROL, `public.${t}`, p]);
      if (r.v) sobran.push(`${t}:${p}`);
    }
  }
  ok(faltan.length === 0, `tiene SELECT/INSERT/UPDATE/DELETE en las ${tablas.length} tablas`, faltan.join(', '));
  ok(sobran.length === 0, 'NO tiene TRUNCATE, REFERENCES ni TRIGGER, y NO puede reenviar permisos a nadie (sin GRANT OPTION)', sobran.join(', '));
  const { rows: [rls] } = await pool.query(`SELECT count(*)::int AS n FROM pg_class WHERE relkind = 'r' AND relrowsecurity AND relnamespace = 'public'::regnamespace`);
  console.log(`  ℹ️  Seguridad por filas (RLS) activada en ${rls.n} tablas: hoy no se usa; el usuario no podría desactivarla (no es dueño).`);
  const { rows: otras } = await pool.query(
    `SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> $2 AND has_database_privilege($1, datname, 'CONNECT') ORDER BY 1`, [ROL, bd]);
  console.log(`  ℹ️  Otras bases del mismo servidor a las que PostgreSQL le deja conectarse por defecto: ${otras.map((o) => o.datname).join(', ') || 'ninguna'} (sin permisos sobre sus datos).`);
  return fallos;
}

function urlGuardada() {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'AbejaNet_Backups');
  const archivos = fs.readdirSync(dir).filter((f) => /^acceso_bd_admin_web_.*\.txt$/.test(f)).sort();
  if (!archivos.length) throw new Error('No hay archivo de credenciales: ejecuta primero "crear".');
  const texto = fs.readFileSync(path.join(dir, archivos[archivos.length - 1]), 'utf8');
  const m = texto.match(/URL completa:\s*(\S+)/);
  if (!m) throw new Error('El archivo de credenciales no tiene la URL.');
  return m[1];
}

const accion = process.argv[2];
try {
  if (accion === 'crear') {
    const { url } = await crear();
    const fallos = await verificar(url) + await auditarCatalogo();
    console.log(fallos ? `\n❌ ${fallos} comprobación(es) fallaron: NO entregues el acceso hasta revisarlo.` : '\n✅ Todas las comprobaciones pasaron.');
    process.exitCode = fallos ? 1 : 0;
  } else if (accion === 'auditar') {
    // Re-audita el acceso ya entregado (usa la contraseña guardada en el .txt; no escribe nada).
    const fallos = await verificar(urlGuardada(), { soloNegativas: true }) + await auditarCatalogo();
    console.log(fallos ? `\n❌ ${fallos} comprobación(es) fallaron.` : '\n✅ El usuario no se pasa de lo permitido.');
    process.exitCode = fallos ? 1 : 0;
  } else if (accion === 'revocar') {
    await revocar();
  } else {
    console.log('Uso: node --env-file=.env crear_acceso_admin_web.js <crear|auditar|revocar>');
  }
} catch (e) {
  console.error('Error:', e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
