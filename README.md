# Mecanogame

Carreras de mecanografía multijugador en tiempo real, en español.

Crea una sala, comparte el enlace con tus amigos y, cuando todos estén listos, empieza la carrera:
gana quien termine primero el texto. Al final se ven las palabras por minuto (PPM), la precisión y una
gráfica de velocidad de cada jugador.

## Cómo funciona

- **Salas privadas** de hasta 8 jugadores con un código de 4 letras (`https://…/#ABCD`).
- **Servidor autoritativo**: el servidor recibe cada tecla, aplica las mismas reglas que el cliente
  (`src/shared/typing.ts`) y decide el progreso, los PPM y el orden de llegada. Un limitador de ritmo
  impide pegar el texto o mandar teclas a velocidades imposibles.
- **Español de verdad**: tildes con teclas muertas, ñ, ü, ¿? y ¡!. El teclado se captura leyendo lo que
  el navegador compone (no con `keydown`), así funcionan las tildes y los teclados móviles.
- **Reconexión**: si se corta la conexión o recargas la página, vuelves a tu sitio (45 s de margen).
- Las palabras ya completadas no se pueden borrar; los errores hay que corregirlos para avanzar.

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
  server/    servidor HTTP + WebSocket, salas y textos
  client/    interfaz (TypeScript sin framework, Vite)
```

## Despliegue en Fly.io

1. Instala `flyctl` y entra con `fly auth login`.
2. Cambia `app = "mecanogame"` en `fly.toml` por un nombre único (o deja que `fly launch` lo proponga).
3. Despliega:

   ```bash
   fly launch --copy-config --no-deploy
   fly deploy
   fly scale count 1
   ```

`fly scale count 1` es importante: las salas viven en la memoria del servidor, así que tiene que haber
una sola máquina. La máquina se apaga sola cuando no hay nadie jugando y arranca con la primera visita
(tarda un par de segundos).

También funciona en cualquier sitio que ejecute el `Dockerfile` y admita WebSockets (Render, Railway…).

## Próximos pasos

- Modo **Batalla**: las combos sin errores mandan ataques a los rivales.
- Emparejamiento rápido con desconocidos y ranking.
- Sonidos, temas y textos personalizados por sala.
