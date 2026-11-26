# Mecanogame

Carreras de mecanografía multijugador en tiempo real, en español.

Juega online con quien esté conectado o crea una sala privada para tus amigos. Hay dos modos (Carrera y
Batalla) y un ranking con puntuación Elo para cada uno.

## Modos de juego

| Modo | Reglas |
|---|---|
| 🏁 **Carrera** | Todos escriben el mismo texto; gana quien termine primero. Las palabras completadas no se pueden borrar y los errores hay que corregirlos para avanzar. |
| ⚔️ **Batalla** | Cada jugador tiene una columna de palabras que crece sola. Escribe la de abajo para quitarla. Cada 3 palabras sin fallos mandas palabras basura al rival con la columna más vacía (se pueden anular con combos mientras llegan). Si tu columna pasa de 12 palabras, fuera. Solo, es supervivencia. |
| 💀 **Eliminatoria** | Rondas de frases cortas con tiempo límite cada vez menor. En cada ronda cae el último en terminar (y quien no llegue a tiempo). Gana el último en pie; solo, se cuentan las rondas superadas. |
| 🎯 **Muerte súbita** | Una carrera en la que un solo error te elimina. Gana quien termine; si caen todos, quien llegó más lejos. |
| 🤝 **Relevos** | Dos equipos al azar y equilibrados. El texto se divide en tramos y cada equipo se turna para escribirlos: sólo escribe quien tiene el turno y el resto lo ve en directo. Gana el primer equipo en terminar. En el ranking, los compañeros empatan entre sí. |
| 👻 **A ciegas** | Una carrera en la que el tramo (3 palabras) que estás escribiendo se oculta en cuanto lo empiezas: hay que leerlo antes y escribirlo de memoria. Los siguientes sí se ven. |
| 🏴 **Conquista** | Tablero de 16 palabras: quien escribe primero una se queda la casilla y aparece otra (que se puede robar). En 60 s gana quien más puntos tenga: casillas + su grupo de casillas vecinas más grande. |
| 🔀 **Anagramas** | Aparece una palabra desordenada; el primero que la escribe bien gana el punto. Pistas si nadie acierta. Gana quien llegue a 7 (solo: 10 rondas). |
| 💣 **Patata caliente** | La bomba pasa por turnos: quien la tiene escribe una frase corta para pasarla. La mecha es secreta; si te explota, pierdes una de tus 2 vidas. Gana el último con vidas. |
| 🛡️ **Defensa** | Cooperativo: las palabras avanzan hacia la base y cualquiera puede destruirlas. Oleadas cada vez más duras y 10 vidas compartidas. Su ranking guarda la mejor oleada. |
| 👑 **Uno contra todos** | Un jugador es el jefe (mucha vida) y el resto, el equipo. Cada palabra del equipo daña al jefe; cada palabra del jefe daña a un miembro por turnos. Las palabras con errores hacen la mitad de daño. El jefe rota; solo, contra un jefe automático. |
| ⚡ **Reflejos** | Tras un tiempo al azar aparece una palabra; el primero que la escribe gana el punto. Gana quien llegue a 5. Se mide el tiempo de reacción. |
| 🧠 **Memoria** | Se muestran unas palabras unos segundos, desaparecen y hay que escribirlas de memoria y en orden (Intro para entregar). Un punto por palabra bien colocada y 2 extra al primero que las acierta todas. Cada ronda, una palabra más. |
| 🎧 **Dictado** | El navegador lee una frase en voz alta (Web Speech, sin coste) y hay que escribirla sin verla. Cuentan las tildes; no las mayúsculas ni los signos. Bonificación por rapidez si se acierta al menos el 90 %. |
| 🚧 **Obstáculos** | Carrera con un texto generado lleno de trampas: MAYÚSCULAS, números, (paréntesis), ¡signos!, guiones… |

## Online y ranking

- **Jugar online**: hay tres colas (🏁 Carrera, ⚔️ Batalla y 🎲 Variado, que cambia de modo en cada
  partida). El servidor te mete en la sala pública con más gente esperando de esa cola (o crea una). Sin botón de "listo": con 2 jugadores empieza a los 15 s, con 4 o más a los 5 s, y con 8 al instante.
  Tras los resultados, la sala vuelve sola al lobby para la siguiente partida.
- **Salas privadas**: código de 4 letras y enlace de invitación; el modo se elige en el lobby.
- **Ranking Elo** por modo (una clasificación por modo; en Defensa, la mejor oleada): todos empiezan con 1000. Cuenta cualquier partida con 2 o más jugadores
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
  server/    servidor HTTP + WebSocket, salas, modos de juego (*-game.ts), ranking (store, rating) y textos
  client/    interfaz (TypeScript sin framework, Vite)
```

## Despliegue en Fly.io

### Automático con GitHub Actions (recomendado, sin instalar nada)

Cada push pasa los tests. El despliegue (que reinicia el servidor y corta las partidas en curso) se
hace al hacer push a `main` o a mano desde **Actions → Tests y despliegue → Run workflow**
(`.github/workflows/deploy.yml`). El flujo **Ver registros del servidor** muestra los últimos registros
y el estado de la máquina. Sólo hay que configurarlo una vez:

1. Crea una cuenta en [fly.io](https://fly.io) y **añade una tarjeta**: en modo de prueba Fly apaga la
   máquina cada 5 minutos, y con ella se pierden las partidas en curso.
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
