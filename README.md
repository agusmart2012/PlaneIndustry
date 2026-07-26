# PlaneIndustry

Web de **recomendaciones de compra de aviones** según presupuesto, uso y características.

## Cómo usarla

Abrí `index.html` en el navegador (doble clic o servir la carpeta con cualquier servidor estático).

```bash
# Opcional — con Python
python -m http.server 8080

# Opcional — con Node
npx serve .
```

Luego entrá a `http://localhost:8080`.

## Qué incluye

- **Recomendador** con filtros en vivo:
  - Presupuesto máx./mín.
  - Uso (personal, negocios, entrenamiento, charter, carga, utilitario)
  - Tipo (pistón, turbohélice, jets, helicóptero)
  - Asientos, autonomía y velocidad mínimas
  - Nuevo vs usado y prioridad de ranking
- **Puntaje de match (%)** con tiers (Excelente → Bajo)
- **Catálogo** con búsqueda
- **Detalle** de cada modelo (precios, pros/contras, specs)
- **Comparador** de hasta 3 aviones

## Archivos

| Archivo      | Rol                                      |
|--------------|------------------------------------------|
| `index.html` | Estructura y UI                          |
| `styles.css` | Diseño dark aviation                     |
| `data.js`    | Catálogo de ~28 aeronaves                |
| `app.js`     | Filtros, scoring y comparador            |

Los precios son **estimaciones de mercado** para demo; no son valuaciones formales.
