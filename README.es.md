<div align="center">

<img src="public/icon.png" width="120" alt="Logo de CodeGravity">

# CodeGravity

**Un editor de código rápido y open source, con un agente de IA que funciona con 14 proveedores y con tus modelos locales.**

[**Sitio web**](https://sebitas80.github.io/codegravity/) · [**Descargar**](https://github.com/sebitas80/codegravity/releases/latest) ·
[Funciones](#funciones) · [Primeros pasos](#primeros-pasos) · [Atajos](#atajos-de-teclado) ·
[Compilarlo](#compilarlo-vos) · [English](README.md)

</div>

![El editor con el explorador, la terminal y el agente](docs/images/editor.png)

## Por qué CodeGravity

- **Elegís la IA.** Claude, OpenAI, Gemini, DeepSeek, Qwen, Kimi, NVIDIA NIM, Groq, OpenRouter, Mistral,
  Cohere, xAI, Hugging Face, Perplexity, y modelos locales con Ollama. Usás tus propias claves.
- **Un agente que termina el trabajo.** Lee el proyecto, cambia archivos, corre tus pruebas y arregla lo que falla.
- **Vos decidís qué te pregunta.** De fábrica pregunta antes de cada cambio y de cada comando, y todo cambio se puede
  deshacer después.
- **Los modelos nuevos aparecen solos,** sin actualizar la app.
- **Se actualiza sola.** Avisa cuando hay una versión nueva y la instala con un clic.
- **Liviano.** El motor está escrito en Rust y no lleva un navegador adentro.

### La versión 0.10 (Rust) comparada con la 0.1 (Electron)

| | 0.1 (Electron) | 0.10 (Rust) |
|---|---|---|
| Instalador | 81,4 MB | **17,8 MB** |
| Espacio en disco | 262 MB | **26 MB** |
| Desde que lo abrís hasta poder usarlo | 0,94 s | **0,70 s** |
| Memoria en reposo | 305 MB | **163 MB** |

Medianas de 4 y 5 arranques en una PC con Windows 11, sin contar el primero, y un proyecto chico abierto. La memoria
es la privada de todos los procesos de la app. Con `npm run measure` lo medís en la tuya. Tres detalles:

- El primer arranque después de instalar es más lento (unos 5 s acá), porque WebView2 crea su perfil.
- Hasta la 0.9 el instalador ocupaba 8,3 MB. El resto es lo que muestra los archivos de Word, Excel, PowerPoint y
  OpenDocument; se carga recién cuando abrís uno.
- En pantallas de más de 2560x1600 dibuja la placa de video, y eso suma unos 150 MB.

## Funciones

### Un agente que muestra lo que hace

Pedile algo con tus palabras. El agente recorre el proyecto, propone los cambios, ejecuta comandos como tus
pruebas, lee los errores y los corrige. Ves qué está haciendo mientras lo hace, y cada paso queda a la vista para
abrirlo y revisarlo. Encuentra código por lo que hace, y cambia solo las líneas que hacen falta.

![El agente trabajando paso a paso y preguntando antes de ejecutar un comando](docs/images/agent-steps.png)

El botón del escudo elige qué te pregunta antes:

| Preguntarme antes de | De fábrica |
| --- | --- |
| Leer y buscar en archivos | No. Por los archivos con contraseñas o claves (`.env`, claves privadas…) pregunta siempre |
| Cambiar archivos | Sí |
| Ejecutar comandos | Sí |
| Usar herramientas de servidores MCP | Sí |

Lee y escribe solo dentro de la carpeta abierta. Los comandos no tienen ese límite: leelos antes de
permitirlos, y desactivá esa pregunta solo con un modelo en el que confíes.

![El agente proponiendo un cambio](docs/images/agent-diff.png)

El **Registro del Agente** guarda cada cambio de la sesión. Podés conservarlo o deshacerlo, y en páginas
web comparar el sitio entero antes y después, lado a lado y con los enlaces funcionando.

![Antes y después, lado a lado](docs/images/before-after.png)

| Comando | Qué hace |
| --- | --- |
| `/init` | Lee el proyecto y escribe `PROJECT.md`, para que el agente lo conozca |
| `/refresh` | Actualiza `PROJECT.md` |
| `/fix` | Corrige el archivo abierto |
| `/optimize` | Mejora el archivo abierto |
| `/rename viejo por nuevo` | Cambia una palabra entera en todo el proyecto, sin usar IA |
| `/clear` | Limpia la conversación |

Y además:

- **Editar en el lugar.** Seleccioná código, presioná `Ctrl+K` y decí qué cambiar. Las líneas nuevas aparecen en verde
  sobre las viejas, para aceptarlas o rechazarlas.
- **Servidores MCP.** Dale más herramientas al agente, como un navegador o documentación actualizada, desde
  **Configuración**. Pregunta antes de usar cada una.
- **Imágenes.** Pegá, arrastrá o adjuntá una captura o un diseño, con modelos que puedan ver.
- **Gasto.** Cada tarea dice cuánto usó, y podés poner un límite mensual en dólares. Son estimaciones con los precios
  públicos.
- **Estado de los modelos.** Un punto indica si cada modelo respondió la última vez: verde, rojo o nunca
  probado.
- **CodeGravity-Code** manda tu pedido a hasta cuatro modelos a la vez y se queda con la mejor respuesta.
  Cuesta más, porque cada uno es una llamada real.

### Siempre los modelos más nuevos

Las listas vienen de cada proveedor si guardaste una clave, y del catálogo público
[models.dev](https://models.dev) si no. Van del más nuevo al más viejo. Si nunca elegiste un modelo a mano,
CodeGravity pasa solo al más nuevo de la misma familia.

![La lista de modelos, en el tema claro](docs/images/models-light.png)

### Un editor de verdad

- [Monaco](https://microsoft.github.io/monaco-editor/), el editor que usa VS Code: resaltado, detección de
  errores, varios cursores y paleta de comandos.
- Errores, sugerencias, ir a la definición, referencias, renombrar y formatear. JavaScript, TypeScript, JSON,
  CSS y HTML traen incluido lo que admiten. Python, Rust, Go, C, C++, C#, PHP, Ruby, Lua, Bash, YAML y
  Dockerfile usan su propio servidor de lenguaje, gratuito: la barra de estado avisa si falta y te da el comando
  para instalarlo.
- Se divide a la derecha o abajo, y cada mitad tiene sus pestañas.
- Vista previa de imágenes, video, audio, PDF, Word, Excel, PowerPoint y OpenDocument, en formatos nuevos y viejos, con
  el diseño que tienen los documentos. Las presentaciones se pasan a pantalla completa, con sus animaciones.
- Lee bien los archivos Windows-1252: los acentos de los archivos viejos no se rompen.

### Extensiones

El panel Extensiones busca en [Open VSX](https://open-vsx.org), el registro abierto de extensiones de VS Code,
y las instala. Un tema colorea el código, la terminal y toda la ventana; un tema de iconos cambia los del
explorador; los snippets aparecen mientras escribís.

![Un tema de Open VSX en uso](docs/images/themes.png)

Las extensiones con código propio también funcionan. Claude Code y Codex se abren al lado del agente, y Pixel Agents
muestra a tus agentes trabajando en una oficina:

![Pixel Agents funcionando debajo del editor](docs/images/extensions.png)

- Pueden agregar paneles, pestañas, comandos, atajos, terminales, lenguajes, formateadores, depuradores, pruebas,
  tareas, controles de versiones y editores para un tipo de archivo. Si una necesita otras, se instalan juntas.
- La descarga sigue mientras trabajás en otro panel; la barra de estado muestra cuánto falta.
- Corren con tus mismos permisos, así que CodeGravity pregunta antes de instalar una. Cada una tiene un interruptor,
  su configuración y su registro.
- Necesitan Node.js 20 o más nuevo. Si no lo tenés, CodeGravity ofrece descargarlo de nodejs.org.
- Probadas en la aplicación, entre otras: Python y su depurador, JavaScript Debugger, Java, Ruff, ESLint, Prettier,
  YAML, Svelte, Vue, Dart, Vim, GitLens, Git Graph, draw.io, REST Client, Code Runner, Error Lens y Code Spell Checker.

Con una extensión que depura, `F5` frena en tus puntos de interrupción y muestra las variables:

![Depurando JavaScript](docs/images/debugging.png)

### Control de versiones

Preparar, hacer commit, push, pull, descartar y cambiar de rama sin salir de la ventana. Hacé clic en un
archivo para ver qué cambió lado a lado, recorré el historial commit por commit, y dejá que la IA escriba el
mensaje del commit.

![El panel de control de versiones](docs/images/source-control.png)

### Terminal, ejecución y Live Server

- Una terminal real, abajo, a la izquierda o a la derecha.
- **F5** y **Ctrl+F5** ejecutan el archivo abierto: Python, JavaScript, TypeScript, Go, PHP, Ruby, Java y
  scripts. En Python, F5 abre el depurador `pdb`, o el de la extensión que tengas instalada.
- **Go Live** sirve tu carpeta, abre el navegador y lo recarga cada vez que guardás.

### En tu idioma

La interfaz, la documentación de la app y la lista de atajos están en 14 idiomas.

![La documentación dentro de la app](docs/images/documentation.png)

## Primeros pasos

1. Descargá el archivo de tu sistema de la [última versión](https://github.com/sebitas80/codegravity/releases/latest):

   | Sistema | Archivo | Cómo se instala |
   | --- | --- | --- |
   | Windows 10 y 11 | `CodeGravity-Setup-0.10.0.exe` | Ejecutalo. Se instala solo para tu usuario, sin permisos de administrador. |
   | macOS 12 o más nuevo, Apple o Intel | `CodeGravity-0.10.0-mac.dmg` | Abrilo y arrastrá la app a Aplicaciones. |
   | Debian, Ubuntu, Mint | `CodeGravity-0.10.0-linux.deb` | `sudo apt install ./CodeGravity-0.10.0-linux.deb` |
   | Fedora, openSUSE | `CodeGravity-0.10.0-linux.rpm` | `sudo dnf install ./CodeGravity-0.10.0-linux.rpm` |
   | Otro Linux | `CodeGravity-0.10.0-linux.AppImage` | Dale permiso con `chmod +x` y ejecutalo. |

2. La app no está firmada con un certificado pago, así que el sistema avisa la primera vez:
   - **Windows:** "Windows protegió su PC". Elegí **Más información** y después **Ejecutar de todas formas**.
   - **macOS:** dice que no puede comprobar la app. En **Ajustes del Sistema → Privacidad y seguridad**, elegí
     **Abrir de todos modos**.
3. Elegí un nombre, una carpeta y un proveedor de IA, y pegá la clave de ese proveedor. Con Ollama, elegí tu
   carpeta de modelos.

![La pantalla de bienvenida](docs/images/welcome.png)

**Requisitos:** un sistema de 64 bits; en Linux, de 2022 o más nuevo (Ubuntu 22.04, Debian 12). En Windows la
interfaz usa WebView2 de Microsoft, que Windows 11 ya trae; si falta, el instalador lo agrega. El control de versiones necesita [Git](https://git-scm.com).

> ¿Venís de la versión 0.1? Tu configuración y tus claves pasan solas.

## Atajos de teclado

| Área | Teclas | Acción |
| --- | --- | --- |
| Archivo | `Ctrl+N` | Archivo nuevo |
| | `Ctrl+K Ctrl+O` | Abrir carpeta |
| | `Ctrl+S` / `Ctrl+K S` | Guardar / guardar todo |
| | `Ctrl+W` | Cerrar editor |
| Editar | `Ctrl+F` / `Ctrl+H` | Buscar / reemplazar |
| | `Ctrl+K` / `Ctrl+I` | Editar la selección / la línea con IA |
| | `Alt+↑` / `Alt+↓` | Mover la línea |
| Ver | `Ctrl+Shift+P` | Paleta de comandos |
| | `` Ctrl+` `` | Mostrar u ocultar la terminal |
| | `Ctrl+L` / `Ctrl+Alt+L` | Dividir a la derecha / abajo |
| | `Ctrl+,` | Configuración |
| Ir | `Ctrl+PageDown` / `Ctrl+PageUp` | Editor siguiente / anterior |
| | `Ctrl+G` / `Ctrl+Shift+O` | Ir a línea / símbolo |
| Ejecutar | `F5` / `Ctrl+F5` | Depurar / ejecutar |
| Depurar | `F9` / `F10` / `F11` / `Shift+F5` | Punto de interrupción / avanzar / entrar / detener |
| Terminal | `Ctrl+C` / `Ctrl+V` | Copiar la selección (o interrumpir) / pegar |
| Control de versiones | `Ctrl+Enter` | Commit, desde el cuadro del mensaje |
| Agente | `Enter` / `Shift+Enter` | Enviar / nueva línea |
| | `↑` / `↓` | Tus mensajes anteriores |

En una Mac, `⌘` hace lo mismo que `Ctrl`. La lista completa está en **Ayuda → Atajos de teclado**.

## Tus datos

- **Las claves** se guardan cifradas, y solo tu usuario en tu computadora puede leerlas: con la protección de Windows,
  el Llavero en macOS o el llavero del escritorio en Linux. En un Linux sin llavero quedan en un archivo que solo tu
  usuario puede abrir, pero sin cifrar.
- **Tu código** va únicamente al proveedor de IA que elijas, y solo cuando usás el agente.
- **Sin telemetría.** Aparte de tu proveedor, la app solo consulta models.dev, por la lista de modelos,
  GitHub, por si hay una versión nueva (se apaga en **Configuración**), open-vsx.org, cuando abrís el panel
  Extensiones, y nodejs.org, solo si elegís descargar Node.js ahí. No envía claves ni datos personales.
- **Las extensiones con código propio y los servidores MCP** se conectan por su cuenta a lo que necesiten: mirá la política de cada una.
- La configuración está en `~/.codegravity`. **Configuración → Cerrar sesión** la borra.

## Compilarlo vos

Necesitás [Node.js](https://nodejs.org) 20 o más nuevo, [Rust](https://rustup.rs) y
[lo que Tauri pide en tu sistema](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run dev      # para usarlo mientras editás
npm run build    # el instalador de tu sistema, en app/
```

La documentación técnica está en inglés: [arquitectura](docs/ARCHITECTURE.md),
[cómo contribuir](CONTRIBUTING.md) y [cambios de cada versión](CHANGELOG.md).

## Límites conocidos

- Las versiones de macOS y Linux son nuevas. Cada una se compila, se abre y se revisa sola, pero las pruebas completas
  y el uso diario son en Windows. [Avisá](https://github.com/sebitas80/codegravity/issues) si algo falla.
- En Linux todavía no hay versión para procesadores ARM.
- Las vistas previas de documentos se parecen mucho al original, pero no son idénticas. Algunos archivos de Office
  97-2003 se leen solo en parte, y las animaciones de los `.ppt` y `.odp` no se reproducen. Los de PowerPoint 95 no se
  abren.
- Los puntos de interrupción y las variables necesitan una extensión que depure tu lenguaje; sin ella, F5 solo ejecuta
  el archivo o abre `pdb`.
- Algunas extensiones no pueden funcionar: los cuadernos como Jupyter, las de Microsoft que solo corren en VS Code
  (Pylance, Copilot, C/C++) y las que dependen de una parte de VS Code que CodeGravity no tiene. El registro de cada
  una dice qué le faltó.

## Licencia

[GNU AGPL v3](LICENSE). CodeGravity es open source: podés instalarlo, modificarlo, compartirlo y crear plugins. Si distribuís una versión modificada, o permitís usarla por red, tenés que ofrecer su código con la misma licencia.

### Crédito

Mantené la atribución del archivo [NOTICE](NOTICE). Si publicás una modificación, por favor mencioná a sebitas80.
