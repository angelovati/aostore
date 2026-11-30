# Gastos de Educación

Registro de los gastos de educación: los **recibos** de cada pago (por ejemplo, el
comprobante de la transferencia de Mercado Pago) y las **facturas** que manda el colegio,
cada uno con su archivo adjunto (PDF o foto) para descargarlo cuando haga falta.

## Qué hace

- Carga de recibos y facturas: fecha, alumno, número, importe, referencia y nota.
- Archivo adjunto por comprobante (PDF, JPG, PNG, WEBP o HEIC, hasta 25 MB) para ver o
  descargar.
- **Conciliación automática**: al cargar una factura propone a qué recibos corresponde.
  1. Recibos completos, de hasta la fecha de la factura, que sumen justo el importe; si hay
     varias combinaciones, la de pagos más recientes.
  2. Lo mismo, sumando recibos de hasta 31 días después de la factura.
  3. Si no hay combinación exacta, los pagos más cercanos a la factura, y del último solo la
     parte que falta (imputación parcial). El resto de ese recibo queda esperando otra factura.

  La propuesta se revisa y se puede cambiar antes de guardar.
- **Alumnos**: cada comprobante es de un alumno o queda *compartido* (por ejemplo, una
  transferencia que paga la cuota de dos hermanos). Las facturas de un alumno solo usan sus
  recibos o los compartidos. El panel se filtra por alumno.
- Avisos: pagos sin factura (con la antigüedad del más viejo), facturas sin recibos
  suficientes y comprobantes sin archivo.
- Totales por mes y por año (lo facturado es lo deducible en Ganancias).
- Importación de filas copiadas de una planilla (Fecha, Comprobante, Número, Importe,
  Referencia).
- Backup .zip con los datos y todos los archivos.

## Configuración

No necesita configuración.

| Variable | Valor por defecto | Para qué |
|---|---|---|
| `PORT` | `3000` | Puerto HTTP |
| `DATA_DIR` | `./data` | Dónde guarda los datos |

## Datos

En `DATA_DIR`: `db.json` (comprobantes e imputaciones, importes en centavos) y
`adjuntos/<id>` (los archivos). En umbrelOS están en
`~/umbrel/app-data/aostore-educacion/data`. Desinstalar la app los borra: bajá un backup antes.

## Backup

"Descargar backup" baja un .zip con `db.json` y los adjuntos. "Restaurar…" lo vuelve a
cargar; antes guarda los datos actuales en `DATA_DIR/respaldos` (las 3 últimas copias).

## API

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/api/estado` | Comprobantes con su conciliación, totales y alumnos |
| POST | `/api/comprobantes` | Alta (`imputaciones` opcional: sin ella, se concilia sola) |
| PUT / DELETE | `/api/comprobantes/<id>` | Editar / borrar |
| PUT | `/api/comprobantes/<id>/imputaciones` | `{ imputaciones }` o `{ auto: true }` |
| PUT / DELETE | `/api/comprobantes/<id>/adjunto` | Subir (cuerpo crudo, nombre en `X-Nombre`) / quitar |
| GET | `/adjuntos/<id>` | Descarga (`?ver=1` para abrirlo en el navegador) |
| POST | `/api/proponer` | Propuesta para una factura `{ fecha, importe, alumno }` |
| POST | `/api/importar` | `{ texto, alumno }` con filas de planilla |
| GET / POST | `/api/backup` | Bajar / restaurar el .zip |

## Desarrollo

```bash
npm install
npm test
PORT=3747 DATA_DIR=./data node server.js
```
