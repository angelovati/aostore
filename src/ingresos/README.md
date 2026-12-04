# Ingresos

App de umbrelOS para registrar tus ingresos y compararlos con la inflación, el CER, la UVA y el dólar.

- **Categorías** (sueldo, aguinaldo, bonos…), **cuentas** (banco, billetera, efectivo, broker) y
  **monedas** (peso y dólar de base; otras con tipo de cambio manual en cada ingreso).
- Cada ingreso tiene fecha de cobro y **mes al que corresponde** (el sueldo de noviembre cobrado
  el 1/12 cuenta en noviembre).
- **Panel**: eligiendo las categorías, el período (12 o 24 meses, 5 años, todo o un rango desde–hasta a elección) y el tipo de dólar, muestra el ingreso de cada
  mes en pesos, en dólares (al dólar del día del cobro) y a precios de hoy (ajustado por IPC), y
  lo compara en base 100 con el IPC, el CER, la UVA y el dólar. La vista "Poder de compra" divide tus
  ingresos por cada indicador: arriba de 100, le ganaste.
- Importación y exportación en CSV, y backup .zip.

## Indicadores

Se bajan al arrancar y todos los días a las `HORA_REVISION` (si algo falla, se reintenta cada
hora y se sigue usando la copia anterior):

| Dato | Fuente |
|---|---|
| Dólar oficial, MEP y blue (compra y venta diaria) | `api.argentinadatos.com/v1/cotizaciones/dolares/<casa>` |
| IPC nacional, nivel general (base dic. 2016) | `apis.datos.gob.ar/series` id `148.3_INIVELNAL_DICI_M_26` |
| Inflación mensual (para completar el IPC antes de 2017 y los meses que falten) | `api.argentinadatos.com/v1/finanzas/indices/inflacion` |
| CER diario | BCRA `api.bcra.gob.ar/estadisticas/v4.0/monetarias/30` |
| UVA diaria | BCRA `api.bcra.gob.ar/estadisticas/v4.0/monetarias/31` |

Pesos a dólares: precio de venta del día del cobro. Dólares a pesos: precio de compra. Si el
ingreso tiene tipo de cambio cargado, se usa ese.

## Configuración

| Variable | Default | Qué hace |
|---|---|---|
| `HORA_REVISION` | `9` | Hora local de la actualización diaria de los indicadores |

## Datos

En `DATA_DIR` (en umbrelOS, `~/umbrel/app-data/aostore-ingresos/data`):

- `db.json`: monedas, categorías, cuentas e ingresos.
- `indicadores.json`: copia de los indicadores; se puede borrar y se vuelve a bajar.
- `respaldos/`: copia automática de los datos antes de restaurar un backup.

## CSV

Separado por punto y coma (también acepta comas), con encabezado:

```
fecha;periodo;categoria;cuenta;moneda;monto;tipo_cambio;nota
2026-12-01;2026-11;Sueldo;Cuenta sueldo;ARS;1.500.000,00;;
```

Fechas `AAAA-MM-DD` o `DD/MM/AAAA`; `periodo` `AAAA-MM` o `MM/AAAA` (si falta, el mes de la
fecha). Las categorías y cuentas que no existen se crean. Si alguna fila tiene un error, no se
importa nada.

## Desarrollo

```bash
npm install
npm test
PORT=3752 DATA_DIR=./data node server.js
```
