# Acceso a la base de datos para la aplicación web de administración

> Fecha: 2026-12-03 · Script: [`backend/crear_acceso_admin_web.js`](../backend/crear_acceso_admin_web.js)
> Las credenciales **no** están en el repositorio: el script las guarda en `AbejaNet_Backups/acceso_bd_admin_web_<fecha>.txt`.

## Qué se creó

Un usuario de PostgreSQL propio, `abejanet_admin_web`, para el administrador de la aplicación web (el dueño del apiario):
trabaja con **la base de datos y nada más** (ni el servidor, ni las claves de Render, ni la cuenta de Render).

| Puede | No puede |
|---|---|
| **Leer, crear, modificar y borrar filas en todas las tablas y columnas**: colmenas, apiarios, sensores, asignaciones de usuarios a apiarios (`usuarios_apiarios`), lecturas, alertas, bitácora, usuarios y roles | **Cambiar la estructura**: `CREATE`, `ALTER`, `DROP` de tablas, vistas, funciones, esquemas o extensiones; `TRUNCATE` |
| Administrar usuarios: crear administradores, cambiar contraseñas y 2FA, activar/desactivar (la web inicia sesión contra `usuarios`) | **Borrar la base de datos**, renombrarla o crear otras |
| Usar los ids autonuméricos (secuencias), también en tablas futuras | Crear usuarios de PostgreSQL, ser superusuario, volverse dueño (`SET ROLE`) ni cambiar la contraseña del dueño |
| | Leer archivos del servidor, ejecutar comandos (`COPY … PROGRAM`), cerrar conexiones de otros, cambiar la configuración del servidor |
| | Reenviar sus permisos a otros (no tiene `GRANT OPTION`) |

Límites: 5 conexiones simultáneas, 30 s por consulta por defecto (él puede cambiarlo en su sesión: es una protección contra
errores, no un límite duro), SSL obligatorio.

### Detalles que conviene saber

- **Puede borrar datos**, incluso todas las filas de una tabla (`DELETE FROM lecturas_ambientales;`). Es lo que implica
  administrar. Lo que no puede es destruir la base ni las tablas. Hay respaldos (ver abajo).
- Ve las contraseñas como **hash (bcrypt)** y los tokens de los usuarios: debe compararlas con bcrypt y nunca guardarlas ni
  mostrarlas.
- Si su aplicación ejecuta migraciones al arrancar (`ALTER TABLE … IF NOT EXISTS`) fallarán aunque la columna exista:
  deben desactivarse. La estructura ya es la versión 7 (`abeja_net_v7_postgres.sql`); un cambio lo hace el dueño de la base.
- Borrar una colmena borra en cascada lo que depende de ella; borrar un apiario borra sus colmenas.
- **RLS (seguridad por filas):** hoy no se usa en ninguna tabla. El usuario **no** puede omitirla (`BYPASSRLS` apagado) ni
  desactivarla (no es dueño): si más adelante se activa, también le aplica.

## Cómo se comprobó (2026-12-03)

El script se conecta **como el usuario nuevo** y prueba, con 2 tipos de comprobación:

1. **Lo que SÍ puede** (7 pruebas, dentro de una transacción que siempre se revierte, sin dejar datos): leer todas las tablas
   y `SELECT *` de usuarios con contraseña y 2FA; crear y borrar un apiario con su colmena; asignar y quitar un apiario a un
   usuario; crear un sensor, asignarlo y cambiarle el estado; crear un administrador con contraseña y 2FA, desactivarlo y borrarlo.
2. **Lo que NO puede** (26 pruebas): cada una debe fallar **específicamente con "permiso denegado" (código 42501)**, no con
   otro error. Incluye `DROP DATABASE`, `DROP SCHEMA public CASCADE`, `DROP TABLE usuarios CASCADE`, `TRUNCATE … CASCADE`,
   `SET ROLE postgres`, leer `pg_authid`, `pg_read_file`, `COPY … PROGRAM`, `pg_terminate_backend`, `ALTER SYSTEM`…
3. **Atributos del usuario en el catálogo**: no superusuario, sin `CREATEDB`/`CREATEROLE`/`REPLICATION`/`BYPASSRLS`, sin
   membresías en otros roles, solo `USAGE` en el esquema `public`, solo `CONNECT` en la base, `SELECT/INSERT/UPDATE/DELETE`
   en las 9 tablas y **ningún** `TRUNCATE`, `REFERENCES`, `TRIGGER` ni `GRANT OPTION`.

Resultado: **todo correcto**, y la base quedó idéntica (4 colmenas, 5 usuarios, 5765 lecturas, 9 tablas).
Una nota de PostgreSQL: por defecto cualquier usuario puede *conectarse* a la base `postgres` del mismo servidor (sin permisos
sobre sus datos); es un comportamiento del servidor que Render administra.

## Operación

```bash
# Desde backend/, con el .env del dueño de la base
node --env-file=.env crear_acceso_admin_web.js crear    # crea el usuario o CAMBIA su contraseña; reaplica permisos y verifica todo
node --env-file=.env crear_acceso_admin_web.js auditar  # vuelve a comprobar que NO se pasa de lo permitido (no escribe nada)
node --env-file=.env crear_acceso_admin_web.js revocar  # le quita todo y elimina el usuario
```

Si la contraseña se filtra: volver a ejecutar `crear` (genera una nueva) o `revocar`.

## Límites

- La base gratuita de Render **expira el 2026-12-20**: ese día el acceso deja de funcionar (hay que migrar con
  `docs/RESTAURAR_BD_RENDER_FREE.md` y volver a ejecutar `crear` en la base nueva).
- Antes de entregar el acceso se sacó un respaldo completo: `AbejaNet_Backups/bd_2026-12-03_antes-de-entregar-acceso-admin-web/`
  (`abejanet_completo.sql`). Para uno nuevo: `node --env-file=.env respaldar_bd.js`.
- La contraseña del dueño de la base (la del servidor) **no** se comparte nunca; este usuario es el único acceso que se entrega.
