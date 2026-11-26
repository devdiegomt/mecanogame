# Mecanogame

Carreras de mecanografía multijugador en tiempo real, en español.

Juega online con quien esté conectado o crea una sala privada para tus amigos. Hay dos modos (Carrera y
Batalla) y un ranking con puntuación Elo para cada uno.

## Modos de juego

**🏁 Carrera.** Todos escriben el mismo texto a la vez y gana quien termine primero. Las palabras ya
completadas no se pueden borrar y los errores hay que corregirlos para avanzar.

**⚔️ Batalla.** Cada jugador tiene una columna de palabras que crece sola (la misma palabra para todos, y
cada vez más deprisa). Escribe la palabra de abajo para quitarla. Cada 3 palabras seguidas sin fallos
mandas un ataque: palabras basura difíciles (ñandú, cigüeña, ¿Qué?…) al rival con la columna más vacía.
Los ataques tardan 1,5 s en llegar y, si haces combo mientras tanto, los anulas. Si tu columna pasa de
12 palabras, quedas eliminado. Gana el último en pie. Jugando solo es un modo supervivencia.

## Online y ranking

- **Jugar online**: eliges modo y el servidor te mete en la sala pública con más gente esperando (o crea
  una). Sin botón de "listo": con 2 jugadores empieza a los 15 s, con 4 o más a los 5 s, y con 8 al instante.
  Tras los resultados, la sala vuelve sola al lobby para la siguiente partida.
- **Salas privadas**: código de 4 letras y enlace de invitación; el modo se elige en el lobby.
- **Ranking Elo** por modo: todos empiezan con 1000. Cuenta cualquier partida con 2 o más jugadores
  (pública o privada). Si el mismo perfil está dos veces en una partida, no puntúa.
- **Perfiles anónimos**: sin registro. El navegador guarda un id y una clave secreta; el servidor sólo
  guarda el hash de la clave. Borrar los datos del navegador es empezar de cero.
- Datos en SQLite (`node:sqlite`, incluido en Node 22). En local se guardan en `data/`; en Fly.io, en un
  volumen montado en `/data`.

## Cómo funciona

- Salas de hasta 8 jugadores.
- **Servidor autoritativo**: el servidor recibe cada tecla, aplica las mismas reglas que el cliente
  (`src/shared/typing.ts`) y decide el progreso, los PPM y el orden de llegada. Un limitador de ritmo
  impide pegar el texto o mandar teclas a velocidades imposibles.
- **Español de verdad**: tildes con teclas muertas, ñ, ü, ¿? y ¡!. El teclado se captura leyendo lo que
  el navegador compone (no con `keydown`), así funcionan las tildes y los teclados móviles.
- **Reconexión**: si se corta la conexión o recargas la página, vuelves a tu sitio (45 s de margen).
- **Predicción en el cliente** (Batalla): cada tecla se aplica al instante en pantalla y se reconcilia con
  el estado del servidor usando números de secuencia, así no se nota la latencia.

## Desarrollo

Requiere Node 20 o superior.

```bash
npm install
npm run dev        # servidor en :8080 y Vite en http://localhost:5173
npm test           # tests de la lógica de escritura y de las salas
npm run typecheck
```

Para probar en producción local:

```bash
npm run build && npm start   # http://localhost:8080
```

## Estructura

```
src/
  shared/    protocolo de mensajes y lógica de escritura (cliente y servidor)
  server/    servidor HTTP + WebSocket, salas, modos de juego (race-game, battle-game) y textos
  client/    interfaz (TypeScript sin framework, Vite)
```

## Despliegue en Fly.io

### Automático con GitHub Actions (recomendado, sin instalar nada)

Cada push a la rama principal pasa los tests y despliega en Fly.io
(`.github/workflows/deploy.yml`). Sólo hay que configurarlo una vez:

1. Crea una cuenta en [fly.io](https://fly.io) (pedirá una tarjeta cuando se acabe el crédito de prueba).
2. En el panel de Fly.io, ve a **Tokens** y crea un token de **organización** (`personal`).
   Cópialo entero (empieza por `FlyV1`).
3. En GitHub: **Settings → Secrets and variables → Actions → New repository secret**,
   con nombre `FLY_API_TOKEN` y el token como valor.
4. Ve a la pestaña **Actions**, elige "Tests y despliegue" y pulsa **Run workflow**.

La primera vez crea la app (el nombre está en `fly.toml`) y el volumen `mecano_data` de 1 GB para el
ranking (unos 0,15 $/mes), y lo despliega. El resumen de la
ejecución muestra la dirección del juego (`https://<app>.fly.dev`).

### Manual con flyctl

```bash
fly auth login
fly deploy --ha=false
```

`--ha=false` es importante: las salas viven en la memoria del servidor, así que tiene que haber
una sola máquina. La máquina se apaga sola cuando no hay nadie jugando y arranca con la primera visita
(tarda un par de segundos).

También funciona en cualquier sitio que ejecute el `Dockerfile` y admita WebSockets (Render, Railway…).

## Próximos pasos

- Código de recuperación para llevarte tu perfil a otro dispositivo.
- Ranking semanal e historial de partidas (ya se guardan en la tabla `matches`).
- Sonidos, temas y textos personalizados por sala.
