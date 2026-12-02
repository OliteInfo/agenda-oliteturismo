# Agenda Olite · Oliteinfo

Todo funciona solo y gratis en GitHub:

- **Cada mañana**, el robot (`robot/recoger.mjs`) lee las fuentes de `robot/fuentes.json`, se queda con los eventos de la Merindad de Olite y escribe `docs/eventos.json`. Lo que ha encontrado en cada fuente queda en `robot/informe.md`.
- **La app** (`docs/index.html`) se publica con GitHub Pages y lee `docs/eventos.json`.
- **Cada jueves**, `reel/fabricar.mjs` monta el reel «Este finde en Olite» con los planes del viernes, sábado y domingo, y `reel/publicar.mjs` lo publica en Instagram con su texto y hashtags. Si un fin de semana no hay planes, no se publica nada.

## Puesta en marcha (una sola vez)

### 1. Crear el repositorio

1. Crea una cuenta en github.com con oliteturismo@gmail.com.
2. Crea un repositorio nuevo llamado `agenda-oliteinfo`, **público** (así GitHub Pages y los flujos automáticos son gratis y sin límites).
3. Sube todos los archivos de esta carpeta con «Add file → Upload files».
   **Ojo:** la carpeta `.github` está oculta en Mac y a veces en Windows. Si no aparece al subir, créala a mano: «Add file → Create new file», escribe como nombre `.github/workflows/robot-diario.yml`, pega su contenido y guarda. Repite con `.github/workflows/reel-semanal.yml`.

### 2. Activar la publicación de la app

1. En el repositorio: **Settings → Pages → Source: GitHub Actions**.
2. **Settings → Actions → General → Workflow permissions: Read and write permissions** y guarda.

### 3. Primera prueba de la agenda

1. Pestaña **Actions → Robot diario de la agenda → Run workflow**.
2. Al terminar, abre `robot/informe.md`: verás qué ha leído de cada fuente. La app estará en la dirección que muestra **Settings → Pages**.

### 4. Conectar Instagram

La cuenta de Instagram debe ser profesional (ya lo es). Los nombres de los menús de Meta cambian a veces; si algo no coincide, busca la opción equivalente.

1. Entra en developers.facebook.com con tu cuenta y crea una app nueva. Como caso de uso elige el de **gestionar mensajes y contenido de Instagram** (API de Instagram).
2. En la configuración de la API **con inicio de sesión de Instagram**, añade tu cuenta de Oliteinfo y genera un **token de acceso**. Necesita los permisos `instagram_business_basic` e `instagram_business_content_publish`. La app puede quedarse en modo de desarrollo, porque solo publica en tu propia cuenta.
3. Copia el **token** y el **identificador de la cuenta de Instagram** (un número) que aparecen ahí.
4. En GitHub: **Settings → Secrets and variables → Actions → New repository secret** y crea:
   - `IG_TOKEN`: el token.
   - `IG_USER_ID`: el identificador de la cuenta.
5. Para que el token se renueve solo y no caduque nunca, crea también `GH_PAT`: en GitHub, tu foto → **Settings → Developer settings → Personal access tokens**, crea un token con permiso para escribir secretos en este repositorio (si te deja, sin fecha de caducidad) y guárdalo como secreto `GH_PAT`.

### 5. Primera prueba del reel

1. **Actions → Reel semanal para Instagram → Run workflow**, con la casilla «Publicar en Instagram» **desmarcada**.
2. Mira el vídeo en `docs/media/`. Si te gusta, la próxima vez déjala marcada o espera al jueves: se publicará solo.

### 6. Dirección propia (opcional)

Para que la app esté en `agenda.oliteinfo.com`:

1. **Settings → Pages → Custom domain**: escribe `agenda.oliteinfo.com`.
2. Donde tengas contratado el dominio, crea un registro **CNAME** con nombre `agenda` que apunte a `TU-USUARIO.github.io`.
3. Marca **Enforce HTTPS** cuando GitHub lo permita.

La dirección que sale al final de los reels (oliteinfo.com) se cambia en `reel/config.json`.

## Mostrar la agenda en WordPress (oliteinfo.com)

El robot publica la agenda en dos formatos que WordPress puede mostrar gratis, siempre actualizados:

- **Incrustando la app** (sin plugins): crea una página llamada «Agenda Olite» (así no choca con la agenda del plugin que ya tienes), añade un bloque «HTML personalizado» y pega:

  ```html
  <iframe src="https://TU-USUARIO.github.io/agenda-oliteinfo/" title="Agenda Olite" style="width:100%;height:1400px;border:0;border-radius:12px" loading="lazy"></iframe>
  ```

- **Con el plugin gratuito ICS Calendar**: instálalo desde Plugins → Añadir nuevo, crea la página «Agenda Olite» y añade un bloque de código corto con:

  ```
  [ics_calendar url="https://TU-USUARIO.github.io/agenda-oliteinfo/eventos.ics" view="list"]
  ```

Cambia `TU-USUARIO` por tu usuario de GitHub (o usa tu dominio propio si lo has configurado).

## Añadir fuentes

Edita `robot/fuentes.json` y añade una línea como esta, con la web del ayuntamiento o asociación:

```json
{ "activa": false, "nombre": "Ayuntamiento de Peralta", "tipo": "explorar", "url": "https://www.peralta.es", "pueblo": "peralta" }
```

Al día siguiente el robot la explora solo: si encuentra eventos en un formato que puede leer, la activa. Las webs sin datos útiles se vuelven a probar el día 1 de cada mes.
