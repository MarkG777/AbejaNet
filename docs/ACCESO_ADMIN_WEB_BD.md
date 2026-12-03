# Acceso a la base de datos para la aplicación web de administración

> Fecha: 2026-12-03 · Script: [`backend/crear_acceso_admin_web.js`](../backend/crear_acceso_admin_web.js)
> Las credenciales **no** están en el repositorio: el script las guarda en `AbejaNet_Backups/acceso_bd_admin_web_<fecha>.txt`.

## Qué se creó

Un usuario de PostgreSQL propio, `abejanet_admin_web`, para que quien administra la aplicación web trabaje con **la base de
datos y nada más** (ni el servidor, ni las claves, ni la cuenta de Render).

| Puede | No puede |
|---|---|
| Leer, crear, modificar y **borrar filas** en todas las tablas: colmenas, apiarios, sensores, asignaciones de usuarios, lecturas, alertas, bitácora, usuarios, roles | Crear, alterar o borrar tablas (`CREATE`, `ALTER`, `DROP`) ni vaciarlas (`TRUNCATE`) |
| Usar los ids autonuméricos (secuencias), también en tablas futuras | Crear usuarios o bases de datos, ni ser superusuario |
| Escribir en `usuarios` (por ejemplo, crear un administrador) | **Leer** `usuarios.contrasena`, `refresh_token`, `push_token`, `secreto_2fa` y `codigo_verificacion*` |

Límites: 5 conexiones simultáneas, 30 s por consulta, SSL obligatorio.

### Detalles que conviene saber

- `SELECT * FROM usuarios` **falla a propósito** (incluiría las columnas secretas): hay que listar las columnas.
- Como no puede leer los hashes, la aplicación web debe **iniciar sesión con la API del servidor**
  (`POST /api/login`) o usar su propia tabla de administradores, en vez de comparar contraseñas en la base.
- Borrar una colmena borra en cascada lo que depende de ella; borrar un apiario borra sus colmenas.
- No puede cambiar la estructura: cualquier cambio de tablas lo hace el dueño (versión `abeja_net_vN_postgres.sql`).

## Cómo se comprobó

El propio script se conecta **como el usuario nuevo** y verifica 13 cosas (las escrituras se hacen dentro de una transacción
que siempre se revierte): lee colmenas, usuarios y lecturas; crea, modifica y borra una colmena; y confirma que **no** puede leer
las columnas secretas, hacer `SELECT *` de usuarios, crear/alterar/borrar tablas, `TRUNCATE` ni crear roles.
Resultado del 2026-12-03: **13 de 13 correctas**, y la base quedó idéntica (4 colmenas, 5 usuarios, 5765 lecturas).

## Operación

```bash
# Desde backend/, con el .env del dueño de la base
node --env-file=.env crear_acceso_admin_web.js crear     # crea el usuario o CAMBIA su contraseña; reaplica y verifica permisos
node --env-file=.env crear_acceso_admin_web.js revocar   # le quita todo y elimina el usuario
```

Si la contraseña se filtra, basta con volver a ejecutar `crear` (genera una nueva) o `revocar`.

## Límites

- La base gratuita de Render **expira el 2026-12-20**: ese día el acceso deja de funcionar (y hay que migrar con
  `docs/RESTAURAR_BD_RENDER_FREE.md` y volver a ejecutar `crear` en la base nueva).
- Quien tenga acceso de escritura **puede borrar datos** (es lo que pide un administrador). Para proteger lo existente,
  saca antes un respaldo: `node --env-file=.env respaldar_bd.js`.
- El servidor gratuito se duerme tras 15 min sin uso: la primera petición de la app tarda hasta ~50 s. La conexión directa a
  la base no depende del servidor.
