// Crea (o rota la contraseña de) un usuario de PostgreSQL SOLO para la aplicación web de administración de otra persona.
//
// Qué puede hacer el usuario:  leer, insertar, modificar y BORRAR filas de todas las tablas (administrar colmenas, apiarios,
//   sensores, bitácora, alertas, asignaciones de usuarios...). Usa las secuencias (ids autonuméricos).
// Qué NO puede hacer:          crear/borrar/alterar tablas (DROP, ALTER, CREATE), TRUNCATE, crear roles o bases de datos,
//   ser superusuario, ni leer las columnas secretas de usuarios (contrasena, refresh_token, push_token, secreto_2fa,
//   codigo_verificacion*). Máximo 5 conexiones a la vez y 30 s por consulta.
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
const COLUMNAS_SECRETAS = ['contrasena', 'refresh_token', 'push_token', 'secreto_2fa', 'codigo_verificacion',
  'codigo_verificacion_expira', 'codigo_verificacion_intentos'];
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

  // usuarios: puede ver todo MENOS las columnas secretas (hashes y tokens). Puede escribirlas (p. ej. crear un administrador).
  const { rows: cols } = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='usuarios' ORDER BY ordinal_position`);
  const visibles = cols.map((c) => c.column_name).filter((c) => !COLUMNAS_SECRETAS.includes(c));
  await pool.query(`REVOKE SELECT ON usuarios FROM ${ident(ROL)}`);
  await pool.query(`GRANT SELECT (${visibles.map(ident).join(', ')}) ON usuarios TO ${ident(ROL)}`);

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
    'PERMISOS: leer, crear, modificar y borrar filas en todas las tablas (colmenas, apiarios, sensores, usuarios_apiarios,',
    '  lecturas_ambientales, alertas, bitacora, usuarios, roles). Puede usar los ids autonuméricos.',
    'NO PUEDE: crear, alterar o borrar tablas, TRUNCATE, crear usuarios de base de datos, ni leer las columnas secretas de',
    `  la tabla usuarios (${COLUMNAS_SECRETAS.join(', ')}).`,
    'LÍMITES: 5 conexiones simultáneas; cada consulta se corta a los 30 segundos.',
    '',
    'USO: en las consultas a la tabla usuarios escribe las columnas (SELECT id, nombre, correo_electronico, rol_id ...);',
    '  "SELECT * FROM usuarios" falla a propósito porque incluiría las columnas secretas.',
    'AUTENTICACIÓN: la contraseña de los usuarios no se puede leer. Para iniciar sesión usa la API del servidor',
    '  (POST https://abejanet-backend.onrender.com/api/login) o tu propia tabla de administradores.',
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
async function verificar(url) {
  const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();
  let fallos = 0;
  const prueba = async (texto, fn, debePasar) => {
    let paso; let detalle = '';
    await c.query('BEGIN');
    try { await fn(); paso = true; } catch (e) { paso = false; detalle = e.message; }
    await c.query('ROLLBACK');
    const bien = paso === debePasar;
    if (!bien) fallos++;
    console.log(`  ${bien ? '✅' : '❌'} ${texto}${bien ? '' : ' → ' + (paso ? 'se permitió y no debía' : detalle)}`);
  };

  console.log('Verificación conectándose como el usuario nuevo:');
  await prueba('lee las colmenas', () => c.query('SELECT id, nombre FROM colmenas LIMIT 1'), true);
  await prueba('lee usuarios (columnas permitidas)', () => c.query('SELECT id, correo_electronico, rol_id FROM usuarios LIMIT 1'), true);
  await prueba('NO puede leer usuarios.contrasena', () => c.query('SELECT contrasena FROM usuarios LIMIT 1'), false);
  await prueba('NO puede leer usuarios.refresh_token', () => c.query('SELECT refresh_token FROM usuarios LIMIT 1'), false);
  await prueba('NO puede leer usuarios.push_token', () => c.query('SELECT push_token FROM usuarios LIMIT 1'), false);
  await prueba('NO puede hacer SELECT * de usuarios', () => c.query('SELECT * FROM usuarios LIMIT 1'), false);
  await prueba('lee las lecturas', () => c.query('SELECT id FROM lecturas_ambientales LIMIT 1'), true);
  await prueba('crea una colmena y la borra (administrar colmenas)', async () => {
    const { rows: ap } = await c.query('SELECT id FROM apiarios LIMIT 1');
    const { rows: nueva } = await c.query('INSERT INTO colmenas (nombre, apiario_id) VALUES ($1, $2) RETURNING id', ['__prueba_permisos__', ap[0].id]);
    await c.query('UPDATE colmenas SET nombre = $1 WHERE id = $2', ['__prueba_permisos_2__', nueva[0].id]);
    const del = await c.query('DELETE FROM colmenas WHERE id = $1', [nueva[0].id]);
    if (del.rowCount !== 1) throw new Error('no borró');
  }, true);
  await prueba('NO puede crear tablas', () => c.query('CREATE TABLE __prueba_ddl__ (id int)'), false);
  await prueba('NO puede borrar tablas (DROP)', () => c.query('DROP TABLE alertas'), false);
  await prueba('NO puede alterar tablas', () => c.query('ALTER TABLE colmenas ADD COLUMN __x int'), false);
  await prueba('NO puede vaciar tablas (TRUNCATE)', () => c.query('TRUNCATE alertas'), false);
  await prueba('NO puede crear usuarios de base de datos', () => c.query("CREATE ROLE __otro LOGIN PASSWORD 'x'"), false);
  await c.end();
  return fallos;
}

const accion = process.argv[2];
try {
  if (accion === 'crear') {
    const { url } = await crear();
    const fallos = await verificar(url);
    console.log(fallos ? `\n❌ ${fallos} comprobación(es) fallaron: NO entregues el acceso hasta revisarlo.` : '\n✅ Todas las comprobaciones pasaron.');
    process.exitCode = fallos ? 1 : 0;
  } else if (accion === 'revocar') {
    await revocar();
  } else {
    console.log('Uso: node --env-file=.env crear_acceso_admin_web.js <crear|revocar>');
  }
} catch (e) {
  console.error('Error:', e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
