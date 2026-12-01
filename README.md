# NoteLab M3

**NoteLab M3** es una Progressive Web App (PWA) *Local-First* construida con **Material Design 3 (M3)** para tomar apuntes científicos, elaborar memorias técnicas de cálculo y ejecutar Python desde **Android (con teclado físico)** o escritorio, 100% utilizable sin conexión.

---

## Dos modos de trabajo integrados

### 1. Notebooks Jupyter (`.ipynb`, estándar `nbformat v4`)
- **Layout Zen de columna única (`100vw`):** sin barras laterales fijas; *Top App Bar* compacta con `hide-on-scroll`, *M3 Modal Navigation Drawer*, selector de kernel y *Status Badge* de sincronización.
- **Renderizado científico offline:** Markdown GFM, ecuaciones **KaTeX**, diagramas **Mermaid**, fotos del pizarrón embebidas como `attachment:` y bloques monoespaciados estrictos (`JetBrains Mono`).
- **Edición con CodeMirror 6:** autoajustable, atajos pensados para Android (sin depender de `Esc`), *Progressive Output Disclosure* (`Ctrl + H`) y soporte para `input()` interactivo (`stdin`).
- **Gestor de paquetes Python integrado:** detecta automáticamente `ModuleNotFoundError` y ofrece instalar el paquete con `pip` en un clic.

### 2. Documentos Técnicos Reactivos (`.md` en texto plano)
Un híbrido entre **Mathcad/Calcpad, Observable y Markdown puro** versionable en Git:
- **Bloques `calc` con unidades físicas y monetarias:** motor DAG incremental con orden topológico, detección de ciclos, conversión explícita (`P = V * I * fp -> kW`), declaraciones `@unidad` (`@unidad ARS = 1/1200 USD`) y modos `@formula` / `@resultado` / `@oculto`.
- **Tablas calculadas (`@tabla:` y `@col`):** columnas derivadas por fila y agregaciones (`sum(materiales.Total)`).
- **Controles inline interactivos:** `[V: 220 V | input]`, `[I: 4.5 A | slider 0.5..20 step=0.5]`, `[fp: 0.92 | select 0.8, 0.85, 0.92, 1.0]`.
- **Visualización paramétrica:** interpolación `{{var}}` en prosa, ecuaciones KaTeX, diagramas `mermaid`, bloques `plot` y gráficos `svg` sanitizados con **DOMPurify**.
- **Puente Reactivo a Python (` ```python `):** inyecta automáticamente todas las variables escalares, `unidades` y tablas `@tabla:` (como `pandas.DataFrame`) al kernel Python, con caché local estable (`id=...` o hash de código).
- **Modo Autor / Entregable y Exportación $\LaTeX$:** descarga directa de `.tex` listo para compilar (y paquete `.zip` con figuras).

---

## Arquitectura *Local-First* y Sincronización

- **Almacenamiento en IndexedDB (`idb`):** buffer de borradores locales + cola persistente `outbox_v2` con *exponential backoff* y re-sincronización al volver online o recuperar foco (`visibilitychange`).
- **Dos destinos remotos opcionales e independientes:**
  1. **Jupyter Server (Termux / Linux / macOS):** sincronización de notebooks `.ipynb`, notas `.md`, carpetas y ejecución nativa de Python por WebSocket.
  2. **GitHub Cloud Sync:** sincronización directa contra cualquier repositorio privado o público usando un PAT (*Fine-grained* o *Classic*), con resolución de conflictos en 3 vías (*Conservar local / Usar remoto / Guardar copia*).
- **Seguridad:** sanitización de salidas HTML (`text/html`) y bloques `svg` mediante **DOMPurify**.

---

## Instalación rápida de Jupyter en Termux / Linux / macOS

Usa el instalador todo-en-uno [`scripts/install_notelab.sh`](scripts/install_notelab.sh), que crea un `venv` aislado (compatible con PEP 668), genera un token persistente, configura CORS, instala el comando `notelab` y crea el acceso directo para **Termux:Widget**:

```bash
curl -fsSL https://raw.githubusercontent.com/FedericoCAlonso/notelab-m3/main/scripts/install_notelab.sh | bash
```

Luego inicia y abre la PWA conectada automáticamente vía *deep link*:

```bash
notelab
```

Comandos auxiliares del lanzador: `notelab status`, `notelab stop`, `notelab logs`, `notelab url`.

*(Para configuración manual sobre un Jupyter existente también sigue disponible [`scripts/configure_jupyter_termux.sh`](scripts/configure_jupyter_termux.sh)).*

---

## Atajos de teclado (optimizados para Android)

> Chrome en Android intercepta `Esc` como botón Atrás, por lo que **nunca se depende exclusivamente de `Esc`**.

| Atajo                                        | Acción                                                                 |
|:-------------------------------------------- |:---------------------------------------------------------------------- |
| `Enter` (modo lectura)                       | Entrar en modo edición en la celda activa                              |
| `Ctrl + Enter`                               | Renderizar Markdown / ejecutar Python y volver a lectura               |
| `Shift + Enter`                              | Renderizar/ejecutar celda y pasar (o crear) la siguiente               |
| `Alt + ↑` / `Alt + ↓` (o `↑`/`↓` en lectura) | Navegar entre celdas                                                   |
| `Ctrl + B`                                   | Insertar nueva celda debajo                                            |
| `Ctrl + M`                                   | Alternar tipo de celda (`markdown` ↔ `code`)                           |
| `Ctrl + H`                                   | Ocultar/mostrar código fuente Python (*Progressive Output Disclosure*) |
| `Ctrl + S`                                   | Guardar y sincronizar inmediatamente                                   |
| `Ctrl + K`                                   | Búsqueda global offline en apuntes `.ipynb` y notas `.md`              |
| `Ctrl + /`                                   | Abrir guía rápida de atajos                                            |

---

## Desarrollo local y pruebas

```bash
npm install
npm test
npm run lint
npm run build
```
