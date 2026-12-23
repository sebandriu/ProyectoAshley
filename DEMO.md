# Micapp para invitados

El público entra desde el QR a la demo en `/demo/` y puede explorar Resumen, Cotizaciones, Ventas, Productos y Tiendas y vendedores. Se conserva la tienda y el período al cambiar de sección. El ingreso habitual de la jefatura sigue disponible en el cliente local.

## Antes del ensayo

Abre Docker Desktop y el proyecto en Visual Studio Code. Usa las versiones de Node y npm con las que ya ejecutas el proyecto. Conserva el archivo local `server/.env` con la configuración habitual de la base. Si ya instalaste las dependencias de ambos proyectos, no hay paquetes nuevos.

Detén las instancias anteriores con Ctrl+C. Desde la raíz, revisa `git status --short`. Si muestra trabajo pendiente, guárdalo antes de cambiar de rama. La primera vez ejecuta lo siguiente.

```powershell
git fetch origin
git switch feature/demo-invitado
git pull --ff-only origin feature/demo-invitado
```

Si tienes una instalación nueva y faltan dependencias, usa `npm --prefix client install` y `npm --prefix server install`.

## Tus tres terminales

Abre cada una en la raíz del repositorio. Si ya estás en client o server, omite el cambio de carpeta correspondiente. Antes de iniciar los servicios privados comprueba con `tailscale funnel status` que ningún túnel anterior siga publicando el cliente o la API. Si aparece una publicación anterior en segundo plano, desactiva solo esa configuración con las mismas opciones y el sufijo `off`, como explica la [guía de Tailscale](https://tailscale.com/docs/reference/tailscale-cli/funnel).

### 1. Cliente habitual

```powershell
docker compose up -d postgres
cd client
npm run dev
```

Usa el enlace local que muestre Vite, normalmente [localhost:5173](http://localhost:5173). Este es el acceso con tu cuenta habitual.

### 2. Servidor habitual y demo

```powershell
cd server
npm run dev:demo
```

Este comando reemplaza a `npm run dev` de la segunda terminal durante el ensayo. Compila la versión de invitados, inicia una instancia temporal de PostgreSQL y levanta la demo en el puerto 3002 junto con la API privada en su puerto habitual, por defecto 3001. Espera los mensajes “Demo lista” y “Autenticación Micapp activa”. Abre [la demo local](http://127.0.0.1:3002/demo/) en una ventana privada.

Por defecto se generan datos ficticios. Para comprobar los filtros, selecciona Antofagasta del 1 al 15 de diciembre de 2026. Debes ver 54 ventas válidas y 12 cotizaciones pendientes. Estas cifras son de ejemplo y no sirven para medir el ahorro de tiempo real.

### 3. Revisión y publicación

```powershell
npm --prefix server run test:demo
tailscale funnel status
```

Con las tres pruebas aprobadas y sin túneles anteriores hacia la aplicación privada, ejecuta únicamente el siguiente comando para publicar.

```powershell
tailscale funnel 3002
```

Funnel da acceso por Internet a cualquier persona que tenga la URL. Usa el dominio HTTPS que aparezca en la consola y agrega `/demo/`. También se redirige la raíz del dominio a la demo. Escanea el QR con un celular usando datos móviles y sin Tailscale. Comprueba que se abre directamente, que puedes cambiar la tienda y que no aparece Importación. Antes de imprimir, repite la prueba tras detener e iniciar de nuevo los servicios. Mantén el equipo encendido, conectado y sin suspensión durante la presentación.

## Si tienes permiso para mostrar cifras reales

Detén primero el túnel y después la segunda terminal. Dentro de server, reemplaza el comando habitual de la demo por este.

```powershell
npm run dev:demo -- --historico-autorizado
```

El servidor lee la base indicada por DB_HOST, DB_PORT, DB_NAME, DB_USER y DB_PASSWORD en `server/.env` o en el entorno. Crea una copia temporal de columnas seleccionadas de documentos y detalle_documento mediante una transacción de lectura. Se reemplazan vendedores, referencias, folios, códigos, productos y categorías por alias. Se conserva el nombre de Antofagasta y se sustituyen las demás tiendas por alias.

**Los montos, las cantidades, las fechas y los estados comerciales siguen siendo reales.** Quien vea los informes puede fotografiar o guardar lo que ve. Esta opción requiere autorización para divulgar esos datos y no garantiza el anonimato. Para entregar flyers al público se recomienda el modo simulado. Verifica el contenido en local antes de repetir la terminal 3. La copia se actualiza al reiniciar y no sincroniza cambios en vivo.

## Cierre y solución de problemas

1. Pulsa Ctrl+C en la terminal 3 y verifica `tailscale funnel status`.
2. Pulsa Ctrl+C en la terminal 2. El proceso intenta eliminar su propio contenedor temporal. Si la ventana se cerró de golpe, comprueba `docker ps --filter "label=micapp.temporary=demo"`. Puedes detener solo el contenedor temporal identificado con `docker stop NOMBRE_DEL_CONTENEDOR`. No elimines el volumen de la base habitual.
3. Pulsa Ctrl+C en la terminal 1. Para volver al uso normal, inicia client y server con `npm run dev` como antes. No hace falta cambiar de rama.

Si el puerto 3001 está ocupado, revisa si sigue abierto el servidor anterior. Si se ocupa el 3002, no inicies Funnel hasta identificar qué lo usa. Si cambia el código del cliente, reinicia la segunda terminal para recompilar la demo. Si falla la carga del histórico, comprueba la configuración y que existan datos en las tablas del proyecto.

## Aislamiento

El proceso que atiende el puerto 3002 escucha en 127.0.0.1. Recibe credenciales aleatorias con SELECT sobre dos tablas en un PostgreSQL independiente, en un puerto local asignado por Docker. No recibe las credenciales privadas. Solo permite consultas GET y HEAD a las páginas y recursos de la demo y a once rutas de informes. La API de invitados no registra rutas de autenticación ni de importación. El servidor privado conserva su autenticación habitual. Los límites globales de la demo y el tiempo máximo de consultas ayudan a controlar la carga, pero no garantizan disponibilidad frente a abusos. Publica únicamente durante la actividad.
