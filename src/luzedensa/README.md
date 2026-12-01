# Luz EDENSA

Panel de las facturas de electricidad de EDENSA (EDEN) para umbrelOS. Es la gemela de
[Gas Junín](../gasjunin): misma estructura, mismo panel y los mismos nombres de dato, con
kWh en lugar de m³, para poder comparar las dos energías.

Todos los días entra a la Oficina Virtual (`oficinavirtual.edensa.com.ar`) con tu cuenta,
detecta facturas nuevas, descarga el PDF de cada una y lee de ahí:

- kWh consumidos y precio del kWh: el ponderado de los tramos de energía, con y sin el
  subsidio del Estado Nacional;
- lecturas anterior y actual del medidor (real o estimada), días de lectura y consumo diario;
- cargo fijo, subsidio, cargo de transición tarifaria, impuestos y tasas, cargos varios;
- si incluye intereses por mora, el segundo vencimiento con recargo y el vencimiento de la
  próxima factura.

Como control, la app verifica que los subtotales de la factura sumen el total; si no suman,
lo avisa como dato faltante en lugar de mostrar números incompletos.

El panel resalta la factura sin pagar y permite marcarla como pagada: queda como pago
provisorio y se confirma sola cuando la Oficina Virtual la muestra cobrada.

## Cómo se conecta

La Oficina Virtual es una app de la plataforma Widergy (`utilitygo.widergy.com`, `Utility-ID: 10`).
La app hace las mismas llamadas que la página: inicio de sesión con e-mail y contraseña,
lista de suministros, lista de facturas y PDF de cada factura (`printed_bill`). Las consultas
`async` devuelven un trabajo que se espera hasta que termina.

La API no informa la fecha de pago. Cuando una factura pasa a saldo cero, se guarda el día
en que se la vio pagada (`fechaPagoDetectada`). Para una factura impaga, el saldo de la API
ya es el importe del segundo vencimiento (con recargo): hasta el primer vencimiento el panel
muestra el importe de la factura.

## Configuración

| Variable | Uso |
|---|---|
| `USR` | E-mail de la cuenta de la Oficina Virtual de EDENSA (obligatoria) |
| `PWD` | Contraseña de esa cuenta (obligatoria) |
| `DESDE` | Fecha (AAAA-MM-DD) desde la que se siguen las facturas. Por defecto `2026-06-01` |
| `HORA_REVISION` | Hora local (0-23) de la revisión diaria. Por defecto `8` |
| `DIAS_AVISO_PAGO` | Días tras los que se avisa que un pago marcado a mano no aparece cobrado. Por defecto `5` |
| `TZ` | Zona horaria. Por defecto `America/Argentina/Buenos_Aires` |

`PWD` es también la variable con la que los shells guardan el directorio actual, y un shell
la reemplaza por esa carpeta al arrancar. Por eso la imagen ejecuta `node` directamente
(`ENTRYPOINT`), sin pasar por el script de arranque de la imagen base. Si aun así la variable
llega con el directorio de trabajo en vez de una contraseña, la app la ignora y avisa que
faltan credenciales.

Si la revisión falla (sitio caído, credenciales incorrectas) se reintenta cada hora y el
panel muestra el error. El botón **Revisar ahora** fuerza una revisión.

## Datos

En `DATA_DIR` (`/data` en el contenedor):

- `db.json`: facturas, suministros, consumo leído de cada PDF, pagos marcados a mano e historial de revisiones;
- `pdfs/<ref. de pago>.pdf`: las facturas descargadas;
- `respaldos/`: copia automática de los datos anteriores cada vez que se restaura un backup (se guardan las últimas 3).

En umbrelOS esa carpeta es `~/umbrel/app-data/aostore-luzedensa/data`, y se borra si se
desinstala la app.

## Backup

Al final del panel, **Descargar backup** baja un `.zip` con `db.json` y todos los PDF, y
**Restaurar…** reemplaza los datos por los de un backup (primero verifica el archivo completo y
guarda una copia de los datos actuales en `respaldos/`). También por API:

```bash
curl -o luzedensa-backup.zip http://<umbrel>:3749/api/backup
curl -X POST --data-binary @luzedensa-backup.zip http://<umbrel>:3749/api/backup
```

Si se mejora la lectura de los PDF (`PARSER_VERSION` en `lib/sync.js`), al arrancar se vuelven a
leer todos los PDF guardados.

## Desarrollo

```bash
npm install
npm test
USR=... PWD=... DATA_DIR=./data node server.js
```

Los tests usan textos de factura anonimizados en `test/fixtures` y un cliente simulado de la
Oficina Virtual: no se conectan al sitio.
