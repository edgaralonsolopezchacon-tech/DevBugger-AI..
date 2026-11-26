# DevBugger AI v3.0 — Auditoría de Logs y Diagnóstico de Errores

Aplicación web de auditoría de logs, diagnóstico heurístico de trazas (*stack traces*) y gestión de incidencias, desarrollada para la cátedra **Bases de la Programación e Innovación** (**UNITEC** / **CODEPEQUES**).

**Autor:** Edgar Alonso López Chacón · Ingeniería en Información (UNITEC / CODEPEQUES)

---

## Características principales

* **Arquitectura en 3 capas sin dependencias ni *bundlers***
  * **Persistencia (`Almacen`):** Carga reglas e incidencias base desde `data.json` (`cache: 'no-store'`) con respaldo embebido ante fallos de red o apertura directa vía `file://`, y sincronización automática en `localStorage` (`devbugger_store_v2`), con manejo seguro si el almacenamiento no está disponible.
  * **Lógica de negocio (`Motor`):** Evalúa trazas puntuando reglas por coincidencia de palabras clave (con límites de palabra para códigos numéricos como `404` y `500`), valida campos, genera IDs consecutivos (`INC-1001`, `INC-1002`…), filtra registros, calcula KPIs y exporta reportes en **JSON** y **CSV** (con BOM UTF-8 y prevención de inyección de fórmulas en hojas de cálculo).
  * **Presentación (`UI`):** Interfaz responsiva (tabla en escritorio y vista de tarjetas en pantallas pequeñas), tema claro/oscuro con preferencia guardada en `localStorage` (`devbugger_theme`) o detección del sistema (`prefers-color-scheme`), barra de estado con resumen de filtros y botón para restaurar datos base, previsualización heurística en tiempo real, ejemplos rápidos (`TypeError`, `SyntaxError`, `Error de red / API`), atajo `Ctrl + Enter` en la traza, expansión/colapso de trazas largas, copiado al portapapeles, diálogo `<dialog>` de confirmación y notificaciones *toast*.
* **Seguridad y accesibilidad:** Sanitización HTML (`sanitizarHTML`) contra XSS, enlace para saltar al contenido (`#main`), atributos ARIA, foco visible (`:focus-visible`) y soporte de `prefers-reduced-motion`.

---

## Estructura del proyecto

```text
├── index.html   # Estructura semántica, KPIs, formulario con vista previa y bitácora
├── style.css    # Variables CSS (tema claro/oscuro), layout, tabla/tarjetas y responsive
├── app.js       # Módulos Almacen, Motor y UI con inicialización y eventos
└── data.json    # Metadatos (v3.0.0), 5 reglas heurísticas (REG-01 a REG-05) e incidencias base
```

---

## Ejecución local

1. Clona o descarga los archivos en una misma carpeta (`index.html`, `style.css`, `app.js` y `data.json`).
2. Abre `index.html` directamente en el navegador o sirve la carpeta con un servidor local (por ejemplo, *Live Server* en VS Code o `python -m http.server`) para cargar `data.json` mediante `fetch`.

---

## Despliegue en GitHub y Vercel

1. Sube los cuatro archivos (`index.html`, `style.css`, `app.js` y `data.json`) a la raíz de tu repositorio en **GitHub**.
2. Importa el repositorio en **Vercel** como proyecto estático (sin *build command* ni directorio de salida especial) y despliega. Cada *push* a la rama principal actualizará el sitio automáticamente.
